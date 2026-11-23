// Lançamentos parecidos: quando a pessoa troca a categoria de um, o app sugere os outros iguais
// (ex.: "Hopevet Internacoes 4/6" ao mudar o "Hopevet Internacoes 5/6") e o texto de uma regra.
import { norm } from './classify';

/** "5/6", "05/06", "PARC 5/6", "PARCELA 5 DE 6" em qualquer ponto da descrição. */
const INSTALLMENT = /\b(?:PARC(?:ELA)?\.?\s*)?\d{1,2}\s*(?:DE|\/)\s*\d{1,2}\b/g;
const EDGES = /^[\s\-–|:.,*]+|[\s\-–|:.,]+$/g;

/**
 * Texto para a regra de categoria: a descrição sem acentos, em maiúsculas e sem o número da parcela.
 * Continua sendo um trecho da descrição normalizada, que é o que o classificador compara.
 */
export function descriptionPattern(description: string): string {
  return norm(description).replace(INSTALLMENT, ' ').replace(/\s+/g, ' ').replace(EDGES, '').trim();
}

/** Palavras que aparecem em lançamentos de lojas diferentes: não identificam ninguém sozinhas. */
const GENERIC = new Set([
  'PIX', 'ENVIADO', 'ENVIADA', 'RECEBIDO', 'RECEBIDA', 'COMPRA', 'COMPRAS', 'DEBITO', 'CREDITO', 'TRANSFERENCIA', 'TRANSF',
  'PAGAMENTO', 'PAGTO', 'PAG', 'BOLETO', 'TED', 'DOC', 'TARIFA', 'SAQUE', 'ESTORNO', 'IOF', 'CARTAO', 'LOJA', 'LTDA', 'PARC',
  'PARCELA', 'AUTOMATICO', 'CONTA', 'VALOR', 'APLICACAO', 'RESGATE',
]);

/** Palavras da descrição que contam para comparar (sem números, siglas de 1–2 letras e parcela). */
export function similarityTokens(description: string): string[] {
  return descriptionPattern(description)
    .split(/[^A-Z0-9]+/)
    .filter((w) => w.length > 2 && !/^\d+$/.test(w));
}

/** Primeira palavra que identifica o estabelecimento (ex.: HOPEVET em "COMPRA NO DEBITO HOPEVET"). */
export function anchorToken(tokens: string[]): string | null {
  return tokens.find((w) => w.length >= 4 && !GENERIC.has(w)) ?? null;
}

/**
 * - `same`: a maior parte das palavras em comum ("HOPEVET INTERNACOES 4/6" e "5/6", outras parcelas da mesma compra);
 * - `related`: mesmo estabelecimento (mesma palavra-chave, com 5+ letras) e descrição diferente
 *   ("HOPEVET CONSULTA"). Pode ser outra coisa ("AMAZON PRIME" e "AMAZON MARKETPLACE"), então a tela não marca sozinha;
 * - `null`: não parecidos ("UBER TRIP" e "UBER EATS").
 */
export function similarity(a: string[], b: string[]): 'same' | 'related' | null {
  if (!a.length || !b.length) return null;
  const setA = new Set(a);
  const setB = new Set(b);
  const common = [...setA].filter((w) => setB.has(w)).length;
  if (common / new Set([...setA, ...setB]).size >= 0.5) return 'same';
  const anchorA = anchorToken(a);
  return anchorA && anchorA.length >= 5 && anchorA === anchorToken(b) ? 'related' : null;
}
