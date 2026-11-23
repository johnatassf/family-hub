// Ajustes feitos direto no D1 depois de gravar lançamentos (e ao trocar a configuração da família).
// Rodam em SQL para não gastar CPU do Worker. A migration 0007 aplica os mesmos ajustes ao que já existia.
import { nowIso } from '@familia/core';
import type { CardMonth } from '../shared';
import { norm } from './classify';

/**
 * Mês da fatura de um lançamento de cartão: vencimento da fatura ligada; senão a fatura prevista; senão o mês da compra.
 * `t` = alias (ou nome) da tabela fin_transactions na consulta.
 */
export const billMonthSql = (t: string) => `COALESCE(
  (SELECT substr(b.due_date, 1, 7) FROM fin_bills b WHERE b.id = ${t}.bill_id),
  substr(${t}.bill_forecast_date, 1, 7),
  substr(${t}.date, 1, 7))`;
const BILL_MONTH = billMonthSql('fin_transactions');
const TARGET_MONTH = `CASE WHEN ?2 = 'bill' THEN ${BILL_MONTH} ELSE substr(fin_transactions.date, 1, 7) END`;

export async function getCardMonth(db: D1Database, householdId: string): Promise<CardMonth> {
  const row = await db.prepare(`SELECT card_month FROM plan_settings WHERE household_id = ?`).bind(householdId).first<{ card_month: CardMonth }>();
  return row?.card_month ?? 'bill';
}

/**
 * Mês de referência dos lançamentos de cartão conforme a família escolheu: mês da fatura (igual ao app do
 * banco; parcelas futuras caem no mês em que serão pagas) ou mês da compra. Mês editado à mão não muda.
 * Só grava as linhas que mudam (o plano gratuito do D1 conta linhas gravadas).
 */
export async function applyReferenceMonths(db: D1Database, householdId: string, mode: CardMonth, accountIds?: string[]) {
  const onlyAccounts = accountIds ? `AND account_id IN (SELECT value FROM json_each(?3))` : '';
  const stmt = db.prepare(
    `UPDATE fin_transactions SET reference_month = ${TARGET_MONTH}
      WHERE household_id = ?1 AND account_type = 'CREDIT' AND reference_month_manual = 0 ${onlyAccounts}
        AND reference_month IS NOT ${TARGET_MONTH}`,
  );
  await (accountIds ? stmt.bind(householdId, mode, JSON.stringify(accountIds)) : stmt.bind(householdId, mode)).run();
}

/**
 * Pagamento de fatura feito pela conta corrente com texto genérico (ex.: "Pagamento efetuado|BANCO INTER SA"):
 * se o mesmo valor entrou como pagamento num cartão da família em até 3 dias, é transferência entre contas
 * da família e sai do total, como o lado do cartão. Edição manual nunca é tocada.
 */
export async function reconcileBillPayments(db: D1Database, householdId: string) {
  await db
    .prepare(
      `UPDATE fin_transactions SET category = 'Transferências', excluded = 1, confidence = 'Alta', updated_at = ?2
        WHERE household_id = ?1 AND COALESCE(account_type, '') <> 'CREDIT' AND amount_cents < 0
          AND excluded = 0 AND confidence <> 'Manual'
          AND EXISTS (SELECT 1 FROM fin_transactions c
                       WHERE c.household_id = ?1 AND c.account_type = 'CREDIT' AND c.excluded = 1
                         AND c.category = 'Transferências' AND c.amount_cents = -fin_transactions.amount_cents
                         AND abs(julianday(c.date) - julianday(fin_transactions.date)) <= 3)`,
    )
    .bind(householdId, nowIso())
    .run();
}

/** Primeiro e último nome, sem acento ("Johnatas Santos" → JOHNATAS, SANTOS). Banco escreve o nome completo. */
function nameTokens(name: string | null) {
  const parts = norm(name).split(/\s+/).filter((p) => p.length > 1);
  return parts.length > 1 ? [parts[0]!, parts.at(-1)!] : parts;
}
const mentions = (description: string, ownerName: string | null) => {
  const tokens = nameTokens(ownerName);
  const d = norm(description);
  return tokens.length > 0 && tokens.every((t) => d.includes(t));
};

/**
 * Transferência entre contas da família (ex.: Pix do Nubank para o Inter da mesma pessoa): o dinheiro só mudou
 * de banco, então sai do total dos dois lados. Casa uma saída com uma entrada de mesmo valor, em outra conta da
 * família, em até 1 dia, ambas Pix/transferência, e exige que cada lado cite o dono da outra conta. Sem essa
 * exigência, um Pix de R$ 320 para outra pessoa no mesmo dia de um Pix de R$ 320 entre as próprias contas
 * também sumiria. Cada saída casa com uma única entrada. Devolve quantos pares marcou.
 */
export async function reconcileOwnTransfers(db: D1Database, householdId: string): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT d.id AS debitId, c.id AS creditId, d.description AS debitText, c.description AS creditText,
              du.name AS debitOwner, cu.name AS creditOwner
         FROM fin_transactions d
         JOIN fin_accounts da ON da.id = d.account_id
         JOIN "user" du ON du.id = da.owner_user_id
         JOIN fin_transactions c ON c.household_id = d.household_id AND c.account_id <> d.account_id
                                AND c.amount_cents = -d.amount_cents AND abs(julianday(c.date) - julianday(d.date)) <= 1
         JOIN fin_accounts ca ON ca.id = c.account_id
         JOIN "user" cu ON cu.id = ca.owner_user_id
        WHERE d.household_id = ? AND d.amount_cents < 0
          AND d.payment_method IN ('pix', 'transfer') AND c.payment_method IN ('pix', 'transfer')
          AND d.confidence <> 'Manual' AND c.confidence <> 'Manual' AND (d.excluded = 0 OR c.excluded = 0)
        ORDER BY d.date, d.id, abs(julianday(c.date) - julianday(d.date)), c.id`,
    )
    .bind(householdId)
    .all<{ debitId: string; creditId: string; debitText: string; creditText: string; debitOwner: string | null; creditOwner: string | null }>();
  const used = new Set<string>();
  const ids: string[] = [];
  for (const r of results) {
    if (used.has(r.debitId) || used.has(r.creditId)) continue;
    if (!mentions(r.debitText, r.creditOwner) || !mentions(r.creditText, r.debitOwner)) continue;
    used.add(r.debitId).add(r.creditId);
    ids.push(r.debitId, r.creditId);
  }
  if (!ids.length) return 0;
  await db
    .prepare(
      `UPDATE fin_transactions SET category = 'Transferências', excluded = 1, confidence = 'Alta', updated_at = ?
        WHERE id IN (SELECT value FROM json_each(?)) AND excluded = 0`,
    )
    .bind(nowIso(), JSON.stringify(ids))
    .run();
  return ids.length / 2;
}

/**
 * Pix/transferência numa conta corrente que cita o próprio dono da conta ("Pix enviado - Johnatas Freitas
 * Santos", "Transferência Recebida|JOHNATAS…") é dinheiro mudando de conta (ex.: o salário cai no Nubank e vai
 * para o Inter). Sai dos totais mesmo sem o outro lado, que pode estar num banco não conectado ou chegar
 * depois. Edição manual não muda. Devolve quantos lançamentos marcou.
 */
export async function excludeOwnNameTransfers(db: D1Database, householdId: string): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.description, u.name AS owner
         FROM fin_transactions t
         JOIN fin_accounts a ON a.id = t.account_id
         JOIN "user" u ON u.id = a.owner_user_id
        WHERE t.household_id = ? AND COALESCE(a.type, '') <> 'CREDIT'
          AND t.payment_method IN ('pix', 'transfer') AND t.excluded = 0 AND t.confidence <> 'Manual'`,
    )
    .bind(householdId)
    .all<{ id: string; description: string; owner: string | null }>();
  const ids = results.filter((r) => mentions(r.description, r.owner)).map((r) => r.id);
  if (!ids.length) return 0;
  await db
    .prepare(
      `UPDATE fin_transactions SET category = 'Transferências', excluded = 1, confidence = 'Alta', updated_at = ?
        WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .bind(nowIso(), JSON.stringify(ids))
    .run();
  return ids.length;
}
