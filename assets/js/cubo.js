/**
 * O cubo dourado da Vibe Coding Process, desenhado em canvas 2D
 * (depois o motor de letras transforma o desenho em caracteres).
 */

/** Frases nas faces do cubo ("|" quebra a linha). Frente: SAI DA CAIXA · lado: A IA TRABALHA · topo: VCP. */
export const FRASES_CUBO = ['VOCÊ|VENDE', 'SAI DA|CAIXA', 'SITES|APPS', 'A IA|TRABALHA', 'VCP', 'BOTS'];

const VERTICES = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];
// cada face: cantos na ordem de leitura vistos de fora (sup. esq., sup. dir., inf. dir., inf. esq.)
const FACES = [
  [5, 4, 7, 6], // z+
  [0, 1, 2, 3], // z- (a que começa virada para a câmera)
  [4, 0, 3, 7], // x-
  [1, 5, 6, 2], // x+
  [4, 5, 1, 0], // topo (y-)
  [3, 2, 6, 7], // base (y+)
];
const ARESTAS = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

function girar([x, y, z], ry, rx) {
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const x1 = x * cy + z * sy;
  const z1 = -x * sy + z * cy;
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  return [x1, y * cx - z1 * sx, y * sx + z1 * cx];
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {{cx:number, cy:number, tamanho:number, rotY:number, rotX:number, tempo?:number, faces?:string[], ouro?:string, brilho?:number}} o
 */
export function desenharCubo(ctx, o) {
  const dist = 4.2;
  const ouro = o.ouro || '#e4c97e';
  const esp = o.espessura || 1;
  const pts3 = VERTICES.map((v) => girar(v, o.rotY, o.rotX));
  const pts = pts3.map(([x, y, z]) => {
    const s = (o.tamanho * dist) / (z + dist);
    return [o.cx + x * s, o.cy + y * s];
  });
  const faces = FACES.map((f, i) => {
    const [a, b, c] = f.map((k) => pts[k]);
    const giro = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const zMedio = f.reduce((s, k) => s + pts3[k][2], 0) / 4;
    return { f, i, frente: giro > 0, z: zMedio };
  }).sort((p, q) => q.z - p.z);

  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';

  // faces de trás: só o contorno, apagado
  for (const face of faces) {
    if (face.frente) continue;
    caminho(ctx, face.f, pts);
    ctx.strokeStyle = 'rgba(201,168,76,0.35)'; ctx.lineWidth = o.tamanho * 0.02 * esp; ctx.stroke();
  }
  // faces da frente: véu dourado, nome e contorno brilhante
  for (const face of faces) {
    if (!face.frente) continue;
    caminho(ctx, face.f, pts);
    ctx.fillStyle = `rgba(201,168,76,${o.veu ?? 0.025})`; ctx.fill();
    const rotulo = o.faces?.[face.i];
    if (rotulo) rotuloNaFace(ctx, face.f.map((k) => pts[k]), rotulo, ouro);
  }
  ctx.strokeStyle = 'rgba(201,168,76,0.28)'; ctx.lineWidth = o.tamanho * 0.11 * esp;
  for (const [a, b] of ARESTAS) linha(ctx, pts[a], pts[b]);
  ctx.strokeStyle = ouro; ctx.lineWidth = o.tamanho * 0.035 * esp;
  for (const face of faces) if (face.frente) { caminho(ctx, face.f, pts); ctx.stroke(); }

  // faíscas orbitando
  const t = o.tempo || 0;
  for (let i = 0; i < 7; i++) {
    const a = t * (0.4 + i * 0.07) + i * 0.9;
    const r = o.tamanho * (1.55 + 0.12 * Math.sin(t + i));
    const x = o.cx + Math.cos(a) * r;
    const y = o.cy + Math.sin(a) * r * 0.42;
    ctx.fillStyle = i % 3 === 0 ? '#fff3d0' : 'rgba(228,201,126,0.85)';
    ctx.beginPath(); ctx.arc(x, y, o.tamanho * 0.035, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function caminho(ctx, f, pts) {
  ctx.beginPath(); ctx.moveTo(pts[f[0]][0], pts[f[0]][1]);
  for (let k = 1; k < 4; k++) ctx.lineTo(pts[f[k]][0], pts[f[k]][1]);
  ctx.closePath();
}
function linha(ctx, a, b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }

/**
 * Escreve o texto "colado" na face (transformação afim a partir de 3 cantos).
 * O texto é medido para caber dentro da face: quebra em linhas com "|" e reduz a fonte até encaixar.
 */
export function rotuloNaFace(ctx, cantos, texto, cor, opcoes = {}) {
  const [p0, p1, p2, p3] = cantos;
  // eixos médios e centro da face: o texto fica centrado mesmo com a perspectiva deformando o quadrilátero
  const ux = (p1[0] - p0[0] + p2[0] - p3[0]) / 2;
  const uy = (p1[1] - p0[1] + p2[1] - p3[1]) / 2;
  const vx = (p3[0] - p0[0] + p2[0] - p1[0]) / 2;
  const vy = (p3[1] - p0[1] + p2[1] - p1[1]) / 2;
  const cx = (p0[0] + p1[0] + p2[0] + p3[0]) / 4;
  const cy = (p0[1] + p1[1] + p2[1] + p3[1]) / 4;
  const linhas = String(texto).split('|');
  const largUtil = opcoes.largura ?? 68;
  const altUtil = opcoes.altura ?? 62;
  const maximo = opcoes.maximo ?? 58;
  const familia = '"Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.save();
  ctx.transform(ux / 100, uy / 100, vx / 100, vy / 100, cx - (ux + vx) / 2, cy - (uy + vy) / 2);
  ctx.fillStyle = cor;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `900 100px ${familia}`;
  const maiorLinha = Math.max(...linhas.map((l) => ctx.measureText(l).width || 1));
  const passo = 0.98;
  const tam = Math.min(maximo, (largUtil / maiorLinha) * 100, altUtil / (linhas.length * passo));
  ctx.font = `900 ${tam}px ${familia}`;
  const total = linhas.length * tam * passo;
  linhas.forEach((l, i) => ctx.fillText(l, 50, 50 - total / 2 + (i + 0.5) * tam * passo + tam * 0.05));
  ctx.restore();
}

/**
 * Caixa que se abre: a tampa gira na aresta de trás e sai um feixe de luz.
 * abertura: 0 (fechada) a 1 (aberta). Usada no vídeo "Sai da caixa".
 */
export function desenharCaixaAberta(ctx, o) {
  const dist = 4.2;
  const ouro = o.ouro || '#e4c97e';
  const esp = o.espessura || 1;
  const ang = (o.abertura ?? 0) * (Math.PI * 0.62);
  const proj = (p) => {
    const [x, y, z] = girar(p, o.rotY, o.rotX);
    const s = (o.tamanho * dist) / (z + dist);
    return { x: o.cx + x * s, y: o.cy + y * s, z };
  };
  const tampa = [[-1, -1, 1], [1, -1, 1], [1, -1, -1], [-1, -1, -1]].map(([x, y, z]) => {
    const dz = z - 1;
    return [x, -1 + dz * Math.sin(ang), 1 + dz * Math.cos(ang)];
  });
  // face = { pts3: 4 cantos na ordem de leitura vistos de fora, nome }
  const V = VERTICES;
  const base = FACES.map((f) => f.map((k) => V[k]));
  const lista = base.map((pts3, i) => ({ pts3, nome: o.faces?.[i], i }));
  lista[4] = { pts3: tampa, nome: o.faces?.[4], i: 4 };
  const proj2 = lista.map((f) => ({ ...f, p: f.pts3.map(proj) }));
  proj2.forEach((f) => {
    const [a, b, c] = f.p;
    f.frente = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0;
    f.z = f.p.reduce((s, q) => s + q.z, 0) / 4;
  });
  proj2.sort((p, q) => q.z - p.z);

  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const caminhoP = (p) => { ctx.beginPath(); ctx.moveTo(p[0].x, p[0].y); for (let k = 1; k < 4; k++) ctx.lineTo(p[k].x, p[k].y); ctx.closePath(); };

  // feixe de luz saindo da boca da caixa
  if (!o.semFeixe && (o.abertura ?? 0) > 0.12) {
    const forca = Math.min(1, ((o.abertura ?? 0) - 0.12) / 0.5);
    const centro = proj([0, -1, 0]);
    const alto = o.tamanho * 6.2 * forca;
    const g = ctx.createLinearGradient(0, centro.y, 0, centro.y - alto);
    const k = o.feixe ?? 1;
    g.addColorStop(0, `rgba(255,240,200,${0.95 * k})`); g.addColorStop(0.5, `rgba(228,201,126,${0.45 * k})`); g.addColorStop(1, 'rgba(228,201,126,0)');
    ctx.fillStyle = g;
    const l0 = o.tamanho * 0.55;
    const l1 = o.tamanho * 1.5;
    ctx.beginPath(); ctx.moveTo(centro.x - l0, centro.y); ctx.lineTo(centro.x - l1, centro.y - alto); ctx.lineTo(centro.x + l1, centro.y - alto); ctx.lineTo(centro.x + l0, centro.y); ctx.closePath(); ctx.fill();
  }
  if (o.soFeixe) { ctx.restore(); return; }
  for (const f of proj2) {
    if (f.frente) continue;
    caminhoP(f.p);
    ctx.fillStyle = 'rgba(201,168,76,0.05)'; ctx.fill();
    ctx.strokeStyle = 'rgba(201,168,76,0.4)'; ctx.lineWidth = o.tamanho * 0.02 * esp; ctx.stroke();
  }
  for (const f of proj2) {
    if (!f.frente) continue;
    caminhoP(f.p);
    ctx.fillStyle = `rgba(201,168,76,${o.veu ?? 0.05})`; ctx.fill();
    if (f.nome) rotuloNaFace(ctx, f.p.map((q) => [q.x, q.y]), f.nome, ouro);
    ctx.strokeStyle = ouro; ctx.lineWidth = o.tamanho * 0.035 * esp; ctx.stroke();
  }
  ctx.restore();
}
