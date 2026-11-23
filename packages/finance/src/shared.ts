// Contratos do módulo financeiro compartilhados entre Worker e React.
import type { BillSuggestion, Frequency, ProjectionMonth, Purchase, RecurringSuggestion, Simulation, SimulationVerdict } from './planning';

export const DEFAULT_CATEGORIES = [
  'Casa',
  'Mercado',
  'Alimentação',
  'Transporte',
  'Saúde/Farmácia',
  'Educação',
  'Assinaturas',
  'Compras pessoais',
  'Lazer',
  'Terceiros',
  'Transferências',
  'Outros',
] as const;

/**
 * Contas que a família pagou e não são dela (ex.: a conta de um parente). Saem dos gastos da família na
 * Visão geral e aparecem à parte; a fatura do cartão continua com o valor do banco.
 */
export const THIRD_PARTY_CATEGORY = 'Terceiros';

export type Visibility = 'private' | 'family';
export type Scope = 'all' | 'mine' | 'family';
export type Confidence = 'Alta' | 'Baixa' | 'Manual';

export interface FinAccount {
  id: string;
  itemId: string;
  ownerUserId: string;
  ownerName: string;
  isMine: boolean;
  type: string | null;
  subtype: string | null;
  name: string | null;
  number: string | null;
  nickname: string | null;
  visibility: Visibility;
  connectorName: string | null;
  lastSyncAt: string | null;
  transactions: number;
  /** Conta: saldo. Cartão: valor em aberto. */
  balanceCents: number | null;
  creditLimitCents: number | null;
  availableLimitCents: number | null;
  dueDate: string | null;
  minimumPaymentCents: number | null;
}

export interface FinItem {
  id: string;
  /** Só aparece para o dono da conexão. */
  pluggyItemId: string | null;
  ownerUserId: string;
  ownerName: string;
  isMine: boolean;
  connectorName: string | null;
  status: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  accounts: number;
}

export interface FinTransaction {
  id: string;
  accountId: string;
  accountLabel: string;
  ownerUserId: string;
  ownerName: string;
  assignedUserId: string | null;
  /** Quem gastou: a pessoa atribuída ou, sem atribuição, o dono da conta. */
  spenderName: string;
  /** Só o dono da conta edita. */
  editable: boolean;
  description: string;
  amountCents: number;
  date: string;
  referenceMonth: string;
  accountType: string | null;
  category: string;
  installment: string;
  excluded: boolean;
  confidence: Confidence;
  status: string | null;
  cardLast4: string | null;
}

/** Forma de pagamento: separa os gastos da conta (Pix, boleto…) das faturas de cartão. */
export type PaymentMethod = 'card' | 'pix' | 'transfer' | 'bill' | 'debit' | 'cash' | 'fees' | 'other';

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  card: 'Cartão de crédito',
  pix: 'Pix',
  transfer: 'Transferência (TED/DOC)',
  bill: 'Boletos e contas',
  debit: 'Débito',
  cash: 'Saque',
  fees: 'Tarifas e juros',
  other: 'Outros',
};

export interface FinSummary {
  /**
   * Por mês: `cardCents` = cartões (compras − estornos; no mês da fatura ou da compra, conforme a família),
   * `accountCents` = saídas das contas (Pix, boletos, débito…). `expensesCents` = soma dos dois;
   * `incomeCents` = entradas nas contas (estorno de cartão abate o cartão, não conta como entrada).
   * Pagamento de fatura e transferência entre contas da família ficam fora de tudo. A categoria Terceiros
   * fica fora dos gastos e das entradas e aparece em `thirdPartyCardCents` / `thirdPartyAccountCents`.
   */
  months: {
    month: string;
    expensesCents: number;
    cardCents: number;
    accountCents: number;
    incomeCents: number;
    netCents: number;
    thirdPartyCardCents: number;
    thirdPartyAccountCents: number;
  }[];
  categories: { category: string; totalCents: number }[];
  byPerson: { userId: string; name: string; expensesCents: number }[];
  /** Saídas das contas no mês pedido, por forma de pagamento. */
  byMethod: { method: PaymentMethod; totalCents: number }[];
  total: number;
  review: number;
  /** Pix/transferências entre as próprias contas no período (lado da saída): fora dos totais, só para mostrar. */
  movedBetweenAccountsCents: number;
}

/**
 * Situação de uma fatura, como no app do banco. `unconfirmed` = venceu e o pagamento não apareceu no cartão
 * (pode ter sido pago por fora do que a Pluggy mostra): o app avisa sem afirmar que está atrasada.
 */
export type BillStatus = 'paid' | 'unconfirmed' | 'closed' | 'open' | 'future';

export interface CardBill {
  /** Mês do vencimento. */
  month: string;
  status: BillStatus;
  closingDate: string | null;
  dueDate: string | null;
  /** true quando as datas são estimadas (fatura ainda não fechou: repete o dia das faturas anteriores). */
  estimatedDates: boolean;
  /** Fechada: total informado pelo banco. Aberta/prevista: o que já entrou nela (compras − estornos). */
  totalCents: number;
}

export interface CardBillsResponse {
  months: string[];
  cards: { accountId: string; name: string; ownerName: string; isMine: boolean; bills: CardBill[] }[];
}

export interface FinCategoriesResponse {
  categories: string[];
  rules: { id: number; pattern: string; category: string }[];
}

/** Colunas pelas quais a lista de transações ordena (no servidor, porque a lista é paginada). */
export const TX_SORT_KEYS = ['date', 'description', 'account', 'spender', 'category', 'month', 'amount'] as const;
export type TxSortKey = (typeof TX_SORT_KEYS)[number];

/** Lançamentos parecidos com um que acabou de mudar de categoria (ex.: as outras parcelas da mesma compra). */
export interface SimilarTxResponse {
  /** Texto sugerido para uma regra que categoriza os próximos lançamentos iguais. */
  pattern: string;
  category: string;
  /** Primeiro os de mesma descrição (`sameIds`), depois os do mesmo estabelecimento com outra descrição. */
  transactions: FinTransaction[];
  sameIds: string[];
}

export interface SyncResult {
  itemId: string;
  processed: number;
  accounts: number;
  /** true quando alguma conta trouxe o histórico inteiro (primeira vez ou "Buscar tudo"). */
  full?: boolean;
  error?: string;
}

export const formatBRL = (cents: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);

// ---------- Planejamento ----------

export type PlanScope = 'family' | 'mine';

export interface FinBill {
  id: string;
  dueDate: string;
  closingDate: string | null;
  totalCents: number;
  minimumCents: number | null;
}

export interface InstallmentsResponse {
  current: string;
  purchases: Purchase[];
  timeline: { month: string; realCents: number; projectedCents: number }[];
  totals: {
    activePurchases: number;
    remainingCount: number;
    remainingCents: number;
    /** Parte do restante que é previsão do app (o banco ainda não lançou). */
    projectedCents: number;
    thisMonthCents: number;
  };
}

export interface PlanEntry {
  id: string;
  ownerUserId: string;
  ownerName: string;
  editable: boolean;
  kind: 'income' | 'expense';
  name: string;
  amountCents: number;
  frequency: Frequency;
  monthOfYear: number | null;
  startMonth: string;
  endMonth: string | null;
  visibility: Visibility;
  /** 'average' = valor pela média das últimas contas (luz, água…); `amountCents` vira a estimativa sem histórico. */
  amountMode: AmountMode;
  /** Texto procurado na descrição das transações para achar os pagamentos. */
  matchText: string | null;
  avgMonths: number;
  dueDay: number | null;
}

export type AmountMode = 'fixed' | 'average';

/**
 * Situação do gasto fixo no mês atual. `paid` = achou o pagamento nas contas; `waiting` = ainda não venceu
 * (ou sem dia de vencimento); `not_found` = passou do vencimento e o pagamento não apareceu (pode ter sido pago
 * por fora, ou o banco ainda não mandou); `unlinked` = sem texto de busca, o app não tem como saber;
 * `not_this_month` = anual/única que não cai neste mês.
 */
export type FixedStatus = 'paid' | 'waiting' | 'not_found' | 'unlinked' | 'not_this_month';

export interface FixedExpense extends PlanEntry {
  /** Valor que entra nas contas: a média (se houver histórico e for pela média) ou o valor cadastrado. */
  expectedCents: number;
  averageCents: number | null;
  /** Pagamentos encontrados por mês (mês da data do pagamento), do mais antigo ao atual. */
  history: { month: string; cents: number }[];
  paidThisMonthCents: number;
  lastPaidDate: string | null;
  status: FixedStatus;
}

export interface FixedExpensesResponse {
  current: string;
  items: FixedExpense[];
  totals: {
    /** Soma do previsto dos fixos que caem neste mês. */
    monthCents: number;
    paidCents: number;
    /** Previsto − pago, por item (conta paga não entra; sem texto de busca entra inteira). */
    pendingCents: number;
    /** Quantos fixos do mês não têm texto de busca (o app não sabe se foram pagos). */
    unlinked: number;
  };
}

export interface FixedPreview {
  months: { month: string; cents: number; count: number }[];
  averageCents: number | null;
  /** Últimos pagamentos encontrados, para conferir se o texto pegou a conta certa. */
  samples: { date: string; description: string; amountCents: number; accountLabel: string }[];
}

/** Em que mês contam os lançamentos de cartão: no da fatura (como o app do banco) ou no da compra. */
export type CardMonth = 'bill' | 'purchase';

export interface PlanSettings {
  commitLimitPct: number;
  variableOverrideCents: number | null;
  cardMonth: CardMonth;
}

export interface ProjectionResponse {
  scope: PlanScope;
  current: string;
  months: ProjectionMonth[];
  startBalanceCents: number;
  variableCents: number;
  variableSource: 'auto' | 'manual';
  commitLimitPct: number;
  hasIncome: boolean;
  simulation: { input: Simulation; verdict: SimulationVerdict } | null;
}

export type GoalKind = 'purchase' | 'trip' | 'reserve' | 'other';

export interface Goal {
  id: string;
  ownerUserId: string;
  ownerName: string;
  editable: boolean;
  kind: GoalKind;
  name: string;
  targetCents: number;
  targetMonth: string;
  visibility: Visibility;
  status: 'active' | 'done' | 'archived';
  notes: string | null;
  savedCents: number;
  monthlyNeedCents: number;
  items: { id: string; name: string; amountCents: number }[];
  contributions: { id: string; amountCents: number; date: string; userName: string | null; mine: boolean }[];
}

export type { BillSuggestion, Frequency, ProjectionMonth, Purchase, RecurringSuggestion, Simulation, SimulationVerdict };
