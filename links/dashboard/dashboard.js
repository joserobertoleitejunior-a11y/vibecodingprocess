// Painel do dono — menu por áreas dentro do Painel do Zé (links/index.html).
// Só roda depois que a senha do painel abriu. Os números chegam cifrados (dados.enc.json) e são abertos aqui,
// no celular, com a chave privada do aparelho (trancada pela senha do painel). Nada de dado passa por servidor.
// Todo texto que vem dos dados entra na tela por textContent (nunca innerHTML).
import { PREFIXO, b64u, deb64u, gerarParDeChaves, importarPrivada, decifrar } from './cripto.js';
import { MAX_NOME, validarNome, primeiroNome, iniciais, formatarFone, validarFone, gerarCodigo, validarCodigoDono, montarMensagem, linkWhatsApp, mapearErroApi } from './compartilhar.js';

const LS_CHAVE = 'vcp-dash-v1';
const LS_CACHE = 'vcp-dash-cache-v1';
const ENC = new TextEncoder();
const NS = 'http://www.w3.org/2000/svg';
const nf = new Intl.NumberFormat('pt-BR');

/* ---------- utilitários de tela ---------- */
function montar(el, props, kids) {
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.setAttribute('class', v);
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of kids.flat(2)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const h = (tag, props, ...kids) => montar(document.createElement(tag), props, kids);
const s = (tag, props, ...kids) => montar(document.createElementNS(NS, tag), props, kids);

const ICONES = {
  ok: '<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.7 2.7L16 9.5"/>',
  aviso: '<path d="M12 4L2.8 20h18.4Z"/><path d="M12 10v4.5M12 17.4v.01"/>',
  pausa: '<circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/>',
  erro: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
  neutro: '<circle cx="12" cy="12" r="9"/><path d="M8.5 12h7"/>',
  subir: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  descer: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  atualizar: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/>',
  chave: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>',
};
function icone(nome) {
  const el = s('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  el.innerHTML = ICONES[nome] || ICONES.neutro; // constante nossa, nunca dado
  return el;
}
function chip(tipo, texto) {
  const t = ICONES[tipo] ? tipo : 'neutro';
  return h('span', { class: 'vd-chip ' + t }, icone(t), h('span', { text: texto }));
}
const num = (n) => (typeof n === 'number' && Number.isFinite(n) ? nf.format(n) : '—');
const dd = (d) => (typeof d === 'string' && d.length >= 10 ? d.slice(8, 10) + '/' + d.slice(5, 7) : '—');
const ddhm = (q) => (typeof q === 'string' && q.length >= 16 ? q.slice(8, 10) + '/' + q.slice(5, 7) + ' ' + q.slice(11, 16) : dd(q));
function quando(iso) {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return p.day + '/' + p.month + ' às ' + p.hour + ':' + p.minute;
  } catch (e) { return String(iso || ''); }
}
function diaSemana(d) {
  try {
    const [a, m, dia] = d.split('-').map(Number);
    return new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'short' }).format(new Date(Date.UTC(a, m - 1, dia))).replace('.', '');
  } catch (e) { return ''; }
}
const soma = (v) => v.reduce((a, b) => a + (b || 0), 0);
function urlSegura(u) { return typeof u === 'string' && /^https:\/\//i.test(u) ? u : null; }

function guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
function ler(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
function apagar(k) { try { localStorage.removeItem(k); } catch (e) { /* sem armazenamento */ } }

/* ---------- chave do aparelho (trancada pela senha do painel) ---------- */
async function selar(pkcs8, chavePainel, kid) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: ENC.encode('vcp-dash-priv|' + kid) }, chavePainel, pkcs8));
  return { iv: b64u(iv), data: b64u(ct) };
}
async function abrirChave(g, chavePainel) {
  const pkcs8 = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deb64u(g.iv), additionalData: ENC.encode('vcp-dash-priv|' + g.kid) }, chavePainel, deb64u(g.data)));
  const privada = await importarPrivada(pkcs8);
  pkcs8.fill(0);
  return { privada, raw: deb64u(g.pub), kid: g.kid, codigo: PREFIXO + g.pub };
}
async function criarChave(ctx) {
  const par = await gerarParDeChaves();
  const sel = await selar(par.pkcs8, ctx.chavePainel, par.kid);
  par.pkcs8.fill(0);
  const ok = guardar(LS_CHAVE, { v: 1, kid: par.kid, pub: b64u(par.raw), iv: sel.iv, data: sel.data, criado: new Date().toISOString() });
  if (!ok) throw new Error('armazenamento');
}

/* ---------- busca dos dados cifrados ---------- */
async function buscarEnvelope() {
  const url = new URL('./dados.enc.json', import.meta.url);
  url.searchParams.set('v', String(Date.now()));
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) { const e = new Error('HTTP ' + r.status); e.http = r.status; throw e; }
  return r.json();
}

/* ---------- tooltip compartilhado (passa o mouse, toca ou foca com o teclado) ---------- */
function criarTip(pai) {
  const el = h('div', { class: 'vd-tip', role: 'status', 'aria-hidden': 'true' });
  pai.append(el);
  return {
    mostrar(x, titulo, linhas) {
      el.replaceChildren(h('b', { text: titulo }), ...linhas.map((l) => h('div', null, l.cor ? h('i', { style: 'background:' + l.cor }) : null, h('span', { text: l.rot }), h('em', { text: l.val }))));
      el.classList.add('on');
      const larg = el.offsetWidth, W = pai.clientWidth;
      el.style.left = Math.max(0, Math.min(W - larg, x > W * 0.55 ? x - larg - 12 : x + 12)) + 'px';
      el.style.top = '4px';
    },
    esconder() { el.classList.remove('on'); },
  };
}

/* ---------- gráfico de linhas (várias séries, um eixo só) ---------- */
function escalaY(vmax) {
  const alvo = vmax / 4 || 1;
  const e = Math.pow(10, Math.floor(Math.log10(alvo)));
  const f = alvo / e;
  const passo = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e;
  return { passo, topo: Math.max(Math.ceil(vmax / passo) * passo, passo) };
}
function graficoLinhas(dias, series, rotuloDia) {
  const caixa = h('div', { class: 'vd-grafico', tabindex: '0', role: 'group', 'aria-label': 'Gráfico de linhas por dia. Use as setas do teclado para ver cada dia.' });
  const vivo = h('div', { class: 'vd-sr', 'aria-live': 'polite' });
  const tip = criarTip(caixa);
  let atual = -1;
  let desenhado = null;

  function desenhar() {
    const W = Math.max(240, Math.floor(caixa.clientWidth));
    if (!W || !dias.length) return;
    const H = 210, m = { l: 38, r: 70, t: 12, b: 26 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b, n = dias.length;
    const xs = (i) => m.l + (n <= 1 ? iw / 2 : (iw * i) / (n - 1));
    const todos = series.flatMap((se) => dias.map((d) => d[se.chave]).filter((v) => v != null));
    const { passo, topo } = escalaY(Math.max(1, ...todos));
    const ys = (v) => m.t + ih - (v / topo) * ih;
    const svg = s('svg', { viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img', 'aria-label': 'Linhas de ' + series.map((x) => x.nome).join(' e ') + ' por dia, de ' + dd(dias[0].d) + ' a ' + dd(dias[n - 1].d) });
    for (let v = 0; v <= topo + 1e-9; v += passo) {
      svg.append(s('line', { x1: m.l, x2: W - m.r, y1: ys(v), y2: ys(v), stroke: v === 0 ? 'var(--vd-base)' : 'var(--vd-grid)', 'stroke-width': 1 }));
      svg.append(s('text', { x: m.l - 7, y: ys(v) + 4, 'text-anchor': 'end', fill: 'var(--vd-ink2)', 'font-size': 11, text: num(v) }));
    }
    const marcas = n <= 5 ? [...Array(n).keys()] : [...new Set([0, Math.round(n * 0.25), Math.round(n * 0.5), Math.round(n * 0.75), n - 1])];
    for (const i of marcas) svg.append(s('text', { x: xs(i), y: H - 7, 'text-anchor': 'middle', fill: 'var(--vd-ink2)', 'font-size': 11, text: dd(dias[i].d) }));
    const fins = [];
    for (const se of series) {
      let d = '', ultimo = -1, aberto = false;
      dias.forEach((p, i) => {
        const v = p[se.chave];
        if (v == null) { aberto = false; return; }
        d += (aberto ? 'L' : 'M') + xs(i).toFixed(1) + ' ' + ys(v).toFixed(1);
        aberto = true; ultimo = i;
      });
      svg.append(s('path', { d, fill: 'none', stroke: se.cor, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      if (n <= 45) dias.forEach((p, i) => { if (p[se.chave] != null) svg.append(s('circle', { cx: xs(i), cy: ys(p[se.chave]), r: 4, fill: se.cor, stroke: 'var(--vd-card)', 'stroke-width': 2 })); });
      if (ultimo >= 0) fins.push({ se, y: ys(dias[ultimo][se.chave]), x: xs(ultimo), v: dias[ultimo][se.chave] });
    }
    fins.sort((a, b) => a.y - b.y);
    for (let i = 1; i < fins.length; i++) if (fins[i].y - fins[i - 1].y < 14) fins[i].y = fins[i - 1].y + 14;
    for (const f of fins) svg.append(s('text', { x: f.x + 9, y: f.y + 4, fill: 'var(--text,#f5f1e6)', 'font-size': 11.5, 'font-weight': 600, text: f.se.curto + ' ' + num(f.v) }));
    const mira = s('line', { y1: m.t, y2: m.t + ih, stroke: 'var(--vd-ink2)', 'stroke-width': 1, 'stroke-dasharray': '3 3', opacity: 0 });
    const pontas = series.map((se) => s('circle', { r: 6, fill: se.cor, stroke: 'var(--vd-card)', 'stroke-width': 2, opacity: 0 }));
    svg.append(mira, ...pontas);
    const zona = s('rect', { x: m.l - 8, y: 0, width: iw + 16, height: H, fill: 'transparent', style: 'touch-action:pan-y' });
    svg.append(zona);
    caixa.querySelector('svg')?.remove();
    caixa.prepend(svg);

    function ir(i, doTeclado) {
      i = Math.max(0, Math.min(n - 1, i));
      atual = i;
      const p = dias[i];
      mira.setAttribute('x1', xs(i)); mira.setAttribute('x2', xs(i)); mira.setAttribute('opacity', 1);
      const linhas = [];
      series.forEach((se, k) => {
        const v = p[se.chave];
        if (v == null) { pontas[k].setAttribute('opacity', 0); linhas.push({ cor: se.cor, rot: se.nome, val: 'sem dado' }); return; }
        pontas[k].setAttribute('cx', xs(i)); pontas[k].setAttribute('cy', ys(v)); pontas[k].setAttribute('opacity', 1);
        linhas.push({ cor: se.cor, rot: se.nome, val: num(v) });
      });
      const titulo = diaSemana(p.d) + ', ' + dd(p.d);
      tip.mostrar(xs(i), titulo, linhas);
      if (doTeclado) vivo.textContent = titulo + ': ' + linhas.map((l) => l.rot + ' ' + l.val).join(', ');
    }
    function sair() {
      atual = -1; mira.setAttribute('opacity', 0); pontas.forEach((c) => c.setAttribute('opacity', 0)); tip.esconder();
    }
    const idxDe = (ev) => { const r = zona.getBoundingClientRect(); return Math.round(((ev.clientX - r.left - 8) / iw) * (n - 1)); };
    zona.addEventListener('pointermove', (ev) => ir(idxDe(ev)));
    zona.addEventListener('pointerdown', (ev) => ir(idxDe(ev)));
    zona.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') sair(); });
    desenhado = { ir, sair };
  }
  caixa.addEventListener('keydown', (ev) => {
    if (!desenhado) return;
    const pos = atual < 0 ? (ev.key === 'ArrowLeft' ? dias.length : -1) : atual;
    if (ev.key === 'ArrowRight') { ev.preventDefault(); desenhado.ir(pos + 1, true); }
    else if (ev.key === 'ArrowLeft') { ev.preventDefault(); desenhado.ir(pos - 1, true); }
    else if (ev.key === 'Home') { ev.preventDefault(); desenhado.ir(0, true); }
    else if (ev.key === 'End') { ev.preventDefault(); desenhado.ir(dias.length - 1, true); }
    else if (ev.key === 'Escape') desenhado.sair();
  });
  caixa.addEventListener('blur', () => desenhado && desenhado.sair());
  let t = 0;
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { clearTimeout(t); t = setTimeout(desenhar, 60); }).observe(caixa);
  requestAnimationFrame(desenhar);
  return h('div', null, caixa, vivo);
}

function sparkline(valores) {
  const pts = valores.filter((v) => v != null);
  if (pts.length < 2) return null;
  const W = 96, H = 44, p = 5;
  const min = Math.min(...pts), max = Math.max(...pts), amp = max - min || 1;
  const xy = pts.map((v, i) => [p + ((W - 2 * p) * i) / (pts.length - 1), H - p - ((H - 2 * p) * (v - min)) / amp]);
  return s('svg', { class: 'vd-spark', viewBox: '0 0 ' + W + ' ' + H, width: W, height: H, role: 'img', 'aria-label': 'Tendência de seguidores: de ' + num(pts[0]) + ' para ' + num(pts[pts.length - 1]) },
    s('path', { d: xy.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join(''), fill: 'none', stroke: 'var(--vd-blue)', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    s('circle', { cx: xy[xy.length - 1][0], cy: xy[xy.length - 1][1], r: 4, fill: 'var(--vd-blue)', stroke: 'var(--vd-card)', 'stroke-width': 2 }));
}

/* ---------- barras ordenadas (uma cor só) ---------- */
function ranking(itens, { cor } = {}) {
  const pai = h('div', { class: 'vd-bars', style: 'position:relative' });
  const tip = criarTip(pai);
  const max = Math.max(1, ...itens.map((i) => i.valor || 0));
  for (const it of itens) {
    const linha = h('div', { class: 'vd-row', tabindex: '0' },
      h('div', { class: 'l' }, h('span', { text: it.rotulo }), h('b', { text: num(it.valor) })),
      h('div', { class: 't' }, h('i', { style: 'width:' + Math.max(0, ((it.valor || 0) / max) * 100).toFixed(1) + '%' + (cor ? ';background:' + cor : '') })),
      it.meta ? h('div', { class: 'm', text: it.meta }) : null);
    const mostrar = () => tip.mostrar(Math.min(pai.clientWidth - 40, 80), it.rotulo, (it.dica || [{ rot: 'Total', val: num(it.valor) }]).map((x) => ({ cor: null, rot: x.rot, val: x.val })));
    linha.addEventListener('pointerenter', mostrar);
    linha.addEventListener('focus', mostrar);
    linha.addEventListener('pointerleave', tip.esconder);
    linha.addEventListener('blur', tip.esconder);
    linha.addEventListener('pointerdown', mostrar);
    pai.append(linha);
  }
  return pai;
}

function tabela(colunas, linhas) {
  return h('div', { class: 'vd-tab-wrap' }, h('table', { class: 'vd-tab' },
    h('thead', null, h('tr', null, colunas.map((c) => h('th', { class: c.num ? 'num' : null, scope: 'col', text: c.t })))),
    h('tbody', null, linhas.map((l) => h('tr', null, colunas.map((c, i) => h('td', { class: [c.num ? 'num' : '', c.nw ? 'nw' : ''].join(' ').trim() || null }, l[i])))))));
}
const kv = (pares) => h('div', { class: 'vd-kv' }, pares.map(([k, v]) => h('div', null, h('span', { class: 'k', text: k }), h('span', { class: 'v' }, v))));
const kpi = (rot, valor, sub) => h('div', { class: 'vd-kpi' }, h('div', { class: 'vd-rot', text: rot }), h('div', { class: 'n', text: valor }), sub ? h('div', { class: 's', text: sub }) : null);
const cartao = (titulo, sub, ...filhos) => h('div', { class: 'vd-card' }, titulo ? h('h5', { text: titulo }) : null, sub ? h('p', { class: 'vd-sub', text: sub }) : null, ...filhos);
const secao = (t) => h('div', { class: 'vd-sec', text: t });
const vazio = (txt) => h('div', { class: 'vd-vazio' }, icone('info'), h('span', { text: txt }));
function botao(rotulo, onclick, { ouro, cheio, ico } = {}) {
  const seguro = onclick ? (ev) => { // erro num botão não derruba o painel
    try { const r = onclick(ev); if (r && typeof r.catch === 'function') r.catch((e) => console.error('painel:', e)); } catch (e) { console.error('painel:', e); }
  } : null;
  return h('button', { type: 'button', class: 'vd-btn' + (ouro ? ' ouro' : '') + (cheio ? ' cheio' : ''), onclick: seguro }, ico ? icone(ico) : null, h('span', { text: rotulo }));
}

/* ---------- seções do dashboard ---------- */
function secPendencias(d) {
  const todas = Array.isArray(d.pendencias) ? d.pendencias : [];
  const meus = todas.filter((p) => p.quem === 'Zé');
  const outros = todas.filter((p) => p.quem !== 'Zé');
  const lista = (itens) => h('ul', { class: 'vd-lista' }, itens.map((p) => h('li', null, h('span', { class: 'pt' }), h('span', { text: p.texto }), p.quem !== 'Zé' ? h('span', { class: 'vd-quem', text: p.quem }) : null)));
  const nos = [cartao('Precisa de você', 'O que só você consegue fazer.', meus.length ? lista(meus) : vazio('Nada esperando por você agora.'))];
  if (outros.length) nos.push(h('details', { class: 'vd-det' }, h('summary', { text: 'Com a Muse e com o Claude (' + outros.length + ')' }), h('div', { class: 'corpo' }, lista(outros))));
  return nos;
}

function secInstagram(d, estado, redesenhar) {
  const ig = d.instagram;
  if (!ig) return [];
  const todos = Array.isArray(ig.dias) ? ig.dias : [];
  const fatia = estado.periodo === 'tudo' ? todos : todos.slice(-Number(estado.periodo));
  const comDado = fatia.filter((x) => x.visualizacoes != null);
  const views = soma(fatia.map((x) => x.visualizacoes));
  const alcances = fatia.map((x) => x.alcance).filter((v) => v != null);
  const alcMedio = alcances.length ? Math.round(soma(alcances) / alcances.length) : null;
  const inter = soma(fatia.map((x) => x.interacoes));
  const nos = [];

  const ini = ig.seguidores_inicio;
  const delta = ini && typeof ig.seguidores === 'number' ? ig.seguidores - ini.v : null;
  nos.push(h('div', { class: 'vd-card' },
    h('div', { class: 'vd-hero' },
      h('div', null,
        h('div', { class: 'vd-rot', text: 'Seguidores' + (ig.conta ? ' · ' + ig.conta : '') }),
        h('div', { class: 'vd-grande', text: num(ig.seguidores) }),
        delta != null ? h('div', { class: 'vd-delta' }, icone(delta >= 0 ? 'subir' : 'descer'), h('span', { text: (delta >= 0 ? '+' : '−') + num(Math.abs(delta)) + ' desde ' + dd(ini.d) })) : null),
      sparkline(todos.map((x) => x.seguidores))),
    h('div', { class: 'vd-kpis k2' },
      kpi('Visualizações', num(views), comDado.length ? comDado.length + ' dias com dado' : 'sem dado ainda'),
      kpi('Alcance / dia', num(alcMedio), 'média no período'),
      kpi('Interações', num(inter), 'curtidas, comentários…'),
      kpi('Conteúdos', num((ig.totais || {}).conteudos), 'posts, reels e stories'))));

  const filtro = h('div', { class: 'vd-filtro' },
    h('div', { class: 'vd-seg', role: 'group', 'aria-label': 'Período' }, [['7', '7 dias'], ['30', '30 dias'], ['tudo', 'Tudo']].map(([v, t]) =>
      h('button', { type: 'button', 'aria-pressed': String(estado.periodo === v), text: t, onclick: () => { estado.periodo = v; redesenhar(); } }))),
    h('span', { class: 'vd-quando', text: ig.atualizado_ate ? 'Dados até ' + dd(ig.atualizado_ate) + ' · ' + (ig.fonte || '') : (ig.fonte || '') }));
  const series = [
    { chave: 'visualizacoes', nome: 'Visualizações', curto: 'Views', cor: 'var(--vd-blue)' },
    { chave: 'alcance', nome: 'Alcance', curto: 'Alcance', cor: 'var(--vd-orange)' },
  ];
  const grafico = fatia.length ? graficoLinhas(fatia, series) : vazio('Ainda não há dias com dados para mostrar.');
  const areaTabela = h('div', { hidden: true }, tabela(
    [{ t: 'Dia' }, { t: 'Views', num: true }, { t: 'Alcance', num: true }, { t: 'Interações', num: true }],
    fatia.map((x) => [dd(x.d), num(x.visualizacoes), num(x.alcance), num(x.interacoes)])));
  const alternar = h('button', { type: 'button', class: 'vd-tabela-btn', 'aria-pressed': 'false', text: 'Ver como tabela' });
  alternar.addEventListener('click', () => {
    const ligado = areaTabela.hidden;
    areaTabela.hidden = !ligado; grafico.hidden = ligado;
    alternar.setAttribute('aria-pressed', String(ligado));
    alternar.textContent = ligado ? 'Ver como gráfico' : 'Ver como tabela';
  });
  nos.push(h('div', { class: 'vd-card' }, h('h5', { text: 'Visualizações e alcance por dia' }), h('p', { class: 'vd-sub', text: 'Quantas vezes viram e quantas contas diferentes alcançou.' }), filtro,
    h('div', { class: 'vd-legenda' }, series.map((se) => h('span', null, h('i', { style: 'background:' + se.cor }), se.nome))), grafico, areaTabela, alternar));

  const reels = (Array.isArray(ig.reels) ? ig.reels : []).slice().sort((a, b) => (b.visualizacoes || 0) - (a.visualizacoes || 0));
  if (reels.length) {
    nos.push(cartao('Reels', 'Do mais visto para o menos visto.', ranking(reels.map((r) => ({
      rotulo: r.titulo || 'Sem legenda', valor: r.visualizacoes || 0, meta: ddhm(r.quando) + ' · alcance ' + num(r.alcance),
      dica: [{ rot: 'Visualizações', val: num(r.visualizacoes) }, { rot: 'Alcance', val: num(r.alcance) }, { rot: 'Curtidas', val: num(r.curtidas) }, { rot: 'Comentários', val: num(r.comentarios) }, { rot: 'Salvos', val: num(r.salvos) }, { rot: 'Compartilhamentos', val: num(r.compartilhamentos) }],
    })))));
  }
  const t = ig.totais || {};
  if (t.conteudos != null) {
    nos.push(cartao('Conteúdo publicado', 'Tudo que a conta já postou.', kv([
      ['Total', h('b', { text: num(t.conteudos) })], ['Posts no feed', num(t.feed)], ['Reels', num(t.reels)], ['Stories', num(t.stories)],
    ])));
  }
  if (Array.isArray(d.avisos) && d.avisos.length) nos.push(h('div', { class: 'vd-aviso' }, h('strong', { text: 'Avisos: ' }), d.avisos.join(' · ')));
  return nos;
}

function secDirect(d) {
  const p = d.direct;
  if (!p) return [];
  const total = (p.conversas_novas || 0) + (p.pedidos || 0) + (p.previas || 0) + (p.pagos || 0);
  const nos = [h('div', { class: 'vd-card' },
    h('div', { class: 'vd-kpis k2', style: 'margin-top:0' }, kpi('Conversas novas', num(p.conversas_novas)), kpi('Pedidos', num(p.pedidos)), kpi('Prévias', num(p.previas)), kpi('Pagos', num(p.pagos))),
    total === 0 ? h('div', { style: 'margin-top:12px' }, vazio('Nenhum pedido de site ainda. A Muse atende o Direct e a conferência de hora em hora está ligada.')) : null,
    p.ultima_checagem ? h('p', { class: 'vd-sub', style: 'margin:10px 0 0', text: 'Última conferência: ' + quando(p.ultima_checagem) + (p.rodadas ? ' · ' + num(p.rodadas.total) + ' rodadas, ' + num(p.rodadas.sem_pedido) + ' sem pedido' : '') }) : null)];
  const m = d.instagram && d.instagram.muse_hoje;
  if (m) {
    nos.push(cartao('Relatório da Muse (' + dd(m.data) + ')', 'Só contagens. Nada de nome, telefone ou conversa.', kv([
      ['Conversas novas', num(m.conversas_novas)], ['Respondidas', num(m.respondidas)], ['Pediram site', num(m.pedidos_de_site)],
      ['Cliques no link', m.cliques_link == null ? 'não medido' : num(m.cliques_link)], ['Observações', m.observacoes || '—'],
    ])));
  }
  return nos;
}

function secConteudo(d) {
  const c = d.conteudo;
  if (!c) return [];
  const pub = c.publicacao || {};
  const nos = [];
  nos.push(h('div', { class: 'vd-card' },
    kv([
      ['Publicação automática', pub.pausada ? chip('pausa', 'Pausada') : chip('ok', 'Ligada')],
      ['Na agenda do Metricool', num(pub.agenda)],
      ['Próxima publicação', pub.proxima ? quando(pub.proxima) : '—'],
    ]),
    pub.pausada && pub.motivo ? h('p', { class: 'vd-sub', style: 'margin:8px 0 0', text: pub.motivo }) : null));
  if (c.banco && Array.isArray(c.banco.series)) {
    nos.push(cartao('Banco de roteiros', num(c.banco.total) + ' roteiros prontos, por série.', ranking(c.banco.series.map((x) => ({ rotulo: x.nome, valor: x.total })))));
  }
  nos.push(h('div', { class: 'vd-kpis k3' }, kpi('Recusados', num(c.recusados), 'vídeos antigos'), kpi('Clipes', num(c.clipes), 'pastas'), kpi('Comandos', num(c.comandos_pendentes), 'pendentes')));
  if (Array.isArray(c.comandos) && c.comandos.length) {
    const tipo = (e) => (/FEITO|PERMANENTE/i.test(e) ? 'ok' : /PENDENTE/i.test(e) ? 'aviso' : /PAUSADO/i.test(e) ? 'pausa' : 'neutro');
    nos.push(cartao('Comandos para a Muse', 'O que ainda está aberto.', tabela([{ t: 'Nº', nw: true }, { t: 'O que é' }, { t: 'Estado' }],
      c.comandos.map((x) => [x.id, x.titulo, chip(tipo(x.estado), x.estado.charAt(0) + x.estado.slice(1).toLowerCase())]))));
  }
  return nos;
}

function secSites(d) {
  if (!Array.isArray(d.sites) || !d.sites.length) return [];
  return [cartao('Sites e clientes', 'Cada projeto e a situação dele agora.', tabela([{ t: 'Projeto' }, { t: 'Situação' }, { t: 'Mudou', num: true }],
    d.sites.map((x) => [h('span', null, x.nome, x.tipo ? h('div', { class: 'vd-quando', text: x.tipo }) : null), chip(x.estado || 'neutro', x.situacao || '—'), x.atualizado ? dd(x.atualizado) : '—'])))];
}

function secItapecompra(d) {
  const v = d.itapecompra;
  if (!v) return [];
  const link = urlSegura(v.link);
  const nos = [h('div', { class: 'vd-card' },
    h('div', { class: 'vd-kpis k3', style: 'margin-top:0' }, kpi('Produtos', num(v.produtos)), kpi('Categorias', num(Array.isArray(v.categorias) ? v.categorias.length : null)), kpi('Atualizada', v.atualizada_em ? dd(v.atualizada_em) : '—')),
    v.preco ? h('p', { class: 'vd-sub', style: 'margin:10px 0 0', text: 'Preços dos produtos: de R$ ' + v.preco.min.toFixed(2).replace('.', ',') + ' a R$ ' + v.preco.max.toFixed(2).replace('.', ',') + ' (mediana R$ ' + v.preco.mediana.toFixed(2).replace('.', ',') + ').' }) : null)];
  if (Array.isArray(v.categorias) && v.categorias.length) nos.push(cartao('Produtos por categoria', null, ranking(v.categorias.map((x) => ({ rotulo: x.nome, valor: x.total })), { cor: 'var(--vd-aqua)' })));
  nos.push(h('div', { class: 'vd-aviso' }, h('strong', { text: 'Cliques: ' }), v.cliques == null ? 'ainda não medimos. O Mercado Livre não mostra quem clicou; para medir é preciso um contador de cliques (ainda não existe).' : num(v.cliques)));
  if (link) nos.push(h('div', { class: 'vd-rodape' }, h('a', { class: 'vd-btn', href: link, target: '_blank', rel: 'noopener noreferrer' }, h('span', { text: 'Abrir a vitrine' }))));
  return nos;
}

function secBilu(d) {
  const b = d.bilu;
  if (!b) return [];
  const linhas = [['Versão na área do dono', h('span', null, h('b', { text: b.versao || '—' }), b.codigo != null ? ' (código ' + b.codigo + ')' : '')]];
  for (const x of (Array.isArray(b.itens) ? b.itens : [])) linhas.push([x.nome, x.estado ? chip(x.estado, x.texto || '') : (x.texto || '')]);
  return [cartao('Estado do Bilu', 'O que o Claude e a Muse relataram.', kv(linhas))];
}


function secSistemas(d) {
  const nos = [];
  if (Array.isArray(d.automacoes) && d.automacoes.length) {
    nos.push(cartao('Automações', 'Tarefas que rodam sozinhas.', tabela([{ t: 'Tarefa' }, { t: 'Quando' }, { t: 'Estado' }],
      d.automacoes.map((x) => [x.nome, h('span', null, x.quando || '—', x.proxima ? h('div', { class: 'vd-quando', text: 'próxima ' + quando(x.proxima) }) : null), chip(x.estado || 'neutro', x.situacao || '—')]))));
  }
  if (Array.isArray(d.servidores) && d.servidores.length) {
    nos.push(cartao('Servidores e bancos', 'Onde cada sistema roda.', tabela([{ t: 'Sistema' }, { t: 'Estado' }],
      d.servidores.map((x) => [h('span', null, x.nome, x.nota ? h('div', { class: 'vd-quando', text: x.nota }) : null), chip(x.estado || 'neutro', x.situacao || '—')]))));
  }
  return nos;
}

/* =====================================================================================================
   PAINEL DO DONO — casca com áreas
   Depois da senha aparece o MENU (um botão por área). Cada área abre numa tela só dela.
   Compartilhar e Configurações nunca esperam pelos números: ficam disponíveis mesmo sem ativação.
   ===================================================================================================== */
const VERSAO_PAINEL = '11/12/2026 · interativo';
const BILU_API = 'https://bkvyguvlebtrznqsyaob.supabase.co/functions/v1/bilu-chat';
const LS_DONO = 'vcp-dash-dono-v1';
const LS_LINKS = 'vcp-dash-links-v1';

/* ---------- ícones das áreas (traço fino, 24×24) ---------- */
Object.assign(ICONES, {
  geral: '<rect x="3.5" y="3.5" width="7" height="8" rx="2"/><rect x="13.5" y="3.5" width="7" height="5" rx="2"/><rect x="13.5" y="11.5" width="7" height="9" rx="2"/><rect x="3.5" y="14.5" width="7" height="6" rx="2"/>',
  instagram: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.2 6.8h.01"/>',
  videos: '<rect x="3" y="5" width="18" height="14" rx="3.5"/><path d="M10.3 9.3v5.4l4.5-2.7z"/>',
  direct: '<path d="M21 3L10.4 13.6"/><path d="M21 3l-6.4 18-4.2-7.4L3 9.4z"/>',
  sites: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M3 9.5h18M7 14h6M7 16.5h9"/>',
  loja: '<path d="M5.5 8h13l-1 11.4a1.6 1.6 0 0 1-1.6 1.5H8.1a1.6 1.6 0 0 1-1.6-1.5z"/><path d="M9 8V6.6a3 3 0 0 1 6 0V8"/>',
  bilu: '<rect x="6.5" y="2.5" width="11" height="19" rx="3"/><path d="M10 18.5h4"/><path d="M9.5 7.5h5a1 1 0 0 1 1 1v2.4a1 1 0 0 1-1 1h-2.6l-1.9 1.5v-1.5h-.5a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>',
  servidor: '<rect x="3.5" y="4" width="17" height="6.5" rx="2.2"/><rect x="3.5" y="13.5" width="17" height="6.5" rx="2.2"/><path d="M7.5 7.25h.01M7.5 16.75h.01M11 7.25h6M11 16.75h6"/>',
  ajustes: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  voltar: '<path d="M15 5l-7 7 7 7"/>',
  pendencias: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
  fila: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17"/>',
  analytics: '<path d="M5 20v-6M11 20V6M17 20v-9M3 20h18"/>',
  seta: '<path d="M9 5l7 7-7 7"/>',
  cadeado: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  copiar: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6A2.5 2.5 0 0 0 13 3.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5"/>',
  olho: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/>',
  whatsapp: '<path d="M3.6 20.4l1.2-4.3A8.4 8.4 0 1 1 8 19.3z"/><path d="M9 8.7c.3 2.8 2.4 5 5.3 5.5l1.3-1.5-2-1-.9.8a4.7 4.7 0 0 1-2-2l.8-.9-1-2z"/>',
  enviar: '<path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 14v5a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-5"/>',
});

/* ---------- pequenos ajudantes de tela ---------- */
const det = (titulo, ...filhos) => h('details', { class: 'vd-det' }, h('summary', { text: titulo }), h('div', { class: 'corpo' }, ...filhos));
const carregando = (txt) => h('div', { class: 'vd-load' }, h('span', { class: 'vd-spin' }), h('span', { text: txt }));
const pendenciasZe = (d) => (d && Array.isArray(d.pendencias) ? d.pendencias.filter((p) => p.quem === 'Zé') : []);

/* ---------- painel interativo (pendências, fila de posts, analytics) ----------
   Dados em ./painel-interativo-dados.json — só texto do protótipo: pendências,
   fila de posts com links meli.la e analytics (número sem fonte fica null,
   nunca inventado). Resolver só cria um rascunho (arquivo TASK- em .json).
   Confirmar publicação é DIRETO desde 11/12: enfileira e aprova o item na
   fila do Supabase (Edge Function painel-publicacao, código do dono pedido
   1x por sessão, só em memória); o worker do Muse publica UM por vez, com
   o gate do slot 1. Se a API falhar, volta o rascunho PUB-*.json para baixar.
   Funciona mesmo sem os números cifrados. */
const LS_INTERATIVO = 'vcp-dash-interativo-v1';
const REGRAS_TAREFA = ['Não publicar, enviar, gastar ou cobrar sem confirmação do Zé.', 'Não colocar preço, Pix, senha, token ou dado de cliente em repo público.'];
function baixarJson(nome, obj) {
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
    a.download = nome; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return true;
  } catch (e) { return false; }
}
async function carregarInterativo(app) {
  try {
    const r = await fetch(new URL('./painel-interativo-dados.json', import.meta.url), { cache: 'no-store' });
    if (!r.ok) throw new Error('http ' + r.status);
    app.interativo = await r.json();
    guardar(LS_INTERATIVO, app.interativo);
  } catch (e) {
    app.interativo = ler(LS_INTERATIVO);
  }
  app.interativoCarregado = true;
  carregarStatusFila(app); // só lê a fila se o código do dono já estiver na sessão; nunca pede código aqui
  sujar(app, 'pendencias', 'fila', 'analytics', 'menu');
}
function tarefasCriadas(app) {
  if (!app.tarefasCriadas.length) return [];
  return [cartao('Tarefas criadas nesta sessão', 'Rascunhos e aprovações desta sessão — o rascunho baixa o arquivo; a aprovação direta entra na fila do Supabase (nada publica sozinho).',
    ...app.tarefasCriadas.map((t) => h('div', { class: 'vd-kv' }, h('div', null,
      h('span', { class: 'k', text: t.id }),
      h('span', { class: 'v', text: t.titulo }),
      h('div', { class: 'vd-rodape', style: 'margin-top:6px' }, botao('Baixar (.json)', () => baixarJson(t.id + '.json', t)))))))];
}
function resolverPendencia(app, p) {
  const t = { id: 'TASK-' + p.id + '-' + Date.now(), tipo: 'resolver_pendencia', pendencia: p.id, titulo: p.titulo, destino: p.resolver_por, acao_segura: p.acao_segura, evidencia: p.evidencia, detalhe: p.detalhe, criado_em: new Date().toISOString(), status: 'rascunho_aguardando_confirmacao', regras: REGRAS_TAREFA };
  if (p.resolver_por === 'claude') t.instrucao = 'Colar no chat da ponte (repo vcp-midias, branch ccr-ee62a013-ujidq8, muse/COMANDOS.md — nunca editar COMANDOS.md): ' + p.titulo + '. Evidência: ' + p.evidencia;
  app.tarefasCriadas.unshift(t);
  baixarJson(t.id + '.json', t);
  sujar(app, 'pendencias');
}
/* ---------- publicação direta painel → fila no Supabase ----------
   Edge Function painel-publicacao (já deployada): o painel só enfileira e
   aprova; quem publica é o worker do Muse, UM item por vez, com o gate do
   slot 1 (ANUNCIE AQUI primeiro ou nada publica). A fila do Supabase já tem
   os itens A01/Q01–Q10 semeados (SQL 05): confirmar APROVA a linha que já
   existe (o banco recusa queue_item_id duplicado ativo na sequência).
   Só enfileira quando o item ainda não tem linha na fila. Sem API ou sem
   código do dono, volta o rascunho PUB-*.json de antes para baixar.
   O código do dono é pedido UMA vez por sessão (prompt do navegador) e
   guardado SÓ em memória — nunca em localStorage, cookie, URL ou arquivo. */
const URL_PAINEL_PUBLICACAO = 'https://bkvyguvlebtrznqsyaob.supabase.co/functions/v1/painel-publicacao';
let codigoDonoSessao = null;
function pedirCodigoDono() {
  if (codigoDonoSessao) return codigoDonoSessao;
  const c = window.prompt('Código do dono (o mesmo do Compartilhar, ≥16 caracteres):');
  if (c && c.trim().length >= 16) { codigoDonoSessao = c.trim(); return codigoDonoSessao; }
  return null;
}
async function apiPainel(caminho, metodo = 'GET', corpo = null) {
  const codigo = pedirCodigoDono();
  if (!codigo) throw new Error('sem_codigo_dono');
  const r = await fetch(URL_PAINEL_PUBLICACAO + caminho, {
    method: metodo,
    headers: { 'content-type': 'application/json', 'x-owner-code': codigo },
    body: corpo ? JSON.stringify(corpo) : null,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || ('http ' + r.status));
  return d;
}
// Status real da fila (chamar em carregarInterativo / Atualizar e após confirmar).
async function carregarStatusFila(app) {
  if (!codigoDonoSessao) return false; // sem código na sessão, não pede na carga inicial
  try {
    const d = await apiPainel('/v1/painel/fila?sequence_id=2026-12-11');
    app.statusFila = {};
    for (const row of d.fila || []) app.statusFila[row.queue_item_id] = row;
  } catch (e) { app.statusFila = null; return false; }
  sujar(app, 'fila');
  return true;
}
async function confirmarPost(app, q) {
  if (String(q.status || '').startsWith('bloqueado')) return;
  const regras = ['Gate: ANUNCIE AQUI (slot 1) primeiro ou nada publica.', 'Um cartão de aprovação por vez; reconferir o preço no link antes de postar.', 'Facebook: QR, sem link clicável.', 'Selo somente PUBLICIDADE.'];
  const publicId = 'PUB-' + q.id + '-' + Date.now();
  const rascunho = (erro) => {
    const t = { id: publicId, tipo: 'confirmar_publicacao', post: q.id, produto: q.produto, link: q.link, arquivo_local: q.arquivo_local, plataformas: q.plataformas, slot: q.slot_ordem_inquebravel, criado_em: new Date().toISOString(), status: 'confirmado_no_app_aguardando_publicacao', regras, erro_api: erro || undefined };
    app.tarefasCriadas.unshift(t);
    baixarJson(t.id + '.json', t);
    sujar(app, 'fila');
  };
  try {
    if (!pedirCodigoDono()) { rascunho('sem_codigo_dono'); return; }
    await carregarStatusFila(app);
    const linha = app.statusFila && app.statusFila[q.id];
    if (linha && linha.status === 'aguardando_aprovacao') {
      await apiPainel('/v1/painel/aprovar', 'POST', { id: linha.id });
      app.tarefasCriadas.unshift({ id: publicId, tipo: 'confirmar_publicacao_direta', post: q.id, produto: q.produto, link: q.link, status: 'aprovado_na_fila', criado_em: new Date().toISOString(), regras });
    } else if (linha) {
      app.tarefasCriadas.unshift({ id: publicId, tipo: 'confirmar_publicacao_direta', post: q.id, produto: q.produto, link: q.link, status: 'ja_na_fila_' + linha.status, criado_em: new Date().toISOString(), regras });
    } else {
      // Item novo, sem linha na fila: enfileira + aprova.
      const slot = Number(String(q.slot_ordem_inquebravel || '').split('-')[0]) || 6;
      const enq = await apiPainel('/v1/painel/enqueue', 'POST', {
        public_id: publicId, sequence_id: '2026-12-11', slot, queue_item_id: q.id,
        produto: q.produto, link: q.link || null, arquivo_local: q.arquivo_local,
        plataformas: q.plataformas, instagram_account_id: '17841405967284648',
        facebook_page_id: '1601612956350157', preco_pix: q.preco_pix || null,
        foto_real: q.foto_real === true,
      });
      await apiPainel('/v1/painel/aprovar', 'POST', { id: enq.id });
      app.tarefasCriadas.unshift({ id: publicId, tipo: 'confirmar_publicacao_direta', post: q.id, produto: q.produto, link: q.link, status: 'aprovado_na_fila', criado_em: new Date().toISOString(), regras });
    }
    await carregarStatusFila(app);
  } catch (e) { rascunho(String(e.message || e)); return; }
  sujar(app, 'fila');
}
function secPendenciasInterativas(app) {
  const d = app.interativo;
  if (!app.interativoCarregado) return [cartao(null, null, carregando('Abrindo as pendências…'))];
  if (!d || !Array.isArray(d.pendencias)) return [cartao(null, null, vazio('Não consegui abrir as pendências agora. Toque em Atualizar.'))];
  const nos = [...tarefasCriadas(app)];
  nos.push(h('div', { class: 'vd-aviso' }, h('strong', { text: 'Resolver cria um rascunho. ' }), 'Nada executa, publica ou gasta sozinho — a tarefa vai para Muse, Claude (ponte), navegador ou para você fazer no celular, só depois da sua confirmação.'));
  for (const p of d.pendencias) {
    const c = cartao(p.titulo, p.area + ' · prioridade ' + p.prioridade + ' · ' + p.status,
      h('p', { class: 'vd-txt', text: p.detalhe }),
      h('p', { class: 'vd-sub', text: 'Resolver por: ' + p.resolver_por + ' · ' + p.acao_segura }));
    c.append(botao('Resolver', () => resolverPendencia(app, p), { ouro: true }));
    nos.push(c);
  }
  return nos;
}
function secFilaPosts(app) {
  const d = app.interativo;
  if (!app.interativoCarregado) return [cartao(null, null, carregando('Abrindo a fila de posts…'))];
  if (!d || !Array.isArray(d.fila_posts)) return [cartao(null, null, vazio('Não consegui abrir a fila agora. Toque em Atualizar.'))];
  const nos = [...tarefasCriadas(app)];
  const r = d.regras_publicacao || {};
  nos.push(h('div', { class: 'vd-aviso' }, h('strong', { text: 'Ordem inquebrável: ' }), (r.ordem_inquebravel || 'ANUNCIE AQUI (slot 1) primeiro ou nada publica.')));
  for (const q of d.fila_posts) {
    const bloq = String(q.status || '').startsWith('bloqueado');
    const link = urlSegura(q.link);
    const c = cartao(q.ordem + '. ' + q.produto, (q.preco_pix ? 'Preço Pix ' + q.preco_pix + ' · ' : 'Preço no link · ') + 'foto real: ' + (q.foto_real ? 'sim' : 'NÃO') + ' · slot ' + q.slot_ordem_inquebravel + (app.statusFila && app.statusFila[q.id] ? ' · fila: ' + app.statusFila[q.id].status : ''),
      q.bloqueio ? h('div', { class: 'vd-aviso', text: q.bloqueio }) : null,
      link ? h('div', { class: 'vd-rodape', style: 'margin-top:0' }, h('a', { class: 'vd-btn', href: link, target: '_blank', rel: 'noopener noreferrer' }, h('span', { text: 'Abrir o anúncio' }))) : null);
    const b = botao(bloq ? 'Bloqueado — ver P03' : 'Confirmar publicação', () => confirmarPost(app, q), { ouro: !bloq });
    b.disabled = bloq;
    c.append(b);
    nos.push(c);
  }
  nos.push(h('p', { class: 'vd-sub', text: 'Instagram: figurinha VER OFERTA em x=0,5 · y=0,833 · scale=0,85, vídeo sem zoom/pan. Facebook: sem link clicável no story — usa QR. Selo somente PUBLICIDADE.' }));
  return nos;
}
function secAnalytics(app) {
  const d = app.interativo;
  if (!app.interativoCarregado) return [cartao(null, null, carregando('Abrindo o analytics…'))];
  if (!d || !d.analytics) return [cartao(null, null, vazio('Não consegui abrir o analytics agora. Toque em Atualizar.'))];
  const a = d.analytics;
  const conta = app.anConta || 'combinado';
  const tabs = h('div', { class: 'vd-seg', role: 'group', 'aria-label': 'Conta' }, [['combinado', 'Juntos'], ['vibecodingprocess', '@vibecodingprocess'], ['ze.sk8', '@ze.sk8']].map(([v, t]) =>
    h('button', { type: 'button', 'aria-pressed': String(conta === v), text: t, onclick: () => { app.anConta = v; sujar(app, 'analytics'); } })));
  const nos = [h('div', { class: 'vd-card' }, tabs)];
  const kpiSem = (rot) => kpi(rot, '—', 'sem dado');
  const cresc = (c) => (typeof c.crescimento === 'number' ? (c.crescimento > 0 ? '+' : '') + num(c.crescimento) : '—');
  if (conta === 'combinado') {
    const cb = a.combinado || {};
    nos.push(h('div', { class: 'vd-aviso' }, h('strong', { text: 'Combinado: ' }), (cb.seguidores_status || 'parcial') + '. ' + (a.regra_combinado || '')));
    nos.push(h('div', { class: 'vd-card' }, h('div', { class: 'vd-kpis k2', style: 'margin-top:0' },
      kpi('Seguidores (juntos)', num(cb.seguidores), cb.seguidores != null ? 'soma das duas contas · ' + (a.atualizado_em ? '2026-12-11 02:45 -03' : '') : 'parcial'),
      kpi('Visualizações', num(cb.visualizacoes), cb.visualizacoes != null ? 'últimos 7 dias' : 'sem dado'),
      kpi('Alcance', num(cb.alcance), cb.alcance != null ? 'contas alcançadas · últimos 7 dias' : 'sem dado'),
      kpi('Interações', num(cb.interacoes), cb.interacoes != null ? 'últimos 7 dias' : 'sem dado'),
      kpi('Visitas ao perfil', num(cb.visitas_perfil), cb.visitas_perfil != null ? 'últimos 7 dias' : 'sem dado'))));
  } else {
    const c = (d.contas || []).find((x) => x.id === conta) || {};
    nos.push(h('div', { class: 'vd-card' }, h('div', { class: 'vd-kpis k2', style: 'margin-top:0' },
      kpi('Seguidores', num(c.seguidores), c.seguidores != null ? 'fonte: ' + (c.seguidores_fonte || '') : 'sem dado atual — não inventar'),
      kpi('Visualizações', num(c.visualizacoes), c.visualizacoes != null ? 'últimos 7 dias' : 'sem dado'),
      kpi('Alcance', num(c.alcance), c.alcance != null ? 'contas alcançadas · últimos 7 dias' : 'sem dado'),
      kpi('Interações', num(c.interacoes), c.interacoes != null ? 'últimos 7 dias' : 'sem dado'),
      kpi('Visitas ao perfil', num(c.visitas_perfil), c.visitas_perfil != null ? 'últimos 7 dias' : 'sem dado'),
      kpi('Crescimento', cresc(c), typeof c.crescimento === 'number' ? 'seguidores · últimos 7 dias' : 'sem dado')),
      h('p', { class: 'vd-sub', text: 'Conta: ' + (c.handle || conta) + (c.instagram_id ? ' · Instagram ID ' + c.instagram_id : '') })));
  }
  nos.push(h('p', { class: 'vd-sub', text: 'Janela: ' + (a.janela || '') }));
  return nos;
}

function passos(...textos) { return h('ol', { class: 'vd-passos' }, textos.map((t) => h('li', null, h('span', null, t)))); }

async function copiar(texto, alvo) {
  try { await navigator.clipboard.writeText(texto); return true; } catch (e) { /* tenta o jeito antigo */ }
  try {
    const caixa = alvo && typeof alvo.select === 'function' ? alvo : h('textarea', { readonly: true, style: 'position:fixed;left:-9999px;top:0;opacity:0' });
    const solta = !caixa.isConnected;
    if (solta) { caixa.value = texto; document.body.append(caixa); }
    caixa.focus(); caixa.select();
    const ok = document.execCommand('copy');
    if (solta) caixa.remove();
    return ok;
  } catch (e) { return false; }
}

/** Botão que pergunta antes de agir (sem janela do navegador): toca, aparece "Tem certeza?", confirma ou cancela. */
function botaoComConfirmacao(rotulo, pergunta, rotuloSim, aoSim, opcoes = {}) {
  const caixa = h('div', { class: 'vd-confirma' });
  const fechar = () => caixa.replaceChildren(botao(rotulo, abrir, opcoes));
  const abrir = () => caixa.replaceChildren(
    h('p', { class: 'vd-sub', style: 'margin:0 0 8px', text: pergunta }),
    h('div', { class: 'vd-rodape', style: 'margin-top:0' }, botao(rotuloSim, () => { fechar(); return aoSim(); }, { ouro: true }), botao('Cancelar', fechar)));
  fechar();
  return caixa;
}

/* ---------- cofre local: textos trancados com a chave da senha do painel (AES-GCM) ---------- */
async function selarTexto(chave, aad, texto) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: ENC.encode(aad) }, chave, ENC.encode(texto)));
  return { iv: b64u(iv), data: b64u(ct) };
}
async function abrirTexto(chave, aad, g) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deb64u(g.iv), additionalData: ENC.encode(aad) }, chave, deb64u(g.data));
  return new TextDecoder().decode(pt);
}
async function lerCofre(app, lsChave, aad) {
  const g = ler(lsChave);
  if (!g) return '';
  try { return await abrirTexto(app.chavePainel, aad, g); } catch (e) { return ''; }
}
const guardarCodigoDono = async (app, codigo) => guardar(LS_DONO, await selarTexto(app.chavePainel, 'vcp-dash-dono', codigo));
const lerCodigoDono = (app) => lerCofre(app, LS_DONO, 'vcp-dash-dono');
async function lerLinks(app) {
  try { const o = JSON.parse((await lerCofre(app, LS_LINKS, 'vcp-dash-links')) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
}
async function guardarLinks(app, mapa) {
  const enxuto = Object.fromEntries(Object.keys(mapa).slice(-60).map((k) => [k, mapa[k]])); // os 60 mais recentes bastam
  guardar(LS_LINKS, await selarTexto(app.chavePainel, 'vcp-dash-links', JSON.stringify(enxuto)));
}
async function obterCodigo(app) {
  if (app.cp.codigo) return app.cp.codigo;
  const c = await lerCodigoDono(app);
  if (c) app.cp.codigo = c;
  return c;
}

/* ---------- servidor do Bilu ---------- */
async function apiDono(codigo, metodo, caminho, corpo) {
  const ctl = new AbortController();
  const limite = setTimeout(() => ctl.abort(), 20000);
  let r;
  try {
    r = await fetch(BILU_API + caminho, {
      method: metodo, signal: ctl.signal, cache: 'no-store',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + codigo },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
  } catch (e) {
    clearTimeout(limite);
    const err = new Error(mapearErroApi(0, null)); err.status = 0; throw err;
  }
  clearTimeout(limite);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const err = new Error(mapearErroApi(r.status, d)); err.status = r.status; throw err; }
  return d;
}

/** Confere o servidor do Bilu ao vivo (rota pública /health): nada de segredo, só "está no ar?". */
async function checarServidor(app) {
  app.saude = { estado: 'verificando' };
  sujar(app, 'servidores', 'bilu', 'menu');
  const t0 = performance.now();
  const ctl = new AbortController();
  const limite = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(BILU_API + '/health', { cache: 'no-store', signal: ctl.signal });
    const d = await r.json().catch(() => ({}));
    app.saude = r.ok && d.ok
      ? { estado: 'ok', ia: !!d.provider_configured, visao: !!d.vision, teste: !!d.mock, ms: Math.round(performance.now() - t0), em: new Date().toISOString() }
      : { estado: 'erro', msg: 'O servidor respondeu com erro ' + r.status + '.' };
  } catch (e) {
    app.saude = { estado: 'erro', msg: e && e.name === 'AbortError' ? 'Demorou demais para responder.' : 'Não consegui falar com o servidor.' };
  }
  clearTimeout(limite);
  sujar(app, 'servidores', 'bilu', 'menu');
}

function cartaoSaudeBilu(app) {
  const s = app.saude;
  let corpo;
  if (!s || s.estado === 'verificando') corpo = carregando('Conferindo o servidor do Bilu…');
  else if (s.estado === 'ok') {
    corpo = kv([
      ['Servidor', chip('ok', 'No ar')],
      ['IA do Bilu', s.ia ? chip('ok', 'Configurada') : chip('erro', 'Falta a chave no servidor')],
      ['Leitura da tela por foto', s.visao ? chip('ok', 'Ligada') : chip('aviso', 'Desligada')],
      ['Modo de teste', s.teste ? chip('aviso', 'Ligado: respostas falsas') : chip('ok', 'Desligado')],
      ['Tempo de resposta', s.ms + ' ms'],
    ]);
  } else corpo = kv([['Servidor', chip('erro', 'Sem resposta')], ['Motivo', s.msg]]);
  return cartao('Servidor do Bilu', 'Conferido agora, direto do seu celular.', corpo,
    h('div', { class: 'vd-rodape' }, botao('Conferir de novo', () => checarServidor(app), { ico: 'atualizar' })));
}

/* ---------- as áreas do menu (na ordem que o Zé pediu) ---------- */
const AREAS = [
  { id: 'geral', nome: 'Visão geral', ico: 'geral', larga: true, destaque: true },
  { id: 'pendencias', nome: 'Pendências', ico: 'pendencias' },
  { id: 'instagram', nome: 'Instagram', ico: 'instagram' },
  { id: 'analytics', nome: 'Analytics', ico: 'analytics' },
  { id: 'videos', nome: 'Vídeos', ico: 'videos' },
  { id: 'direct', nome: 'Pedidos do Direct', ico: 'direct' },
  { id: 'sites', nome: 'Sites', ico: 'sites' },
  { id: 'itapecompra', nome: 'itapecompra', ico: 'loja' },
  { id: 'fila', nome: 'Fila de posts', ico: 'fila' },
  { id: 'bilu', nome: 'Bilu', ico: 'bilu' },
  { id: 'compartilhar', nome: 'Compartilhar', ico: 'link' },
  { id: 'servidores', nome: 'Servidores', ico: 'servidor' },
  { id: 'config', nome: 'Configurações', ico: 'ajustes', larga: true },
];

/** Linha de resumo de cada botão do menu. Só mostra número quando o dado existe; senão, uma descrição simples. */
function statusTile(app, id) {
  const d = app.dados;
  const pronto = app.estado === 'pronto' && d;
  switch (id) {
    case 'geral': {
      if (!pronto) return 'Resumo do que importa';
      const n = pendenciasZe(d).length;
      return n ? n + (n === 1 ? ' coisa espera' : ' coisas esperam') + ' por você' : 'Nada esperando por você';
    }
    case 'pendencias': {
      const pi = app.interativo && Array.isArray(app.interativo.pendencias) ? app.interativo.pendencias.filter((x) => x.status !== 'resolvido').length : null;
      return pi == null ? 'Resolver na hora' : pi + (pi === 1 ? ' pendência' : ' pendências');
    }
    case 'fila': {
      const f = app.interativo && Array.isArray(app.interativo.fila_posts) ? app.interativo.fila_posts : null;
      if (!f) return 'Posts que não subiram';
      const prontos = f.filter((x) => !String(x.status || '').startsWith('bloqueado')).length;
      return prontos + ' prontos · ' + (f.length - prontos) + ' bloqueado';
    }
    case 'analytics': return 'Juntos e separados';
    case 'instagram': return pronto && d.instagram && typeof d.instagram.seguidores === 'number' ? num(d.instagram.seguidores) + ' seguidores' : 'Seguidores e alcance';
    case 'videos': return pronto && d.conteudo && d.conteudo.publicacao ? (d.conteudo.publicacao.pausada ? 'Publicação pausada' : 'Publicação ligada') : 'Muse e roteiros';
    case 'direct': {
      if (!pronto || !d.direct) return 'Pedidos de site';
      const n = d.direct.pedidos || 0;
      return n ? num(n) + (n === 1 ? ' pedido' : ' pedidos') : 'Nenhum pedido ainda';
    }
    case 'sites': return pronto && Array.isArray(d.sites) ? d.sites.length + ' projetos' : 'Clientes e projetos';
    case 'itapecompra': return pronto && d.itapecompra && typeof d.itapecompra.produtos === 'number' ? num(d.itapecompra.produtos) + ' produtos' : 'Vitrine e produtos';
    case 'bilu': return pronto && d.bilu && d.bilu.versao ? 'Versão ' + d.bilu.versao : 'Baixar e testar';
    case 'compartilhar': {
      const cp = app.cp;
      if (!cp.tem) return 'Falta o código do dono';
      if (Array.isArray(cp.convites)) return cp.convites.length + (cp.convites.length === 1 ? ' convite' : ' convites');
      return 'Convites vitalícios';
    }
    case 'servidores': {
      if (app.saude && app.saude.estado === 'ok') return 'Servidor do Bilu no ar';
      if (app.saude && app.saude.estado === 'erro') return 'Servidor do Bilu sem resposta';
      return pronto && Array.isArray(d.servidores) ? d.servidores.length + ' sistemas' : 'Sistemas e rotinas';
    }
    case 'config': return 'Este celular, NFC e atalhos';
    default: return '';
  }
}

/* ---------- estado dos números (o arquivo cifrado) ---------- */
function esperar(app, titulo, texto) {
  app.estado = 'espera'; app.espera = { titulo, texto }; app.ocupado = false; app.dados = null;
  sujar(app); atualizarBarra(app);
}

async function carregar(app) {
  if (!app.par) return;
  const tinha = app.estado === 'pronto';
  app.ocupado = true; atualizarBarra(app);
  if (!tinha) { app.estado = 'carregando'; sujar(app); }
  let env, offline = false;
  try {
    env = await buscarEnvelope();
    guardar(LS_CACHE, env);
  } catch (e) {
    if (e.http === 404) return esperar(app, 'Quase pronto', 'O Claude ainda não publicou o primeiro relatório. Assim que ele publicar, toque em Atualizar.');
    env = ler(LS_CACHE);
    offline = true;
    if (!env) return esperar(app, 'Sem conexão', 'Não consegui buscar os números agora. Confira a internet e toque em Atualizar.');
  }
  let r;
  try {
    r = await decifrar(env, app.par.privada, app.par.raw);
  } catch (e) {
    if (e.codigo === 'sem_destinatario') return esperar(app, 'Este celular ainda não está na lista', 'O Claude precisa cadastrar o código deste celular antes de publicar para ele.');
    return esperar(app, 'Não consegui abrir os números', 'O arquivo existe, mas esta chave não abriu. Se você gerou chave nova, mande o código novo ao Claude.');
  }
  app.dados = r.dados; app.atualizado = r.atualizado; app.offline = offline; app.estado = 'pronto'; app.ocupado = false;
  sujar(app); atualizarBarra(app);
}

async function abrirDados(app) {
  const g = ler(LS_CHAVE);
  if (!g || g.v !== 1) { app.estado = 'ativar'; app.par = null; sujar(app); atualizarBarra(app); return; }
  try { app.par = await abrirChave(g, app.chavePainel); }
  catch (e) { app.estado = 'perdida'; app.par = null; sujar(app); atualizarBarra(app); return; }
  await carregar(app);
}

async function ativar(app) {
  app.erroAtivar = '';
  try { await criarChave({ chavePainel: app.chavePainel }); }
  catch (e) {
    app.erroAtivar = 'Não consegui guardar a chave neste navegador (aba anônima ou armazenamento bloqueado). Abra o painel no Chrome normal e tente de novo.';
    sujar(app); return;
  }
  await abrirDados(app);
}

function gerarChaveNova(app) {
  apagar(LS_CHAVE); apagar(LS_CACHE);
  app.par = null; app.dados = null; app.erroAtivar = '';
  app.estado = 'ativar';
  sujar(app); atualizarBarra(app);
}

function blocoCodigo(app) {
  const area = h('textarea', { class: 'vd-codigo', readonly: true, rows: 4, 'aria-label': 'Código público deste aparelho', spellcheck: 'false' });
  area.value = app.par ? app.par.codigo : '';
  area.addEventListener('focus', () => area.select());
  const aviso = h('p', { class: 'vd-msg', role: 'status', 'aria-live': 'polite' });
  const b = botao('Copiar código', async () => {
    aviso.textContent = (await copiar(app.par.codigo, area)) ? 'Copiado. Agora cole no chat com o Claude.' : 'Não consegui copiar sozinho: toque na caixa, segure e escolha copiar.';
  }, { ouro: true, cheio: true, ico: 'copiar' });
  b.style.marginTop = '10px';
  return h('div', null, area, b, aviso);
}

/** O que cada área de números mostra enquanto os números não chegam. `completo`: com o código para copiar (só Visão geral). */
function cartaoEstado(app, completo) {
  switch (app.estado) {
    case 'pronto':
      return app.offline ? [h('div', { class: 'vd-aviso', style: 'margin:0 0 10px' }, h('strong', { text: 'Sem internet: ' }), 'mostrando a última versão guardada neste celular.')] : [];
    case 'carregando':
      return [h('div', { class: 'vd-card' }, carregando('Abrindo os números…'))];
    case 'ativar':
      return [cartao('Números ainda não ativados', 'Instagram, pedidos, sites e servidores aparecem aqui depois de ativar neste celular.',
        h('div', { class: 'vd-aviso', style: 'margin:0 0 12px' }, h('strong', { text: 'Como é protegido: ' }), 'os números ficam cifrados no GitHub e só abrem neste celular, depois da senha do painel. Ao ativar, o celular cria uma chave só dele.'),
        botao('Ativar os números neste celular', () => ativar(app), { ouro: true, cheio: true }),
        app.erroAtivar ? h('p', { class: 'vd-erro', role: 'alert', text: app.erroAtivar }) : null)];
    case 'perdida':
      return [cartao('A chave deste celular não abriu', 'Isso acontece quando a senha do painel foi trocada. Gere uma chave nova e mande o código novo para o Claude.',
        botao('Gerar chave nova', () => gerarChaveNova(app), { ouro: true, cheio: true }))];
    case 'espera': {
      const e = app.espera || {};
      if (!completo) return [cartao(e.titulo, e.texto, botao('Ver o que fazer', () => ir(app, 'geral'), { ouro: true, cheio: true }))];
      return [cartao(e.titulo, e.texto,
        h('div', { class: 'vd-aviso', style: 'margin:0 0 4px' }, h('strong', { text: 'O que fazer: ' }), 'copie o código abaixo e cole no chat com o Claude. Ele é só a parte pública da chave: não abre nada sozinho e não é segredo.'),
        blocoCodigo(app), h('div', { class: 'vd-rodape' }, botao('Atualizar', () => carregar(app), { ico: 'atualizar' })))];
    }
    default: return [];
  }
}

/** Área que depende dos números: mostra o estado enquanto não chegam, e o conteúdo quando chegam. */
function areaDeNumeros(app, vazioTxt, fazer) {
  const nos = [...cartaoEstado(app, false)];
  if (app.estado === 'pronto') {
    const r = fazer(app.dados);
    nos.push(...(r.length ? r : [cartao(null, null, vazio(vazioTxt))]));
  }
  return nos;
}

/* ---------- conteúdo de cada área ---------- */
function cartaoNumeros(app) {
  const mapa = {
    pronto: ['ok', app.offline ? 'Sem internet' : 'Ativos'], carregando: ['neutro', 'Abrindo…'], ativar: ['aviso', 'Não ativados'],
    perdida: ['erro', 'Chave não abriu'], espera: ['aviso', 'Aguardando'],
  };
  const [tipo, texto] = mapa[app.estado] || mapa.carregando;
  const nos = [h('div', { class: 'vd-cab' }, h('div', null, h('h5', { text: 'Números do dashboard' }), h('p', { class: 'vd-sub', text: 'Cifrados: só abrem neste celular, depois da senha do painel.' })), chip(tipo, texto))];
  if (app.estado === 'ativar') nos.push(botao('Ativar os números neste celular', () => ativar(app), { ouro: true, cheio: true }));
  if (app.estado === 'perdida') nos.push(botao('Gerar chave nova', () => gerarChaveNova(app), { ouro: true, cheio: true }));
  if (app.estado === 'espera' && app.espera) nos.push(h('p', { class: 'vd-txt', text: app.espera.titulo + '. ' + app.espera.texto }), h('div', { class: 'vd-rodape', style: 'margin-top:0' }, botao('Tentar de novo', () => carregar(app), { ico: 'atualizar' })));
  if (app.estado === 'pronto') nos.push(h('p', { class: 'vd-txt', text: 'Última atualização: ' + quando(app.atualizado) + '. O Claude atualiza todo dia de manhã.' }));
  if (app.par) {
    nos.push(det('Código público deste celular',
      h('p', { text: 'É só a parte pública da chave: não abre nada sozinha. O Claude usa para cifrar os números para este celular.' }), blocoCodigo(app)));
    nos.push(botaoComConfirmacao('Gerar chave nova (apaga esta)', 'Gerar uma chave nova neste celular? A antiga deixa de abrir os números até o Claude receber o código novo.', 'Sim, gerar nova', () => gerarChaveNova(app)));
  }
  nos.push(det('Como é protegido',
    h('p', null, h('strong', { text: 'Cifrado de ponta a ponta. ' }), 'O arquivo com os números é público no GitHub, mas só abre com a chave privada deste celular. A chave fica trancada pela senha do painel.'),
    h('p', null, h('strong', { text: 'Sem dado de cliente. ' }), 'Totais e contagens ficam cifrados. Em Compartilhar, nome e telefone dos convites vêm do servidor do Bilu só depois da senha e do código do dono; Pix e conversa nunca entram.'),
    h('p', null, h('strong', { text: 'Trocou de celular ou de senha? ' }), 'Ative de novo e mande o código novo para o Claude.')));
  return [h('div', { class: 'vd-card' }, ...nos)];
}

function cartaoAcessoTela() {
  return cartao('Dar acesso à tela ao Bilu', 'Para ele ver e ajudar na sua tela, o Android pede 3 passos. Só você consegue ligar o passo 2.',
    passos(
      'Toque em Baixar acima e instale por cima da versão antiga. Se o Android perguntar, toque em Instalar.',
      'No Android: Configurações, Acessibilidade, Bilu (em alguns celulares fica em Apps instalados) e ligue.',
      'Abra o Bilu, escolha Ver a tela ou Trabalhar sozinho e faça o pedido. Se o painel estiver aberto dentro do Instagram, abra no Chrome.'));
}

const DEFS = {
  geral: {
    construir(app) {
      const nos = [...cartaoEstado(app, true)];
      if (app.estado === 'pronto') {
        const d = app.dados, ig = d.instagram || {}, dir = d.direct || {}, pub = (d.conteudo && d.conteudo.publicacao) || null;
        const noAr = Array.isArray(d.sites) ? d.sites.filter((x) => x.estado === 'ok').length : null;
        nos.push(h('div', { class: 'vd-card' }, h('div', { class: 'vd-kpis k2', style: 'margin-top:0' },
          kpi('Seguidores', num(ig.seguidores), ig.conta || ''),
          kpi('Pedidos de site', num(dir.pedidos), 'pelo Direct'),
          kpi('Sites no ar', num(noAr), noAr == null ? '' : 'de ' + d.sites.length + ' projetos'),
          kpi('Publicação', pub ? (pub.pausada ? 'Pausada' : 'Ligada') : '—', 'Instagram automático'))));
        nos.push(...secPendencias(d));
        if (Array.isArray(d.servidores) && d.servidores.length) {
          nos.push(cartao('Sistemas', 'Resumo. Os detalhes estão em Servidores.', kv(d.servidores.slice(0, 5).map((x) => [x.nome, chip(x.estado || 'neutro', x.situacao || '—')]))));
        }
      }
      nos.push(cartao('Atalhos', 'O que você mais faz por aqui.', h('div', { class: 'vd-rodape', style: 'margin-top:0' },
        botao('Gerar convite do Bilu', () => ir(app, 'compartilhar'), { ouro: true, ico: 'link' }),
        botao('Baixar o Bilu', () => ir(app, 'bilu'), { ico: 'bilu' }),
        botao('Resolver pendências', () => ir(app, 'pendencias'), { ico: 'pendencias' }),
        botao('Fila de posts', () => ir(app, 'fila'), { ico: 'fila' }))));
      return nos;
    },
  },
  instagram: { construir: (app) => areaDeNumeros(app, 'Este relatório não trouxe números do Instagram.', (d) => secInstagram(d, app.ig, () => sujar(app, 'instagram'))) },
  pendencias: { construir: (app) => secPendenciasInterativas(app) },
  analytics: { construir: (app) => secAnalytics(app) },
  fila: { construir: (app) => secFilaPosts(app) },
  videos: { construir: (app) => areaDeNumeros(app, 'Este relatório não trouxe números de vídeos.', secConteudo) },
  direct: { construir: (app) => areaDeNumeros(app, 'Este relatório não trouxe números do Direct.', secDirect) },
  sites: { construir: (app) => areaDeNumeros(app, 'Este relatório não trouxe a lista de sites.', secSites) },
  itapecompra: { construir: (app) => areaDeNumeros(app, 'Este relatório não trouxe números da itapecompra.', secItapecompra) },
  bilu: {
    antes: (app) => (app.adotados.bilu ? [app.adotados.bilu] : []),
    construir(app) {
      const nos = [cartaoAcessoTela(), cartaoSaudeBilu(app)];
      if (app.estado === 'pronto') nos.push(...secBilu(app.dados));
      else nos.push(...cartaoEstado(app, false));
      return nos;
    },
  },
  compartilhar: { estavel: true, construir: (app) => construirCompartilhar(app), aoMostrar: (app) => app.cp.aoMostrar && app.cp.aoMostrar() },
  servidores: {
    construir(app) {
      const nos = [cartaoSaudeBilu(app), ...cartaoEstado(app, false)];
      if (app.estado === 'pronto') nos.push(...secSistemas(app.dados));
      return nos;
    },
  },
  config: {
    construir: (app) => cartaoNumeros(app),
    depois(app) {
      const a = app.adotados;
      const nos = [];
      if (a.nfcLinhas) nos.push(secao('Cartão NFC'), a.nfcLinhas, a.nfcBotoes, a.nfcMsg, a.nfcCartoes);
      if (a.qr) nos.push(a.qr);
      if (a.nota) nos.push(a.nota);
      if (a.atalhos) nos.push(secao('Atalhos rápidos'), a.atalhos);
      if (a.aviso) nos.push(a.aviso);
      if (a.acoes) nos.push(a.acoes);
      return nos.filter(Boolean);
    },
  },
};

/* ---------- menu (trampolim) ---------- */
function faixaMenu(app) {
  let marca, acao = null;
  switch (app.estado) {
    case 'pronto': {
      const n = pendenciasZe(app.dados).length;
      marca = chip(n ? 'aviso' : 'ok', n ? n + (n === 1 ? ' coisa espera por você' : ' coisas esperam por você') : 'Nada esperando por você');
      if (n) acao = botao('Ver', () => ir(app, 'geral'));
      break;
    }
    case 'carregando': marca = carregando('Abrindo os números…'); break;
    case 'ativar': marca = chip('aviso', 'Números ainda não ativos'); acao = botao('Ativar', () => ativar(app), { ouro: true }); break;
    case 'perdida': marca = chip('erro', 'A chave deste celular não abriu'); acao = botao('Resolver', () => ir(app, 'config')); break;
    default: marca = chip('aviso', (app.espera && app.espera.titulo) || 'Aguardando os números'); acao = botao('Ver', () => ir(app, 'geral'));
  }
  return h('div', { class: 'vd-faixa' }, marca, acao);
}

function construirMenu(app) {
  return [
    faixaMenu(app),
    secao('Áreas'),
    h('div', { class: 'vd-grade' }, AREAS.map((a) => h('button', {
      type: 'button', 'data-area': a.id, class: 'vd-tile' + (a.larga ? ' larga' : '') + (a.destaque ? ' destaque' : ''), onclick: () => ir(app, a.id),
    },
    h('span', { class: 'ico' }, icone(a.ico)),
    h('span', { class: 'tx' }, h('span', { class: 't', text: a.nome }), h('span', { class: 's', text: statusTile(app, a.id) })),
    h('span', { class: 'seta' }, icone('seta'))))),
  ];
}

/* ---------- navegação ---------- */
function desenharTela(app, id) {
  const t = app.telas[id];
  if (!t) return;
  t.sujo = false;
  let nos;
  try { nos = id === 'menu' ? construirMenu(app) : t.def.construir(app); }
  catch (e) {
    console.error('painel: falha ao desenhar a área ' + id, e);
    nos = [h('p', { class: 'vd-erro', role: 'alert', text: 'Esta área falhou ao desenhar. Toque em Atualizar; se continuar, avise o Claude.' })];
  }
  t.corpo.replaceChildren(...nos.flat(Infinity).filter((n) => n != null && n !== false));
}

/** Marca áreas para redesenhar (todas, menos as "estáveis" como Compartilhar, que guardam o que a pessoa digitou). */
function sujar(app, ...ids) {
  const alvo = ids.length ? ids : Object.keys(app.telas);
  for (const id of alvo) {
    const t = app.telas[id];
    if (!t || (t.def.estavel && !ids.length)) continue;
    t.sujo = true;
    if (app.atual === id) desenharTela(app, id);
  }
}

function textoFrescor(app) {
  if (app.estado === 'pronto') return (app.offline ? 'Sem internet · versão de ' : 'Números de ') + quando(app.atualizado);
  if (app.estado === 'carregando') return 'Abrindo os números…';
  return 'Números ainda não ativos';
}

function atualizarBarra(app) {
  if (!app.barra) return;
  const menu = app.atual === 'menu';
  const area = AREAS.find((a) => a.id === app.atual);
  app.bVoltar.hidden = menu;
  app.marca.hidden = !menu;
  app.titulo.textContent = menu ? 'Painel do dono' : (area ? area.nome : '');
  app.sub.textContent = textoFrescor(app);
  app.bAtualizar.classList.toggle('gira', !!app.ocupado);
  app.bAtualizar.disabled = !!app.ocupado;
}

function mostrar(app, id) {
  if (!app.telas[id]) id = 'menu';
  app.atual = id;
  for (const [k, t] of Object.entries(app.telas)) t.el.hidden = k !== id;
  const t = app.telas[id];
  if (t.sujo) desenharTela(app, id);
  atualizarBarra(app);
  const r = app.raiz.getBoundingClientRect();
  if (r.top < 0) window.scrollTo({ top: window.scrollY + r.top - 4, behavior: 'auto' });
  try { app.titulo.focus({ preventScroll: true }); } catch (e) { /* sem foco */ }
  if (t.def.aoMostrar) t.def.aoMostrar(app);
}

/** Abre uma área. Do menu para uma área cria um passo no histórico (o botão voltar do Android volta ao menu). */
function ir(app, id) {
  try {
    if (app.atual === 'menu') history.pushState({ vd: id }, '');
    else history.replaceState({ vd: id }, '');
  } catch (e) { /* sem histórico: segue sem */ }
  mostrar(app, id);
}
function voltar(app) {
  try { if (history.state && history.state.vd) { history.back(); return; } } catch (e) { /* segue */ }
  mostrar(app, 'menu');
}
function bloquear() {
  const l = document.getElementById('privateLock');
  if (l) l.click(); else location.reload();
}
function atualizarTudo(app) {
  checarServidor(app);
  carregarInterativo(app);
  if (app.par) carregar(app); else abrirDados(app);
}

/* ---------- peças da casca ---------- */
function adotar(app) {
  const base = app.raiz.closest('.private-inner') || app.raiz.parentElement;
  const q = (sel) => (base ? base.querySelector(sel) : null);
  const tirar = (el) => { if (el && el.parentNode) el.parentNode.removeChild(el); return el || null; };
  const a = {
    nfcLinhas: tirar(q('.nfc-rows')), nfcBotoes: tirar(q('.panel-btns')), nfcMsg: tirar(q('#cfgMsg')), nfcCartoes: tirar(q('.panel-grid')),
    bilu: tirar(q('.bilu-dl')), atalhos: tirar(q('.private-links')), aviso: tirar(q('.private-warn')), acoes: tirar(q('.panel-actions')),
    qr: tirar(document.getElementById('qrBox')), nota: tirar(document.getElementById('nfcNote')),
  };
  if (base) base.classList.add('vd-casca-pai');
  const caixa = app.raiz.closest('.private-box');
  if (caixa) caixa.classList.add('vd-aberto');
  return a;
}

function criarTela(app, id, def) {
  const antes = (def.antes ? def.antes(app) : []).filter(Boolean);
  const depois = (def.depois ? def.depois(app) : []).filter(Boolean);
  const corpo = h('div', { class: 'vd-corpo-tela' });
  const el = h('section', { class: 'vd-tela', id: 'vd-t-' + id, 'data-tela': id, hidden: true }, ...antes, corpo, ...depois);
  app.corpo.append(el);
  app.telas[id] = { el, corpo, def, sujo: true };
}

function montarCasca(app) {
  const raiz = app.raiz;
  raiz.removeAttribute('aria-live');
  app.adotados = adotar(app);
  const bVoltar = h('button', { type: 'button', class: 'vd-voltar', 'aria-label': 'Voltar ao menu', onclick: () => voltar(app) }, icone('voltar'), h('span', { text: 'Menu' }));
  const marca = h('span', { class: 'vd-marca', 'aria-hidden': 'true' });
  const titulo = h('h2', { class: 'vd-titulo', tabindex: '-1', text: 'Painel do dono' });
  const sub = h('span', { class: 'vd-st' });
  const bAtualizar = h('button', { type: 'button', class: 'vd-ib', 'aria-label': 'Atualizar os números', onclick: () => atualizarTudo(app) }, icone('atualizar'));
  const bBloquear = h('button', { type: 'button', class: 'vd-ib', 'aria-label': 'Bloquear o painel', onclick: bloquear }, icone('cadeado'));
  const barra = h('header', { class: 'vd-bar' }, bVoltar, marca, h('div', { class: 'vd-tt' }, titulo, sub), bAtualizar, bBloquear);
  const corpo = h('div', { class: 'vd-corpo' });
  const pe = h('p', { class: 'vd-versao', text: 'Painel do dono · versão ' + VERSAO_PAINEL });
  raiz.replaceChildren(barra, corpo, pe);
  Object.assign(app, { barra, bVoltar, marca, titulo, sub, bAtualizar, corpo });
  criarTela(app, 'menu', {});
  for (const a of AREAS) criarTela(app, a.id, DEFS[a.id]);
  mostrar(app, 'menu');
}

function novoApp(raiz, chavePainel) {
  return {
    raiz, chavePainel, par: null, estado: 'carregando', dados: null, atualizado: null, offline: false, espera: null, erroAtivar: '',
    ocupado: false, ig: { periodo: 'tudo' }, saude: null, atual: 'menu', telas: {}, adotados: {},
    interativo: null, interativoCarregado: false, tarefasCriadas: [], anConta: 'combinado',
    cp: { tem: !!ler(LS_DONO), modo: ler(LS_DONO) ? 'guardado' : 'sem', codigo: '', verificado: null, erroCodigo: '', trocando: false, convites: null, carregando: false, erroLista: '', ultimo: null, links: {}, aoMostrar: null },
  };
}

/* ---------- Compartilhar: convite vitalício do Bilu (nome completo + telefone + WhatsApp) ---------- */
const ROTULO_STATUS = {
  pending: ['relogio', 'Aguardando ativar'],
  active: ['ok', 'Ativo · vitalício'],
  revoked: ['erro', 'Revogado'],
};

function campo(rotulo, entrada, dica) {
  const id = 'vd-c-' + Math.random().toString(36).slice(2, 9);
  entrada.id = id;
  const erro = h('span', { class: 'vd-erro-campo', id: id + '-e', 'aria-live': 'polite' });
  const aviso = h('span', { class: 'vd-aviso-campo', id: id + '-a', 'aria-live': 'polite' });
  const d = dica ? h('span', { class: 'vd-dica', id: id + '-d', text: dica }) : null;
  entrada.setAttribute('aria-describedby', [d ? id + '-d' : '', id + '-e', id + '-a'].filter(Boolean).join(' '));
  const el = h('div', { class: 'vd-campo' }, h('label', { class: 'rot', for: id, text: rotulo }), entrada, d, erro, aviso);
  return {
    el, entrada,
    erro(msg) { erro.textContent = msg || ''; entrada.setAttribute('aria-invalid', msg ? 'true' : 'false'); },
    aviso(msg) { aviso.textContent = msg || ''; },
  };
}

function construirCompartilhar(app) {
  const cp = app.cp;
  const cCodigo = h('div', { class: 'vd-card', 'data-cp': 'codigo' });
  const cForm = h('div', { class: 'vd-card', 'data-cp': 'form' });
  const cPronto = h('div', { class: 'vd-card vd-pronto', 'data-cp': 'pronto', hidden: true, tabindex: '-1' });
  const cLista = h('div', { class: 'vd-card', 'data-cp': 'lista' });

  const avisarMenu = () => sujar(app, 'menu');

  /* ----- 1. código do dono ----- */
  async function testar() {
    const codigo = await obterCodigo(app);
    if (!codigo) return;
    cp.verificado = 'testando'; desenharCodigo();
    try {
      const d = await apiDono(codigo, 'GET', '/v1/admin/invites');
      cp.verificado = 'ok'; cp.erroCodigo = '';
      cp.convites = Array.isArray(d.invites) ? d.invites : []; cp.erroLista = '';
      desenharLista();
    } catch (e) {
      cp.verificado = e.status === 503 ? 'falta' : e.status === 401 ? 'diferente' : 'erro';
      cp.erroCodigo = e.message;
    }
    desenharCodigo(); avisarMenu();
  }

  async function guardarNovo(codigo, modo) {
    await guardarCodigoDono(app, codigo);
    cp.codigo = codigo; cp.tem = true; cp.modo = modo; cp.verificado = null; cp.erroCodigo = ''; cp.trocando = false;
    cp.convites = null; cp.erroLista = '';
    desenharCodigo(); desenharForm(); desenharLista(); avisarMenu();
  }

  function caixaDoCodigo(codigo) {
    const area = h('textarea', { class: 'vd-codigo', readonly: true, rows: 2, 'aria-label': 'Código do dono', spellcheck: 'false', autocapitalize: 'off' });
    area.value = codigo;
    area.addEventListener('focus', () => area.select());
    const st = h('p', { class: 'vd-msg', role: 'status', 'aria-live': 'polite', style: 'margin:8px 0 0' });
    const b = botao('Copiar código', async () => {
      st.textContent = (await copiar(codigo, area)) ? 'Copiado. Agora cole no Supabase (passo 3 abaixo).' : 'Não consegui copiar sozinho: toque na caixa, segure e escolha copiar.';
    }, { ouro: true, ico: 'copiar' });
    b.style.marginTop = '8px';
    return h('div', null, area, b, st);
  }

  function passosSupabase() {
    const c = (t) => h('code', { class: 'vd-mono', text: t });
    return passos(
      h('span', null, h('b', { text: 'Copie o código' }), ' com o botão acima.'),
      h('span', null, 'No navegador, entre em ', c('supabase.com/dashboard'), ' e abra o projeto ', h('b', { text: 'Bilu' }), '.'),
      h('span', null, 'Menu da esquerda: ', h('b', { text: 'Edge Functions' }), ', depois ', h('b', { text: 'Secrets' }), ', depois ', h('b', { text: 'Add new secret' }), '.'),
      h('span', null, 'Em Name escreva ', c('OWNER_ADMIN_TOKEN'), '. Em Value cole o código. Toque em ', h('b', { text: 'Save' }), '. Se esse nome já existir, toque nele e troque só o valor.'),
      h('span', null, 'Espere 1 minuto, volte aqui e toque em ', h('b', { text: 'Testar com o servidor' }), '.'));
  }

  function formEntrarCodigo(rotuloBotao, aoCancelar) {
    const ent = h('input', { class: 'vd-input', type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', inputmode: 'text', placeholder: 'Cole aqui o código do dono' });
    const f = campo('Código do dono', ent, 'O mesmo que está no Supabase como OWNER_ADMIN_TOKEN (pelo menos 16 letras e números).');
    const ir = async () => {
      const v = validarCodigoDono(ent.value);
      if (!v.ok) { f.erro(v.msg); ent.focus(); return; }
      f.erro('');
      try { await guardarNovo(v.codigo, 'guardado'); await testar(); }
      catch (e) { f.erro('Não consegui guardar neste navegador. Abra o painel no Chrome normal (sem aba anônima).'); }
    };
    ent.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ir(); } });
    return h('div', null, f.el, h('div', { class: 'vd-rodape' }, botao(rotuloBotao, ir, { ouro: true }), aoCancelar ? botao('Cancelar', aoCancelar) : null));
  }

  function chipVerificacao() {
    switch (cp.verificado) {
      case 'ok': return chip('ok', 'Ligado ao servidor');
      case 'testando': return chip('neutro', 'Testando…');
      case 'falta': return chip('aviso', 'Falta colar no Supabase');
      case 'diferente': return chip('erro', 'Diferente do Supabase');
      case 'erro': return chip('aviso', 'Sem resposta agora');
      default: return chip('neutro', 'Guardado neste celular');
    }
  }

  function desenharCodigo() {
    const nos = [];
    if (cp.modo === 'sem') {
      const erroCriar = h('p', { class: 'vd-erro', role: 'alert' });
      nos.push(
        h('div', { class: 'vd-cab' }, h('div', null, h('h5', { text: '1. Código do dono' }), h('p', { class: 'vd-sub', text: 'É a senha que liga este painel ao servidor do Bilu. Você cria uma vez e cola no Supabase.' })), chip('aviso', 'Falta criar')),
        botao('Criar o código para mim', async () => {
          try { await guardarNovo(gerarCodigo(32), 'novo'); }
          catch (e) { erroCriar.textContent = 'Não consegui guardar neste navegador. Abra o painel no Chrome normal (sem aba anônima).'; }
        }, { ouro: true, cheio: true, ico: 'chave' }),
        erroCriar,
        det('Já tenho um código', formEntrarCodigo('Guardar este código')));
    } else if (cp.modo === 'novo') {
      nos.push(
        h('div', { class: 'vd-cab' }, h('div', null, h('h5', { text: '1. Código do dono criado' }), h('p', { class: 'vd-sub', text: 'Já ficou guardado, trancado neste celular. Falta colar o mesmo código no Supabase.' })), chipVerificacao()),
        caixaDoCodigo(cp.codigo),
        passosSupabase(),
        h('div', { class: 'vd-aviso' }, h('strong', { text: 'Segredo: ' }), 'não mande esse código no chat, no WhatsApp nem para ninguém. Ele só vai em dois lugares: aqui e no Supabase.'),
        cp.erroCodigo ? h('p', { class: 'vd-erro', role: 'alert', text: cp.erroCodigo }) : null,
        h('div', { class: 'vd-rodape' },
          botao(cp.verificado === 'testando' ? 'Testando…' : 'Testar com o servidor', () => testar(), { ouro: true, ico: 'atualizar' }),
          cp.verificado === 'ok' ? botao('Pronto, esconder o código', () => { cp.modo = 'guardado'; desenharCodigo(); }) : null));
    } else {
      const mais = det('Mais opções do código',
        h('p', { text: 'O código fica trancado neste celular pela senha do painel. Ele precisa ser igual ao OWNER_ADMIN_TOKEN do Supabase.' }),
        h('div', { class: 'vd-rodape' },
          botao('Mostrar o código', async () => { const c = await obterCodigo(app); if (c) { cp.modo = 'novo'; desenharCodigo(); } }, { ico: 'olho' }),
          botao('Trocar o código', () => { cp.trocando = true; desenharCodigo(); }, { ico: 'chave' })),
        botaoComConfirmacao('Esquecer o código deste celular', 'Apagar o código deste celular? Os convites continuam valendo; para gerar novos, você cola o código de novo.', 'Sim, apagar', () => {
          apagar(LS_DONO); cp.codigo = ''; cp.tem = false; cp.modo = 'sem'; cp.verificado = null; cp.convites = null; cp.erroCodigo = '';
          desenharCodigo(); desenharForm(); desenharLista(); avisarMenu();
        }));
      nos.push(
        h('div', { class: 'vd-linha-codigo' },
          h('div', null, h('h5', { text: 'Código do dono' }), h('p', { class: 'vd-sub', style: 'margin:0', text: 'Liga este painel ao servidor do Bilu.' })),
          chipVerificacao()),
        cp.erroCodigo ? h('p', { class: 'vd-erro', role: 'alert', text: cp.erroCodigo }) : null,
        cp.verificado === 'falta' || cp.verificado === 'diferente' ? passosSupabase() : null,
        cp.trocando ? formEntrarCodigo('Guardar o código novo', () => { cp.trocando = false; desenharCodigo(); }) : null,
        h('div', { class: 'vd-rodape' }, botao(cp.verificado === 'testando' ? 'Testando…' : 'Testar com o servidor', () => testar(), { ico: 'atualizar' })),
        mais);
    }
    cCodigo.replaceChildren(...nos.filter(Boolean));
  }

  /* ----- 2. cadastrar a pessoa ----- */
  const entNome = h('input', { class: 'vd-input', type: 'text', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', maxlength: String(MAX_NOME), enterkeyhint: 'next', placeholder: 'Ex.: Maria da Silva' });
  const entFone = h('input', { class: 'vd-input', type: 'tel', autocomplete: 'off', inputmode: 'tel', enterkeyhint: 'done', placeholder: '(15) 99999-9999' });
  const fNome = campo('Nome completo', entNome, 'Nome e sobrenome, do jeito que a pessoa vai digitar para ativar.');
  const fFone = campo('Telefone com DDD (WhatsApp)', entFone, 'É para onde vai o convite. A pessoa confirma o mesmo número.');
  const msgForm = h('p', { class: 'vd-erro', role: 'alert' });
  const bGerar = botao('Gerar link vitalício', () => gerar(), { ouro: true, cheio: true, ico: 'link' });

  entNome.addEventListener('blur', () => {
    if (!entNome.value.trim()) return fNome.erro('');
    const v = validarNome(entNome.value);
    if (v.ok) entNome.value = v.nome;
    fNome.erro(v.ok ? '' : v.msg);
  });
  entNome.addEventListener('input', () => { if (entNome.getAttribute('aria-invalid') === 'true' && validarNome(entNome.value).ok) fNome.erro(''); });
  entNome.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); entFone.focus(); } });
  entFone.addEventListener('input', () => {
    const antes = entFone.value;
    const novo = formatarFone(antes);
    if (novo !== antes) { entFone.value = novo; try { entFone.setSelectionRange(novo.length, novo.length); } catch (e) { /* alguns teclados não deixam */ } }
    const v = validarFone(novo);
    if (v.ok) { fFone.erro(''); fFone.aviso(v.aviso); } else fFone.aviso('');
  });
  entFone.addEventListener('blur', () => {
    if (!entFone.value.trim()) { fFone.erro(''); fFone.aviso(''); return; }
    const v = validarFone(entFone.value);
    fFone.erro(v.ok ? '' : v.msg); fFone.aviso(v.ok ? v.aviso : '');
  });
  entFone.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); gerar(); } });

  function desenharForm() {
    cForm.replaceChildren(...[
      h('div', { class: 'vd-cab' }, h('div', null, h('h5', { text: '2. Cadastrar quem vai ganhar o Bilu' }), h('p', { class: 'vd-sub', text: 'Acesso vitalício e gratuito. Um convite por pessoa.' })), icone('link')),
      fNome.el, fFone.el,
      cp.tem ? null : h('div', { class: 'vd-aviso' }, h('strong', { text: 'Antes: ' }), 'crie o código do dono no passo 1. Sem ele o servidor não gera o link.'),
      h('div', { style: 'margin-top:14px' }, bGerar), msgForm,
      h('p', { class: 'vd-dica', style: 'margin-top:10px', text: 'Nome e telefone vão direto para o servidor do Bilu, por conexão segura. Não ficam guardados nesta página.' }),
    ].filter(Boolean));
    const svg = cForm.querySelector('.vd-cab > svg');
    if (svg) svg.setAttribute('class', 'vd-cab-ico');
  }

  async function gerar() {
    msgForm.textContent = '';
    const vn = validarNome(entNome.value);
    const vf = validarFone(entFone.value);
    if (vn.ok) entNome.value = vn.nome;
    fNome.erro(vn.ok ? '' : vn.msg);
    fFone.erro(vf.ok ? '' : vf.msg); fFone.aviso(vf.ok ? vf.aviso : '');
    if (!vn.ok) { entNome.focus(); return; }
    if (!vf.ok) { entFone.focus(); return; }
    const codigo = await obterCodigo(app);
    if (!codigo) {
      msgForm.textContent = 'Falta o código do dono. Crie no passo 1, logo acima.';
      cCodigo.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    bGerar.disabled = true; bGerar.querySelector('span').textContent = 'Gerando o link…';
    try {
      const d = await apiDono(codigo, 'POST', '/v1/admin/invites', { name: vn.nome, phone: vf.digitos });
      const url = urlSegura(d.invite_url);
      if (!url) throw new Error('O servidor não devolveu o link. Tente de novo.');
      const inv = d.invite || {};
      cp.verificado = 'ok'; cp.erroCodigo = '';
      if (inv.id) { cp.links[inv.id] = url; guardarLinks(app, cp.links).catch(() => {}); }
      cp.ultimo = { nome: vn.nome, fone: vf, url, id: inv.id || null };
      if (Array.isArray(cp.convites) && inv.id) cp.convites = [inv, ...cp.convites.filter((x) => x.id !== inv.id)];
      entNome.value = ''; entFone.value = ''; fNome.erro(''); fFone.erro(''); fFone.aviso('');
      desenharPronto(); desenharLista(); desenharCodigo(); avisarMenu();
      if (!Array.isArray(cp.convites)) carregarLista();
    } catch (e) {
      if (e.status === 401) { cp.verificado = 'diferente'; cp.erroCodigo = e.message; desenharCodigo(); }
      if (e.status === 503) { cp.verificado = 'falta'; cp.erroCodigo = e.message; desenharCodigo(); }
      msgForm.textContent = e.message;
    }
    bGerar.disabled = false; bGerar.querySelector('span').textContent = 'Gerar link vitalício';
  }

  /* ----- 3. convite pronto: mensagem + WhatsApp ----- */
  function botaoWhats(internacional, mensagem, rotulo, opcoes = {}) {
    const a = h('a', { class: 'vd-btn vd-wa' + (opcoes.cheio ? ' cheio' : ' peq'), target: '_blank', rel: 'noopener noreferrer' }, icone('whatsapp'), h('span', { text: rotulo }));
    a.href = linkWhatsApp(internacional, mensagem);
    return a;
  }

  function desenharPronto() {
    const u = cp.ultimo;
    if (!u) { cPronto.hidden = true; cPronto.replaceChildren(); return; }
    const primeiro = primeiroNome(u.nome);
    const txt = h('textarea', { class: 'vd-input vd-msg-wa', rows: 9, 'aria-label': 'Mensagem do convite (pode editar)', spellcheck: 'true' });
    txt.value = montarMensagem({ nome: u.nome, url: u.url });
    const wa = botaoWhats(u.fone.internacional, txt.value, 'Enviar no WhatsApp para ' + primeiro, { cheio: true });
    txt.addEventListener('input', () => { wa.href = linkWhatsApp(u.fone.internacional, txt.value); });
    const st = h('p', { class: 'vd-msg', role: 'status', 'aria-live': 'polite', style: 'margin:8px 0 0' });
    const linhaBotoes = h('div', { class: 'vd-rodape' },
      botao('Copiar mensagem', async () => { st.textContent = (await copiar(txt.value, txt)) ? 'Mensagem copiada.' : 'Não consegui copiar: toque na mensagem, segure e copie.'; }, { ico: 'copiar' }),
      botao('Copiar só o link', async () => { st.textContent = (await copiar(u.url)) ? 'Link copiado.' : 'Não consegui copiar o link.'; }, { ico: 'link' }),
      typeof navigator.share === 'function' ? botao('Outros apps', async () => {
        try { await navigator.share({ text: txt.value }); } catch (e) { /* a pessoa fechou a janela */ }
      }, { ico: 'enviar' }) : null);
    cPronto.replaceChildren(...[
      h('div', { class: 'vd-cab' }, h('div', null, h('h5', { text: 'Convite pronto para ' + u.nome }), h('p', { class: 'vd-sub', text: u.fone.formatado })), chip('ok', 'Link vitalício criado')),
      h('p', { class: 'vd-txt', style: 'margin:0 0 10px', text: 'Toque no botão verde: a conversa com ' + primeiro + ' abre com a mensagem já escrita. Lá, é só tocar em enviar.' }),
      wa,
      u.fone.aviso ? h('p', { class: 'vd-aviso-campo', text: u.fone.aviso + ' Se não abrir, copie a mensagem e mande por outro app.' }) : null,
      h('label', { class: 'vd-rot', style: 'display:block;margin:14px 0 6px', text: 'Mensagem (pode editar antes de enviar)' }), txt,
      linhaBotoes, st,
      h('div', { class: 'vd-aviso' }, h('strong', { text: 'Celular Android? ' }), 'mande também o app: na área Bilu deste painel toque em Baixar e envie o arquivo nessa mesma conversa. No iPhone não precisa: o convite tem o botão "Tenho iPhone".'),
      h('p', { class: 'vd-dica', style: 'margin-top:10px', text: 'O link completo só aparece agora. Ele também ficou trancado neste celular, para você reenviar pela lista abaixo.' }),
      h('div', { class: 'vd-rodape' }, botao('Cadastrar outra pessoa', () => { cp.ultimo = null; desenharPronto(); entNome.focus(); }, { ico: 'voltar' })),
    ].filter(Boolean));
    cPronto.hidden = false;
    requestAnimationFrame(() => { cPronto.scrollIntoView({ behavior: 'smooth', block: 'start' }); try { cPronto.focus({ preventScroll: true }); } catch (e) { /* sem foco */ } });
  }

  /* ----- 4. quem tem acesso ----- */
  async function carregarLista() {
    const codigo = await obterCodigo(app);
    if (!codigo) { desenharLista(); return; }
    cp.carregando = true; cp.erroLista = ''; desenharLista();
    try {
      const d = await apiDono(codigo, 'GET', '/v1/admin/invites');
      cp.convites = Array.isArray(d.invites) ? d.invites : [];
      cp.verificado = 'ok'; cp.erroCodigo = '';
    } catch (e) {
      cp.erroLista = e.message;
      if (e.status === 401) cp.verificado = 'diferente';
      else if (e.status === 503) cp.verificado = 'falta';
      if (e.status === 401 || e.status === 503) cp.erroCodigo = e.message;
    }
    cp.carregando = false;
    desenharLista(); desenharCodigo(); avisarMenu();
  }

  async function revogar(inv, msgEl) {
    const codigo = await obterCodigo(app);
    if (!codigo) return;
    try {
      const d = await apiDono(codigo, 'POST', '/v1/admin/invites/revoke', { id: inv.id });
      const novo = d.invite || { ...inv, status: 'revoked' };
      cp.convites = (cp.convites || []).map((x) => (x.id === inv.id ? { ...x, ...novo } : x));
      delete cp.links[inv.id]; guardarLinks(app, cp.links).catch(() => {});
      desenharLista(); avisarMenu();
    } catch (e) { msgEl.textContent = e.message; }
  }

  function pessoa(inv) {
    const [tipo, rotulo] = ROTULO_STATUS[inv.status] || ['neutro', inv.status || '—'];
    const nome = typeof inv.name === 'string' && inv.name ? inv.name : 'Sem nome';
    const fone = validarFone(inv.phone || '');
    const datas = inv.status === 'active' && inv.activated_at ? 'Ativou em ' + quando(inv.activated_at) : inv.created_at ? 'Convite de ' + quando(inv.created_at) : '';
    const msgEl = h('p', { class: 'vd-erro', role: 'alert' });
    const acoes = [];
    const link = cp.links[inv.id];
    if (inv.status === 'pending' && link && fone.ok) acoes.push(botaoWhats(fone.internacional, montarMensagem({ nome, url: link }), 'Reenviar no WhatsApp'));
    if (inv.status !== 'revoked') {
      acoes.push(botaoComConfirmacao('Revogar', 'Revogar o acesso de ' + nome + '? O Bilu dessa pessoa para de funcionar na hora.', 'Sim, revogar', () => revogar(inv, msgEl)));
    }
    return h('li', { class: 'vd-pessoa' + (inv.status === 'revoked' ? ' revogado' : '') },
      h('span', { class: 'av', 'aria-hidden': 'true', text: iniciais(nome) }),
      h('div', { class: 'info' },
        h('div', { class: 'nm', text: nome }),
        h('div', { class: 'tel', text: fone.ok ? fone.formatado : formatarFone(inv.phone || '') || '—' }),
        h('div', { class: 'meta' }, chip(tipo, rotulo), datas ? h('span', { class: 'vd-quando', text: datas }) : null)),
      acoes.length ? h('div', { class: 'acoes' }, ...acoes) : null,
      msgEl);
  }

  function desenharLista() {
    const cab = h('div', { class: 'vd-cab' },
      h('div', null, h('h5', { text: '3. Quem tem acesso' }), h('p', { class: 'vd-sub', text: 'Situação de cada convite, direto do servidor do Bilu.' })),
      cp.tem ? h('button', { type: 'button', class: 'vd-ib', 'aria-label': 'Atualizar a lista', onclick: () => carregarLista() }, icone('atualizar')) : null);
    let corpo;
    if (!cp.tem) corpo = vazio('A lista aparece depois do código do dono (passo 1).');
    else if (cp.carregando) corpo = carregando('Buscando a lista…');
    else if (cp.erroLista && !Array.isArray(cp.convites)) corpo = h('div', null, h('p', { class: 'vd-erro', role: 'alert', text: cp.erroLista }), h('div', { class: 'vd-rodape' }, botao('Tentar de novo', () => carregarLista(), { ico: 'atualizar' })));
    else if (!Array.isArray(cp.convites)) corpo = h('div', { class: 'vd-rodape', style: 'margin-top:0' }, botao('Ver quem tem acesso', () => carregarLista(), { ico: 'atualizar' }));
    else if (!cp.convites.length) corpo = vazio('Ninguém tem convite ainda. Cadastre a primeira pessoa no passo 2.');
    else {
      const n = (st) => cp.convites.filter((x) => x.status === st).length;
      corpo = h('div', null,
        h('div', { class: 'vd-resumo' }, chip('ok', n('active') + (n('active') === 1 ? ' ativo' : ' ativos')), chip('relogio', n('pending') + ' aguardando'), n('revoked') ? chip('erro', n('revoked') + (n('revoked') === 1 ? ' revogado' : ' revogados')) : null),
        cp.erroLista ? h('p', { class: 'vd-erro', role: 'alert', text: cp.erroLista }) : null,
        h('ul', { class: 'vd-pessoas' }, cp.convites.map(pessoa)));
    }
    cLista.replaceChildren(cab, corpo);
  }

  /* ----- como a pessoa ativa ----- */
  const comoAtiva = det('Como a pessoa ativa o convite',
    passos(
      'Ela abre o link que chegou no WhatsApp.',
      'Digita o nome completo e o telefone iguais aos que você cadastrou e toca em Confirmar e ativar.',
      'Android: com o app Bilu instalado (o arquivo que você mandou), toca em Abrir o Bilu e confirma. iPhone: toca em Tenho iPhone, abre no Safari e adiciona à Tela de Início.',
      'Pronto: aqui a situação muda de Aguardando para Ativo. Trocou de celular? Revogue e mande um convite novo.'));

  /* ----- montar ----- */
  cp.aoMostrar = () => { if (cp.tem && cp.convites == null && !cp.carregando) carregarLista(); };
  desenharCodigo(); desenharForm(); desenharLista();
  lerLinks(app).then((m) => { cp.links = m || {}; if (Array.isArray(cp.convites)) desenharLista(); });
  if (cp.tem) {
    // Guardado com outra senha do painel (a senha foi trocada)? Então não abre: volta para o passo 1.
    lerCodigoDono(app).then((c) => {
      if (c) { cp.codigo = c; return; }
      cp.tem = false; cp.modo = 'sem'; cp.convites = null;
      desenharCodigo(); desenharForm(); desenharLista(); avisarMenu();
    });
  }
  return [
    h('p', { class: 'vd-txt', style: 'margin:0 0 12px', text: 'Dê o Bilu de presente, grátis e para sempre: cadastre a pessoa, gere o link e mande pelo WhatsApp.' }),
    cCodigo, cForm, cPronto, cLista, comoAtiva,
  ];
}

/* ---------- início ---------- */
function injetarCss() {
  const u = new URL('./dashboard.css', import.meta.url);
  u.search = new URL(import.meta.url).search; // mesma versão do módulo, para o celular não usar o estilo velho
  if (document.querySelector('link[data-vcp-dash]')) return Promise.resolve();
  return new Promise((ok) => {
    const l = h('link', { rel: 'stylesheet', href: u.href, 'data-vcp-dash': '1' });
    l.addEventListener('load', ok); l.addEventListener('error', ok);
    document.head.append(l);
    setTimeout(ok, 1500);
  });
}

// Chamado pelo painel logo depois que a senha abriu. `chavePainel` é a chave AES-GCM (não extraível) da senha.
export async function iniciar(raiz, chavePainel) {
  await injetarCss();
  raiz.classList.add('vcp-dash');
  if (!chavePainel) { raiz.replaceChildren(h('p', { class: 'vd-erro', text: 'Abra o painel com a senha para ver o dashboard.' })); return; }
  const app = novoApp(raiz, chavePainel);
  try { if (history.state && history.state.vd) history.replaceState(null, ''); } catch (e) { /* sem histórico */ }
  montarCasca(app);
  window.addEventListener('popstate', (ev) => {
    const id = ev.state && ev.state.vd;
    mostrar(app, id && app.telas[id] ? id : 'menu');
  });
  checarServidor(app);
  carregarInterativo(app);
  await abrirDados(app);
}
