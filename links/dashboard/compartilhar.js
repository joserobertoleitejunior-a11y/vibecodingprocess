// Cadastro de convites do Bilu: funções puras (sem tela, sem rede, sem armazenamento).
// Aqui só se arruma e confere o que o Zé digita (nome completo, telefone), se cria o código do dono,
// se monta a mensagem do WhatsApp e se traduz erro do servidor para português simples.
// Nome e telefone passam por estas funções e seguem direto para o servidor do Bilu; nada fica guardado aqui.

export const MIN_CODIGO = 16;
export const MAX_NOME = 80;

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; // 62 símbolos
const PARTICULAS = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'di', 'du', 'del', 'la', 'le', 'van', 'von']);
const letras = (s) => (s.match(/\p{L}/gu) || []).length;

/* ---------- nome ---------- */

/** "  maria   DA silva " -> "Maria da Silva" (partículas em minúscula, apóstrofo e hífen mantidos). */
export function formatarNome(txt) {
  const palavras = String(txt == null ? '' : txt).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  return palavras.map((p, i) => {
    const baixa = p.toLocaleLowerCase('pt-BR');
    if (i > 0 && PARTICULAS.has(baixa)) return baixa;
    return baixa.replace(/(^|['’-])(\p{L})/gu, (_m, sep, letra) => sep + letra.toLocaleUpperCase('pt-BR'));
  }).join(' ');
}

/** Exige nome inteiro: pelo menos duas palavras de verdade (nome e sobrenome), sem número nem símbolo. */
export function validarNome(txt) {
  const nome = formatarNome(txt);
  if (!nome) return { ok: false, msg: 'Escreva o nome completo da pessoa.' };
  if (/[^\p{L}\s'’.-]/u.test(nome)) return { ok: false, msg: 'Use só letras no nome, sem números nem símbolos.' };
  if (nome.length > MAX_NOME) return { ok: false, msg: 'O nome está comprido demais (no máximo ' + MAX_NOME + ' letras).' };
  const fortes = nome.split(' ').filter((p) => letras(p) >= 2 && !PARTICULAS.has(p.toLocaleLowerCase('pt-BR')));
  if (fortes.length < 2) return { ok: false, msg: 'Escreva o nome inteiro, com sobrenome. Exemplo: Maria da Silva.' };
  return { ok: true, nome };
}

export const primeiroNome = (nome) => String(nome || '').trim().split(/\s+/)[0] || '';

/** "Maria da Silva" -> "MS" (primeira e última palavra que não seja partícula). */
export function iniciais(nome) {
  const ps = String(nome || '').trim().split(/\s+/).filter((p) => p && !PARTICULAS.has(p.toLocaleLowerCase('pt-BR')));
  if (!ps.length) return '?';
  const a = ps[0].charAt(0), b = ps.length > 1 ? ps[ps.length - 1].charAt(0) : '';
  return (a + b).toLocaleUpperCase('pt-BR');
}

/* ---------- telefone ---------- */

export const soDigitos = (v) => String(v == null ? '' : v).replace(/\D/g, '');

/** Só os dígitos, sem o 55 do Brasil quando vier colado como +55 (o servidor também tira). */
export function normalizarFone(v) {
  let d = soDigitos(v);
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  return d;
}

/** 15996688070 -> (15) 99668-8070 · 1533334444 -> (15) 3333-4444. Funciona enquanto se digita. */
export function formatarFone(v) {
  const d = normalizarFone(v).slice(0, 11);
  if (!d) return '';
  if (d.length <= 2) return '(' + d;
  const ddd = d.slice(0, 2), r = d.slice(2);
  if (d.length <= 6) return '(' + ddd + ') ' + r;
  if (d.length <= 10) return '(' + ddd + ') ' + r.slice(0, 4) + '-' + r.slice(4);
  return '(' + ddd + ') ' + r.slice(0, 5) + '-' + r.slice(5);
}

/** Confere DDD e tamanho. Devolve também o número no formato do WhatsApp (55 + DDD + número). */
export function validarFone(v) {
  const d = normalizarFone(v);
  if (!d) return { ok: false, msg: 'Escreva o telefone com DDD. Exemplo: (15) 99999-9999.' };
  if (d.length < 10) return { ok: false, msg: 'Faltam números. Escreva o DDD e o telefone, como (15) 99999-9999.' };
  if (d.length > 11) return { ok: false, msg: 'Tem números demais. Use só DDD e telefone, como (15) 99999-9999.' };
  if (Number(d.slice(0, 2)) < 11) return { ok: false, msg: 'O DDD não parece certo. Exemplo: 15 para Itapetininga.' };
  if (d.length === 11 && d[2] !== '9') return { ok: false, msg: 'Celular com 11 números começa com 9 depois do DDD.' };
  const fixo = d.length === 10 && /[2-5]/.test(d[2]);
  return {
    ok: true, digitos: d, formatado: formatarFone(d), internacional: '55' + d,
    aviso: fixo ? 'Parece telefone fixo: o WhatsApp só funciona em celular.' : '',
  };
}

/* ---------- código do dono ---------- */

/** Código forte só com letras e números (para colar sem erro), sem viés: descarta bytes que desequilibram o sorteio. */
export function gerarCodigo(tamanho = 32, aleatorio = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  let out = '';
  while (out.length < tamanho) {
    for (const b of aleatorio(tamanho * 2)) {
      if (b < 248) { out += ALFABETO[b % 62]; if (out.length === tamanho) break; } // 248 = 62 × 4
    }
  }
  return out;
}

export function validarCodigoDono(txt) {
  const c = String(txt == null ? '' : txt).trim();
  if (!c) return { ok: false, msg: 'Cole ou escreva o código do dono.' };
  if (/\s/.test(c)) return { ok: false, msg: 'O código não pode ter espaço.' };
  if (c.length < MIN_CODIGO) return { ok: false, msg: 'Código curto: use pelo menos ' + MIN_CODIGO + ' letras e números.' };
  if (c.length > 200) return { ok: false, msg: 'Código comprido demais.' };
  return { ok: true, codigo: c };
}

/* ---------- mensagem e WhatsApp ---------- */

export function montarMensagem({ nome, url }) {
  const p = primeiroNome(nome);
  return 'Oi' + (p ? ', ' + p : '') + '! Separei um acesso vitalício e gratuito ao Bilu para você, o assistente que ajuda no celular.\n\n'
    + '1) Abra este link: ' + url + '\n'
    + '2) Digite seu nome completo (' + nome + ') e o número do seu WhatsApp.\n'
    + '3) Toque em confirmar e siga os passos para instalar.\n\n'
    + 'Esse link é só seu. Se der qualquer problema, me chama aqui.';
}

/** Abre a conversa com a pessoa já com a mensagem escrita (quem envia é você, tocando em enviar no WhatsApp). */
export function linkWhatsApp(internacional, mensagem) {
  return 'https://wa.me/' + soDigitos(internacional) + '?text=' + encodeURIComponent(mensagem);
}

/* ---------- erros do servidor em português simples ---------- */

export function mapearErroApi(status, corpo) {
  const c = corpo && typeof corpo === 'object' ? corpo : {};
  if (!status) return 'Não consegui falar com o servidor do Bilu. Confira a internet e tente de novo.';
  if (status === 401) return 'O servidor não reconheceu este código do dono. Ele precisa ser igual ao OWNER_ADMIN_TOKEN guardado no Supabase.';
  if (status === 503 && c.error === 'owner_not_configured') return 'O servidor ainda não tem o código do dono. Cole o mesmo código no Supabase (Edge Functions, Secrets, OWNER_ADMIN_TOKEN) e espere 1 minuto.';
  if (status === 503) return 'O servidor do Bilu não respondeu direito agora. Tente de novo em instantes.';
  if (status === 429) return 'Muitas tentativas seguidas. Espere um pouco e tente de novo.';
  if (status === 404) return c.message || 'Não encontrei esse convite.';
  if (status === 400) return c.message || 'O servidor não aceitou esses dados. Confira nome e telefone.';
  return c.message || 'Algo deu errado (erro ' + status + '). Tente de novo.';
}
