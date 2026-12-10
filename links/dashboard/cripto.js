// Dashboard Vibe — criptografia de ponta a ponta, sem servidor e sem segredo no repositório.
// Roda igual no navegador (celular do Zé) e no Node 20+ (quem publica os dados).
//
// Como funciona, em palavras simples:
//  - O celular do Zé cria um par de chaves. A parte PÚBLICA vira um "código" curto (VCPK1.…) que pode ser
//    colado no chat sem risco. A parte PRIVADA nunca sai do celular (fica trancada pela senha do painel).
//  - Quem publica os números cifra o relatório com esse código. O arquivo cifrado fica público no GitHub,
//    mas só abre no celular que tem a chave privada.
//  - Cada relatório usa uma chave de conteúdo nova (AES-256-GCM). Essa chave é embrulhada para cada aparelho
//    com ECDH P-256 + HKDF-SHA-256 (chave efêmera nova por aparelho e por publicação).
const subtle = globalThis.crypto.subtle;
const ENC = new TextEncoder();
const DEC = new TextDecoder();
const CURVA = { name: 'ECDH', namedCurve: 'P-256' };
const INFO = ENC.encode('vcp-dash-v1/wrap');
export const PREFIXO = 'VCPK1.';

export class DashErro extends Error {
  constructor(codigo, mensagem) { super(mensagem); this.codigo = codigo; }
}

const rnd = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
function juntar(...partes) {
  const o = new Uint8Array(partes.reduce((s, a) => s + a.length, 0));
  let p = 0;
  for (const a of partes) { o.set(a, p); p += a.length; }
  return o;
}

export function b64u(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function deb64u(t) {
  t = String(t).replace(/-/g, '+').replace(/_/g, '/');
  while (t.length % 4) t += '=';
  const b = atob(t);
  const o = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) o[i] = b.charCodeAt(i);
  return o;
}

// "Identidade curta" da chave pública: 16 letras/números. Serve só para achar o seu envelope.
export async function kidDe(raw) {
  const h = new Uint8Array(await subtle.digest('SHA-256', raw));
  return Array.from(h.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Lê o código colado no chat (aceita espaços e quebras de linha no meio, que o chat costuma colocar).
export async function lerCodigo(codigo) {
  const limpo = String(codigo || '').replace(/\s+/g, '');
  if (!limpo.startsWith(PREFIXO)) throw new DashErro('codigo_invalido', 'O código precisa começar com ' + PREFIXO);
  let raw;
  try { raw = deb64u(limpo.slice(PREFIXO.length)); } catch (e) { throw new DashErro('codigo_invalido', 'Código com caracteres inválidos.'); }
  if (raw.length !== 65 || raw[0] !== 4) throw new DashErro('codigo_invalido', 'Código de tamanho errado. Copie de novo, inteiro.');
  try { await subtle.importKey('raw', raw, CURVA, false, []); } catch (e) { throw new DashErro('codigo_invalido', 'Código não é uma chave válida.'); }
  return { raw, kid: await kidDe(raw), codigo: PREFIXO + b64u(raw) };
}

// Cria o par de chaves do aparelho. Quem chama deve trancar `pkcs8` com a senha do painel e guardar.
export async function gerarParDeChaves() {
  const par = await subtle.generateKey(CURVA, true, ['deriveBits']);
  const raw = new Uint8Array(await subtle.exportKey('raw', par.publicKey));
  const pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', par.privateKey));
  return { raw, pkcs8, kid: await kidDe(raw), codigo: PREFIXO + b64u(raw) };
}
export function importarPrivada(pkcs8) {
  return subtle.importKey('pkcs8', pkcs8, CURVA, false, ['deriveBits']);
}

async function chaveDeEmbrulho(privada, publicaDoOutroRaw, epkRaw, rpkRaw) {
  const pub = await subtle.importKey('raw', publicaDoOutroRaw, CURVA, false, []);
  const bits = await subtle.deriveBits({ name: 'ECDH', public: pub }, privada, 256);
  const base = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: juntar(epkRaw, rpkRaw), info: INFO },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const aadConteudo = (atualizado) => ENC.encode('vcp-dash|1|' + atualizado);

// Cifra o relatório (qualquer objeto JSON) para uma lista de códigos de aparelhos.
export async function cifrar(dados, codigos, quando = new Date()) {
  if (!Array.isArray(codigos) || codigos.length === 0) {
    throw new DashErro('sem_destinatario', 'Nenhum aparelho cadastrado para receber o dashboard.');
  }
  const cek = rnd(32);
  const iv = rnd(12);
  const atualizado = quando.toISOString().replace(/\.\d+Z$/, 'Z');
  const chave = await subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aadConteudo(atualizado) }, chave, ENC.encode(JSON.stringify(dados))));
  const dest = [];
  const vistos = new Set();
  for (const c of codigos) {
    const { raw: rpk, kid } = await lerCodigo(c);
    if (vistos.has(kid)) continue;
    vistos.add(kid);
    const efemera = await subtle.generateKey(CURVA, false, ['deriveBits']);
    const epk = new Uint8Array(await subtle.exportKey('raw', efemera.publicKey));
    const k = await chaveDeEmbrulho(efemera.privateKey, rpk, epk, rpk);
    const wiv = rnd(12);
    const wk = new Uint8Array(await subtle.encrypt(
      { name: 'AES-GCM', iv: wiv, additionalData: ENC.encode(kid) }, k, cek));
    dest.push({ kid, epk: b64u(epk), iv: b64u(wiv), wk: b64u(wk) });
  }
  return { v: 1, app: 'vcp-dash', atualizado, iv: b64u(iv), ct: b64u(ct), dest };
}

// Abre o relatório no celular. `privada` vem de importarPrivada(); `rawPublica` é a parte pública do mesmo par.
export async function decifrar(envelope, privada, rawPublica) {
  if (!envelope || envelope.v !== 1 || envelope.app !== 'vcp-dash' || typeof envelope.atualizado !== 'string'
      || !Array.isArray(envelope.dest) || typeof envelope.ct !== 'string' || typeof envelope.iv !== 'string') {
    throw new DashErro('envelope_invalido', 'O arquivo do dashboard está num formato que eu não conheço.');
  }
  const kid = await kidDe(rawPublica);
  const d = envelope.dest.find((x) => x && x.kid === kid);
  if (!d) throw new DashErro('sem_destinatario', 'Este aparelho ainda não está na lista de quem recebe o dashboard.');
  try {
    const epk = deb64u(d.epk);
    const k = await chaveDeEmbrulho(privada, epk, epk, rawPublica);
    const cek = new Uint8Array(await subtle.decrypt(
      { name: 'AES-GCM', iv: deb64u(d.iv), additionalData: ENC.encode(kid) }, k, deb64u(d.wk)));
    const chave = await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
    const pt = await subtle.decrypt(
      { name: 'AES-GCM', iv: deb64u(envelope.iv), additionalData: aadConteudo(envelope.atualizado) }, chave, deb64u(envelope.ct));
    return { dados: JSON.parse(DEC.decode(pt)), atualizado: envelope.atualizado };
  } catch (e) {
    throw new DashErro('falha_decifrar', 'Não consegui abrir os dados com a chave deste aparelho.');
  }
}
