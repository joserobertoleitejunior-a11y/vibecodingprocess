// Servidor do Bilu no Supabase Edge Functions (Deno) — função "bilu-ponte".
// Cole este arquivo inteiro no editor da função "bilu-ponte" no dashboard.
// Desligue "Verify JWT": o app usa token próprio de aparelho e a IA
// externa usa a chave API do Bilu (Bearer bilu_...).
//
// Função SEPARADA da bilu-chat de propósito: não altera chat, atendimento
// nem quota. Só faz duas coisas:
//   1. Chave API criada pelo aparelho (mostrada uma vez, só hash guardado),
//      compatível com qualquer IA externa (Muse, GPT, Claude) via
//      header Authorization: Bearer bilu_... — isso NÃO reconecta a
//      Anthropic no servidor; o servidor continua só-Gemini.
//   2. Fila de pedidos Bilu <-> Muse: pedido entra, fica esperando,
//      resposta volta registrada. Nada publica/gasta sem o "sim" do dono
//      (essa regra é do fluxo da Muse, a fila só transporta e registra).
//
// SCHEMA: as tabelas bilu_api_keys e bilu_muse_pedidos JÁ EXISTEM no
// Supabase, criadas pelo Claude (conferido no banco em 12/12/2026). Esta
// função usa o schema dele, sem criar nem alterar tabela:
//   bilu_api_keys:     key_hash, device_id, escopo (padrão
//                      'conversar,status,tarefas'), criada_em, expira_em
//                      (pode ser null = sem expiração), revogada (boolean),
//                      ultimo_uso. Sem coluna id e sem label: o identificador
//                      público da chave é o prefixo de 12 chars do hash.
//   bilu_muse_pedidos: id, device_id, alvo (padrão 'muse'), texto,
//                      estado (padrão 'esperando'), resposta, arquivos
//                      (jsonb), criado_em, respondido_em.
// O arquivo supabase/06-ponte-api-fila.sql é só conferência/índices.
//
// Secrets (Edge Functions > Secrets, mesmos do projeto):
//   SERVER_SECRET           opcional: assina tokens de aparelho; sem ele
//                           usa a service role key interna do Supabase
//   OWNER_ADMIN_TOKEN       código do dono (header x-owner-code), min. 16
//   PONTE_RATE_PER_MINUTE   padrão 30 (teto 120) por chave/aparelho
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são injetados pelo Supabase.
//
// Auth de aparelho: MESMO token da bilu-chat (v1.<device>.<emitido>.<hmac>,
// HMAC-SHA256 com SERVER_SECRET ou service role). Como os secrets são do
// projeto, o token que o app já tem vale aqui sem registrar de novo.
//
// Rotas (base = https://<projeto>.supabase.co/functions/v1/bilu-ponte):
//   GET  /health
//   POST /v1/bridge/key      (aparelho) cria chave, devolve uma vez
//   POST /v1/bridge/revoke   (aparelho) revoga por id (prefixo do hash)
//                            ou pela chave
//   GET  /v1/bridge/keys     (aparelho) lista sem hash inteiro e sem valor
//   GET  /v1/ponte/status    (chave API ou dono)
//   POST /v1/muse/pedido     (aparelho=alvo muse | chave API=alvo bilu;
//                            body.alvo opcional: muse|claude|bilu)
//   GET  /v1/muse/pedidos    (aparelho, chave API ou dono;
//                            ?estado=esperando|respondido|cancelado|todos,
//                            'pendente' aceito como sinônimo de 'esperando')
//   POST /v1/muse/resposta   (chave API ou dono)
//   POST /v1/muse/cancelar   (aparelho, chave API ou dono)

const json = (code, obj) =>
  new Response(JSON.stringify(obj), {
    status: code,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization, content-type, x-owner-code",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    },
  });

const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};
const capped = (v, d, max) => Math.min(num(v, d), max);

async function hmacHex(secret, data) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(data) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// bilu_ + 43 chars base64url (32 bytes aleatórios), igual ao padrão do app.
export function newApiKey() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  const body = btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `bilu_${body}`;
}

const DEVICE_RE = /^[A-Za-z0-9-]{8,64}$/;
const API_KEY_RE = /^bilu_[A-Za-z0-9_-]{43}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Id público da chave = prefixo do hash (a tabela não tem coluna id).
// 12 chars hex bastam pra identificar; a revogação confere unicidade.
const KEY_ID_RE = /^[0-9a-f]{12,64}$/i;
const KEY_ID_LEN = 12;
const ESCOPO_PADRAO = "conversar,status,tarefas";
const ALVOS = ["muse", "claude", "bilu"];
const MAX_TEXTO = 4000;
const MAX_ARQUIVOS = 10;
const MAX_ARQUIVO_LEN = 500;
const MAX_KEYS_PER_DEVICE = 5;
const serverSecret = (env) => env.SERVER_SECRET || env.SUPABASE_SERVICE_ROLE_KEY || "";

// Mesmo verificador da bilu-chat: token v1.<device>.<emitido>.<hmac>.
async function verifyDeviceToken(env, token) {
  const secret = serverSecret(env);
  if (!secret || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "v1" || !DEVICE_RE.test(parts[1])) return null;
  const payload = parts.slice(0, 3).join(".");
  return safeEqual(await hmacHex(secret, payload), parts[3]) ? { deviceId: parts[1] } : null;
}

// Código do dono no header x-owner-code, comparado por hash (padrão do
// painel-publicacao / bilu-chat). Nunca no corpo nem na URL.
async function ownerOk(env, request) {
  const owner = String(env.OWNER_ADMIN_TOKEN || "");
  if (owner.length < 16) return false;
  const given = String(request.headers.get("x-owner-code") || "");
  if (!given) return false;
  return safeEqual(await sha256Hex(given), await sha256Hex(owner));
}

// Rate limit simples em memória, por identidade (aparelho/chave/dono).
const rateBuckets = new Map();
function rateOk(env, identity) {
  const limit = capped(env.PONTE_RATE_PER_MINUTE, 30, 120);
  const now = Date.now();
  const e = rateBuckets.get(identity);
  if (!e || e.exp <= now) {
    rateBuckets.set(identity, { v: 1, exp: now + 60000 });
    return true;
  }
  e.v += 1;
  return e.v <= limit;
}

// Chave ativa no schema do Claude: não revogada e (sem expiração ou futura).
const keyAtiva = (k) => !!k && !k.revogada &&
  (!k.expira_em || new Date(k.expira_em).getTime() > Date.now());

// --- Armazenamento: Postgres via REST (produção) ou memória (teste) ---
// Registros seguem as colunas reais das tabelas (ver cabeçalho).
const memKeys = new Map();    // key_hash -> registro
const memPedidos = new Map(); // id -> pedido

function memoryStore() {
  return {
    async keyCreate(rec) { memKeys.set(rec.key_hash, { ...rec }); return { ...rec }; },
    async keyByHash(hash) {
      const r = memKeys.get(hash);
      return r ? { ...r } : null;
    },
    async keyList(deviceId) {
      return [...memKeys.values()].filter((k) => k.device_id === deviceId)
        .sort((a, b) => String(b.criada_em).localeCompare(String(a.criada_em)))
        .map((k) => ({ ...k }));
    },
    async keyRevoke(hash, deviceId) {
      const k = memKeys.get(hash);
      if (!k || k.device_id !== deviceId || k.revogada) return null;
      k.revogada = true;
      return { ...k };
    },
    async keyTouch(hash) {
      const k = memKeys.get(hash);
      if (k) k.ultimo_uso = new Date().toISOString();
      return true;
    },
    async pedidoCreate(rec) { memPedidos.set(rec.id, { ...rec }); return { ...rec }; },
    async pedidoGet(id) {
      const p = memPedidos.get(id);
      return p ? { ...p } : null;
    },
    async pedidoList({ deviceId = null, estado = null, limit = 50 } = {}) {
      return [...memPedidos.values()]
        .filter((p) => (!deviceId || p.device_id === deviceId) && (!estado || p.estado === estado))
        .sort((a, b) => String(a.criado_em).localeCompare(String(b.criado_em)))
        .slice(0, limit).map((p) => ({ ...p }));
    },
    async pedidoResponder(id, resposta) {
      const p = memPedidos.get(id);
      if (!p || p.estado !== "esperando") return null;
      p.estado = "respondido";
      p.resposta = resposta;
      p.respondido_em = new Date().toISOString();
      return { ...p };
    },
    async pedidoCancelar(id) {
      const p = memPedidos.get(id);
      if (!p || p.estado !== "esperando") return null;
      p.estado = "cancelado";
      return { ...p };
    },
    async devicePlan() { return "free"; },
  };
}

function supabaseStore(env, fetchFn) {
  const base = String(env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY || "";
  async function rest(path, opts = {}) {
    const res = await fetchFn(`${base}/rest/v1/${path}`, {
      ...opts,
      headers: {
        "content-type": "application/json",
        apikey: key,
        authorization: `Bearer ${key}`,
        prefer: "return=representation",
        ...(opts.headers || {}),
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) { const e = new Error("store_error"); e.code = 503; throw e; }
    return data;
  }
  const one = (rows) => (Array.isArray(rows) && rows.length ? rows[0] : null);
  const enc = encodeURIComponent;
  return {
    keyCreate: async (rec) => one(await rest("bilu_api_keys",
      { method: "POST", body: JSON.stringify(rec) })),
    keyByHash: async (hash) => one(await rest(
      `bilu_api_keys?key_hash=eq.${enc(hash)}&select=*&limit=1`)),
    keyList: (deviceId) => rest(
      `bilu_api_keys?device_id=eq.${enc(deviceId)}&select=key_hash,device_id,escopo,criada_em,expira_em,revogada,ultimo_uso&order=criada_em.desc&limit=50`),
    keyRevoke: async (hash, deviceId) => one(await rest(
      `bilu_api_keys?key_hash=eq.${enc(hash)}&device_id=eq.${enc(deviceId)}&revogada=eq.false`,
      { method: "PATCH", body: JSON.stringify({ revogada: true }) })),
    keyTouch: async (hash) => {
      await rest(`bilu_api_keys?key_hash=eq.${enc(hash)}`,
        { method: "PATCH", body: JSON.stringify({ ultimo_uso: new Date().toISOString() }) });
      return true;
    },
    pedidoCreate: async (rec) => one(await rest("bilu_muse_pedidos",
      { method: "POST", body: JSON.stringify(rec) })),
    pedidoGet: async (id) => one(await rest(
      `bilu_muse_pedidos?id=eq.${enc(id)}&select=*&limit=1`)),
    pedidoList: ({ deviceId = null, estado = null, limit = 50 } = {}) => {
      const q = ["select=*", "order=criado_em.asc", `limit=${Math.min(limit, 100)}`];
      if (deviceId) q.push(`device_id=eq.${enc(deviceId)}`);
      if (estado) q.push(`estado=eq.${enc(estado)}`);
      return rest(`bilu_muse_pedidos?${q.join("&")}`);
    },
    pedidoResponder: async (id, resposta) => one(await rest(
      `bilu_muse_pedidos?id=eq.${enc(id)}&estado=eq.esperando`,
      { method: "PATCH", body: JSON.stringify({
        estado: "respondido", resposta, respondido_em: new Date().toISOString() }) })),
    pedidoCancelar: async (id) => one(await rest(
      `bilu_muse_pedidos?id=eq.${enc(id)}&estado=eq.esperando`,
      { method: "PATCH", body: JSON.stringify({ estado: "cancelado" }) })),
    devicePlan: async (deviceId) => {
      const row = one(await rest(
        `bilu_devices?device_id=eq.${enc(deviceId)}&select=plan&limit=1`));
      return row ? row.plan : "free";
    },
  };
}

function store(env, fetchFn) {
  if (env.BILU_STORE) return env.BILU_STORE; // injetado nos testes
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) return supabaseStore(env, fetchFn);
  return memoryStore();
}

// Aceita /health, /bilu-ponte/health e /functions/v1/bilu-ponte/health.
function routePath(pathname) {
  const marker = "/bilu-ponte";
  const i = pathname.indexOf(marker);
  const rest = i >= 0 ? pathname.slice(i + marker.length) : pathname;
  return rest === "" ? "/" : rest;
}

// Id público = prefixo de 12 chars do hash; o hash inteiro nunca sai daqui.
const keyView = (k) => k && ({
  id: String(k.key_hash || "").slice(0, KEY_ID_LEN),
  escopo: k.escopo || ESCOPO_PADRAO,
  criada_em: k.criada_em,
  expira_em: k.expira_em || null,
  revogada: !!k.revogada,
  ultimo_uso: k.ultimo_uso || null,
  ativa: keyAtiva(k),
});

const pedidoView = (p) => p && ({
  id: p.id, device_id: p.device_id, alvo: p.alvo || "muse", texto: p.texto,
  estado: p.estado, resposta: p.resposta || null,
  arquivos: Array.isArray(p.arquivos) ? p.arquivos : [],
  criado_em: p.criado_em, respondido_em: p.respondido_em || null,
});

// body.arquivos opcional: array de até 10 strings curtas (urls/nomes).
function parseArquivos(v) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > MAX_ARQUIVOS) return null;
  const out = [];
  for (const item of v) {
    if (typeof item !== "string") return null;
    const s = item.trim();
    if (!s || s.length > MAX_ARQUIVO_LEN) return null;
    out.push(s);
  }
  return out;
}

export async function handleRequest(request, env, fetchFn = fetch) {
  const url = new URL(request.url);
  const path = routePath(url.pathname);

  if (request.method === "OPTIONS") return json(204, {});
  if (request.method === "GET" && (path === "/health" || path === "/")) {
    return json(200, { ok: true, service: "bilu-ponte" });
  }

  const db = store(env, fetchFn);
  try {
    const bearer = (request.headers.get("authorization") || "")
      .replace(/^Bearer\s+/i, "").trim();

    // Identidade: aparelho (token v1...), IA externa (bilu_...) ou dono.
    let device = null;   // { deviceId }
    let apiKey = null;   // registro da chave
    if (API_KEY_RE.test(bearer)) {
      const rec = await db.keyByHash(await sha256Hex(bearer));
      if (!rec) return json(401, { error: "unauthorized", message: "Chave inválida." });
      if (rec.revogada) return json(401, { error: "unauthorized", message: "Chave revogada." });
      if (rec.expira_em && new Date(rec.expira_em).getTime() <= Date.now()) {
        return json(401, { error: "unauthorized", message: "Chave expirada. Cria outra no Bilu." });
      }
      apiKey = rec;
      device = { deviceId: rec.device_id };
      db.keyTouch(rec.key_hash).catch(() => {});
    } else if (bearer) {
      device = await verifyDeviceToken(env, bearer);
      if (!device) {
        return json(401, { error: "unauthorized", message: "Aparelho não registrado. Reabra o Bilu." });
      }
    }
    const dono = await ownerOk(env, request);
    const identity = apiKey ? `key:${String(apiKey.key_hash).slice(0, KEY_ID_LEN)}`
      : device ? `dev:${device.deviceId}` : dono ? "dono" : "anon";
    if (identity !== "anon" && !rateOk(env, identity)) {
      return json(429, { error: "rate_limit", message: "Calma: muitos pedidos. Espera um minutinho." });
    }
    const semAuth = () => json(401, { error: "unauthorized", message: "Falta autenticação." });

    // --- Chave API (só o aparelho cria/lista/revoga as suas) ---
    if (request.method === "POST" && path === "/v1/bridge/key") {
      if (!device || apiKey) return semAuth();
      const body = await request.json().catch(() => ({}));
      // Sem label no schema: body.label é aceito e ignorado.
      const days = Math.min(Math.max(Math.floor(num(body.expires_days, 30)), 1), 90);
      const atuais = (await db.keyList(device.deviceId)).filter(keyAtiva);
      if (atuais.length >= MAX_KEYS_PER_DEVICE) {
        return json(409, { error: "key_limit",
          message: `Já tem ${MAX_KEYS_PER_DEVICE} chaves ativas. Revoga uma antes.` });
      }
      const chave = newApiKey();
      const rec = await db.keyCreate({
        key_hash: await sha256Hex(chave),
        device_id: device.deviceId,
        escopo: ESCOPO_PADRAO,
        criada_em: new Date().toISOString(),
        expira_em: new Date(Date.now() + days * 86400 * 1000).toISOString(),
        revogada: false,
        ultimo_uso: null,
      });
      // A chave aparece UMA vez, nesta resposta. Nunca é guardada nem logada.
      return json(200, { ok: true, chave, key: keyView(rec),
        aviso: "Guarda agora: ela não aparece de novo." });
    }

    if (request.method === "GET" && path === "/v1/bridge/keys") {
      if (!device || apiKey) return semAuth();
      return json(200, { keys: (await db.keyList(device.deviceId)).map(keyView) });
    }

    if (request.method === "POST" && path === "/v1/bridge/revoke") {
      if (!device || apiKey) return semAuth();
      const body = await request.json().catch(() => ({}));
      let hash = null;
      if (API_KEY_RE.test(String(body.chave || ""))) {
        hash = await sha256Hex(String(body.chave));
      } else {
        // Id público = prefixo do hash; resolve conferindo unicidade
        // entre as chaves do próprio aparelho.
        const id = String(body.id || "").toLowerCase();
        if (!KEY_ID_RE.test(id)) {
          return json(400, { error: "bad_key", message: "Informe o id ou a chave pra revogar." });
        }
        const matches = (await db.keyList(device.deviceId))
          .filter((k) => String(k.key_hash).toLowerCase().startsWith(id));
        if (matches.length > 1) {
          return json(409, { error: "ambiguous_key",
            message: "Id curto demais, bate em mais de uma chave. Revoga pela chave." });
        }
        if (matches.length === 1) hash = matches[0].key_hash;
      }
      if (!hash) return json(404, { error: "not_found", message: "Chave não encontrada ou já revogada." });
      const rec = await db.keyRevoke(hash, device.deviceId);
      if (!rec) return json(404, { error: "not_found", message: "Chave não encontrada ou já revogada." });
      return json(200, { ok: true, key: keyView(rec) });
    }

    // --- Status pra IA externa / dono ---
    if (request.method === "GET" && path === "/v1/ponte/status") {
      if (!apiKey && !dono) return semAuth();
      const deviceId = device ? device.deviceId
        : String(url.searchParams.get("device_id") || "");
      if (!DEVICE_RE.test(deviceId)) {
        return json(400, { error: "bad_device_id", message: "device_id inválido." });
      }
      const esperando = await db.pedidoList({ deviceId, estado: "esperando", limit: 100 });
      const chaves = (await db.keyList(deviceId)).filter(keyAtiva);
      return json(200, {
        ok: true, service: "bilu-ponte", device_id: deviceId,
        plan: await db.devicePlan(deviceId),
        pedidos_esperando: esperando.length,
        pedidos_pendentes: esperando.length, // sinônimo, compatibilidade
        chaves_ativas: chaves.length,
      });
    }

    // --- Fila de pedidos Bilu <-> Muse ---
    if (request.method === "POST" && path === "/v1/muse/pedido") {
      if (!device) return semAuth();
      const body = await request.json().catch(() => ({}));
      const texto = String(body.texto || "").trim();
      if (texto.length < 1 || texto.length > MAX_TEXTO) {
        return json(400, { error: "bad_texto",
          message: `Texto de 1 a ${MAX_TEXTO} caracteres.` });
      }
      // alvo = destino do pedido: aparelho pede pra Muse, IA externa
      // pede pro Bilu; body.alvo pode redirecionar (ex.: 'claude').
      const alvo = body.alvo === undefined || body.alvo === null || body.alvo === ""
        ? (apiKey ? "bilu" : "muse")
        : String(body.alvo).toLowerCase();
      if (!ALVOS.includes(alvo)) {
        return json(400, { error: "bad_alvo", message: "alvo inválido: muse, claude ou bilu." });
      }
      const arquivos = parseArquivos(body.arquivos);
      if (arquivos === null) {
        return json(400, { error: "bad_arquivos",
          message: `arquivos: até ${MAX_ARQUIVOS} textos curtos (urls).` });
      }
      const pedido = await db.pedidoCreate({
        id: crypto.randomUUID(),
        device_id: device.deviceId,
        alvo,
        texto,
        estado: "esperando",
        resposta: null,
        arquivos,
        criado_em: new Date().toISOString(),
        respondido_em: null,
      });
      return json(200, { ok: true, pedido: pedidoView(pedido) });
    }

    if (request.method === "GET" && path === "/v1/muse/pedidos") {
      if (!device && !dono) return semAuth();
      let estado = String(url.searchParams.get("estado") || "esperando");
      if (estado === "pendente") estado = "esperando"; // sinônimo antigo
      if (!["esperando", "respondido", "cancelado", "todos"].includes(estado)) {
        return json(400, { error: "bad_estado", message: "estado inválido." });
      }
      // Dono pode ver todos (ou filtrar por device_id); aparelho/chave só os seus.
      const deviceId = dono && !device
        ? (String(url.searchParams.get("device_id") || "") || null)
        : device.deviceId;
      if (deviceId && !DEVICE_RE.test(deviceId)) {
        return json(400, { error: "bad_device_id", message: "device_id inválido." });
      }
      const pedidos = await db.pedidoList({
        deviceId, estado: estado === "todos" ? null : estado, limit: 50 });
      return json(200, { pedidos: pedidos.map(pedidoView) });
    }

    if (request.method === "POST" && path === "/v1/muse/resposta") {
      if (!apiKey && !dono) return semAuth();
      const body = await request.json().catch(() => ({}));
      const id = String(body.id || "");
      const resposta = String(body.resposta || "").trim();
      if (!UUID_RE.test(id)) return json(400, { error: "bad_id", message: "id inválido." });
      if (resposta.length < 1 || resposta.length > MAX_TEXTO) {
        return json(400, { error: "bad_resposta",
          message: `Resposta de 1 a ${MAX_TEXTO} caracteres.` });
      }
      const atual = await db.pedidoGet(id);
      if (!atual) return json(404, { error: "not_found", message: "Pedido não encontrado." });
      if (apiKey && atual.device_id !== device.deviceId) {
        return json(404, { error: "not_found", message: "Pedido não encontrado." });
      }
      const pedido = await db.pedidoResponder(id, resposta);
      if (!pedido) {
        return json(409, { error: "not_pending", message: "Pedido já respondido ou cancelado." });
      }
      return json(200, { ok: true, pedido: pedidoView(pedido) });
    }

    if (request.method === "POST" && path === "/v1/muse/cancelar") {
      if (!device && !dono) return semAuth();
      const body = await request.json().catch(() => ({}));
      const id = String(body.id || "");
      if (!UUID_RE.test(id)) return json(400, { error: "bad_id", message: "id inválido." });
      const atual = await db.pedidoGet(id);
      if (!atual || (device && atual.device_id !== device.deviceId)) {
        return json(404, { error: "not_found", message: "Pedido não encontrado." });
      }
      const pedido = await db.pedidoCancelar(id);
      if (!pedido) {
        return json(409, { error: "not_pending", message: "Pedido já respondido ou cancelado." });
      }
      return json(200, { ok: true, pedido: pedidoView(pedido) });
    }

    return json(404, { error: "not_found" });
  } catch (err) {
    if (err && err.code === 503) {
      return json(503, { error: "store_error",
        message: "Banco do servidor do Bilu indisponível agora." });
    }
    throw err;
  }
}

// Entrada Deno (Supabase). Nos testes Node este bloco não roda.
if (typeof Deno !== "undefined" && Deno.serve) {
  const env = Object.fromEntries(
    ["SERVER_SECRET", "OWNER_ADMIN_TOKEN", "PONTE_RATE_PER_MINUTE",
     "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]
      .map((k) => [k, Deno.env.get(k)]));
  Deno.serve((request) => handleRequest(request, env));
}
