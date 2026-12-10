/**
 * Dados de contato da Vibe Coding Process: troque aqui e o site inteiro atualiza.
 * whatsapp: só números, com 55 + DDD. instagram: só o @, sem a arroba.
 */
export const CONTATO = {
  whatsapp: '5515996688070',
  whatsappVisivel: '(15) 99668-8070',
  instagram: '',
  cidade: 'Itapetininga · SP',
  responsavel: 'Jose Roberto',
};

/**
 * Oferta do passo a passo: troque aqui e o site inteiro atualiza.
 * roboAtivo: deixe false até o robô do WhatsApp estar ligado e respondendo sozinho. Com false, o texto
 *   diz que o Jose Roberto responde com a proposta; com true, passa a falar do robô.
 * precoRobo / precoReuniao / precoEdicao: texto que aparece nos cartões. Vazio = não mostra preço. Tudo é pago por Pix (decisão do dono).
 * leadUrl: endereço do robô que recebe o formulário (ex.: 'https://robo.seudominio.com.br/lead'). Só vale com roboAtivo.
 *   Quem marca a caixa de consentimento recebe a primeira mensagem do robô no WhatsApp; quem não marca (ou se o robô
 *   estiver fora do ar) continua pelo caminho de sempre: o WhatsApp abre com as respostas.
 */
export const OFERTA = {
  roboAtivo: false,
  precoRobo: 'R$ 149,90 · pagamento único, por Pix',
  precoReuniao: '',
  precoEdicao: 'Depois de no ar, cada edição custa R$ 15,49, também por Pix.',
  leadUrl: '',
};

export function linkWhatsApp(texto = '') {
  if (!CONTATO.whatsapp) return null;
  return `https://wa.me/${CONTATO.whatsapp}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`;
}

export function linkInstagram() {
  return CONTATO.instagram ? `https://instagram.com/${CONTATO.instagram}` : null;
}

/**
 * Entrada do dono (login), no fim do menu do cubo.
 * No GitHub Pages o painel com senha (e o Dashboard Vibe) mora na página de links: /links/ (o #dono já abre a área do dono).
 * Com o servidor do robô no ar, o painel dele mora em /admin e pede a senha (variável ADMIN_TOKEN): troque por 'https://seudominio.com.br/admin'.
 */
export const DONO = { painel: 'https://joserobertoleitejunior-a11y.github.io/vibecodingprocess/links/#dono' };
