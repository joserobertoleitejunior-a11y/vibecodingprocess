/**
 * Passo a passo para criar um site: poucas perguntas, uma por tela.
 * No fim a pessoa escolhe como fechar (pelo WhatsApp, mais em conta, ou em reunião presencial)
 * e o WhatsApp abre com todas as respostas prontas para enviar.
 */
import { OFERTA, linkWhatsApp } from './config.js';

const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const RAMOS = [
  { id: 'alimentacao', nome: 'Alimentação e delivery', dica: 'pizzaria, lanchonete, açaí, restaurante' },
  { id: 'beleza', nome: 'Beleza e bem-estar', dica: 'salão, barbearia, estética' },
  { id: 'loja', nome: 'Loja e comércio', dica: 'roupas, mercado, pet shop, papelaria' },
  { id: 'oficina', nome: 'Oficina e serviços', dica: 'mecânica, elétrica, limpeza, reparos' },
  { id: 'saude', nome: 'Saúde e clínica', dica: 'consultório, fisioterapia, odontologia' },
  { id: 'industria', nome: 'Indústria e atacado', dica: 'fábrica, distribuidora, materiais' },
  { id: 'outro', nome: 'Outro', dica: 'a gente adapta para o seu caso' },
];
export const RECURSOS = [
  { id: 'google', nome: 'Aparecer no Google e no Maps' },
  { id: 'pedidos', nome: 'Receber pedidos' },
  { id: 'agenda', nome: 'Marcar horários' },
  { id: 'catalogo', nome: 'Mostrar produtos e preços' },
  { id: 'orcamento', nome: 'Pedir orçamento pelo WhatsApp' },
  { id: 'apresentar', nome: 'Só apresentar o meu negócio' },
];
export const MATERIAIS = [
  { id: 'tudo', nome: 'Tenho logo e fotos' },
  { id: 'logo', nome: 'Tenho só o logo' },
  { id: 'fotos', nome: 'Tenho só fotos' },
  { id: 'nada', nome: 'Ainda não tenho nada', dica: 'sem problema, a gente ajuda' },
];
const QUANDO = ['Esta semana', 'Na próxima semana', 'Combino pelo WhatsApp'];
const ONDE = ['No meu negócio', 'Em outro lugar, a combinar'];

/* ---------- telefone ---------- */
export function limparTelefone(t) {
  let d = String(t).replace(/\D/g, '');
  if (d.startsWith('55') && d.length > 11) d = d.slice(2);
  return d;
}
export function telefoneValido(t) {
  const d = limparTelefone(t);
  if (!/^[1-9][1-9]\d{8,9}$/.test(d)) return false;
  return d.length === 10 || d[2] === '9';
}
export function formatarTelefone(t) {
  const d = limparTelefone(t);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return String(t).trim();
}

/* ---------- mensagem do WhatsApp ---------- */
const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();
export function montarMensagemSite(d) {
  const ramo = RAMOS.find((r) => r.id === d.ramo)?.nome || d.ramo;
  const recursos = d.recursos.map((id) => RECURSOS.find((r) => r.id === id)?.nome || id);
  const material = MATERIAIS.find((m) => m.id === d.material)?.nome || d.material;
  const robo = d.caminho === 'robo';
  const linhas = ['Olá! Quero criar o site do meu negócio.', ''];
  linhas.push(`*Negócio:* ${limpo(d.negocio)}`);
  linhas.push(`*Cidade:* ${limpo(d.cidade)}`);
  linhas.push(`*Ramo:* ${ramo}`);
  linhas.push(`*O site precisa:* ${recursos.join(', ')}`);
  linhas.push(`*Logo e fotos:* ${material}`);
  linhas.push(`*Como fechar:* ${robo ? 'Pelo WhatsApp (mais em conta)' : 'Reunião presencial'}`);
  if (!robo) linhas.push(`*Reunião:* ${d.quando}, ${String(d.onde).toLowerCase()}`);
  linhas.push(`*Nome:* ${limpo(d.nome)}`);
  linhas.push(`*WhatsApp:* ${formatarTelefone(d.whats)}`);
  linhas.push('', '(enviado pelo passo a passo do site da Vibe Coding Process)');
  return linhas.join('\n');
}

/* ---------- estado guardado só neste aparelho (some depois do envio) ---------- */
const CHAVE = 'vcp-passo';
/** O formulário só fala com o robô quando ele está ligado, o endereço foi configurado e a pessoa escolheu o robô. */
const leadAtivo = (e) => Boolean(OFERTA.roboAtivo && OFERTA.leadUrl && e.caminho === 'robo');
const TEXTO_CONSENTIMENTO = 'Aceito receber uma mensagem da Vibe Coding Process no WhatsApp sobre o meu pedido.';

const vazio = () => ({ passo: 0, negocio: '', cidade: 'Itapetininga - SP', ramo: '', recursos: [], material: '', caminho: '', quando: '', onde: '', nome: '', whats: '', consentimento: false, website: '' });
function lerEstado() {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE) || 'null');
    if (v && typeof v === 'object') return { ...vazio(), ...v, recursos: Array.isArray(v.recursos) ? v.recursos : [], passo: Math.min(PASSOS_TOTAL - 1, Math.max(0, Number(v.passo) || 0)) };
  } catch { /* sem armazenamento */ }
  return vazio();
}
function gravarEstado(e) { try { const { whats, consentimento, website, ...resto } = e; localStorage.setItem(CHAVE, JSON.stringify(resto)); } catch { /* sem armazenamento */ } }
function apagarEstado() { try { localStorage.removeItem(CHAVE); } catch { /* sem armazenamento */ } }

/* ---------- pedaços de tela ---------- */
function escolhas(nome, itens, atual, tipo = 'radio') {
  return `<div class="escolhas">${itens.map((it) => {
    const marcado = tipo === 'radio' ? atual === it.id : atual.includes(it.id);
    return `<label class="escolha"><input type="${tipo}" name="${nome}" value="${esc(it.id)}"${marcado ? ' checked' : ''}><span><b>${esc(it.nome)}</b>${it.dica ? `<small>${esc(it.dica)}</small>` : ''}</span></label>`;
  }).join('')}</div>`;
}
function pilulas(nome, itens, atual) {
  return `<div class="opcoes">${itens.map((t) => `<label class="opcao"><input type="radio" name="${nome}" value="${esc(t)}"${atual === t ? ' checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>`;
}
function cartoesCaminho(e) {
  const robo = OFERTA.roboAtivo;
  const lista = [
    {
      id: 'robo', selo: 'Mais em conta', titulo: robo ? 'Pelo WhatsApp, a gente monta o seu site' : 'Pelo WhatsApp, sem reunião', preco: OFERTA.precoRobo, nota: OFERTA.precoEdicao,
      itens: ['Site para apresentar o seu negócio ou o seu portfólio, sem mensalidade', robo ? 'Você conversa pelo WhatsApp, no seu tempo, a qualquer hora' : 'Você manda as respostas e recebe a proposta no WhatsApp', 'Prévia pronta em até 48 horas depois do material; você só paga se gostar', 'Modelo com a sua marca e as suas fotos; você aprova antes de publicar'],
    },
    {
      id: 'reuniao', selo: 'Sob medida', titulo: 'Reunião presencial', preco: OFERTA.precoReuniao,
      itens: ['Visita do Jose Roberto ao seu negócio (cobrada à parte)', 'Para loja online, agenda automática ou sistema', 'Projeto e valor combinados depois da visita'],
    },
  ];
  return `<div class="escolhas dupla">${lista.map((c) => `<label class="escolha grande"><input type="radio" name="caminho" value="${c.id}"${e.caminho === c.id ? ' checked' : ''}><span><em class="selo">${c.selo}</em><b>${c.titulo}</b><ul>${c.itens.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>${c.preco ? `<strong class="preco">${esc(c.preco)}</strong>` : ''}${c.nota ? `<span class="preco-nota">${esc(c.nota)}</span>` : ''}</span></label>`).join('')}</div>
    <p class="passo-nota">O site fechado pelo WhatsApp sai bem mais em conta, porque não precisa de reunião nem de deslocamento.</p>`;
}

/* ---------- as perguntas ---------- */
const PASSOS = [
  {
    id: 'negocio', pergunta: 'Como se chama o seu negócio?', ajuda: 'Pode ser o nome que está na fachada ou no Instagram.',
    corpo: (e) => `<div class="campo"><label for="p-negocio">Nome do negócio</label><input id="p-negocio" name="negocio" autocomplete="organization" value="${esc(e.negocio)}" placeholder="Ex.: Pizzaria do Zé"></div>
      <div class="campo"><label for="p-cidade">Cidade</label><input id="p-cidade" name="cidade" autocomplete="address-level2" value="${esc(e.cidade)}"></div>`,
    ler(f, e) {
      e.negocio = limpo(f.get('negocio')); e.cidade = limpo(f.get('cidade'));
      if (e.negocio.length < 2) return { msg: 'Escreva o nome do seu negócio.', campo: 'negocio' };
      if (e.cidade.length < 2) return { msg: 'Escreva a cidade do seu negócio.', campo: 'cidade' };
      return '';
    },
  },
  {
    id: 'ramo', pergunta: 'O que o seu negócio faz?', ajuda: 'Escolha o mais parecido.', auto: true,
    corpo: (e) => escolhas('ramo', RAMOS, e.ramo),
    ler(f, e) { e.ramo = String(f.get('ramo') || ''); return e.ramo ? '' : 'Escolha o ramo do seu negócio.'; },
  },
  {
    id: 'recursos', pergunta: 'O que o seu site precisa fazer?', ajuda: 'Marque quantos quiser.',
    corpo: (e) => escolhas('recursos', RECURSOS, e.recursos, 'checkbox'),
    ler(f, e) { e.recursos = f.getAll('recursos').map(String); return e.recursos.length ? '' : 'Marque pelo menos uma opção.'; },
  },
  {
    id: 'material', pergunta: 'Você já tem logo e fotos?', ajuda: 'É o que deixa o site com a cara do seu negócio.', auto: true,
    corpo: (e) => escolhas('material', MATERIAIS, e.material),
    ler(f, e) { e.material = String(f.get('material') || ''); return e.material ? '' : 'Escolha uma opção.'; },
  },
  {
    id: 'caminho', pergunta: 'Como você prefere fechar o seu site?', ajuda: 'Os dois levam ao mesmo lugar: o seu site no ar.', auto: true,
    corpo: (e) => cartoesCaminho(e),
    ler(f, e) { e.caminho = String(f.get('caminho') || ''); return e.caminho ? '' : 'Escolha como prefere fechar.'; },
  },
  {
    id: 'contato', pergunta: 'Para quem a gente responde?', ajuda: 'É só para mandar a proposta. Nada de spam.',
    botao: (e) => (e.caminho === 'reuniao' ? 'Marcar reunião no WhatsApp' : 'Enviar pelo WhatsApp'),
    nota: (e) => (leadAtivo(e)
      ? 'Marcando a caixinha, a gente chama você no WhatsApp. Se preferir, não marque: o WhatsApp abre com as suas respostas para você enviar. Nada fica guardado no navegador.'
      : 'O WhatsApp abre com as suas respostas para você conferir antes de enviar. Nada fica guardado no site.'),
    corpo: (e) => `<div class="campo"><label for="p-nome">Seu nome</label><input id="p-nome" name="nome" autocomplete="name" value="${esc(e.nome)}" placeholder="Ex.: Ana"></div>
      <div class="campo"><label for="p-whats">Seu WhatsApp, com DDD</label><input id="p-whats" name="whats" type="tel" inputmode="tel" autocomplete="tel-national" value="${esc(e.whats)}" placeholder="(15) 99999-9999"></div>
      ${leadAtivo(e) ? `<div class="escolhas"><label class="escolha consentimento"><input type="checkbox" name="consentimento"${e.consentimento ? ' checked' : ''}><span><b>Pode me chamar no WhatsApp</b><small>${esc(TEXTO_CONSENTIMENTO)} Para parar, é só responder PARAR.</small></span></label></div>
      <div class="isca" aria-hidden="true"><label for="p-site">Não preencha este campo</label><input id="p-site" name="website" tabindex="-1" autocomplete="off"></div>` : ''}
      ${e.caminho === 'reuniao' ? `<fieldset class="campo"><legend>Quando fica melhor para a reunião?</legend>${pilulas('quando', QUANDO, e.quando)}</fieldset>
      <fieldset class="campo"><legend>Onde?</legend>${pilulas('onde', ONDE, e.onde)}</fieldset>` : ''}`,
    ler(f, e) {
      e.nome = limpo(f.get('nome')); e.whats = limpo(f.get('whats'));
      e.consentimento = f.get('consentimento') === 'on'; e.website = String(f.get('website') || '');
      if (e.caminho === 'reuniao') { e.quando = String(f.get('quando') || ''); e.onde = String(f.get('onde') || ''); }
      if (e.nome.length < 2) return { msg: 'Escreva o seu nome.', campo: 'nome' };
      if (!telefoneValido(e.whats)) return { msg: 'Confira o WhatsApp: precisa do DDD, por exemplo (15) 99999-9999.', campo: 'whats' };
      if (e.caminho === 'reuniao' && !e.quando) return 'Escolha quando fica melhor para a reunião.';
      if (e.caminho === 'reuniao' && !e.onde) return 'Escolha onde prefere a reunião.';
      return '';
    },
  },
];
const PASSOS_TOTAL = PASSOS.length;

/** Monta o passo a passo dentro de `raiz`. Devolve controles usados pelo resto da página. */
export function iniciarPasso(raiz, { aoEnviar } = {}) {
  const e = lerEstado();

  function render() {
    const p = PASSOS[e.passo];
    raiz.innerHTML = `<div class="passo-card">
      <div class="passo-topo">
        <span class="passo-n">Passo ${e.passo + 1} de ${PASSOS_TOTAL}</span>
        <div class="passo-barra" role="progressbar" aria-label="Progresso do passo a passo" aria-valuemin="1" aria-valuemax="${PASSOS_TOTAL}" aria-valuenow="${e.passo + 1}"><i style="width:${((e.passo + 1) / PASSOS_TOTAL) * 100}%"></i></div>
      </div>
      <form class="passo-form" novalidate data-passo="${p.id}">
        <fieldset>
          <legend class="passo-pergunta" tabindex="-1">${esc(p.pergunta)}</legend>
          ${p.ajuda ? `<p class="passo-ajuda">${esc(p.ajuda)}</p>` : ''}
          ${p.corpo(e)}
        </fieldset>
        <p class="erro" role="alert"></p>
        <div class="passo-acoes">
          ${e.passo > 0 ? '<button type="button" class="bt bt-linha" data-voltar>Voltar</button>' : '<span></span>'}
          <button type="submit" class="bt bt-ouro">${esc(p.botao ? p.botao(e) : 'Continuar')}</button>
        </div>
        ${p.nota ? `<p class="passo-nota">${esc(typeof p.nota === 'function' ? p.nota(e) : p.nota)}</p>` : ''}
      </form>
    </div>`;
    const form = raiz.querySelector('form');
    const erro = raiz.querySelector('.erro');
    let porPonteiro = false;
    form.addEventListener('pointerdown', (ev) => { porPonteiro = !!ev.target.closest('.escolha'); });
    form.addEventListener('keydown', () => { porPonteiro = false; });
    form.addEventListener('change', (ev) => {
      if (p.auto && porPonteiro && ev.target.type === 'radio') { porPonteiro = false; setTimeout(() => { if (raiz.contains(form)) form.requestSubmit(); }, 260); }
    });
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const r = p.ler(new FormData(form), e);
      const msg = typeof r === 'string' ? r : r.msg;
      if (msg) { erro.textContent = msg; if (typeof r === 'object') form.elements[r.campo]?.focus?.({ preventScroll: true }); return; }
      erro.textContent = '';
      if (e.passo < PASSOS_TOTAL - 1) { e.passo++; gravarEstado(e); render(); foco(); } else enviar(form);
    });
    raiz.querySelector('[data-voltar]')?.addEventListener('click', () => { p.ler(new FormData(form), e); e.passo = Math.max(0, e.passo - 1); gravarEstado(e); render(); foco(); });
    gravarEstado(e);
  }

  /** Leva o foco para a pergunta (ou para o primeiro campo de texto) sem rolar a página. */
  function foco() {
    const campo = raiz.querySelector('input[type=text], input:not([type]), input[type=tel]');
    (campo || raiz.querySelector('.passo-pergunta'))?.focus?.({ preventScroll: true });
  }

  /** Entrega os dados ao robô. Qualquer falha devolve false e a pessoa segue pelo WhatsApp de sempre. */
  async function enviarLead() {
    const ctrl = new AbortController();
    const prazo = setTimeout(() => ctrl.abort(), 9000);
    try {
      const r = await fetch(OFERTA.leadUrl, {
        method: 'POST', mode: 'cors', credentials: 'omit', signal: ctrl.signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ consentimento: true, consentimentoTexto: TEXTO_CONSENTIMENTO, website: e.website || '', dados: { negocio: limpo(e.negocio), cidade: limpo(e.cidade), ramo: e.ramo, recursos: e.recursos, material: e.material, nome: limpo(e.nome), telefone: limparTelefone(e.whats), caminho: 'robo' } }),
      });
      const j = await r.json().catch(() => ({}));
      return r.ok && j.ok === true;
    } catch { return false; } finally { clearTimeout(prazo); }
  }

  async function enviar(form) {
    const url = linkWhatsApp(montarMensagemSite(e));
    if (!url) { raiz.querySelector('.erro').textContent = 'O WhatsApp de atendimento ainda não foi configurado.'; return; }
    if (leadAtivo(e) && e.consentimento) {
      const botao = form?.querySelector('button[type=submit]');
      if (botao) { botao.disabled = true; botao.textContent = 'Enviando…'; }
      if (await enviarLead()) {
        aoEnviar?.(e);
        const quem = limpo(e.nome);
        apagarEstado();
        raiz.innerHTML = `<div class="passo-card fim">
          <span class="passo-n">Tudo certo</span>
          <h3 class="passo-pergunta" tabindex="-1">Já estamos te chamando no WhatsApp.</h3>
          <p class="passo-ajuda">${quem ? `${esc(quem)}, a` : 'A'} primeira mensagem chega em instantes. Responda <b>SIM</b> e a conversa continua daí. Se não chegar em um minuto, use o botão abaixo.</p>
          <div class="passo-acoes">
            <a class="bt bt-zap" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Abrir o WhatsApp</a>
            <button type="button" class="bt bt-linha" data-recomecar>Criar outro site</button>
          </div>
          
        </div>`;
        raiz.querySelector('.passo-pergunta')?.focus?.({ preventScroll: true });
        raiz.querySelector('[data-recomecar]')?.addEventListener('click', () => { Object.assign(e, vazio()); render(); });
        return;
      }
      if (botao) { botao.disabled = false; botao.textContent = PASSOS[e.passo].botao(e); }
    }
    const janela = window.open(url, '_blank', 'noopener');
    aoEnviar?.(e);
    apagarEstado();
    const robo = OFERTA.roboAtivo && e.caminho === 'robo';
    raiz.innerHTML = `<div class="passo-card fim">
      <span class="passo-n">Tudo certo</span>
      <h3 class="passo-pergunta" tabindex="-1">Abrimos o WhatsApp com as suas respostas.</h3>
      <p class="passo-ajuda">${robo ? 'É só enviar: a conversa continua por lá e leva o seu site até o ar.' : e.caminho === 'reuniao' ? 'É só enviar: o Jose Roberto confirma o horário da reunião com você.' : 'É só enviar: o Jose Roberto responde com a proposta.'}</p>
      ${janela ? '' : '<p class="erro">O navegador bloqueou a janela. Use o botão abaixo.</p>'}
      <div class="passo-acoes">
        <a class="bt bt-zap" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Abrir o WhatsApp de novo</a>
        <button type="button" class="bt bt-linha" data-recomecar>Criar outro site</button>
      </div>
      
    </div>`;
    raiz.querySelector('.passo-pergunta')?.focus?.({ preventScroll: true });
    raiz.querySelector('[data-recomecar]')?.addEventListener('click', () => { Object.assign(e, vazio()); render(); });
  }

  render();
  return {
    /** Pré-preenche o ramo (vem do botão “Quero um site assim”), sem mexer no que a pessoa já respondeu. */
    preencher({ ramo } = {}) {
      if (ramo && !e.ramo && RAMOS.some((r) => r.id === ramo)) { e.ramo = ramo; gravarEstado(e); if (PASSOS[e.passo]?.id === 'ramo') render(); }
    },
    foco,
    get passo() { return e.passo; },
  };
}
