// Dashboard Vibe — tela dentro do Painel do Zé (links/index.html).
// Só roda depois que a senha do painel abriu. Os números chegam cifrados (dados.enc.json) e são abertos aqui,
// no celular, com a chave privada do aparelho (trancada pela senha do painel). Nada de dado passa por servidor.
// Todo texto que vem dos dados entra na tela por textContent (nunca innerHTML).
import { PREFIXO, b64u, deb64u, gerarParDeChaves, importarPrivada, decifrar } from './cripto.js';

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
  return h('button', { type: 'button', class: 'vd-btn' + (ouro ? ' ouro' : '') + (cheio ? ' cheio' : ''), onclick }, ico ? icone(ico) : null, h('span', { text: rotulo }));
}

/* ---------- seções do dashboard ---------- */
function secPendencias(d) {
  const todas = Array.isArray(d.pendencias) ? d.pendencias : [];
  const meus = todas.filter((p) => p.quem === 'Zé');
  const outros = todas.filter((p) => p.quem !== 'Zé');
  const lista = (itens) => h('ul', { class: 'vd-lista' }, itens.map((p) => h('li', null, h('span', { class: 'pt' }), h('span', { text: p.texto }), p.quem !== 'Zé' ? h('span', { class: 'vd-quem', text: p.quem }) : null)));
  const nos = [secao('Precisa de você'), cartao(null, null, meus.length ? lista(meus) : vazio('Nada esperando por você agora.'))];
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
  const nos = [secao('Instagram ' + (ig.conta || ''))];

  const ini = ig.seguidores_inicio;
  const delta = ini && typeof ig.seguidores === 'number' ? ig.seguidores - ini.v : null;
  nos.push(h('div', { class: 'vd-card' },
    h('div', { class: 'vd-hero' },
      h('div', null,
        h('div', { class: 'vd-rot', text: 'Seguidores' }),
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
  const nos = [secao('Pedidos de site (Direct)'), h('div', { class: 'vd-card' },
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
  const nos = [secao('Muse e vídeos')];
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
  return [secao('Sites e clientes'), cartao(null, null, tabela([{ t: 'Projeto' }, { t: 'Situação' }, { t: 'Mudou', num: true }],
    d.sites.map((x) => [h('span', null, x.nome, x.tipo ? h('div', { class: 'vd-quando', text: x.tipo }) : null), chip(x.estado || 'neutro', x.situacao || '—'), x.atualizado ? dd(x.atualizado) : '—'])))];
}

function secItapecompra(d) {
  const v = d.itapecompra;
  if (!v) return [];
  const link = urlSegura(v.link);
  const nos = [secao('itapecompra'), h('div', { class: 'vd-card' },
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
  return [secao('Bilu'), cartao(null, null, kv(linhas))];
}


/* ---------- Compartilhar: convite vitalício gratuito do Bilu ---------- */
const BILU_API = 'https://bkvyguvlebtrznqsyaob.supabase.co/functions/v1/bilu-chat';
const LS_DONO = 'vcp-dash-dono-v1';
async function guardarCodigoDono(ctx, codigo) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: ENC.encode('vcp-dash-dono') },
    ctx.chavePainel, ENC.encode(codigo)));
  guardar(LS_DONO, { iv: b64u(iv), data: b64u(ct) });
}
async function lerCodigoDono(ctx) {
  const g = ler(LS_DONO); if (!g) return '';
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: deb64u(g.iv), additionalData: ENC.encode('vcp-dash-dono') },
      ctx.chavePainel, deb64u(g.data));
    return new TextDecoder().decode(pt);
  } catch (e) { return ''; }
}
async function apiDono(codigo, metodo, caminho, corpo) {
  const r = await fetch(BILU_API + caminho, {
    method: metodo,
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + codigo },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.message || ('Erro ' + r.status));
  return d;
}
function secCompartilhar(ctx) {
  const corpo = h('div');
  const msg = h('p', { class: 'vd-msg', role: 'status', 'aria-live': 'polite' });
  const nome = h('input', { class: 'vd-codigo', type: 'text', placeholder: 'Nome da pessoa', autocomplete: 'off', style: 'margin-bottom:8px' });
  const fone = h('input', { class: 'vd-codigo', type: 'tel', placeholder: 'Telefone com DDD', autocomplete: 'off', style: 'margin-bottom:8px' });
  const codigo = h('input', { class: 'vd-codigo', type: 'password', placeholder: 'Código do dono (só na primeira vez)', autocomplete: 'off', style: 'margin-bottom:8px' });
  const linkBox = h('textarea', { class: 'vd-codigo', readonly: true, rows: 2, 'aria-label': 'Link do convite', spellcheck: 'false', style: 'display:none;margin-top:10px' });
  let codigoSalvo = '';
  async function comCodigo() {
    if (codigo.value.trim()) { codigoSalvo = codigo.value.trim(); await guardarCodigoDono(ctx, codigoSalvo); codigo.value = ''; }
    if (!codigoSalvo) codigoSalvo = await lerCodigoDono(ctx);
    if (!codigoSalvo) throw new Error('Coloque o código do dono (o mesmo do secret OWNER_ADMIN_TOKEN no Supabase).');
    return codigoSalvo;
  }
  async function listar() {
    try {
      const d = await apiDono(await comCodigo(), 'GET', '/v1/admin/invites');
      const rot = { pending: 'aguardando ativar', active: 'ativo · grátis para sempre', revoked: 'revogado' };
      const linhas = (d.invites || []).map((i) => [
        h('span', null, i.name, h('div', { class: 'vd-quando', text: i.phone })),
        chip(i.status === 'active' ? 'ok' : i.status === 'revoked' ? 'erro' : 'aviso', rot[i.status] || i.status),
        i.status === 'revoked' ? '—' : botao('Revogar', async () => {
          if (!confirm('Revogar o acesso vitalício de ' + i.name + '?')) return;
          try { await apiDono(await comCodigo(), 'POST', '/v1/admin/invites/revoke', { id: i.id }); msg.textContent = 'Revogado.'; listar(); }
          catch (e) { msg.textContent = e.message; }
        }),
      ]);
      corpo.replaceChildren(linhas.length
        ? tabela([{ t: 'Quem tem acesso' }, { t: 'Situação' }, { t: '' }], linhas)
        : vazio('Ninguém com convite ainda.'));
    } catch (e) { corpo.replaceChildren(vazio(e.message)); }
  }
  const gerar = botao('Gerar link vitalício', async () => {
    gerar.disabled = true; msg.textContent = '';
    try {
      const d = await apiDono(await comCodigo(), 'POST', '/v1/admin/invites',
        { name: nome.value.trim(), phone: fone.value.trim() });
      linkBox.style.display = ''; linkBox.value = d.invite_url;
      msg.textContent = (await copiar(d.invite_url, linkBox))
        ? 'Link copiado. Mande para a pessoa: ela confirma nome e telefone e usa grátis para sempre.'
        : 'Link gerado abaixo: toque, segure e copie.';
      nome.value = ''; fone.value = ''; listar();
    } catch (e) { msg.textContent = e.message; }
    gerar.disabled = false;
  }, { ouro: true, cheio: true, ico: 'chave' });
  const ver = botao('Ver quem tem acesso', listar, { ico: 'atualizar' });
  lerCodigoDono(ctx).then((c) => { if (c) { codigoSalvo = c; codigo.placeholder = 'Código do dono já guardado neste aparelho'; listar(); } });
  return [secao('Compartilhar Bilu grátis para sempre'),
    h('div', { class: 'vd-card' },
      h('p', { class: 'vd-sub', text: 'Cadastre nome e telefone, gere o link único e mande para a pessoa. Ela confirma o mesmo nome e telefone para ativar. Nome e telefone ficam só no servidor do Bilu, nunca nesta página.' }),
      nome, fone, codigo, gerar,
      h('div', { class: 'vd-rodape' }, ver), linkBox, msg, corpo)];
}

function secSistemas(d) {
  const nos = [];
  if (Array.isArray(d.automacoes) && d.automacoes.length) {
    nos.push(secao('Automações'), cartao(null, null, tabela([{ t: 'Tarefa' }, { t: 'Quando' }, { t: 'Estado' }],
      d.automacoes.map((x) => [x.nome, h('span', null, x.quando || '—', x.proxima ? h('div', { class: 'vd-quando', text: 'próxima ' + quando(x.proxima) }) : null), chip(x.estado || 'neutro', x.situacao || '—')]))));
  }
  if (Array.isArray(d.servidores) && d.servidores.length) {
    nos.push(secao('Servidores e bancos'), cartao(null, null, tabela([{ t: 'Sistema' }, { t: 'Estado' }],
      d.servidores.map((x) => [h('span', null, x.nome, x.nota ? h('div', { class: 'vd-quando', text: x.nota }) : null), chip(x.estado || 'neutro', x.situacao || '—')]))));
  }
  return nos;
}

/* ---------- telas ---------- */
async function copiar(texto, caixa) {
  try { await navigator.clipboard.writeText(texto); return true; } catch (e) { /* tenta o jeito antigo */ }
  try { caixa.focus(); caixa.select(); return document.execCommand('copy'); } catch (e) { return false; }
}
function blocoCodigo(ctx) {
  const area = h('textarea', { class: 'vd-codigo', readonly: true, rows: 4, 'aria-label': 'Código público deste aparelho', spellcheck: 'false' });
  area.value = ctx.par.codigo;
  area.addEventListener('focus', () => area.select());
  const aviso = h('p', { class: 'vd-msg', role: 'status', 'aria-live': 'polite' });
  const b = botao('Copiar código', async () => { aviso.textContent = (await copiar(ctx.par.codigo, area)) ? 'Copiado. Agora cole no chat com o Claude.' : 'Não consegui copiar sozinho: toque na caixa, segure e escolha copiar.'; }, { ouro: true, cheio: true, ico: 'chave' });
  b.style.marginTop = '10px';
  return h('div', null, area, b, aviso);
}
const carregando = (txt) => h('div', { class: 'vd-load' }, h('span', { class: 'vd-spin' }), h('span', { text: txt }));

function telaAtivar(ctx, erro) {
  const msg = h('p', { class: 'vd-erro', role: 'alert', text: erro || '' });
  const b = botao('Ativar dashboard', async () => {
    b.disabled = true; msg.textContent = '';
    try { await criarChave(ctx); await abrir(ctx); }
    catch (e) { b.disabled = false; msg.textContent = 'Não consegui guardar a chave neste navegador (aba anônima ou armazenamento bloqueado). Abra o painel no Chrome normal e tente de novo.'; }
  }, { ouro: true, cheio: true });
  ctx.raiz.replaceChildren(h('div', { class: 'vd-card' }, h('h5', { text: 'Dashboard Vibe' }),
    h('p', { class: 'vd-sub', text: 'Seus números da Vibe Coding, do Instagram e da itapecompra, num lugar só.' }),
    h('div', { class: 'vd-aviso', style: 'margin:0 0 12px' }, h('strong', { text: 'Como é protegido: ' }), 'os números ficam cifrados no GitHub e só abrem neste celular, depois da senha do painel. Ao ativar, o celular cria uma chave só dele. Ninguém mais consegue ler, nem eu sem essa chave.'),
    b, msg), ...secCompartilhar(ctx));
}

function telaChavePerdida(ctx) {
  ctx.raiz.replaceChildren(h('div', { class: 'vd-card' }, h('h5', { text: 'A chave deste aparelho não abriu' }),
    h('p', { class: 'vd-sub', text: 'Isso acontece quando a senha do painel foi trocada. Sem problema: gere uma chave nova e mande o código novo para o Claude.' }),
    botao('Gerar chave nova', async () => { apagar(LS_CHAVE); apagar(LS_CACHE); telaAtivar(ctx); }, { ouro: true, cheio: true })), ...secCompartilhar(ctx));
}

function telaEspera(ctx, titulo, texto) {
  ctx.raiz.replaceChildren(h('div', { class: 'vd-card' }, h('h5', { text: titulo }), h('p', { class: 'vd-sub', text: texto }),
    h('div', { class: 'vd-aviso', style: 'margin:0 0 4px' }, h('strong', { text: 'O que fazer: ' }), 'copie o código abaixo e cole no chat com o Claude. Ele é só a parte pública da chave: não abre nada sozinho e não é segredo.'),
    blocoCodigo(ctx), h('div', { class: 'vd-rodape' }, botao('Atualizar', () => carregar(ctx), { ico: 'atualizar' }))), ...secCompartilhar(ctx));
}

function rodape(ctx) {
  return h('details', { class: 'vd-det' }, h('summary', { text: 'Como é protegido e este aparelho' }),
    h('div', { class: 'corpo' },
      h('p', null, h('strong', { text: 'Cifrado de ponta a ponta. ' }), 'O arquivo com os números é público no GitHub, mas só abre com a chave privada deste celular. A chave fica trancada pela senha do painel.'),
      h('p', null, h('strong', { text: 'Sem dado de cliente. ' }), 'Totais e contagens ficam cifrados. Na tela Compartilhar, nome e telefone dos convites vêm do servidor do Bilu só depois da senha e do código do dono; Pix e conversa nunca entram.'),
      h('p', null, h('strong', { text: 'Trocou de celular ou de senha? ' }), 'Ative de novo e mande o código novo para o Claude.'),
      blocoCodigo(ctx),
      h('div', { class: 'vd-rodape' }, botao('Gerar chave nova (apaga esta)', () => { if (confirm('Gerar uma chave nova neste aparelho? A antiga deixa de abrir o dashboard até o Claude receber o código novo.')) { apagar(LS_CHAVE); apagar(LS_CACHE); telaAtivar(ctx); } }))));
}

function telaDashboard(ctx, d, atualizado, offline) {
  const estado = { periodo: 'tudo' };
  const miolo = h('div');
  const desenhar = () => {
    miolo.replaceChildren(...secPendencias(d), ...secInstagram(d, estado, desenhar), ...secDirect(d), ...secConteudo(d), ...secSites(d), ...secItapecompra(d), ...secBilu(d), ...secCompartilhar(ctx), ...secSistemas(d));
  };
  desenhar();
  const topo = h('div', { class: 'vd-topo' },
    h('span', { class: 'vd-quando', text: (offline ? 'Sem internet: mostrando a última versão · ' : 'Atualizado em ') + quando(atualizado) }),
    h('div', { class: 'vd-btns' }, botao('Atualizar', () => carregar(ctx), { ico: 'atualizar' })));
  ctx.raiz.replaceChildren(topo, miolo, rodape(ctx));
}

async function carregar(ctx) {
  ctx.raiz.replaceChildren(carregando('Abrindo o dashboard…'));
  let env, offline = false;
  try {
    env = await buscarEnvelope();
    guardar(LS_CACHE, env);
  } catch (e) {
    if (e.http === 404) return telaEspera(ctx, 'Quase pronto', 'O Claude ainda não publicou o primeiro relatório. Assim que ele publicar, toque em Atualizar.');
    env = ler(LS_CACHE);
    offline = true;
    if (!env) return telaEspera(ctx, 'Sem conexão', 'Não consegui buscar os dados agora. Confira a internet e toque em Atualizar.');
  }
  let r;
  try {
    r = await decifrar(env, ctx.par.privada, ctx.par.raw);
  } catch (e) {
    if (e.codigo === 'sem_destinatario') return telaEspera(ctx, 'Este aparelho ainda não está na lista', 'O Claude precisa cadastrar o código deste celular antes de publicar para ele.');
    return telaEspera(ctx, 'Não consegui abrir os dados', 'O arquivo existe, mas esta chave não abriu. Se você gerou chave nova, mande o código novo ao Claude.');
  }
  try {
    telaDashboard(ctx, r.dados, r.atualizado, offline);
  } catch (e) {
    console.error('dashboard: falha ao desenhar', e);
    ctx.raiz.replaceChildren(h('p', { class: 'vd-erro', role: 'alert', text: 'Os dados abriram, mas uma parte do dashboard falhou ao desenhar. Avise o Claude.' }));
  }
}

async function abrir(ctx) {
  const g = ler(LS_CHAVE);
  if (!g || g.v !== 1) return telaAtivar(ctx);
  try { ctx.par = await abrirChave(g, ctx.chavePainel); }
  catch (e) { return telaChavePerdida(ctx); }
  return carregar(ctx);
}

function injetarCss() {
  const href = new URL('./dashboard.css', import.meta.url).href;
  if (document.querySelector('link[data-vcp-dash]')) return Promise.resolve();
  return new Promise((ok) => {
    const l = h('link', { rel: 'stylesheet', href, 'data-vcp-dash': '1' });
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
  await abrir({ raiz, chavePainel, par: null });
}
