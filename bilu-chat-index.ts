// Servidor do Bilu no Supabase Edge Functions (Deno).
// Cole este arquivo inteiro no editor da função "bilu-chat" no dashboard.
// Desligue "Verify JWT" da função: o app usa token próprio de aparelho.
//
// Secrets (Edge Functions > Secrets):
//   GEMINI_API_KEY    obrigatório: chave do Google Gemini (só no servidor)
//   Anthropic: DESLIGADA por padrão. Só liga com ANTHROPIC_ENABLED=1
//     + STRONG_PROVIDER=anthropic + STRONG_API_KEY + STRONG_MODEL.
//     AI_API_KEY antiga nunca é lida. Travas rígidas abaixo.
//   SERVER_SECRET     opcional: assina tokens; sem ele usa a service role
//                     key interna do Supabase (também só no servidor)
//   GEMINI_MODEL      opcional, padrão econômico gemini-flash-lite-latest
//   FREE_DAILY_LIMIT  padrão 20 (teto código 50)
//   PAID_DAILY_LIMIT  padrão 200 (teto 300) | LIFETIME padrão 500 (teto 1000)
//   OWNER_DAILY_LIMIT padrão 100000 (teto 100000) — SÓ o plano "owner"
//     (aparelho do Zé, ativado pelo dono; ver 04-plano-dono.sql).
//     Secret 100000 sozinho NÃO libera ninguém: o teto do código é
//     que manda, e free/paid/lifetime continuam com os tetos acima.
//   BURST_PER_MINUTE  padrão 5 (teto 10) | REGISTER_PER_IP_DAY padrão 5
//   MAX_INPUT_CHARS   padrão 12000 (teto 20000) | MAX_TOKENS padrão 1200 (teto 1500)
//   MOCK_AI=1         teste local sem provedor e sem gasto
// Roteamento (Gemini fácil -> IA forte só no difícil; sem chave forte = desligado):
//   STRONG_API_KEY    opcional: chave da IA forte (só no servidor)
//   STRONG_PROVIDER   openai-compatible ou anthropic
//   STRONG_MODEL      obrigatório p/ ligar (modelo forte escolhido pelo dono)
//   STRONG_BASE_URL   obrigatório só no openai-compatible (ex.: https://.../v1)
//   ANTHROPIC_ENABLED interruptor da Anthropic: sem "=1" ela nunca chama,
//                     mesmo com chave salva (proteção dos US$5, 2026-12-15)
//   STRONG_DAILY_LIMIT        chamadas fortes/aparelho/dia, padrão 3 (teto 10)
//   STRONG_GLOBAL_DAILY_LIMIT chamadas fortes/dia no servidor, padrão 5 (teto 15)
//   STRONG_GLOBAL_MONTHLY_LIMIT chamadas fortes/mês, padrão 100 (teto 150)
//   STRONG_MAX_TOKENS         saída máxima da forte, padrão 800 (teto 1200)
//   STRONG_MAX_INPUT_CHARS    entrada máxima da forte, padrão 6000 (teto 8000)
//   STRONG_MAX_IMAGE_B64_CHARS imagem máxima da forte, padrão 1200000 (teto 1600000)
//   STRONG_ESCALATE_ON_UNCERTAIN=0 desliga escalonamento por incerteza (padrão liga)
//   OWNER_ADMIN_TOKEN código do dono (Compartilhar no dashboard), min. 16
//   LIFETIME_DAILY_LIMIT padrão 500 (convite vitalício, uso justo)
//   INVITE_BASE_URL   padrão página pública de ativação do convite
// Cérebro em cache (03-cerebro-cache.sql; sem treinar modelo, sem deploy aqui):
//   BRAIN_CACHE_ENABLED=0 desliga o cérebro (padrão liga)
//   BRAIN_CACHE_TTL_DAYS  TTL do cache de respostas, padrão 30 (teto 90)
//   BRAIN_EPISODE_TTL_DAYS TTL dos episódios, padrão 90 (teto 180)
//   BRAIN_SEMANTIC_MIN_SCORE tokens em comum p/ aceitar busca semântica,
//     padrão 1 (teto 3) | BRAIN_MAX_PREFS preferências injetadas, padrão 5
// Ordem no chat: passo ensinado -> fato ensinado -> cache exato ->
//   busca semântica local -> Gemini/forte. Acerto no cérebro NÃO queima
//   quota diária nem API. Só aprende resposta sem dado sensível
//   (senha/CPF/Pix/chave/token/cartão/endereço) e sem resposta incerta.
//   Erro reportado invalida o cache daquela pergunta; acerto estende o TTL.
//   Admin (dono, OWNER_ADMIN_TOKEN): /v1/admin/brain/* ensinar/listar/
//   apagar fatos e passos, GET /v1/admin/brain/cleanup limpa expirados.
//   Aparelho: GET/POST /v1/brain/preferences, POST /v1/brain/feedback
//   (success|error), GET /v1/brain/summary (resumo episódico).
//
// Rotas (base = https://<projeto>.supabase.co/functions/v1/bilu-chat):
//   GET  /health | POST /v1/device/register | GET /v1/me | POST /v1/chat
//   POST /v1/owner/activate (sessão do aparelho + x-owner-code: limite total)
//   POST /v1/invite/check | POST /v1/invite/activate (nome+telefone do convite)
//   GET/POST /v1/admin/invites | POST /v1/admin/invites/revoke (dono)
//   POST /v1/admin/owner/device | POST /v1/admin/owner/device/revoke (dono)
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
// Cérebro em memória (teste local). Sementes carregadas com lazy init
// em memoryStore() — as consts BRAIN_SEED_* são definidas mais abaixo.
const memFacts = new Map();
const memCache = new Map();
const memSteps = new Map();
const memEpisodes = [];
const memPrefs = new Map();
const memSummaries = [];
let memBrainSeeded = false;
function seedMemBrain() {
  if (memBrainSeeded) return;
  memBrainSeeded = true;
  BRAIN_SEED_FACTS.forEach((f, i) => memFacts.set(`seed-fact-${i}`,
    { id: `seed-fact-${i}`, question_norm: f.norm, key_hash: `seed:${f.norm}`, topic: f.norm, question: f.norm, answer: f.answer, source: "semente", active: true, hits: 0 }));
  BRAIN_SEED_STEPS.forEach((s, i) => memSteps.set(`seed-step-${i}`,
    { id: `seed-step-${i}`, task_norm: s.norm, key_hash: `seed:${s.norm}`, topic: s.norm, task: s.norm, steps: s.steps, source: "semente", active: true, hits: 0 }));
}

function memoryStore() {
  seedMemBrain();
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
    // --- Cérebro (memória; sementes locais pré-carregadas) ---
    async brainLookup(keyHash, norm) {
      for (const f of memFacts.values()) {
        if (f.active !== false && (f.key_hash === keyHash || f.question_norm === norm
          || (f.topic && norm.includes(f.topic)))) {
          f.hits = (f.hits || 0) + 1;
          return { source: "brain_fact", answer: f.answer, id: f.id, topic: f.topic };
        }
      }
      const c = memCache.get(keyHash);
      if (c && c.expires_at > Date.now()) {
        c.hits = (c.hits || 0) + 1;
        return { source: "brain_cache", answer: c.answer, route: c.route };
      }
      return null;
    },
    async brainSave(keyHash, norm, question, answer, route, ttlSeconds) {
      memCache.set(keyHash, { question_norm: norm, question, answer, route,
        hits: 0, expires_at: Date.now() + ttlSeconds * 1000 });
      return true;
    },
    async brainStepLookup(keyHash, norm) {
      for (const s of memSteps.values()) {
        if (s.active !== false && (s.key_hash === keyHash || s.task_norm === norm
          || (s.topic && norm.includes(s.topic)))) {
          s.hits = (s.hits || 0) + 1;
          return { source: "brain_step", steps: s.steps, id: s.id, topic: s.topic };
        }
      }
      return null;
    },
    async brainTeach(fact) { memFacts.set(fact.id, { ...fact, hits: 0, active: true }); return fact; },
    async brainList() { return [...memFacts.values()]; },
    async brainDelete(id) { return memFacts.delete(id); },
    async brainStepTeach(step) { memSteps.set(step.id, { ...step, hits: 0, active: true }); return step; },
    async brainStepList() { return [...memSteps.values()]; },
    async brainStepDelete(id) { return memSteps.delete(id); },
    async brainSearch(norm) {
      const out = [];
      for (const f of memFacts.values()) {
        const score = semanticScore(norm, f.question_norm);
        if (score > 0) out.push({ kind: "fact", question_norm: f.question_norm, answer: f.answer, topic: f.topic, hits: f.hits || 0, score });
      }
      for (const c of memCache.values()) {
        if (c.expires_at <= Date.now()) continue;
        const score = semanticScore(norm, c.question_norm);
        if (score > 0) out.push({ kind: "cache", question_norm: c.question_norm, answer: c.answer, topic: null, hits: c.hits || 0, score });
      }
      return out.sort((a, b) => b.score - a.score || b.hits - a.hits).slice(0, 5);
    },
    async brainFeedback(deviceId, taskNorm, task, outcome, detail, lesson, keyHash, source) {
      memEpisodes.push({ device_id: deviceId, task_norm: taskNorm, task, outcome,
        detail: detail || "", lesson: lesson || "", key_hash: keyHash, source,
        created_at: new Date().toISOString() });
      if (keyHash && outcome === "error") memCache.delete(keyHash);
      if (keyHash && outcome === "success") {
        const c = memCache.get(keyHash);
        if (c) c.expires_at = Math.max(c.expires_at, Date.now() + 7 * 86400 * 1000);
      }
      return true;
    },
    async brainEpisodes(deviceId, limit = 100) {
      return memEpisodes.filter((e) => e.device_id === deviceId).slice(-limit);
    },
    async brainPrefsGet(deviceId) {
      const out = {};
      for (const [k, v] of memPrefs) if (k.startsWith(deviceId + ":") || k.startsWith("global:")) out[k.split(":")[1]] = v;
      return out;
    },
    async brainPrefsSet(deviceId, key, value) { memPrefs.set(`${deviceId}:${key}`, value); return true; },
    async brainSummarySave(deviceId, periodDays, summary) {
      const now = Date.now();
      memSummaries.unshift({ device_id: deviceId, period_days: periodDays, summary,
        created_at: new Date(now).toISOString(),
        expires_at: new Date(now + 7 * 86400 * 1000).toISOString() });
      return true;
    },
    async brainSummaryGet(deviceId) {
      return memSummaries.find((s) => s.device_id === deviceId) || null;
    },
    async brainCleanup() {
      let cache = 0, episodes = 0;
      for (const [k, c] of memCache) if (c.expires_at <= Date.now()) { memCache.delete(k); cache++; }
      return { cache_removed: cache, episodes_removed: episodes, summaries_removed: 0 };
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
    // --- Cérebro (Postgres via RPC/REST, service role) ---
    brainLookup: (keyHash, norm) => rpc("bilu_brain_lookup", { p_key_hash: keyHash, p_question_norm: norm }),
    brainSave: (keyHash, norm, question, answer, route, ttlSeconds) =>
      rpc("bilu_brain_save", { p_key_hash: keyHash, p_question_norm: norm, p_question: question, p_answer: answer, p_route: route, p_ttl_seconds: ttlSeconds }),
    brainStepLookup: (keyHash, norm) => rpc("bilu_brain_step_lookup", { p_key_hash: keyHash, p_task_norm: norm }),
    brainTeach: async (fact) => one(await rest("bilu_brain_facts", { method: "POST", body: JSON.stringify(fact) })),
    brainList: () => rest("bilu_brain_facts?select=id,question,question_norm,topic,answer,source,active,hits,created_at&order=created_at.desc&limit=200"),
    brainDelete: (id) => rpc("bilu_brain_delete", { p_id: id }),
    brainStepTeach: async (step) => one(await rest("bilu_brain_steps", { method: "POST", body: JSON.stringify(step) })),
    brainStepList: () => rest("bilu_brain_steps?select=id,task,task_norm,topic,steps,source,active,hits,created_at&order=created_at.desc&limit=200"),
    brainStepDelete: (id) => rpc("bilu_brain_step_delete", { p_id: id }),
    brainSearch: async (norm) => {
      const tokens = brainTokens(norm);
      if (!tokens.length) return [];
      const rows = await rpc("bilu_brain_search", { p_tokens: tokens, p_limit: 5 });
      return (Array.isArray(rows) ? rows : []).map((r) => ({
        kind: r.kind, question_norm: r.question_norm, answer: r.answer,
        topic: r.topic, hits: r.hits, score: semanticScore(norm, r.question_norm) }));
    },
    brainFeedback: (deviceId, taskNorm, task, outcome, detail, lesson, keyHash, source) =>
      rpc("bilu_brain_feedback", { p_device_id: deviceId, p_task_norm: taskNorm, p_task: task, p_outcome: outcome, p_detail: detail || "", p_lesson: lesson || "", p_key_hash: keyHash || null, p_source: source || "app" }),
    brainEpisodes: (deviceId, limit = 100) =>
      rest(`bilu_brain_episodes?device_id=eq.${encodeURIComponent(deviceId)}&select=device_id,task_norm,task,outcome,detail,lesson,key_hash,source,created_at&order=created_at.desc&limit=${limit}`),
    brainPrefsGet: async (deviceId) => {
      const rows = await rest(`bilu_brain_preferences?device_id=in.(${encodeURIComponent(deviceId)},global)&select=pref_key,pref_value`);
      const out = {};
      for (const r of rows || []) out[r.pref_key] = r.pref_value;
      return out;
    },
    brainPrefsSet: async (deviceId, key, value) => {
      await rest("bilu_brain_preferences", { method: "POST",
        headers: { prefer: "resolution=merge-duplicates" },
        body: JSON.stringify({ device_id: deviceId, pref_key: key, pref_value: value }) });
      return true;
    },
    brainSummarySave: async (deviceId, periodDays, summary) =>
      one(await rest("bilu_brain_summaries", { method: "POST",
        body: JSON.stringify({ device_id: deviceId, period_days: periodDays, summary }) })),
    brainSummaryGet: async (deviceId) => one(await rest(
      `bilu_brain_summaries?device_id=eq.${encodeURIComponent(deviceId)}&select=*&order=created_at.desc&limit=1`)),
    brainCleanup: () => rpc("bilu_brain_cleanup", {}),
  };
}

function store(env, fetchFn) {
  if (env.BILU_STORE) return env.BILU_STORE; // injetado nos testes
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) return supabaseStore(env, fetchFn);
  return memoryStore();
}

function dailyLimit(env, plan) {
  // Limite TOTAL só do dono: plano "owner" (100000/dia). Os demais
  // planos continuam com teto rígido — secret liberado não reabre
  // gasto para todo mundo.
  if (plan === "owner") return capped(env.OWNER_DAILY_LIMIT, 100000, 100000);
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
  if (st === 429) return "Calma: o provedor pediu uma pausa. Espera um minutinho e pede de novo.";
  if (st === 529) return "O provedor de IA está sobrecarregado agora (529). Tenta de novo em instantes.";
  if (st === 400 || st === 404)
    return "O provedor recusou o pedido do servidor (" + st + ", modelo ou formato).";
  return "O provedor de IA falhou agora. Tenta de novo em instantes.";
}

async function callGemini(env, fetchFn, system, user, maxTokens, imageB64, jsonMode = false) {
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
      // Modo ação/JSON: força JSON na API e baixa a temperatura —
      // prosa aqui quebra o app ("resposta sem ação JSON").
      generationConfig: jsonMode
        ? { maxOutputTokens: maxTokens, temperature: 0.2, responseMimeType: "application/json" }
        : { maxOutputTokens: maxTokens, temperature: 0.7 },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errObj = (data && data.error) || {};
    const type = [errObj.status, errObj.message].filter(Boolean).join(" ");
    throw providerError(res.status, String(type).slice(0, 200));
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


// --- Corte do pedido grande demais (erro input_too_large) ---
// O app manda o histórico da conversa junto com a pergunta. Conversa
// longa estourava o limite de entrada e o servidor devolvia 413 cru.
// Agora o servidor corta ANTES de chamar a IA: mantém as mensagens
// mais recentes (o fim do texto, onde está a pergunta atual) e avisa
// no próprio texto que o começo foi cortado. Texto longo nunca mais
// devolve 413 — só imagem grande demais ainda é recusada.
const TRIM_NOTE = "[Conversa anterior resumida: só as mensagens mais recentes foram enviadas.]";
// Modo ação/JSON: o app pede "Responda SOMENTE com JSON" (agente de tela
// e organizador de arquivos). Nesse modo prosa quebra o app, então o
// servidor trata diferente: sem regra de frases curtas, JSON forçado na
// API, cérebro só devolve passo (JSON) e resposta fora do formato ganha
// 1 nova tentativa com lembrete antes de voltar ao app.
// Regras de verdade (print do Zé 2026-12-12): o Bilu inventou
// novidades da atualização, respondeu vago sobre a chave API e pediu
// acesso à tela pra "melhoria através do muse". Estas regras vão no
// FIM do system (sobrevivem ao corte do fitChatInput) nos dois modos.
export const REGRAS_VERDADE_BILU =
  "\n[Regras de verdade do Bilu: nunca invente o que mudou em atualização, função ou configuração; se não souber, diga que não sabe, curto, e ofereça o caminho real no app; nunca peça acesso à tela pra isso. Conversa (3.9.23): use o histórico recente, retome o assunto sem pedir pra repetir; responda direto o que foi pedido, sem enrolação genérica, sem repetir frase pronta, sem desviar; entenda erro de digitação e pedido incompleto pelo contexto; confirme só destrutivo/irreversível; nunca invente conteúdo de pasta (erro das 'miniaturas'), nunca diga que fez sem ter feito, nunca prometa e pare; se não sabe, diga e ofereça o caminho real no app; tom curto, sem intimidade indevida e sem 'chefe' em toda frase.]";

export function wantsJsonAction(system) {
  return /somente com json/i.test(String(system || ""));
}
// Aceita os dois formatos que o app entende: {"acao":{...}} do agente
// de tela e {"resumo":...,"acoes":[...]} do organizador/cérebro.
export function parseActionReply(reply) {
  const s = String(reply || "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return false;
  try {
    const j = JSON.parse(s.slice(a, b + 1));
    if (!j || typeof j !== "object") return false;
    if (j.acao && typeof j.acao === "object" && typeof j.acao.tipo === "string") return true;
    if (Array.isArray(j.acoes)) return true;
    return false;
  } catch (_) { return false; }
}
export function fitChatInput(system, user, budget) {
  let sys = String(system || "");
  let usr = String(user || "");
  // System é instrução. O do agente tem ~6,5 mil caracteres e a ordem
  // de formato JSON fica no FIM: cortar só o fim (teto antigo de 4000)
  // apagava o JSON e o modelo respondia prosa ("resposta sem ação
  // JSON", print do Zé 2026-12-11 22:49). Teto maior e, se ainda
  // passar, preserva começo E fim, cortando o meio.
  const SYS_MAX = 7000;
  let trimmed = false;
  if (sys.length > SYS_MAX) {
    const note = "\n[...instruções do meio cortadas para caber...]\n";
    const head = 2000;
    sys = sys.slice(0, head) + note + sys.slice(-(SYS_MAX - head - note.length));
    trimmed = true;
  }
  const room = Math.max(500, budget - sys.length - TRIM_NOTE.length - 1);
  if (usr.length > room) {
    // Mantém o fim (pergunta atual) e corta o começo (histórico antigo).
    const lines = usr.split("\n");
    let kept = "";
    for (let i = lines.length - 1; i >= 0; i--) {
      const cand = lines[i] + (kept ? "\n" + kept : "");
      if (cand.length > room) break;
      kept = cand;
    }
    if (!kept) kept = usr.slice(-room);
    usr = TRIM_NOTE + "\n" + kept;
    trimmed = true;
  }
  return { system: sys, user: usr, trimmed };
}

// --- Roteamento: Gemini (fácil/barato) -> IA forte (difícil, com teto) ---
const normText = (v) => String(v || "").normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Classificador barato por regras (sem chamada de IA): pontua dificuldade.
export function classifyTask(system, user, hasImage) {
  const text = normText(`${system}\n${user}`);
  const reasons = [];
  let score = 0;
  const add = (points, reason, re) => { if (re.test(text)) { score += points; reasons.push(reason); } };
  add(4, "pedido_explicito_forte", /\b(pensa bem|pense bem|modo forte|ia forte|analise profunda|analisa a fundo|com muito cuidado)\b/);
  add(3, "codigo_ou_debug", /\b(codigo|programa|debug|depura|stack trace|exception|erro no sistema|bug|refatora|arquitetura|banco de dados|migracao|api|deploy|servidor|seguranca|ciberseguranca|vulnerabilidade)\b/);
  add(3, "decisao_complexa", /\b(estrategia|planejamento|plano de negocio|contrato|juridico|processo judicial|investimento|financiamento|imposto|contabilidade|diagnostico medico|laudo)\b/);
  add(2, "analise_longa", /\b(analisa|analise|compara|compare|avalia|avalie|revisa|revise|resume o documento|le o documento|explica o documento)\b/);
  add(2, "varias_etapas", /\b(passo a passo|etapas|fila de tarefas|varias tarefas|ao mesmo tempo|prioriza|priorizar|organiza tudo|resolve tudo)\b/);
  add(2, "causa_raiz", /\b(causa raiz|por que esta falhando|nao funciona|travou|quebrou|corrigir o erro|consertar)\b/);
  const len = String(user || "").length + String(system || "").length;
  if (len > 6000) { score += 3; reasons.push("contexto_muito_longo"); }
  else if (len > 2500) { score += 2; reasons.push("contexto_longo"); }
  else if (len > 1200) { score += 1; reasons.push("contexto_medio"); }
  if (hasImage && score >= 2) { score += 1; reasons.push("imagem_complexa"); }
  const questions = (String(user || "").match(/\?/g) || []).length;
  if (questions >= 3) { score += 1; reasons.push("varias_perguntas"); }
  return { hard: score >= 4, score, reasons };
}

function strongConfig(env) {
  const requested = String(env.STRONG_PROVIDER || "openai-compatible").trim().toLowerCase();
  const provider = requested === "anthropic" ? "anthropic" : "openai-compatible";
  const model = String(env.STRONG_MODEL || "").trim();
  const base = provider === "anthropic"
    ? "https://api.anthropic.com"
    : String(env.STRONG_BASE_URL || "").trim().replace(/\/$/, "");
  // Interruptor mestre: chave salva sozinha NÃO liga a Anthropic.
  // Sem ANTHROPIC_ENABLED=1, nenhuma chamada paga sai (2026-12-15).
  const anthropicEnabled = provider !== "anthropic" || env.ANTHROPIC_ENABLED === "1";
  const configured = Boolean(anthropicEnabled && env.STRONG_API_KEY && model
    && /^[A-Za-z0-9._/-]{3,100}$/.test(model)
    && /^https:\/\/[^\s]+$/.test(base));
  return { provider, model, base, configured, anthropicEnabled };
}
export function strongSafeguards(env) {
  return {
    daily_limit: capped(env.STRONG_DAILY_LIMIT, 3, 10),
    global_daily_limit: capped(env.STRONG_GLOBAL_DAILY_LIMIT, 5, 15),
    global_monthly_limit: capped(env.STRONG_GLOBAL_MONTHLY_LIMIT, 100, 150),
    max_tokens: capped(env.STRONG_MAX_TOKENS, 800, 1200),
    max_input_chars: capped(env.STRONG_MAX_INPUT_CHARS, 6000, 8000),
    max_image_b64_chars: capped(env.STRONG_MAX_IMAGE_B64_CHARS, 1200000, 1600000),
  };
}

function replyUncertain(reply) {
  const t = normText(reply);
  if (/"(incerto|uncertain)"\s*:\s*true/.test(t)) return true;
  const conf = t.match(/"(confianca|confidence)"\s*:\s*(0?\.\d+|1(?:\.0+)?)/);
  if (conf && Number(conf[2]) < 0.55) return true;
  return /\b(nao tenho certeza|nao sei responder|nao consigo determinar|informacao insuficiente|preciso de mais informacoes para responder|nao e possivel saber)\b/.test(t);
}

async function callStrong(env, fetchFn, system, user, maxTokens, imageB64) {
  const cfg = strongConfig(env);
  if (!cfg.configured) {
    const err = new Error("strong_not_configured"); err.code = 503; throw err;
  }
  if (env.MOCK_AI === "1") {
    return JSON.stringify({ resumo: "Resposta de teste da IA forte (mock, sem provedor).", acoes: [] });
  }
  const guards = strongSafeguards(env);
  const cappedTokens = Math.min(maxTokens, guards.max_tokens);
  // Entrada cortada ANTES da chamada paga: histórico/instrução gigante
  // foi um dos motivos da queima anterior. Imagem grande nem sai.
  const fitted = fitChatInput(system, user, guards.max_input_chars);
  // Anthropic NUNCA recebe imagem: tela/flip em jogo foi o provável
  // ralo de tokens. Bilu agora é atendimento + tarefas, sem usar a tela.
  const safeImage = cfg.provider === "anthropic" ? null
    : (imageB64 && imageB64.length <= guards.max_image_b64_chars ? imageB64 : null);
  if (cfg.provider === "anthropic") {
    const content = [];
    if (safeImage) content.push({ type: "image", source: {
      type: "base64", media_type: "image/jpeg", data: safeImage } });
    content.push({ type: "text", text: fitted.user });
    // Sem retry: uma tentativa só. Repetir chamada paga em erro/loop
    // foi exatamente o risco que estas travas existem para impedir.
    const res = await fetchFn(`${cfg.base}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json",
        "x-api-key": env.STRONG_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: cfg.model, max_tokens: cappedTokens,
        ...(fitted.system ? { system: fitted.system } : {}),
        messages: [{ role: "user", content }] }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw providerError(res.status,
      String((data.error && (data.error.type || data.error.message)) || "").slice(0, 80));
    const text = (Array.isArray(data.content) ? data.content : [])
      .map((b) => (b && b.type === "text" ? b.text : "")).join("");
    if (!text) throw providerError(502, "empty_response");
    return text;
  }
  const content = [];
  if (safeImage) content.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${safeImage}` } });
  content.push({ type: "text", text: fitted.user });
  const res = await fetchFn(`${cfg.base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.STRONG_API_KEY}` },
    body: JSON.stringify({ model: cfg.model, max_tokens: cappedTokens,
      messages: [...(fitted.system ? [{ role: "system", content: fitted.system }] : []),
        { role: "user", content }] }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw providerError(res.status,
    String((data.error && (data.error.type || data.error.code || data.error.message)) || "").slice(0, 80));
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  const text = typeof (msg && msg.content) === "string" ? msg.content
    : (Array.isArray(msg && msg.content) ? msg.content.map((b) => b.text || "").join("") : "");
  if (!text) throw providerError(502, "empty_response");
  return text;
}

// --- Cérebro em cache: memória semântica/episódica, procedimentos,
// preferências, aprendizado por sucesso/erro, busca semântica local ---
const BRAIN_STOPWORDS = new Set(("o a os as um uma de do da dos das em no na nos nas por para com sem que se e ou como quando onde qual quais voce tu ele ela isso isto esse essa aquele aquela por favor bilu oi ola hey").split(" "));
export function normalizeBrainQuestion(v) {
  return String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^(bilu|oi bilu|ola bilu|por favor)\s+/, "").replace(/\s+(por favor)$/, "");
}
export function brainTokens(norm) {
  return norm.split(" ").filter((t) => t.length > 2 && !BRAIN_STOPWORDS.has(t));
}
// Sobreposição de tokens (Jaccard simples): 0..1. Sem vetor externo/API.
export function semanticScore(queryNorm, candNorm) {
  const q = new Set(brainTokens(queryNorm));
  const c = new Set(brainTokens(candNorm));
  if (!q.size || !c.size) return 0;
  let shared = 0;
  for (const t of q) if (c.has(t)) shared++;
  return shared / new Set([...q, ...c]).size;
}
const SENSITIVE_RE = /(senha|password|cpf|cnpj|pix|chave\s*(de\s*)?(api|pix)|token|bearer|cartao|cartão|numero\s*do\s*cartao|endereco|endereço|cep\s*\d|rg\s*\d|\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\(\d{2}\)\s*\d{4,5}-?\d{4})/i;
const hasSensitive = (s) => SENSITIVE_RE.test(String(s || ""));
// Só aprende resposta curta, certa e sem dado sensível/pessoal.
export function isCacheable(user, reply, hasImage) {
  if (hasImage || !user || !reply) return false;
  const u = String(user).trim(), r = String(reply).trim();
  if (u.length < 8 || u.length > 500 || r.length < 20 || r.length > 2000) return false;
  if (hasSensitive(u) || hasSensitive(r) || replyUncertain(r)) return false;
  return true;
}
const STEP_TYPES = new Set(["open_app", "open_settings", "tap", "swipe", "back", "wait", "open_url"]);
const STEP_URL_HOSTS = ["github.com", "google.com", "youtube.com", "instagram.com", "facebook.com", "joserobertoleitejunior-a11y.github.io"];
export function validateSteps(steps) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 12) return "steps deve ser lista de 1 a 12 passos.";
  for (const s of steps) {
    if (!s || typeof s !== "object" || !STEP_TYPES.has(s.type)) return `tipo de passo proibido: ${s && s.type}.`;
    for (const k of ["target", "label"]) {
      if (s[k] !== undefined && (typeof s[k] !== "string" || s[k].length > 120)) return `campo ${k} inválido.`;
    }
    if (hasSensitive(JSON.stringify(s))) return "passo com dado sensível (senha/CPF/Pix/chave) proibido.";
    if (s.type === "open_url") {
      let u; try { u = new URL(String(s.url || "")); } catch { return "open_url precisa de URL https válida."; }
      if (u.protocol !== "https:" || u.username || u.password) return "open_url só https, sem credencial na URL.";
      if (!STEP_URL_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith("." + h))) return `domínio não permitido em open_url: ${u.hostname}.`;
    }
    if (s.type === "wait" && s.ms !== undefined && (typeof s.ms !== "number" || s.ms < 0 || s.ms > 10000)) return "wait: ms entre 0 e 10000.";
  }
  return null;
}
const brainEnabled = (env) => env.BRAIN_CACHE_ENABLED !== "0";
const brainTtlSeconds = (env) => capped(env.BRAIN_CACHE_TTL_DAYS, 30, 90) * 86400;
const brainMinScore = (env) => Math.min(Math.max(Number(env.BRAIN_SEMANTIC_MIN_SCORE) || 1, 1), 3);
// Cache local em memória (isolado da função; some no restart, o Supabase fica).
const localBrain = new Map(); // keyHash -> {answer, source, route, exp}
const localSteps = new Map(); // keyHash -> {steps, exp}
function localGet(map, key) {
  const e = map.get(key);
  if (!e || e.exp <= Date.now()) { map.delete(key); return null; }
  return e;
}
function localPut(map, key, val, ttlMs) {
  if (map.size > 200) map.delete(map.keys().next().value);
  map.set(key, { ...val, exp: Date.now() + ttlMs });
}
// Sementes locais (espelho do SQL; valem quando o Supabase ainda não tem as tabelas).
const BRAIN_SEED_FACTS = [
  { norm: "quem e voce", answer: "Eu sou o Bilu, seu assistente pessoal. Posso ajudar com lembretes, arquivos, documentos e tarefas no celular." },
  { norm: "o que e vibe coding process", answer: "A Vibe Coding Process cria sites e aplicativos com inteligência artificial para o comércio local de Itapetininga-SP e região." },
  { norm: "codigo de convite do muse", answer: "O código de convite do Muse é 6D7L1S." },
  { norm: "onde baixo o bilu", answer: "O download do Bilu fica na área do dono, na página de links. Ele não é público." },
  { norm: "quem e o ze", answer: "O Zé é o José Roberto, dono da Vibe Coding Process, em Itapetininga-SP." },
];
const BRAIN_SEED_STEPS = [
  { norm: "ativar o wifi", steps: [{ type: "open_settings", target: "wifi", label: "Wi-Fi" }, { type: "tap", label: "Wi-Fi" }, { type: "tap", label: "Ligar" }] },
  { norm: "abrir configuracoes", steps: [{ type: "open_settings", label: "Configurações" }] },
  { norm: "abrir o instagram", steps: [{ type: "open_app", target: "instagram", label: "Instagram" }] },
];
// Resumo episódico local (regras, sem IA): acertos/erros por tema + lições.
export function summarizeEpisodes(episodes, periodDays = 7) {
  const byTask = new Map();
  const lessons = [];
  let success = 0, error = 0;
  for (const ep of episodes || []) {
    const t = byTask.get(ep.task_norm) || { task: ep.task_norm, success: 0, error: 0 };
    if (ep.outcome === "success") { t.success++; success++; } else { t.error++; error++; }
    byTask.set(ep.task_norm, t);
    if (ep.outcome === "error" && ep.lesson) lessons.push(ep.lesson);
  }
  const topErrors = [...byTask.values()].filter((t) => t.error > 0)
    .sort((a, b) => b.error - a.error).slice(0, 5);
  return { period_days: periodDays, total: success + error, success, error,
    top_errors: topErrors, lessons: [...new Set(lessons)].slice(0, 10),
    generated_at: new Date().toISOString() };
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
      routing: {
        easy: "gemini",
        strong_configured: strongConfig(env).configured,
        strong_provider: strongConfig(env).configured ? strongConfig(env).provider : null,
        strong_model: strongConfig(env).configured ? strongConfig(env).model : null,
        strong_daily_limit: strongSafeguards(env).daily_limit,
        strong_global_daily_limit: strongSafeguards(env).global_daily_limit,
        strong_global_monthly_limit: strongSafeguards(env).global_monthly_limit,
        strong_max_tokens: strongSafeguards(env).max_tokens,
        strong_max_input_chars: strongSafeguards(env).max_input_chars,
        anthropic_enabled: env.ANTHROPIC_ENABLED === "1",
      },
      brain: {
        enabled: brainEnabled(env),
        cache_ttl_days: capped(env.BRAIN_CACHE_TTL_DAYS, 30, 90),
        episode_ttl_days: capped(env.BRAIN_EPISODE_TTL_DAYS, 90, 180),
        semantic_min_score: brainMinScore(env),
        layers: ["step", "fact", "cache", "semantic", "gemini", "strong"],
      },
      limits: {
        free_daily_limit: dailyLimit(env, "free"),
        paid_daily_limit: dailyLimit(env, "paid"),
        lifetime_daily_limit: dailyLimit(env, "lifetime"),
        owner_daily_limit: dailyLimit(env, "owner"),
      },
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

    if (path.startsWith("/v1/admin/")) {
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
      if (request.method === "POST" && path === "/v1/admin/owner/device") {
        const body = await request.json().catch(() => ({}));
        const deviceId = String(body.device_id || "");
        if (!DEVICE_RE.test(deviceId)) {
          return json(400, { error: "bad_device_id", message: "device_id inválido." });
        }
        await db.setPlan(deviceId, "owner");
        return json(200, { ok: true, device_id: deviceId, plan: "owner",
          daily_limit: dailyLimit(env, "owner") });
      }
      if (request.method === "POST" && path === "/v1/admin/owner/device/revoke") {
        const body = await request.json().catch(() => ({}));
        const deviceId = String(body.device_id || "");
        if (!DEVICE_RE.test(deviceId)) {
          return json(400, { error: "bad_device_id", message: "device_id inválido." });
        }
        await db.setPlan(deviceId, "free");
        return json(200, { ok: true, device_id: deviceId, plan: "free",
          daily_limit: dailyLimit(env, "free") });
      }
      // --- Cérebro do dono: ensinar fato/passo, listar, apagar, limpar ---
      if (path.startsWith("/v1/admin/brain")) {
        if (request.method === "GET" && path === "/v1/admin/brain") {
          return json(200, { facts: await db.brainList() });
        }
        if (request.method === "GET" && path === "/v1/admin/brain/steps") {
          return json(200, { steps: await db.brainStepList() });
        }
        if (request.method === "POST" && path === "/v1/admin/brain/cleanup") {
          return json(200, { cleaned: await db.brainCleanup() });
        }
        if (request.method === "POST" && path === "/v1/admin/brain/teach") {
          const body = await request.json().catch(() => ({}));
          const question = String(body.question || "").trim();
          const answer = String(body.answer || "").trim();
          const topic = String(body.topic || "").trim().slice(0, 80) || null;
          if (question.length < 3 || question.length > 500 || answer.length < 1 || answer.length > 4000)
            return json(400, { error: "bad_fact", message: "Pergunta 3-500 e resposta 1-4000 caracteres." });
          if (hasSensitive(question) || hasSensitive(answer))
            return json(400, { error: "sensitive_fact", message: "Fato com dado sensível (senha/CPF/Pix/chave) proibido." });
          const norm = normalizeBrainQuestion(question);
          const fact = await db.brainTeach({ id: crypto.randomUUID(), question_norm: norm,
            key_hash: await sha256Hex(norm), topic: topic ? normalizeBrainQuestion(topic) : null,
            question, answer, source: "dono" });
          return json(200, { fact });
        }
        if (request.method === "POST" && path === "/v1/admin/brain/delete") {
          const body = await request.json().catch(() => ({}));
          return json(200, { deleted: await db.brainDelete(String(body.id || "")) });
        }
        if (request.method === "POST" && path === "/v1/admin/brain/steps/teach") {
          const body = await request.json().catch(() => ({}));
          const task = String(body.task || "").trim();
          const err = validateSteps(body.steps);
          if (task.length < 3 || task.length > 500 || err)
            return json(400, { error: "bad_step", message: err || "Tarefa 3-500 caracteres." });
          if (hasSensitive(task))
            return json(400, { error: "sensitive_step", message: "Passo com dado sensível proibido." });
          const norm = normalizeBrainQuestion(task);
          const step = await db.brainStepTeach({ id: crypto.randomUUID(), task_norm: norm,
            key_hash: await sha256Hex(norm),
            topic: body.topic ? normalizeBrainQuestion(String(body.topic)) : null,
            task, steps: body.steps, source: "dono" });
          return json(200, { step });
        }
        if (request.method === "POST" && path === "/v1/admin/brain/steps/delete") {
          const body = await request.json().catch(() => ({}));
          return json(200, { deleted: await db.brainStepDelete(String(body.id || "")) });
        }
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

    // Ativação do limite total pelo próprio aparelho: sessão do aparelho
    // + código do dono no header x-owner-code (nunca no corpo/URL).
    // Sem o código, 401. Só o dono ativa o próprio aparelho.
    if (request.method === "POST" && path === "/v1/owner/activate") {
      const owner = String(env.OWNER_ADMIN_TOKEN || "");
      const given = String(request.headers.get("x-owner-code") || "");
      if (owner.length < 16) {
        return json(503, { error: "owner_not_configured",
          message: "Falta o secret OWNER_ADMIN_TOKEN no Supabase." });
      }
      if (!safeEqual(await sha256Hex(given), await sha256Hex(owner))) {
        return json(401, { error: "unauthorized", message: "Código do dono inválido." });
      }
      await db.setPlan(deviceId, "owner");
      return json(200, { ok: true, device_id: deviceId, plan: "owner",
        daily_limit: dailyLimit(env, "owner") });
    }

    if (request.method === "GET" && path === "/v1/me") {
      const used = await db.peek(quotaKey);
      return json(200, {
        device_id: deviceId, plan, daily_limit: limit,
        used_today: used, remaining_today: Math.max(0, limit - used),
      });
    }

    // --- Cérebro do aparelho: preferências, feedback e resumo ---
    if (path === "/v1/brain/preferences" && request.method === "GET") {
      return json(200, { preferences: await db.brainPrefsGet(deviceId) });
    }
    if (path === "/v1/brain/preferences" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const key = String(body.key || "").trim();
      const value = String(body.value || "").trim();
      if (!/^[a-z0-9_]{2,40}$/.test(key) || value.length < 1 || value.length > 200)
        return json(400, { error: "bad_preference", message: "Chave a-z0-9_ (2-40) e valor 1-200 caracteres." });
      if (hasSensitive(value))
        return json(400, { error: "sensitive_preference", message: "Preferência com dado sensível proibida." });
      await db.brainPrefsSet(deviceId, key, value);
      return json(200, { ok: true, key, value });
    }
    if (path === "/v1/brain/feedback" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const outcome = String(body.outcome || "");
      const task = String(body.task || "").trim();
      if (!["success", "error"].includes(outcome) || task.length < 3 || task.length > 500)
        return json(400, { error: "bad_feedback", message: "outcome success|error e task 3-500 caracteres." });
      if (hasSensitive(task) || hasSensitive(body.detail) || hasSensitive(body.lesson))
        return json(400, { error: "sensitive_feedback", message: "Feedback com dado sensível proibido." });
      const norm = normalizeBrainQuestion(task);
      const keyHash = body.key_hash && /^[0-9a-f]{64}$/.test(String(body.key_hash)) ? String(body.key_hash) : null;
      await db.brainFeedback(deviceId, norm, task, outcome,
        String(body.detail || "").slice(0, 1000), String(body.lesson || "").slice(0, 500),
        keyHash, String(body.source || "app").slice(0, 20));
      // Erro também limpa o cache local em memória, senão o erro repetiria.
      if (keyHash && outcome === "error") { localBrain.delete(keyHash); localSteps.delete(keyHash); }
      return json(200, { ok: true, outcome, learned: true });
    }
    if (path === "/v1/brain/summary" && request.method === "GET") {
      const periodDays = Math.min(Math.max(Number(new URL(request.url).searchParams.get("days")) || 7, 1), 90);
      const cached = await db.brainSummaryGet(deviceId);
      if (cached && new Date(cached.expires_at || cached.created_at).getTime() > Date.now()
          && cached.summary && cached.summary.period_days === periodDays)
        return json(200, { summary: cached.summary, cached: true });
      const summary = summarizeEpisodes(await db.brainEpisodes(deviceId, 200), periodDays);
      await db.brainSummarySave(deviceId, periodDays, summary).catch(() => {});
      return json(200, { summary, cached: false });
    }

    if (request.method === "POST" && path === "/v1/chat") {
      const body = await request.json().catch(() => ({}));
      let system = String(body.system || "");
      const jsonMode = wantsJsonAction(system);
      if (jsonMode) {
        // Modo ação: nada de regra de frases curtas (ela induz prosa e
        // quebra o JSON). Regras de verdade entram antes e o formato
        // continua sendo a última ordem do system.
        system += REGRAS_VERDADE_BILU;
        system += "\n[Formato obrigatório: responda SOMENTE com o JSON pedido, sem texto fora dele. A fala/resumo dentro do JSON é curta.]";
      } else {
        // 3.9.5: frases curtas sempre — o Bilu só fala 1-2 frases curtas.
        system += "\n[Regra fixa do Bilu: responda sempre com no máximo 2 frases curtas, em português simples e direto. Nada de texto longo. Detalhe só se a pessoa pedir 'me explica mais'.]";
        system += REGRAS_VERDADE_BILU;
      }
      const user = String(body.user || "");
      const imageB64 = typeof body.image_jpeg_base64 === "string" ? body.image_jpeg_base64 : "";
      if (!user.trim()) return json(400, { error: "empty_user", message: "Pedido vazio." });
      const budget = capped(env.MAX_INPUT_CHARS, 12000, 20000);
      if (imageB64.length > capped(env.MAX_IMAGE_B64_CHARS, 2500000, 4000000)) {
        return json(413, { error: "input_too_large", message: "A imagem ficou grande demais. Manda uma foto menor." });
      }
      // Pedido grande (histórico longo): corta o começo e mantém a
      // pergunta atual, em vez de devolver erro. O app também corta
      // antes de enviar (3.9.6); aqui é a segunda camada de proteção.
      const fitted = fitChatInput(system, user, budget);
      system = fitted.system;
      let userForProvider = fitted.user;
      const inputTrimmed = fitted.trimmed;
      const minute = Math.floor(Date.now() / 60000);
      if (await db.bump(`burst:${deviceId}:${minute}`, 120) > (plan === "owner" ? 30 : capped(env.BURST_PER_MINUTE, 5, 10))) {
        return json(429, { error: "rate_limit", message: "Calma, amigo: muitos pedidos seguidos. Espera um minutinho." });
      }
      // Pausa após 429 do provedor (anti-loop): se o Gemini pediu pausa
      // há menos de 60 s, nem chama o provedor — volta 429 na hora.
      if (await db.peek(`cooldown429:${deviceId}`) > 0) {
        return json(429, { error: "rate_limit", message: "Calma: o provedor pediu uma pausa. Espera um minutinho e pede de novo.", retry_after_seconds: 60 });
      }
      // --- Cérebro ANTES da API: passo -> fato -> cache -> semântica ---
      // Acerto aqui NÃO queima quota diária nem chave do provedor.
      // Decisão do Zé 2026-12-11: só Gemini pensando — cérebro em cache
      // não responde mais no lugar da IA (atendimento e organização
      // vão direto pro Gemini). Preferências continuam entrando abaixo.
      const brainOn = false;
      const brainNorm = normalizeBrainQuestion(user);
      const brainKey = await sha256Hex(brainNorm);
      const brainRemaining = async () => Math.max(0, limit - await db.peek(quotaKey));
      const brainReply = async (hit, routeReason) => {
        const remaining = await brainRemaining();
        return json(200, { reply: hit.answer, plan, remaining_today: remaining,
          route: "brain", route_reason: routeReason, escalated: false,
          source: hit.source, actions: hit.steps || undefined,
          brain_key: brainKey, strong_remaining_today: null });
      };
      if (brainOn && brainNorm.length >= 3) {
        try {
          const stepLocal = localGet(localSteps, brainKey);
          if (stepLocal) {
            return brainReply({ answer: JSON.stringify({ resumo: "Já sei esse passo — executando sem gastar a IA.", acoes: stepLocal.steps }), source: "brain_step", steps: stepLocal.steps }, "brain_step_local");
          }
          const step = await db.brainStepLookup(brainKey, brainNorm);
          if (step && Array.isArray(step.steps) && !validateSteps(step.steps)) {
            localPut(localSteps, brainKey, { steps: step.steps }, 3600 * 1000);
            return brainReply({ answer: JSON.stringify({ resumo: "Já sei esse passo — executando sem gastar a IA.", acoes: step.steps }), source: "brain_step", steps: step.steps }, "brain_step_hit");
          }
          // Modo ação/JSON: cérebro só pode devolver passo (JSON acima).
          // Fato/cache/semântica são prosa e quebrariam o app.
          const cachedLocal = jsonMode ? null : localGet(localBrain, brainKey);
          if (cachedLocal) return brainReply({ answer: cachedLocal.answer, source: cachedLocal.source }, "brain_cache_local");
          const hit = jsonMode ? null : await db.brainLookup(brainKey, brainNorm);
          if (hit) {
            localPut(localBrain, brainKey, { answer: hit.answer, source: hit.source, route: hit.route || "gemini" }, 3600 * 1000);
            return brainReply(hit, hit.source === "brain_fact" ? "brain_fact_hit" : "brain_cache_hit");
          }
          // Busca semântica local (tokens em comum, sem API).
          const cands = jsonMode ? [] : await db.brainSearch(brainNorm);
          const best = (cands || []).filter((c) => c.score >= 0.2).sort((a, b) => b.score - a.score)[0];
          if (best && best.score >= 0.2 && !hasSensitive(best.answer)) {
            return brainReply({ answer: best.answer, source: "brain_semantic" }, `brain_semantic:${best.kind}:${best.score.toFixed(2)}`);
          }
        } catch (_) { /* cérebro falhou: segue p/ API, sem quebrar o chat */ }
      }
      // Preferências da pessoa entram no prompt (sem dado sensível).
      try {
        const prefs = await db.brainPrefsGet(deviceId);
        const prefList = Object.entries(prefs || {}).slice(0, capped(env.BRAIN_MAX_PREFS, 5, 10))
          .filter(([, v]) => !hasSensitive(v)).map(([k, v]) => `${k}: ${v}`);
        if (prefList.length) system = `${system}\n[Preferências da pessoa: ${prefList.join("; ")}]`;
      } catch (_) { /* sem preferências, segue normal */ }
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
      // Roteamento: difícil vai direto p/ forte (se ligada e dentro do teto);
      // fácil vai p/ Gemini e só escala se falhar ou responder incerto.
      const cls = classifyTask(system, user, Boolean(imageB64));
      const strong = strongConfig(env);
      const strongKey = `strong:${deviceId}:${dayKey()}`;
      const strongGlobalKey = `strong:global:${dayKey()}`;
      const strongMonthKey = `strong:global:${dayKey().slice(0, 7)}`;
      const guards = strongSafeguards(env);
      const strongLimit = guards.daily_limit;
      const strongAllowed = async () => strong.configured
        && !(strong.provider === "anthropic" && jsonMode)
        && await db.peek(strongKey) < strongLimit
        && await db.peek(strongGlobalKey) < guards.global_daily_limit
        && await db.peek(strongMonthKey) < guards.global_monthly_limit;
      const runStrong = async (userOverride) => {
        if (!(await strongAllowed())) {
          const err = new Error("strong_limit"); err.code = 429; err.providerStatus = 429; throw err;
        }
        // Reserva ANTES de chamar: erro, timeout, formato errado e loop
        // também consomem a cota. Contar só sucesso deixava repetir de graça
        // no contador enquanto a Anthropic cobrava cada tentativa.
        await db.bump(strongKey, 2 * 86400);
        await db.bump(strongGlobalKey, 2 * 86400);
        await db.bump(strongMonthKey, 40 * 86400);
        return await callStrong(env, fetchFn, system, userOverride || userForProvider,
          guards.max_tokens, imageB64 || null);
      };
      const runGemini = async (userOverride) => {
        // Anti-loop 429 (2026-12-11): limite do provedor NÃO é repetido.
        // Repetir 429 só piora o limite do Gemini. 429 volta na hora,
        // com pausa de 60 s no aparelho. Só erro 5xx tenta 1 vez, com 2 s.
        let attemptUser = userOverride || userForProvider;
        for (let attempt = 0; ; attempt++) {
          try {
            return await callGemini(env, fetchFn, system, attemptUser, maxTokens, imageB64 || null, jsonMode);
          } catch (e) {
            const st = e && e.providerStatus;
            const tooLarge = st === 400
              && /too (large|long)|context|input|token/i.test(String(e.providerType || ""));
            if (tooLarge && attempt < 2) {
              // Provedor ainda achou grande: corta o histórico pela
              // metade e tenta de novo, em vez de devolver erro.
              const halfRoom = Math.max(500, Math.floor((budget - system.length) / 2));
              attemptUser = fitChatInput(system, attemptUser, system.length + halfRoom).user;
              continue;
            }
            if (st === 429) throw e; // nunca repetir limite do provedor
            if (attempt >= 1 || ![500, 502, 503, 529].includes(st)) throw e;
            await new Promise((r) => setTimeout(r, 2000));
          }
        }
      };
      let reply, route = "gemini", routeReason = cls.reasons.join(",") || "tarefa_facil";
      let escalated = false;
      try {
        if (cls.hard && await strongAllowed()) {
          reply = await runStrong();
          route = "strong"; routeReason = "tarefa_dificil:" + routeReason;
        } else {
          try {
            reply = await runGemini();
          } catch (gemErr) {
            // Gemini falhou: escala p/ forte se ligada e dentro do teto.
            if (!(await strongAllowed())) throw gemErr;
            reply = await runStrong();
            route = "strong"; escalated = true;
            routeReason = "gemini_falhou:" + (gemErr.providerStatus || gemErr.message || "erro");
          }
          if (route === "gemini" && strong.provider !== "anthropic"
              && env.STRONG_ESCALATE_ON_UNCERTAIN !== "0"
              && replyUncertain(reply) && await strongAllowed()) {
            try {
              reply = await runStrong();
              route = "strong"; escalated = true; routeReason = "gemini_incerto";
            } catch (_) { /* mantém a resposta do Gemini se a forte falhar */ }
          }
        }
        // Modo ação: prosa aqui vira "resposta sem ação JSON" no app e
        // ele queima 3 chamadas seguidas. Valida no servidor: fora do
        // formato ganha 1 nova tentativa com lembrete (429 nunca é
        // repetido — o erro sobe e vira pausa de 60 s no catch abaixo).
        if (jsonMode && !parseActionReply(reply)) {
          const reminder = userForProvider
            + "\n\n[Lembrete de formato: sua resposta anterior veio fora do formato. Responda SOMENTE com o JSON pedido, sem nenhum texto fora dele.]";
          reply = route === "strong" ? await runStrong(reminder) : await runGemini(reminder);
          routeReason += ":formato_repetido";
          if (!parseActionReply(reply)) {
            // Nunca devolver prosa crua onde o app espera JSON: pede
            // orientação à pessoa e mantém a sessão viva no app.
            reply = JSON.stringify({ pensamento: "formato", fala: "",
              acao: { tipo: "perguntar",
                pergunta: "Não consegui decidir o próximo passo agora. Me diz com outras palavras o que você quer que eu faça?" },
              resumo: "Não consegui decidir o próximo passo agora.", acoes: [] });
            routeReason += ":formato_perguntar";
          }
        }
      } catch (err) {
        if (err.message === "provider_not_configured" || err.message === "strong_not_configured") {
          return json(503, { error: "provider_not_configured", message: "Servidor do Bilu ainda não ativado (falta a chave no servidor)." });
        }
        // Mesmo cortando, o provedor recusou por tamanho: erro curto,
        // em português simples, sem código técnico na mensagem.
        if (err.providerStatus === 400
            && /too (large|long)|context|input|token/i.test(String(err.providerType || ""))) {
          return json(413, {
            error: "input_too_large",
            message: "A conversa ficou longa demais pra eu acompanhar. Começa uma conversa nova que eu continuo.",
            route, route_reason: routeReason,
          });
        }
        // 429 do provedor: marca pausa de 60 s neste aparelho e devolve
        // 429 na hora, sem tentar de novo. Repetir só queima o limite.
        if (err.providerStatus === 429) {
          try { await db.bump(`cooldown429:${deviceId}`, 60); } catch (_) {}
          return json(429, {
            error: "rate_limit",
            message: "Calma: o provedor pediu uma pausa. Espera um minutinho e pede de novo.",
            retry_after_seconds: 60,
            route, route_reason: routeReason,
          });
        }
        return json(err.code || 502, {
          error: "provider_error",
          message: providerMessage(err),
          provider_status: err.providerStatus || null,
          provider_type: err.providerType || "",
          route, route_reason: routeReason,
        });
      }
      // Aprende: resposta boa e sem dado sensível vai p/ o cache local e
      // p/ o Supabase — da próxima vez responde sem gastar a API.
      if (!jsonMode && brainOn && isCacheable(user, reply, Boolean(imageB64))) {
        try {
          localPut(localBrain, brainKey, { answer: reply, source: "brain_cache", route }, brainTtlSeconds(env) * 1000);
          await db.brainSave(brainKey, brainNorm, user.trim(), reply, route, brainTtlSeconds(env));
        } catch (_) { /* aprender falhou: resposta continua válida */ }
      }
      // Só conta quota depois de resposta boa: erro do provedor não queima o dia.
      const usedAfter = await db.bump(quotaKey, 2 * 86400);
      return json(200, { reply, plan, remaining_today: Math.max(0, limit - usedAfter),
        route, route_reason: routeReason, escalated, source: "provider",
        input_trimmed: inputTrimmed,
        brain_key: brainOn ? brainKey : null,
        strong_remaining_today: strong.configured
          ? Math.max(0, strongLimit - await db.peek(strongKey)) : null });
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
     "STRONG_API_KEY", "STRONG_PROVIDER", "STRONG_MODEL", "STRONG_BASE_URL",
     "STRONG_DAILY_LIMIT", "STRONG_GLOBAL_DAILY_LIMIT", "STRONG_GLOBAL_MONTHLY_LIMIT",
     "STRONG_MAX_TOKENS", "STRONG_MAX_INPUT_CHARS", "STRONG_MAX_IMAGE_B64_CHARS",
     "ANTHROPIC_ENABLED",
     "STRONG_ESCALATE_ON_UNCERTAIN", "SUPABASE_SERVICE_ROLE_KEY",
     "BRAIN_CACHE_ENABLED", "BRAIN_CACHE_TTL_DAYS", "BRAIN_EPISODE_TTL_DAYS",
     "BRAIN_SEMANTIC_MIN_SCORE", "BRAIN_MAX_PREFS",
     "OWNER_DAILY_LIMIT"].map((k) => [k, Deno.env.get(k)]));
  Deno.serve((request) => handleRequest(request, env));
}
