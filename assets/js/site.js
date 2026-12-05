/** Página inicial: só o passo a passo para criar o site. */
import { linkWhatsApp } from './config.js';
import { iniciarPasso } from './passo.js';
import { iniciarMenu } from './menu.js';
import { iniciarPortfolio } from './portfolio.js';

const $ = (s, r = document) => r.querySelector(s);

document.querySelectorAll('[data-zap]').forEach((a) => {
  const url = linkWhatsApp(a.dataset.zap);
  if (url) { a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
});

const passo = iniciarPasso($('#passo'));
iniciarMenu({ naIndex: true });

/** Vindo de um link com ?ramo=... (ou de outra página), o ramo já chega escolhido. */
let ramo = new URLSearchParams(location.search).get('ramo');
try { ramo = ramo || sessionStorage.getItem('vcp-ramo'); sessionStorage.removeItem('vcp-ramo'); } catch { /* sem armazenamento */ }
if (ramo) passo.preencher({ ramo });

function irParaCriar() {
  $('#criar').scrollIntoView({ block: 'start' });
  passo.foco();
}
iniciarPortfolio($('#portfolio'), { aoEscolherRamo: (r) => { passo.preencher({ ramo: r }); irParaCriar(); } });

document.addEventListener('click', (ev) => {
  if (!ev.target.closest('[data-criar]')) return;
  ev.preventDefault();
  irParaCriar();
});
if (location.hash === '#criar') passo.foco();

$('#ano').textContent = String(new Date().getFullYear());
