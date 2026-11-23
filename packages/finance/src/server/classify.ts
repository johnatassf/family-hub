// Classificação de lançamentos. Portado de app.py: norm(), classify(), installment_of(), RULES.
import type { Confidence, PaymentMethod } from '../shared';
import type { PluggyTransaction } from './pluggy';

/** Regras iniciais de cada família (editáveis depois). A ordem é a prioridade: vence a primeira. */
export const DEFAULT_RULES: ReadonlyArray<readonly [pattern: string, category: string]> = [
  ['AGNALDO', 'Casa'], ['FACUL', 'Educação'], ['FIAP', 'Educação'], ['EXTRA', 'Mercado'],
  ['SUPERMERCADO', 'Mercado'], ['MERCADO', 'Mercado'], ['UBER', 'Transporte'], ['99*', 'Transporte'],
  ['NETFLIX', 'Assinaturas'], ['SPOTIFY', 'Assinaturas'], ['CHATGPT', 'Assinaturas'],
  ['OPENAI', 'Assinaturas'], ['CANVA', 'Assinaturas'], ['GAMMA.APP', 'Assinaturas'],
  ['WELLHUB', 'Saúde/Farmácia'], ['GYMPASS', 'Saúde/Farmácia'], ['FARMA', 'Saúde/Farmácia'],
  ['HOPE VET', 'Saúde/Farmácia'], ['BERZERM', 'Compras pessoais'], ['SHEIN', 'Compras pessoais'],
  ['TROCAFY', 'Compras pessoais'], ['EMMASLEEP', 'Casa'], ['IFOOD', 'Alimentação'],
  ['IFD*', 'Alimentação'], ['MCDONALD', 'Alimentação'], ['PIZZARIA', 'Alimentação'],
];

/**
 * Pagamento de fatura e afins: transferência excluída do total (evita contar o gasto duas vezes).
 * "FATURA CART" e "PAGAMENTO FAT" = o débito na conta corrente do Inter ("Pagamento efetuado - Fatura cartão").
 * A migration 0007 aplica as mesmas regras aos lançamentos já gravados.
 */
const TRANSFER_EXCLUDED = ['PAGAMENTO DE FATURA', 'PAGAMENTO ON LINE', 'EST DEB AUTOM', 'RESGATE PONTOS', 'FATURA CART', 'PAGAMENTO FAT'];
/**
 * Pagamento da fatura visto do lado do CARTÃO ("Pagamento recebido"). O Python não excluía e contava
 * a fatura duas vezes. Usa o operationType da Pluggy, e não o texto: "pagamento recebido" na conta
 * corrente pode ser uma receita de verdade.
 */
const BILL_PAYMENT_OPERATIONS = new Set(['PAGAMENTO_FATURA']);
/**
 * Nem todo banco manda o operationType: no cartão, um crédito com "pagto"/"pagamento" também é o
 * pagamento da fatura (ex.: "pagto debito automatico" do Inter). Estornos e créditos de loja continuam contando.
 */
const CARD_PAYMENT_TEXT = /PAG(TO|AMENTO)/;
const TRANSFER_REVIEW = ['PIX ENVIADO', 'TRANSFERENCIA ENTRE CONTAS'];

/** Igual ao Python: NFKD, remove marcas combinantes (acentos), maiúsculas, sem espaços nas pontas. */
export const norm = (s: string | null | undefined) =>
  (s ?? '').normalize('NFKD').replace(/\p{Mn}/gu, '').toUpperCase().trim();

export interface Classification {
  category: string;
  excluded: 0 | 1;
  confidence: Confidence;
}

export function classify(
  description: string,
  rules: ReadonlyArray<{ pattern: string; category: string }>,
  operationType?: string | null,
  tx: { accountType?: string | null; amountCents?: number } = {},
): Classification {
  const d = norm(description);
  const cardPayment = tx.accountType === 'CREDIT' && (tx.amountCents ?? 0) > 0 && CARD_PAYMENT_TEXT.test(d);
  if (cardPayment || (operationType && BILL_PAYMENT_OPERATIONS.has(operationType)) || TRANSFER_EXCLUDED.some((x) => d.includes(x))) {
    return { category: 'Transferências', excluded: 1, confidence: 'Alta' };
  }
  if (TRANSFER_REVIEW.some((x) => d.includes(x))) return { category: 'Transferências', excluded: 0, confidence: 'Baixa' };
  for (const rule of rules) if (d.includes(rule.pattern)) return { category: rule.category, excluded: 0, confidence: 'Alta' };
  return { category: 'Outros', excluded: 0, confidence: 'Baixa' };
}

/** operationType da Pluggy (Open Finance) → forma de pagamento. "OUTROS" e desconhecidos caem na descrição. */
const METHOD_BY_OPERATION: Record<string, PaymentMethod> = {
  PIX: 'pix',
  TED: 'transfer',
  DOC: 'transfer',
  TEF: 'transfer',
  TRANSFERENCIA_MESMA_INSTITUICAO: 'transfer',
  BOLETO: 'bill',
  CONVENIO_ARRECADACAO: 'bill',
  CARTAO: 'debit',
  SAQUE: 'cash',
  TARIFA_SERVICOS_AVULSOS: 'fees',
  PACOTE_TARIFA_SERVICOS: 'fees',
  ENCARGOS_JUROS_CHEQUE_ESPECIAL: 'fees',
};

/**
 * Pela descrição (ordem importa: "Transferência enviada pelo Pix" é Pix; débito automático é conta).
 * A migration 0008 usa as mesmas regras em SQL para os lançamentos que já existiam.
 */
const METHOD_BY_TEXT: ReadonlyArray<readonly [RegExp, PaymentMethod]> = [
  [/PIX/, 'pix'],
  [/TRANSFER|\bTED\b|\bDOC\b/, 'transfer'],
  [/DEBITO AUTOM|BOLETO|PAGAMENTO|PAGTO|CONVENIO/, 'bill'],
  [/DEBITO/, 'debit'],
  [/SAQUE/, 'cash'],
  [/TARIFA|ANUIDADE|\bIOF\b|JUROS|ENCARGO/, 'fees'],
];

export function paymentMethodOf(tx: Pick<PluggyTransaction, 'description' | 'operationType'>, accountType?: string | null): PaymentMethod {
  if (accountType === 'CREDIT') return 'card';
  const byOperation = tx.operationType ? METHOD_BY_OPERATION[tx.operationType] : undefined;
  if (byOperation) return byOperation;
  const d = norm(tx.description);
  return METHOD_BY_TEXT.find(([re]) => re.test(d))?.[1] ?? 'other';
}

export function installmentOf(tx: PluggyTransaction): string {
  const cc = tx.creditCardMetadata ?? {};
  if (cc.installmentNumber && cc.totalInstallments) return `Parcela ${cc.installmentNumber}/${cc.totalInstallments}`;
  const raw = tx.installments ?? tx.installment;
  if (raw && typeof raw === 'object') {
    const r = raw as Record<string, unknown>;
    const n = r.number ?? r.current;
    const total = r.total ?? r.totalInstallments;
    if (n && total) return `Parcela ${n}/${total}`;
  }
  const m = /(?:parcela\s*)?(\d{1,2})\s*(?:de|\/)\s*(\d{1,2})/i.exec(tx.description ?? '');
  return m ? `Parcela ${m[1]}/${m[2]}` : '';
}

/** Linha pronta para gravar, no formato lido pelo upsert com json_each. */
export interface TxRow {
  id: string;
  description: string;
  amountCents: number;
  date: string;
  referenceMonth: string;
  category: string;
  installment: string;
  excluded: 0 | 1;
  confidence: Confidence;
  status: string | null;
  billId: string | null;
  billForecastDate: string | null;
  cardLast4: string | null;
  purchaseDate: string | null;
  paymentMethod: PaymentMethod;
}

/**
 * Valor em centavos com sinal único em toda a plataforma: negativo = saída (despesa), positivo = entrada.
 * O sinal de `amount` da Pluggy depende do tipo de conta (no cartão, compra vem POSITIVA), então
 * a direção vem do campo `type` (DEBIT/CREDIT), que é consistente nos dois tipos de conta.
 */
export function signedCents(tx: Pick<PluggyTransaction, 'amount' | 'type'>): number {
  const cents = Math.round(Number(tx.amount || 0) * 100);
  if (tx.type === 'DEBIT') return -Math.abs(cents);
  if (tx.type === 'CREDIT') return Math.abs(cents);
  return cents;
}

export function toRow(
  tx: PluggyTransaction,
  rules: ReadonlyArray<{ pattern: string; category: string }>,
  accountType?: string | null,
): TxRow | null {
  const id = String(tx.id ?? '');
  if (!id) return null;
  const date = (tx.date || tx.createdAt || '').slice(0, 10);
  if (!date) return null;
  const description = tx.description || tx.merchant?.name || '(Sem descrição)';
  const cc = tx.creditCardMetadata ?? {};
  const digits = (cc.cardNumber ?? '').replace(/\D/g, '');
  const amountCents = signedCents(tx);
  return {
    id,
    description,
    amountCents,
    date,
    // Mês da compra na gravação; nos cartões, applyReferenceMonths troca pelo mês da fatura logo depois.
    referenceMonth: date.slice(0, 7),
    ...classify(description, rules, tx.operationType, { accountType, amountCents }),
    installment: installmentOf(tx),
    status: tx.status ?? null,
    billId: cc.billId ?? null,
    billForecastDate: cc.billForecastDate ? cc.billForecastDate.slice(0, 10) : null,
    cardLast4: digits ? digits.slice(-4) : null,
    purchaseDate: cc.purchaseDate ? cc.purchaseDate.slice(0, 10) : null,
    paymentMethod: paymentMethodOf({ description, operationType: tx.operationType }, accountType),
  };
}
