// Gastos fixos: média das contas (luz, água…), se o mês já foi pago e sugestões tiradas das transações.
import type { RequestCtx } from '@familia/core';
import { type RecurringCandidateTx, addMonths, averageBill, currentMonth, detectBills, matchAlternatives, matchesText, monthRange, occursIn } from '../planning';
import type { FixedExpense, FixedExpensesResponse, FixedPreview, FixedStatus, PlanEntry } from '../shared';
import { visibleAccounts } from './access';

/** Meses fechados olhados para trás (a média usa até 12; a tela mostra os últimos 6). */
const LOOKBACK = 12;
const HISTORY_MONTHS = 6;

interface BillTx {
  description: string;
  amountCents: number;
  date: string;
  accountLabel: string;
}

const todayBR = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/**
 * Saídas das contas visíveis desde o início de (current − LOOKBACK), sem parcelas e sem o que foi tirado das contas
 * (pagamento de fatura, transferência entre contas). Com `texts`, pré-filtra no banco pela palavra mais longa de cada
 * texto; a conferência exata é feita depois com `matchesText`.
 */
async function loadBillTxs(db: D1Database, ctx: RequestCtx, current: string, texts: string[] = []): Promise<BillTx[]> {
  const words = [...new Set(texts.flatMap(matchAlternatives).map((t) => t.split(' ').sort((a, b) => b.length - a.length)[0]).filter((w): w is string => !!w))];
  if (texts.length && !words.length) return [];
  const v = visibleAccounts(ctx);
  // D1 aceita até 100 parâmetros por consulta: com muitos textos, busca tudo e filtra aqui.
  // Vogais e C viram "_" (um caractere qualquer): o LIKE não ignora acento e assim "MUNICIPIO" acha "Município".
  const pre = words.length && words.length <= 60 ? ` AND (${words.map(() => `t.description LIKE ?`).join(' OR ')})` : '';
  const { results } = await db
    .prepare(
      `SELECT t.description, t.amount_cents AS amountCents, t.date, COALESCE(a.nickname, a.name, 'Conta') AS accountLabel
         FROM fin_transactions t JOIN fin_accounts a ON a.id = t.account_id
        WHERE ${v.sql} AND t.excluded = 0 AND t.amount_cents < 0 AND t.installment = '' AND t.date >= ?${pre}
        ORDER BY t.date`,
    )
    .bind(...v.params, `${addMonths(current, -LOOKBACK)}-01`, ...(pre ? words.map((w) => `%${w.replace(/[AEIOUC]/g, '_')}%`) : []))
    .all<BillTx>();
  return results;
}

/** Soma por mês (mês da data do pagamento) das transações que batem com o texto. */
function perMonthFor(txs: BillTx[], matchText: string) {
  const perMonth = new Map<string, number>();
  const counts = new Map<string, number>();
  const found: BillTx[] = [];
  for (const t of txs) {
    if (!matchesText(t.description, matchText)) continue;
    const m = t.date.slice(0, 7);
    perMonth.set(m, (perMonth.get(m) ?? 0) - t.amountCents);
    counts.set(m, (counts.get(m) ?? 0) + 1);
    found.push(t);
  }
  return { perMonth, counts, found };
}

const usesAverage = (e: PlanEntry) => e.kind === 'expense' && e.amountMode === 'average' && e.frequency === 'monthly' && !!e.matchText;

function statsFor(e: PlanEntry, txs: BillTx[], current: string, today: string): FixedExpense {
  const { perMonth, found } = e.matchText ? perMonthFor(txs, e.matchText) : { perMonth: new Map<string, number>(), found: [] as BillTx[] };
  const averageCents = e.matchText ? averageBill(perMonth, current, e.avgMonths) : null;
  const expectedCents = usesAverage(e) && averageCents !== null ? averageCents : e.amountCents;
  const paidThisMonthCents = perMonth.get(current) ?? 0;
  let status: FixedStatus;
  if (!occursIn(e, current)) status = 'not_this_month';
  else if (!e.matchText) status = 'unlinked';
  else if (paidThisMonthCents > 0) status = 'paid';
  else if (e.dueDay && Number(today.slice(8, 10)) > e.dueDay) status = 'not_found';
  else status = 'waiting';
  return {
    ...e,
    expectedCents,
    averageCents,
    history: monthRange(addMonths(current, -HISTORY_MONTHS), HISTORY_MONTHS + 1).map((month) => ({ month, cents: perMonth.get(month) ?? 0 })),
    paidThisMonthCents,
    lastPaidDate: found.at(-1)?.date ?? null,
    status,
  };
}

/** Gastos fixos que a pessoa vê (os dela + os da família), com média, histórico e situação do mês. */
export async function getFixedExpenses(db: D1Database, ctx: RequestCtx, entries: PlanEntry[]): Promise<FixedExpensesResponse> {
  const current = currentMonth();
  const today = todayBR();
  const expenses = entries.filter((e) => e.kind === 'expense');
  const texts = expenses.map((e) => e.matchText).filter((t): t is string => !!t);
  const txs = texts.length ? await loadBillTxs(db, ctx, current, texts) : [];
  const items = expenses.map((e) => statsFor(e, txs, current, today));
  const thisMonth = items.filter((i) => i.status !== 'not_this_month');
  return {
    current,
    items,
    totals: {
      monthCents: thisMonth.reduce((a, i) => a + i.expectedCents, 0),
      paidCents: thisMonth.reduce((a, i) => a + i.paidThisMonthCents, 0),
      pendingCents: thisMonth.filter((i) => i.status !== 'paid').reduce((a, i) => a + i.expectedCents, 0),
      unlinked: thisMonth.filter((i) => i.status === 'unlinked').length,
    },
  };
}

/** Valor previsto de cada gasto fixo pela média (só os que usam média e têm histórico). Usado na projeção. */
export async function averageAmounts(db: D1Database, ctx: RequestCtx, entries: PlanEntry[]): Promise<Map<string, number>> {
  const avg = entries.filter(usesAverage);
  const out = new Map<string, number>();
  if (!avg.length) return out;
  const current = currentMonth();
  const txs = await loadBillTxs(db, ctx, current, avg.map((e) => e.matchText!));
  for (const e of avg) {
    const v = averageBill(perMonthFor(txs, e.matchText!).perMonth, current, e.avgMonths);
    if (v !== null) out.set(e.id, v);
  }
  return out;
}

/** Mostra o que o texto acha nas transações antes de salvar (para conferir se pegou a conta certa). */
export async function previewFixed(db: D1Database, ctx: RequestCtx, matchText: string, avgMonths: number): Promise<FixedPreview> {
  const current = currentMonth();
  const { perMonth, counts, found } = perMonthFor(await loadBillTxs(db, ctx, current, [matchText]), matchText);
  return {
    months: monthRange(addMonths(current, -HISTORY_MONTHS), HISTORY_MONTHS + 1).map((month) => ({ month, cents: perMonth.get(month) ?? 0, count: counts.get(month) ?? 0 })),
    averageCents: averageBill(perMonth, current, avgMonths),
    samples: found
      .slice(-6)
      .reverse()
      .map((t) => ({ date: t.date, description: t.description, amountCents: t.amountCents, accountLabel: t.accountLabel })),
  };
}

/** Contas que voltam todo mês nos últimos 6 meses fechados (aceita valor variando, como a luz). */
export async function getBillSuggestions(db: D1Database, ctx: RequestCtx) {
  const current = currentMonth();
  const months = monthRange(addMonths(current, -HISTORY_MONTHS), HISTORY_MONTHS);
  const txs = await loadBillTxs(db, ctx, current);
  const candidates: RecurringCandidateTx[] = txs.map((t) => ({ description: t.description, amountCents: t.amountCents, referenceMonth: t.date.slice(0, 7), date: t.date }));
  return detectBills(candidates, months);
}
