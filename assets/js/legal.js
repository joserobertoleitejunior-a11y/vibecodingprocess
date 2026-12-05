/** Páginas legais: liga os links de WhatsApp e o ano do rodapé. */
import { linkWhatsApp } from './config.js';
import { iniciarMenu } from './menu.js';

document.querySelectorAll('[data-zap]').forEach((a) => {
  const url = linkWhatsApp(a.dataset.zap);
  if (url) { a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
});
const ano = document.getElementById('ano');
if (ano) ano.textContent = String(new Date().getFullYear());
iniciarMenu({ naIndex: false });
