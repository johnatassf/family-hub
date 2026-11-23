// Faturas dos cartões como no app do banco: por cartão, os meses em volta do escolhido, com situação
// (paga, fechada, aberta, prevista), fechamento, vencimento e valor. Sempre pelo mês da fatura, mesmo
// quando a família escolheu ver os cartões pelo mês da compra no resto da tela.
import type { RequestCtx } from '@familia/core';
import { addMonths, monthDiff, monthRange } from '../planning';
import type { BillStatus, CardBill, CardBillsResponse, Scope } from '../shared';
import { visibleAccounts } from './access';
import { billMonthSql } from './adjust';

/** Data de hoje em Brasília (AAAA-MM-DD). */
export const todaySP = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);

/** Mesmo dia em outro mês; 31 vira o último dia de meses mais curtos. */
function shiftDate(date: string, months: number) {
  const target = addMonths(date.slice(0, 7), months);
  const [y, m] = target.split('-').map(Number) as [number, number];
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${target}-${String(Math.min(Number(date.slice(8, 10)), lastDay)).padStart(2, '0')}`;
}

/** Diferença aceita entre pago e fatura (arredondamentos). */
const TOLERANCE_CENTS = 100;

interface BillRow {
  accountId: string;
  dueDate: string;
  closingDate: string | null;
  totalCents: number;
}

/**
 * Fatura paga quando os pagamentos que entraram no cartão cobrem o valor. Duas leituras, basta uma:
 * - os pagamentos entre este fechamento e o próximo cobrem esta fatura;
 * - somando desde a primeira fatura conhecida, os pagamentos cobrem todas até esta (pega adiantamentos,
 *   como um Pix para o cartão antes do fechamento).
 */
function paidFlags(bills: BillRow[], payments: { date: string; cents: number }[]) {
  const start = (b: BillRow) => b.closingDate ?? b.dueDate;
  const firstStart = bills[0] ? start(bills[0]) : '';
  let cumulativeBills = 0;
  return bills.map((b, i) => {
    const end = bills[i + 1] ? start(bills[i + 1]!) : null;
    const inWindow = payments.filter((p) => p.date >= start(b) && (end === null || p.date < end)).reduce((s, p) => s + p.cents, 0);
    cumulativeBills += b.totalCents;
    const cumulativePaid = payments.filter((p) => p.date >= firstStart && (end === null || p.date < end)).reduce((s, p) => s + p.cents, 0);
    return inWindow >= b.totalCents - TOLERANCE_CENTS || cumulativePaid >= cumulativeBills - TOLERANCE_CENTS;
  });
}

export async function cardBills(
  db: D1Database,
  ctx: Pick<RequestCtx, 'userId' | 'householdId'>,
  opts: { month: string; scope?: Scope; today?: string },
): Promise<CardBillsResponse> {
  const today = opts.today ?? todaySP();
  const months = monthRange(addMonths(opts.month, -1), 5);
  const v = visibleAccounts(ctx);
  const scopeSql = opts.scope === 'mine' ? ' AND a.owner_user_id = ?' : opts.scope === 'family' ? ` AND a.visibility = 'family'` : '';
  const { results: cards } = await db
    .prepare(
      `SELECT a.id, COALESCE(a.nickname, a.name, 'Cartão') AS name, a.owner_user_id AS ownerId, u.name AS ownerName, a.due_date AS dueDate
         FROM fin_accounts a JOIN "user" u ON u.id = a.owner_user_id
        WHERE ${v.sql} AND a.type = 'CREDIT'${scopeSql} ORDER BY name`,
    )
    .bind(...v.params, ...(opts.scope === 'mine' ? [ctx.userId] : []))
    .all<{ id: string; name: string; ownerId: string; ownerName: string; dueDate: string | null }>();
  if (!cards.length) return { months, cards: [] };

  const ids = JSON.stringify(cards.map((c) => c.id));
  const inCards = `IN (SELECT value FROM json_each(?))`;
  const [billsRes, sumsRes, paymentsRes] = await db.batch([
    db
      .prepare(
        `SELECT account_id AS accountId, due_date AS dueDate, closing_date AS closingDate, total_cents AS totalCents
           FROM fin_bills WHERE account_id ${inCards} AND due_date IS NOT NULL ORDER BY due_date`,
      )
      .bind(ids),
    // Compras − estornos por mês da fatura (pagamento de fatura está excluído).
    db
      .prepare(
        `SELECT t.account_id AS accountId, ${billMonthSql('t')} AS month, -SUM(t.amount_cents) AS cents
           FROM fin_transactions t WHERE t.account_id ${inCards} AND t.excluded = 0 GROUP BY 1, 2`,
      )
      .bind(ids),
    // Pagamentos recebidos no cartão (lado do cartão do pagamento da fatura).
    db
      .prepare(
        `SELECT account_id AS accountId, date, amount_cents AS cents FROM fin_transactions
          WHERE account_id ${inCards} AND excluded = 1 AND category = 'Transferências' AND amount_cents > 0`,
      )
      .bind(ids),
  ]);
  const bills = (billsRes?.results ?? []) as BillRow[];
  const sums = new Map(((sumsRes?.results ?? []) as { accountId: string; month: string; cents: number }[]).map((r) => [`${r.accountId}|${r.month}`, r.cents]));
  const payments = (paymentsRes?.results ?? []) as { accountId: string; date: string; cents: number }[];

  return {
    months,
    cards: cards.map((card) => {
      const own = bills.filter((b) => b.accountId === card.id);
      const paid = paidFlags(own, payments.filter((p) => p.accountId === card.id));
      const byMonth = new Map(own.map((b, i) => [b.dueDate.slice(0, 7), { bill: b, paid: paid[i]! }]));
      const last = own.at(-1);
      // Sem fatura fechada ainda: o vencimento informado pelo banco marca a fatura aberta.
      const openMonth = last ? addMonths(last.dueDate.slice(0, 7), 1) : (card.dueDate?.slice(0, 7) ?? today.slice(0, 7));

      const out: CardBill[] = months.map((month) => {
        const closed = byMonth.get(month);
        if (closed) {
          const { bill } = closed;
          const status: BillStatus = closed.paid ? 'paid' : bill.dueDate < today ? 'unconfirmed' : 'closed';
          return { month, status, closingDate: bill.closingDate, dueDate: bill.dueDate, estimatedDates: false, totalCents: bill.totalCents };
        }
        const offset = last ? monthDiff(last.dueDate.slice(0, 7), month) : null;
        let dueDate = last && offset !== null ? shiftDate(last.dueDate, offset) : null;
        const closingDate = last?.closingDate && offset !== null ? shiftDate(last.closingDate, offset) : null;
        if (card.dueDate && card.dueDate.slice(0, 7) === month) dueDate = card.dueDate;
        const status: BillStatus = month < openMonth ? 'closed' : month === openMonth ? 'open' : 'future';
        return { month, status, closingDate, dueDate, estimatedDates: true, totalCents: sums.get(`${card.id}|${month}`) ?? 0 };
      });
      return { accountId: card.id, name: card.name, ownerName: card.ownerName, isMine: card.ownerId === ctx.userId, bills: out };
    }),
  };
}
