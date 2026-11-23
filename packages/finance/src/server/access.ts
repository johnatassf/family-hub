import type { RequestCtx } from '@familia/core';
import type { Scope } from '../shared';

/**
 * ÚNICA regra de visibilidade do módulo. Toda consulta de contas/transações passa por aqui:
 * a pessoa vê as próprias contas + as contas que outras pessoas da MESMA família compartilharam.
 * Nem o dono(a) da família vê conta privada de outra pessoa.
 *
 * `a` é o alias de fin_accounts na consulta.
 */
export function visibleAccounts(ctx: Pick<RequestCtx, 'userId' | 'householdId'>, alias = 'a') {
  return {
    sql: `${alias}.household_id = ? AND (${alias}.owner_user_id = ? OR ${alias}.visibility = 'family')`,
    params: [ctx.householdId, ctx.userId] as (string | number)[],
  };
}

export async function visibleAccountIds(db: D1Database, ctx: Pick<RequestCtx, 'userId' | 'householdId'>): Promise<string[]> {
  const v = visibleAccounts(ctx);
  const { results } = await db
    .prepare(`SELECT a.id FROM fin_accounts a WHERE ${v.sql}`)
    .bind(...v.params)
    .all<{ id: string }>();
  return results.map((r) => r.id);
}

export interface TxFilters {
  scope?: Scope;
  /** Gastos de uma pessoa (atribuídos a ela ou, sem atribuição, das contas dela). */
  member?: string;
  accountId?: string;
  month?: string;
  /** Só lançamentos com data até este dia (AAAA-MM-DD): tira as parcelas futuras de "últimas transações". */
  until?: string;
  category?: string;
  review?: boolean;
  /** Busca na descrição (LIKE): cada palavra precisa aparecer, sem diferenciar maiúsculas nem acentos. */
  search?: string;
}

// lower() do SQLite só conhece ASCII: os acentos (minúsculos e maiúsculos) viram a letra sem acento aqui.
const ACCENTS: [string, string][] = [
  ['áàâãäÁÀÂÃÄ', 'a'],
  ['éèêëÉÈÊË', 'e'],
  ['íìîïÍÌÎÏ', 'i'],
  ['óòôõöÓÒÔÕÖ', 'o'],
  ['úùûüÚÙÛÜ', 'u'],
  ['çÇ', 'c'],
  ['ñÑ', 'n'],
];
const ACCENT_PAIRS = ACCENTS.flatMap(([from, to]) => [...from].map((ch) => [ch, to] as const));

/** Expressão SQL com o texto da coluna em minúsculas e sem acento (para comparar com foldTerm). */
export const foldSql = (column: string) => ACCENT_PAIRS.reduce((sql, [ch, to]) => `replace(${sql}, '${ch}', '${to}')`, `lower(${column})`);

/** Termo digitado → palavras em minúsculas, sem acento, prontas para o LIKE (com % e _ escapados). */
export function searchWords(term: string | undefined): string[] {
  return (term ?? '')
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)
    .map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
}

/** Monta o WHERE de transações: visibilidade SEMPRE primeiro, filtros opcionais depois. */
export function txWhere(ctx: Pick<RequestCtx, 'userId' | 'householdId'>, f: TxFilters) {
  const v = visibleAccounts(ctx);
  const clauses = [v.sql];
  const params = [...v.params];
  if (f.scope === 'mine') {
    clauses.push('a.owner_user_id = ?');
    params.push(ctx.userId);
  } else if (f.scope === 'family') {
    clauses.push(`a.visibility = 'family'`);
  }
  if (f.member) {
    clauses.push('COALESCE(t.assigned_user_id, a.owner_user_id) = ?');
    params.push(f.member);
  }
  if (f.accountId) {
    clauses.push('t.account_id = ?');
    params.push(f.accountId);
  }
  if (f.month) {
    clauses.push('t.reference_month = ?');
    params.push(f.month);
  }
  if (f.until) {
    clauses.push('t.date <= ?');
    params.push(f.until);
  }
  if (f.category) {
    clauses.push('t.category = ?');
    params.push(f.category);
  }
  if (f.review) clauses.push(`(t.confidence = 'Baixa' OR t.category = 'Outros')`);
  const words = searchWords(f.search);
  if (words.length) {
    const folded = foldSql('t.description');
    for (const w of words) {
      clauses.push(`${folded} LIKE ? ESCAPE '\\'`);
      params.push(w);
    }
  }
  return { sql: clauses.join(' AND '), params };
}
