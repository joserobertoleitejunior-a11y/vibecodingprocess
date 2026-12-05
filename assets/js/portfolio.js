/**
 * Portfólio: os projetos aprovados (assets/js/projetos.js), em cartões. A Matriz vem em destaque.
 * Cartão com link: "Ver o site". Exemplo de serviço (sem nome de cliente): "Quero um site assim", que já escolhe o ramo no passo a passo.
 * Projeto que ainda não está no ar: "Em breve".
 */
import { PORTFOLIO } from './projetos.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function cartao(p, imagem) {
  const selo = p.destaque ? 'Piloto principal' : p.url ? `${p.segmento}${p.cidade ? ` · ${p.cidade}` : ''}` : p.segmento;
  let acao;
  if (p.emBreve) acao = '<span class="projeto-embreve">Em breve</span>';
  else if (p.url) acao = `<a class="bt bt-ouro" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">Ver o site</a>`;
  else acao = `<button type="button" class="bt bt-linha" data-ramo="${esc(p.ramo)}">Quero um site assim</button>`;
  return `<article class="projeto${p.destaque ? ' destaque' : ''}" data-projeto="${esc(p.id)}">
    <figure class="projeto-img"><img src="${esc(imagem(p.imagem))}" alt="${esc(`Imagem do projeto ${p.nome}`)}" width="960" height="600" loading="lazy" decoding="async"></figure>
    <div class="projeto-corpo">
      <span class="projeto-selo">${esc(selo)}${p.destaque && p.emBreve ? ' · em breve' : ''}</span>
      <h3>${esc(p.nome)}</h3>
      <p>${esc(p.resumo)}</p>
      <ul class="projeto-feito">${p.feito.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <div class="projeto-acao">${acao}</div>
    </div>
  </article>`;
}

/** @param {HTMLElement} raiz  @param {{aoEscolherRamo?: (ramo: string) => void, imagem?: (nome: string) => string}} opcoes `imagem` troca o endereço das fotos (a conferência as embute) */
export function iniciarPortfolio(raiz, { aoEscolherRamo, imagem = (nome) => `assets/img/portfolio/${nome}.jpg` } = {}) {
  if (!raiz) return;
  raiz.innerHTML = PORTFOLIO.map((p) => cartao(p, imagem)).join('');
  raiz.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-ramo]');
    if (b && aoEscolherRamo) aoEscolherRamo(b.dataset.ramo);
  });
}
