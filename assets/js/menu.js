/**
 * O cubo do topo é o botão do menu. Ninguém precisa saber disso: quem tocar no cubo vê o menu.
 * Lá embaixo fica a entrada do dono (login), pequena e discreta. Mesma coisa em todas as páginas.
 */
import { linkWhatsApp, DONO } from './config.js';

export function iniciarMenu({ naIndex = Boolean(document.getElementById('criar')) } = {}) {
  const botao = document.getElementById('botao-cubo');
  if (!botao || document.getElementById('menu-cubo')) return { fechar() {} };
  const ancora = (a) => (naIndex ? a : `index.html${a}`);
  const zap = linkWhatsApp('Olá, Jose Roberto! Vim pelo site da Vibe Coding Process.') || '#';

  const fundo = document.createElement('div');
  fundo.className = 'menu-fundo';
  fundo.hidden = true;
  const menu = document.createElement('nav');
  menu.id = 'menu-cubo';
  menu.className = 'menu-cubo';
  menu.setAttribute('aria-label', 'Menu');
  menu.hidden = true;
  menu.innerHTML = `
    <a href="${ancora('#inicio')}">Início</a>
    <a href="${ancora('#servicos')}">Serviços</a>
    <a href="${ancora('#criar')}" data-criar>Criar meu site</a>
    <a href="${ancora('#projetos')}">Meus projetos</a>
    <a href="${ancora('#perguntas')}">Dúvidas</a>
    <a href="jogos.html">VCP Arcade · jogos em letras</a>
    <a href="${zap}" target="_blank" rel="noopener noreferrer">Falar no WhatsApp</a>
    <hr>
    <div class="menu-leis">
      <a href="privacidade.html">Privacidade</a>
      <a href="termos.html">Termos</a>
      <a href="exclusao-de-dados.html">Exclusão de dados</a>
    </div>
    <div class="menu-dono"><a href="${DONO.painel}" data-dono>Área do dono · Entrar</a></div>`;
  document.body.append(fundo, menu);

  const aberto = () => !menu.hidden;
  function fechar({ devolverFoco = false } = {}) {
    menu.hidden = true;
    fundo.hidden = true;
    botao.setAttribute('aria-expanded', 'false');
    if (devolverFoco) botao.focus();
  }
  function abrir() {
    menu.hidden = false;
    fundo.hidden = false;
    botao.setAttribute('aria-expanded', 'true');
    menu.querySelector('a')?.focus({ preventScroll: true });
  }
  botao.setAttribute('aria-haspopup', 'true');
  botao.setAttribute('aria-expanded', 'false');
  botao.setAttribute('aria-controls', 'menu-cubo');
  botao.addEventListener('click', () => (aberto() ? fechar() : abrir()));
  fundo.addEventListener('click', () => fechar());
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && aberto()) fechar({ devolverFoco: true }); });
  menu.addEventListener('click', (ev) => {
    const a = ev.target.closest('a');
    if (!a) return;
    // a entrada do dono: a página que hospeda pode tratar sozinha (a conferência abre o painel aqui mesmo); senão vai para o /admin
    if (a.hasAttribute('data-dono') && !document.dispatchEvent(new CustomEvent('vcp:dono', { cancelable: true }))) ev.preventDefault();
    fechar();
  });
  return { fechar };
}
