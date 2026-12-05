/**
 * Sites do jogo Samurai: cada fase vencida libera um site para visualizar.
 * fase: número da fase que libera o site (1, 2, 3...).
 * ramo: ramo sugerido no passo a passo quando a pessoa clica em “Quero um site assim”.
 * url: null = exemplo de serviço (sem link e sem nome de cliente). mostrar: false = fica fora do jogo.
 * pendente: true = o dono ainda vai conversar com o cliente (o cartão aparece como combinado; para esconder: mostrar: false).
 * destaque: true = cartão grande no topo do portfólio. emBreve: true = ainda não está no ar (sem link).
 */
export const PROJETOS = [
  {
    id: 'pizza-em-dobro', fase: 1, nome: 'Pizza em Dobro', segmento: 'Alimentação', cidade: 'Itapetininga', ramo: 'alimentacao',
    resumo: 'Pizzaria com pedido pelo site, cardápio, caixa e painel da equipe.',
    feito: ['Site', 'Pedidos', 'Caixa', 'Painel'],
    url: 'https://pizzaria-pizza-em-dobro.com.br/', imagem: 'pizza-em-dobro', mostrar: true,
  },
  {
    id: 'imperio-do-eps', fase: 2, nome: 'Império do EPS', segmento: 'Indústria', cidade: 'Itapetininga', ramo: 'industria',
    resumo: 'Fábrica do Blocão com calculadora de obra, peça em 3D e orçamento no WhatsApp.',
    feito: ['Site', 'Calculadora', '3D', 'Vídeos'],
    url: 'https://humberto-imperio-dos-eps.netlify.app/', imagem: 'imperio-do-eps', mostrar: true,
  },
  {
    id: 'matriz', fase: 3, nome: 'Matriz', segmento: 'Piloto principal', cidade: 'Itapetininga', ramo: '',
    resumo: 'Um app só para agendar, pedir delivery e chamar profissionais da cidade.',
    feito: ['Plataforma', 'Agenda', 'Delivery', 'IA'],
    url: null, imagem: 'matriz', mostrar: true, destaque: true, emBreve: true,
  },
  {
    id: 'exemplo-salao', fase: 4, nome: 'Salão e barbearia', segmento: 'Exemplo de serviço', cidade: '', ramo: 'beleza',
    resumo: 'Agenda online por profissional, caixa e galeria de trabalhos.',
    feito: ['Agenda online', 'Caixa', 'Galeria'],
    url: null, imagem: 'exemplo-salao', mostrar: true,
  },
  {
    id: 'exemplo-expedicao', fase: 5, nome: 'Conferência de carga', segmento: 'Exemplo de serviço', cidade: '', ramo: 'industria',
    resumo: 'Sistema de expedição no celular: confere a nota com a carga, registra fotos e envia o rastreio ao cliente.',
    feito: ['Nota × carga', 'Fotos', 'Rastreio'],
    url: null, imagem: 'exemplo-expedicao', mostrar: true,
  },
  {
    id: 'exemplo-posto', fase: 6, nome: 'Posto com assistente de IA', segmento: 'Exemplo de serviço', cidade: '', ramo: 'oficina',
    resumo: 'Assistente que tira dúvidas dos clientes e agenda serviços, com painel para o gerente.',
    feito: ['Atendimento', 'Agenda', 'Painel'],
    url: null, imagem: 'exemplo-posto', mostrar: true,
  },
  {
    id: 'remop', fase: 7, nome: 'Remop Retífica', segmento: 'Serviços', cidade: 'Itapetininga', ramo: 'oficina', pendente: true,
    resumo: 'Retífica de motores com serviços, orçamento e atendimento guiado.',
    feito: ['Site', 'Orçamento'],
    url: 'https://joserobertoleitejunior-a11y.github.io/remop-retifica/', imagem: 'remop-retifica', mostrar: true,
  },
  {
    id: 'lang-motos', fase: 8, nome: 'Lang Motos', segmento: 'Serviços', cidade: 'Itapetininga', ramo: 'oficina', pendente: true,
    resumo: 'Oficina e loja de motos desde 1997, com serviços, peças e contato rápido.',
    feito: ['Site', 'Mapa', 'WhatsApp'],
    url: 'https://joserobertoleitejunior-a11y.github.io/lang-motos/', imagem: 'lang-motos', mostrar: true,
  },
  {
    id: 'vcp-studio', fase: 9, nome: 'VCP Studio', segmento: 'Projeto futuro', cidade: '', ramo: '',
    resumo: 'Estúdio para criar vídeos, logotipos e sites com IA, direto do celular. Em breve.',
    feito: ['Vídeos', 'Logotipos', 'Sites'],
    url: null, imagem: 'exemplo-studio', mostrar: true, emBreve: true,
  },
];

/** Os sites que entram no jogo, na ordem das fases. */
export const SITES = PROJETOS.filter((p) => p.mostrar !== false).sort((a, b) => a.fase - b.fase);

/** O portfólio da página: o destaque (Matriz) primeiro, depois a ordem das fases; "em breve" no fim. */
export const PORTFOLIO = SITES.slice().sort((a, b) => Number(Boolean(b.destaque)) - Number(Boolean(a.destaque)) || Number(Boolean(a.emBreve)) - Number(Boolean(b.emBreve)) || a.fase - b.fase);
