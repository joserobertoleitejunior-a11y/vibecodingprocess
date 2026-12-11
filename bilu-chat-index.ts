// Servidor do Bilu no Supabase Edge Functions (Deno).
// Cole este arquivo inteiro no editor da função "bilu-chat" no dashboard.
// Desligue "Verify JWT" da função: o app usa token próprio de aparelho.
//
// Secrets (Edge Functions > Secrets):
//   GEMINI_API_KEY    obrigatório: chave do Google Gemini (só no servidor)
//   Anthropic foi desligada/removida; AI_API_KEY não é mais lida.
//   SERVER_SECRET     opcional: assina tokens; sem ele usa a service role
//                     key interna do Supabase (também só no servidor)
//   GEMINI_MODEL      opcional, padrão econômico gemini-flash-lite-latest
//   FREE_DAILY_LIMIT  padrão 20 (teto código 50)
//   PAID_DAILY_LIMIT  padrão 200 (teto 300) | LIFETIME padrão 500 (teto 1000)
//   BURST_PER_MINUTE  padrão 5 (teto 10) | REGISTER_PER_IP_DAY padrão 5
//   MAX_INPUT_CHARS   padrão 12000 (teto 20000) | MAX_TOKENS padrão 1200 (teto 1500)
//   MOCK_AI=1         teste local sem provedor e sem gasto
//   OWNER_ADMIN_TOKEN código do dono (Compartilhar no dashboard), min. 16
//   LIFETIME_DAILY_LIMIT padrão 500 (convite vitalício, uso justo)
//   INVITE_BASE_URL   padrão página pública de ativação do convite
//
// Rotas (base = https://<projeto>.supabase.co/functions/v1/bilu-chat):
//   GET  /health | POST /v1/device/register | GET /v1/me | POST /v1/chat
//   POST /v1/invite/check | POST /v1/invite/activate (nome+telefone do convite)
//   GET/POST /v1/admin/invites | POST /v1/admin/invites/revoke (dono)
// Contadores/plano ficam no Postgres via RPC (ver 01-tabelas-e-politicas.sql),
// chamados com a service role key que o Supabase injeta na função.

const json = (code, obj) =>
  new Response(JSON.stringify(obj), {
    status: code,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    },
  });

const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};
// Teto rígido no código: secret antigo/liberado não reabre gasto sem limite.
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


// --- Convite vitalício (Compartilhar) ---
const normName = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const normPhone = (v) => {
  let d = String(v || "").replace(/\D/g, "");
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
  return d;
};
async function sha256Hex(data) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const INVITE_BASE = "https://joserobertoleitejunior-a11y.github.io/vibecodingprocess/links/convite/";

const DEVICE_RE = /^[A-Za-z0-9-]{8,64}$/;
const dayKey = () => new Date().toISOString().slice(0, 10);
const serverSecret = (env) => env.SERVER_SECRET || env.SUPABASE_SERVICE_ROLE_KEY || "";

async function issueToken(env, deviceId) {
  const issued = Math.floor(Date.now() / 1000);
  const payload = `v1.${deviceId}.${issued}`;
  return `${payload}.${await hmacHex(serverSecret(env), payload)}`;
}

async function verifyToken(env, token) {
  const secret = serverSecret(env);
  if (!secret || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "v1" || !DEVICE_RE.test(parts[1])) return null;
  const payload = parts.slice(0, 3).join(".");
  return safeEqual(await hmacHex(secret, payload), parts[3]) ? { deviceId: parts[1] } : null;
}

// --- Armazenamento: Postgres via RPC (produção) ou memória (teste local) ---
const memCounters = new Map();
const memPlans = new Map();
const memInvites = new Map();

function memoryStore() {
  return {
    async bump(key, ttlSeconds) {
      const now = Date.now();
      const e = memCounters.get(key);
      const next = e && e.exp > now ? e.v + 1 : 1;
      memCounters.set(key, { v: next, exp: now + ttlSeconds * 1000 });
      return next;
    },
    async peek(key) {
      const e = memCounters.get(key);
      return e && e.exp > Date.now() ? e.v : 0;
    },
    async plan(deviceId) {
      if (!memPlans.has(deviceId)) memPlans.set(deviceId, "free");
      return memPlans.get(deviceId);
    },
    async setPlan(deviceId, plan) { memPlans.set(deviceId, plan); return plan; },
    async inviteCreate(inv) { memInvites.set(inv.token_hash, inv); return inv; },
    async inviteByHash(hash) { return memInvites.get(hash) || null; },
    async inviteList() { return [...memInvites.values()].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))); },
    async inviteActivate(hash, deviceId) {
      const inv = memInvites.get(hash); if (!inv) return null;
      inv.status = "active"; inv.device_id = deviceId; inv.activated_at = new Date().toISOString();
      memPlans.set(deviceId, "lifetime"); return inv;
    },
    async inviteRevoke(id) {
      for (const inv of memInvites.values()) if (inv.id === id) {
        inv.status = "revoked";
        if (inv.device_id && memPlans.get(inv.device_id) === "lifetime") memPlans.set(inv.device_id, "free");
        return inv;
      }
      return null;
    },
  };
}

function supabaseStore(env, fetchFn) {
  const base = String(env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY || "";
  async function rpc(name, args) {
    const res = await fetchFn(`${base}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: key,
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(args),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error("store_error");
      err.code = 503;
      throw err;
    }
    return data;
  }
  async function rest(path, opts = {}) {
    const res = await fetchFn(`${base}/rest/v1/${path}`, {
      ...opts,
      headers: { "content-type": "application/json", apikey: key,
        authorization: `Bearer ${key}`, prefer: "return=representation", ...(opts.headers || {}) },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) { const e = new Error("store_error"); e.code = 503; throw e; }
    return data;
  }
  const one = (rows) => (Array.isArray(rows) && rows.length ? rows[0] : null);
  return {
    bump: (counterKey, ttlSeconds) =>
      rpc("bilu_bump", { p_key: counterKey, p_ttl_seconds: ttlSeconds }),
    peek: (counterKey) => rpc("bilu_peek", { p_key: counterKey }),
    plan: (deviceId) => rpc("bilu_plan", { p_device_id: deviceId }),
    setPlan: (deviceId, plan) => rpc("bilu_set_plan", { p_device_id: deviceId, p_plan: plan }),
    inviteCreate: async (inv) => one(await rest("bilu_invites", { method: "POST", body: JSON.stringify(inv) })),
    inviteByHash: async (hash) => one(await rest(
      `bilu_invites?token_hash=eq.${encodeURIComponent(hash)}&select=*&limit=1`)),
    inviteList: () => rest("bilu_invites?select=id,name,phone,status,device_id,created_at,activated_at&order=created_at.desc&limit=200"),
    inviteActivate: (hash, deviceId) =>
      rpc("bilu_invite_activate", { p_token_hash: hash, p_device_id: deviceId }),
    inviteRevoke: (id) => rpc("bilu_invite_revoke", { p_id: id }),
  };
}

function store(env, fetchFn) {
  if (env.BILU_STORE) return env.BILU_STORE; // injetado nos testes
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) return supabaseStore(env, fetchFn);
  return memoryStore();
}

function dailyLimit(env, plan) {
  if (plan === "lifetime") return capped(env.LIFETIME_DAILY_LIMIT, 500, 1000);
  return plan === "paid" ? capped(env.PAID_DAILY_LIMIT, 200, 300)
    : capped(env.FREE_DAILY_LIMIT, 20, 50);
}

function providerError(status, type) {
  const err = new Error("provider_error");
  err.code = status === 429 ? 429 : 502;
  err.providerStatus = status;
  err.providerType = type || "";
  return err;
}

function providerMessage(err) {
  const st = err && err.providerStatus;
  const type = String((err && err.providerType) || "").toLowerCase();
  if (type.includes("credit") || type.includes("billing"))
    return "O crédito do provedor de IA acabou no servidor. Precisa recarregar lá.";
  if (st === 401 || st === 403)
    return "A chave do provedor no servidor foi recusada (" + st + "). Precisa trocar a chave no servidor.";
  if (st === 429) return "Limite do provedor de IA atingido agora (429). Tenta de novo em instantes.";
  if (st === 529) return "O provedor de IA está sobrecarregado agora (529). Tenta de novo em instantes.";
  if (st === 400 || st === 404)
    return "O provedor recusou o pedido do servidor (" + st + ", modelo ou formato).";
  return "O provedor de IA falhou agora. Tenta de novo em instantes.";
}

async function callGemini(env, fetchFn, system, user, maxTokens, imageB64) {
  if (env.MOCK_AI === "1") {
    return JSON.stringify({
      resumo: "Resposta de teste do servidor do Bilu (mock, sem provedor).",
      acoes: [],
    });
  }
  if (!env.GEMINI_API_KEY) {
    const err = new Error("provider_not_configured");
    err.code = 503;
    throw err;
  }
  const model = String(env.GEMINI_MODEL || "gemini-flash-lite-latest").trim();
  if (!/^[A-Za-z0-9._-]{3,80}$/.test(model)) throw providerError(400, "invalid_model");
  const parts = [{ text: user }];
  if (imageB64) parts.unshift({ inlineData: { mimeType: "image/jpeg", data: imageB64 } });
  const base = (env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const res = await fetchFn(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": env.GEMINI_API_KEY,
    },
    body: JSON.stringify({
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: [{ role: "user", parts }],
      generationConfig: { maxOutputTokens: maxTokens, temperature: 0.7 },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const type = (data && data.error && (data.error.status || data.error.message)) || "";
    throw providerError(res.status, String(type).slice(0, 80));
  }
  const cand = data && Array.isArray(data.candidates) ? data.candidates[0] : null;
  const text = ((cand && cand.content && cand.content.parts) || [])
    .map((part) => (part && typeof part.text === "string" ? part.text : "")).join("");
  if (!text) {
    const blocked = data && data.promptFeedback && data.promptFeedback.blockReason;
    throw providerError(blocked ? 400 : 502, blocked ? "blocked:" + blocked : "empty_response");
  }
  return text;
}

// Aceita /health, /bilu-chat/health e /functions/v1/bilu-chat/health.
function routePath(pathname) {
  const marker = "/bilu-chat";
  const i = pathname.indexOf(marker);
  const rest = i >= 0 ? pathname.slice(i + marker.length) : pathname;
  return rest === "" ? "/" : rest;
}

export async function handleRequest(request, env, fetchFn = fetch) {
  const path = routePath(new URL(request.url).pathname);
  const configured = Boolean(env.GEMINI_API_KEY) || env.MOCK_AI === "1";

  if (request.method === "OPTIONS") return json(204, {});
  if (request.method === "GET" && (path === "/health" || path === "/")) {
    return json(200, {
      ok: true,
      service: "bilu-servidor",
      provider: "gemini",
      provider_configured: configured,
      vision: configured,
      model: env.GEMINI_MODEL || "gemini-flash-lite-latest",
      mock: env.MOCK_AI === "1",
    });
  }

  const db = store(env, fetchFn);
  try {
    const clientIp = () => (request.headers.get("x-forwarded-for") || "").split(",")[0].trim()
      || request.headers.get("cf-connecting-ip") || "sem-ip";
    const inviteView = (inv) => inv && ({
      id: inv.id, name: inv.name, phone: inv.phone, status: inv.status,
      device_id: inv.device_id || null, created_at: inv.created_at,
      activated_at: inv.activated_at || null,
    });

    if (path.startsWith("/v1/admin/invites")) {
      const owner = String(env.OWNER_ADMIN_TOKEN || "");
      const given = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      if (owner.length < 16) return json(503, { error: "owner_not_configured",
        message: "Falta o secret OWNER_ADMIN_TOKEN no Supabase." });
      if (!safeEqual(await sha256Hex(given), await sha256Hex(owner))) {
        return json(401, { error: "unauthorized", message: "Código do dono inválido." });
      }
      if (request.method === "GET" && path === "/v1/admin/invites") {
        return json(200, { invites: (await db.inviteList()).map(inviteView) });
      }
      if (request.method === "POST" && path === "/v1/admin/invites") {
        const body = await request.json().catch(() => ({}));
        const name = String(body.name || "").trim().slice(0, 80);
        const phone = normPhone(body.phone);
        if (normName(name).length < 2 || phone.length < 10 || phone.length > 11) {
          return json(400, { error: "bad_invite", message: "Informe nome e telefone com DDD." });
        }
        const token = randomToken();
        const inv = await db.inviteCreate({
          id: crypto.randomUUID(), token_hash: await sha256Hex(token),
          name, name_norm: normName(name), phone, status: "pending",
          device_id: null, created_at: new Date().toISOString(), activated_at: null,
        });
        const base = String(env.INVITE_BASE_URL || INVITE_BASE);
        return json(200, { invite: inviteView(inv),
          invite_url: `${base}#${token}` });
      }
      if (request.method === "POST" && path === "/v1/admin/invites/revoke") {
        const body = await request.json().catch(() => ({}));
        const inv = await db.inviteRevoke(String(body.id || ""));
        if (!inv) return json(404, { error: "not_found", message: "Convite não encontrado." });
        return json(200, { invite: inviteView(inv) });
      }
      return json(404, { error: "not_found" });
    }

    if (request.method === "POST" && (path === "/v1/invite/check" || path === "/v1/invite/activate")) {
      if (!serverSecret(env)) return json(503, { error: "server_not_configured" });
      const body = await request.json().catch(() => ({}));
      const token = String(body.token || "");
      if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) {
        return json(400, { error: "bad_token", message: "Link de convite inválido." });
      }
      const hash = await sha256Hex(token);
      if (await db.bump(`invite:${clientIp()}:${dayKey()}`, 2 * 86400) > 30) {
        return json(429, { error: "rate_limit", message: "Muitas tentativas hoje. Tente amanhã." });
      }
      const inv = await db.inviteByHash(hash);
      const matches = inv && inv.status !== "revoked"
        && safeEqual(normName(body.name), inv.name_norm || normName(inv.name))
        && safeEqual(normPhone(body.phone), inv.phone);
      if (!matches) {
        return json(403, { error: "invite_mismatch",
          message: "Nome ou telefone não conferem com o convite, ou ele foi revogado." });
      }
      if (path === "/v1/invite/check") return json(200, { ok: true, status: inv.status });
      const deviceId = String(body.device_id || "");
      if (!DEVICE_RE.test(deviceId)) return json(400, { error: "bad_device_id" });
      if (inv.status === "active" && inv.device_id && inv.device_id !== deviceId) {
        return json(409, { error: "already_active",
          message: "Este convite já está ativo em outro aparelho. Fale com quem te convidou." });
      }
      const active = await db.inviteActivate(hash, deviceId);
      if (!active) return json(403, { error: "invite_mismatch" });
      return json(200, { ok: true, plan: "lifetime",
        token: await issueToken(env, deviceId), device_id: deviceId,
        daily_limit: dailyLimit(env, "lifetime") });
    }

    if (request.method === "POST" && path === "/v1/device/register") {
      if (!serverSecret(env)) {
        return json(503, { error: "server_not_configured", message: "Servidor do Bilu ainda não ativado." });
      }
      const body = await request.json().catch(() => ({}));
      const deviceId = String(body.device_id || "");
      if (!DEVICE_RE.test(deviceId)) {
        return json(400, { error: "bad_device_id", message: "device_id inválido." });
      }
      const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim()
        || request.headers.get("cf-connecting-ip") || "sem-ip";
      const regCount = await db.bump(`regip:${ip}:${dayKey()}`, 2 * 86400);
      if (regCount > num(env.REGISTER_PER_IP_DAY, 5)) {
        return json(429, { error: "register_limit", message: "Muitos registros hoje neste IP. Tente amanhã." });
      }
      const plan = await db.plan(deviceId);
      return json(200, {
        token: await issueToken(env, deviceId),
        device_id: deviceId,
        plan,
        free_daily_limit: dailyLimit(env, plan),
      });
    }

    const auth = request.headers.get("authorization") || "";
    const session = await verifyToken(env, auth.startsWith("Bearer ") ? auth.slice(7) : "");
    if (!session) {
      return json(401, { error: "unauthorized", message: "Aparelho não registrado. Reabra o Bilu." });
    }
    const { deviceId } = session;
    const plan = await db.plan(deviceId);
    const limit = dailyLimit(env, plan);
    const quotaKey = `quota:${deviceId}:${dayKey()}`;

    if (request.method === "GET" && path === "/v1/me") {
      const used = await db.peek(quotaKey);
      return json(200, {
        device_id: deviceId, plan, daily_limit: limit,
        used_today: used, remaining_today: Math.max(0, limit - used),
      });
    }

    if (request.method === "POST" && path === "/v1/chat") {
      const body = await request.json().catch(() => ({}));
      const system = String(body.system || "");
      const user = String(body.user || "");
      const imageB64 = typeof body.image_jpeg_base64 === "string" ? body.image_jpeg_base64 : "";
      if (!user.trim()) return json(400, { error: "empty_user", message: "Pedido vazio." });
      if (system.length + user.length > capped(env.MAX_INPUT_CHARS, 12000, 20000)
          || imageB64.length > capped(env.MAX_IMAGE_B64_CHARS, 2500000, 4000000)) {
        return json(413, { error: "input_too_large", message: "Pedido grande demais para o servidor." });
      }
      const minute = Math.floor(Date.now() / 60000);
      if (await db.bump(`burst:${deviceId}:${minute}`, 120) > capped(env.BURST_PER_MINUTE, 5, 10)) {
        return json(429, { error: "rate_limit", message: "Calma, amigo: muitos pedidos seguidos. Espera um minutinho." });
      }
      if (await db.peek(quotaKey) >= limit) {
        return json(429, {
          error: "daily_limit",
          message: "Seu limite grátis de hoje acabou. Amanhã o Bilu volta, ou assine o plano para continuar.",
          remaining_today: 0,
        });
      }
      const maxTokens = Math.min(
        num(body.max_tokens, capped(env.MAX_TOKENS, 1200, 1500)),
        capped(env.MAX_TOKENS, 1200, 1500));
      let reply;
      try {
        // Retry no servidor para falhas passageiras; 4xx de chave/crédito não repete.
        for (let attempt = 0; ; attempt++) {
          try {
            reply = await callGemini(env, fetchFn, system, user, maxTokens, imageB64 || null);
            break;
          } catch (e) {
            const st = e && e.providerStatus;
            if (attempt >= 2 || ![429, 500, 502, 503, 529].includes(st)) throw e;
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
          }
        }
      } catch (err) {
        if (err.message === "provider_not_configured") {
          return json(503, { error: "provider_not_configured", message: "Servidor do Bilu ainda não ativado (falta a chave no servidor)." });
        }
        return json(err.code || 502, {
          error: "provider_error",
          message: providerMessage(err),
          provider_status: err.providerStatus || null,
          provider_type: err.providerType || "",
        });
      }
      // Só conta quota depois de resposta boa: erro do provedor não queima o dia.
      const usedAfter = await db.bump(quotaKey, 2 * 86400);
      return json(200, { reply, plan, remaining_today: Math.max(0, limit - usedAfter) });
    }
  } catch (err) {
    if (err && err.message === "store_error") {
      return json(503, { error: "store_error", message: "Banco do servidor do Bilu indisponível agora." });
    }
    throw err;
  }
  return json(404, { error: "not_found" });
}

// Entrada Deno (Supabase). Nos testes Node este bloco não roda.
if (typeof Deno !== "undefined" && Deno.serve) {
  const env = Object.fromEntries(
    ["GEMINI_API_KEY", "SERVER_SECRET", "GEMINI_MODEL", "GEMINI_BASE_URL", "FREE_DAILY_LIMIT",
     "PAID_DAILY_LIMIT", "BURST_PER_MINUTE", "REGISTER_PER_IP_DAY", "MAX_INPUT_CHARS",
     "MAX_TOKENS", "MAX_IMAGE_B64_CHARS", "MOCK_AI", "OWNER_ADMIN_TOKEN",
     "LIFETIME_DAILY_LIMIT", "INVITE_BASE_URL", "SUPABASE_URL",
     "SUPABASE_SERVICE_ROLE_KEY"].map((k) => [k, Deno.env.get(k)]));
  Deno.serve((request) => handleRequest(request, env));
}
