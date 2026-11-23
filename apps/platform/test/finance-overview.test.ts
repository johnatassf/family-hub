import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RequestCtx } from '@familia/core';
import { cardBills, excludeOwnNameTransfers, financeService, paymentMethodOf, reconcileOwnTransfers } from '@familia/finance/server';

// Johnatas tem conta no Inter e no Nubank e um cartão Inter. Os bancos escrevem o nome completo
// ("Johnatas Freitas Santos"); no app o nome é "Johnatas Santos".
const NOW = '2026-11-01T00:00:00Z';
const HH = 'hh_1';
const ctx: RequestCtx = { userId: 'u1', householdId: HH, role: 'owner' };

let seq = 0;
function tx(account: string, type: 'BANK' | 'CREDIT', description: string, cents: number, date: string, extra: Record<string, unknown> = {}) {
  const row = {
    id: `t${++seq}`,
    reference_month: date.slice(0, 7),
    category: 'Outros',
    excluded: 0,
    confidence: 'Baixa',
    bill_id: null,
    bill_forecast_date: null,
    ...extra,
  };
  return env.DB.prepare(
    `INSERT INTO fin_transactions (id, account_id, household_id, description, amount_cents, date, reference_month, account_type, category,
       excluded, confidence, bill_id, bill_forecast_date, payment_method, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(row.id, account, HH, description, cents, date, row.reference_month, type, row.category, row.excluded, row.confidence,
    row.bill_id, row.bill_forecast_date, paymentMethodOf({ description }, type), NOW, NOW);
}

beforeEach(async () => {
  const account = (id: string, type: string, name: string, dueDate: string | null = null) =>
    env.DB.prepare(
      `INSERT INTO fin_accounts (id, item_id, household_id, owner_user_id, type, name, due_date, created_at, updated_at) VALUES (?, 'item-1', ?, 'u1', ?, ?, ?, ?, ?)`,
    ).bind(id, HH, type, name, dueDate, NOW, NOW);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u1', 'Johnatas Santos', 'j@teste.local', 1, ?, ?)`).bind(NOW, NOW),
    env.DB.prepare(`INSERT INTO households (id, name, created_at) VALUES (?, 'Família', ?)`).bind(HH, NOW),
    env.DB.prepare(`INSERT INTO household_members (household_id, user_id, role, created_at) VALUES (?, 'u1', 'owner', ?)`).bind(HH, NOW),
    env.DB.prepare(`INSERT INTO fin_items (id, household_id, owner_user_id, pluggy_item_id, created_at) VALUES ('item-1', ?, 'u1', 'p1', ?)`).bind(HH, NOW),
    account('inter-cc', 'BANK', 'BANCO INTER'),
    account('nu-cc', 'BANK', 'Nubank'),
    account('inter-card', 'CREDIT', 'PLATINUM PRIME', '2026-12-10'),
    env.DB.prepare(
      `INSERT INTO fin_bills (id, account_id, household_id, due_date, closing_date, total_cents, updated_at) VALUES
        ('b-out', 'inter-card', ?, '2026-10-10', '2026-10-02', 100000, ?), ('b-nov', 'inter-card', ?, '2026-11-10', '2026-11-03', 200000, ?)`,
    ).bind(HH, NOW, HH, NOW),
    // Cartão: compras das faturas de outubro e novembro, pagamentos recebidos, fatura aberta (dezembro) e parcela futura.
    tx('inter-card', 'CREDIT', 'MERCADO', -100000, '2026-09-20', { bill_id: 'b-out', reference_month: '2026-10' }),
    tx('inter-card', 'CREDIT', 'LOJA', -200000, '2026-10-20', { bill_id: 'b-nov', reference_month: '2026-11' }),
    tx('inter-card', 'CREDIT', 'PAGAMENTO ON LINE', 100000, '2026-10-09', { excluded: 1, category: 'Transferências' }),
    tx('inter-card', 'CREDIT', 'PAGAMENTO ON LINE', 150000, '2026-11-10', { excluded: 1, category: 'Transferências' }),
    tx('inter-card', 'CREDIT', 'FARMACIA', -5000, '2026-11-15', { bill_forecast_date: '2026-12', reference_month: '2026-12' }),
    tx('inter-card', 'CREDIT', 'Estorno FARMACIA', 1000, '2026-11-16', { bill_forecast_date: '2026-12', reference_month: '2026-12' }),
    tx('inter-card', 'CREDIT', 'AGNALDO', -3000, '2026-07-08', { bill_forecast_date: '2027-01', reference_month: '2027-01' }),
    // Contas: Pix entre as próprias contas (mesmo dia e valor do Pix para outra pessoa), boleto, débito e salário.
    tx('inter-cc', 'BANK', 'Pix enviado  - Josefa Adenilza Dos Santos', -32000, '2026-11-12'),
    tx('inter-cc', 'BANK', 'Pix enviado  - Johnatas Freitas Santos', -32000, '2026-11-12'),
    tx('nu-cc', 'BANK', 'Transferência Recebida|JOHNATAS FREITAS SANTOS', 32000, '2026-11-12'),
    tx('nu-cc', 'BANK', 'Pagamento efetuado|ESCOLA', -45000, '2026-11-05'),
    tx('nu-cc', 'BANK', 'Compra no débito via NuPay', -1000, '2026-11-06'),
    tx('inter-cc', 'BANK', 'Salario EMPRESA', 500000, '2026-11-05'),
  ]);
});

const METHOD_CASES = [
  ['Pix enviado  - Fulano', 'pix'],
  ['Transferência enviada pelo Pix|Fulano', 'pix'],
  ['Transferência enviada|Fulano', 'transfer'],
  ['TED ENVIADA|FULANO', 'transfer'],
  ['Pagamento efetuado|ESCOLA', 'bill'],
  ['DEBITO AUTOMATICO ENEL', 'bill'],
  ['Débito automático SABESP', 'bill'],
  ['Compra no débito via NuPay', 'debit'],
  ['COMPRA NO DÉBITO', 'debit'],
  ['Saque 24h', 'cash'],
  ['Tarifa pacote de serviços', 'fees'],
  ['IOF ADICIONAL', 'fees'],
  ['Salario EMPRESA', 'other'],
] as const;

describe('forma de pagamento', () => {
  it.each(METHOD_CASES)('%s → %s', (description, method) => {
    expect(paymentMethodOf({ description }, 'BANK')).toBe(method);
  });

  it('usa o operationType da Pluggy quando vem, e cartão de crédito é sempre cartão', () => {
    expect(paymentMethodOf({ description: 'FULANO LTDA', operationType: 'BOLETO' }, 'BANK')).toBe('bill');
    expect(paymentMethodOf({ description: 'FULANO LTDA', operationType: 'OUTROS' }, 'BANK')).toBe('other');
    expect(paymentMethodOf({ description: 'Pix no crédito' }, 'CREDIT')).toBe('card');
  });

  it('a migration 0008 classifica os lançamentos antigos igual ao código', async () => {
    await env.DB.batch(METHOD_CASES.map(([description]) => tx('inter-cc', 'BANK', description, -100, '2026-11-01')));
    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith('0008'))!;
    const update = migration.queries.map((q) => q.replace(/--.*$/gm, '').trim()).find((q) => /^UPDATE/i.test(q))!;
    const before = await env.DB.prepare(`SELECT id, payment_method FROM fin_transactions ORDER BY id`).all();
    await env.DB.prepare(`UPDATE fin_transactions SET payment_method = 'other'`).run();
    await env.DB.prepare(update).run();
    expect((await env.DB.prepare(`SELECT id, payment_method FROM fin_transactions ORDER BY id`).all()).results).toEqual(before.results);
  });
});

describe('transferência entre as próprias contas', () => {
  it('sai do total dos dois lados, mas o Pix para outra pessoa no mesmo dia e valor continua', async () => {
    expect(await reconcileOwnTransfers(env.DB, HH)).toBe(1);
    const excluded = await env.DB.prepare(`SELECT description FROM fin_transactions WHERE excluded = 1 AND account_type = 'BANK' ORDER BY description`).all();
    expect(excluded.results.map((r) => r.description)).toEqual(['Pix enviado  - Johnatas Freitas Santos', 'Transferência Recebida|JOHNATAS FREITAS SANTOS']);
    // Rodar de novo não muda nada.
    expect(await reconcileOwnTransfers(env.DB, HH)).toBe(0);
  });

  it('Pix para o próprio nome sai do total mesmo sem o outro lado; edição manual, cartão e outras pessoas ficam', async () => {
    await env.DB.batch([
      // Salário caiu no Nubank e foi para um banco que não está conectado: não há o lado da entrada.
      tx('nu-cc', 'BANK', 'Transferência enviada pelo Pix|Johnatas Freitas Santos', -450000, '2026-11-06'),
      tx('inter-cc', 'BANK', 'Pix recebido - Johnatas Freitas Santos', 120000, '2026-11-20', { category: 'Salário', confidence: 'Manual' }),
      tx('inter-card', 'CREDIT', 'pix cred parc johnatas freitas san', -4000, '2026-11-08', { bill_forecast_date: '2026-12', reference_month: '2026-12' }),
    ]);
    expect(await excludeOwnNameTransfers(env.DB, HH)).toBe(3); // os dois Pix do par de 12/11 e o envio sem par
    const rows = await env.DB.prepare(`SELECT description, category, excluded, confidence FROM fin_transactions WHERE description LIKE '%ohnatas%' OR description LIKE '%OHNATAS%' OR description LIKE '%Josefa%' ORDER BY description`).all();
    expect(rows.results).toEqual([
      { description: 'Pix enviado  - Johnatas Freitas Santos', category: 'Transferências', excluded: 1, confidence: 'Alta' },
      { description: 'Pix enviado  - Josefa Adenilza Dos Santos', category: 'Outros', excluded: 0, confidence: 'Baixa' },
      { description: 'Pix recebido - Johnatas Freitas Santos', category: 'Salário', excluded: 0, confidence: 'Manual' },
      { description: 'Transferência Recebida|JOHNATAS FREITAS SANTOS', category: 'Transferências', excluded: 1, confidence: 'Alta' },
      { description: 'Transferência enviada pelo Pix|Johnatas Freitas Santos', category: 'Transferências', excluded: 1, confidence: 'Alta' },
      { description: 'pix cred parc johnatas freitas san', category: 'Outros', excluded: 0, confidence: 'Baixa' },
    ]);
    // A visão geral mostra quanto passou entre as contas (só o lado da saída), fora dos totais.
    const s = await financeService.summary(env.DB, ctx, { month: '2026-11' });
    expect(s.movedBetweenAccountsCents).toBe(32000 + 450000);
    expect(s.months.find((m) => m.month === '2026-11')).toMatchObject({ accountCents: 78000 });
    expect(await excludeOwnNameTransfers(env.DB, HH)).toBe(0);
  });
});

describe('visão geral: cartões × conta', () => {
  it('separa faturas de cartão, gastos da conta por forma de pagamento e entradas', async () => {
    await reconcileOwnTransfers(env.DB, HH);
    const s = await financeService.summary(env.DB, ctx, { month: '2026-11' });
    expect(s.months.find((m) => m.month === '2026-11')).toEqual({
      month: '2026-11', cardCents: 200000, accountCents: 78000, expensesCents: 278000, incomeCents: 500000, netCents: 222000,
      thirdPartyCardCents: 0, thirdPartyAccountCents: 0,
    });
    // Estorno abate a fatura, não vira entrada.
    expect(s.months.find((m) => m.month === '2026-12')).toMatchObject({ cardCents: 4000, incomeCents: 0 });
    expect(s.byMethod).toEqual([
      { method: 'bill', totalCents: 45000 },
      { method: 'pix', totalCents: 32000 },
      { method: 'debit', totalCents: 1000 },
    ]);
    // "Quem gastou" soma igual ao total do mês.
    expect(s.byPerson).toEqual([{ userId: 'u1', name: 'Johnatas Santos', expensesCents: 278000 }]);
    // Em dezembro o estorno abate a compra também nas categorias.
    expect((await financeService.summary(env.DB, ctx, { month: '2026-12' })).categories).toEqual([{ category: 'Outros', totalCents: 4000 }]);
  });

  it('Terceiros: fora dos seus gastos, das categorias e de "quem gastou"; a fatura do banco não muda', async () => {
    await reconcileOwnTransfers(env.DB, HH);
    await env.DB.batch([
      env.DB.prepare(`UPDATE fin_transactions SET category = 'Terceiros' WHERE description LIKE 'Pix enviado  - Josefa%'`),
      tx('inter-card', 'CREDIT', 'FARMACIA DA MAE', -20000, '2026-10-25', { bill_id: 'b-nov', reference_month: '2026-11', category: 'Terceiros' }),
    ]);
    const s = await financeService.summary(env.DB, ctx, { month: '2026-11' });
    expect(s.months.find((m) => m.month === '2026-11')).toEqual({
      month: '2026-11', cardCents: 200000, accountCents: 46000, expensesCents: 246000, incomeCents: 500000, netCents: 254000,
      thirdPartyCardCents: 20000, thirdPartyAccountCents: 32000,
    });
    expect(s.categories.some((c) => c.category === 'Terceiros')).toBe(false);
    expect(s.byMethod).toEqual([{ method: 'bill', totalCents: 45000 }, { method: 'debit', totalCents: 1000 }]);
    expect(s.byPerson).toEqual([{ userId: 'u1', name: 'Johnatas Santos', expensesCents: 246000 }]);
    const bills = await cardBills(env.DB, ctx, { month: '2026-11', today: '2026-11-20' });
    expect(bills.cards[0]!.bills[1]).toMatchObject({ month: '2026-11', totalCents: 200000 });
  });

  it('a migration 0009 põe Terceiros no fim das categorias das famílias que já existem', async () => {
    await env.DB.prepare(`INSERT INTO fin_categories (household_id, name, sort_order) VALUES (?, 'Casa', 0), (?, 'Outros', 1)`).bind(HH, HH).run();
    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith('0009'))!;
    for (const q of migration.queries.map((x) => x.replace(/--.*$/gm, '').trim()).filter(Boolean)) await env.DB.prepare(q).run();
    const cats = await env.DB.prepare(`SELECT name, sort_order FROM fin_categories WHERE household_id = ? ORDER BY sort_order`).bind(HH).all();
    expect(cats.results).toEqual([{ name: 'Casa', sort_order: 0 }, { name: 'Outros', sort_order: 1 }, { name: 'Terceiros', sort_order: 2 }]);
  });

  it('"últimas transações" não mostram lançamento com data futura', async () => {
    const rows = await financeService.listTransactions(env.DB, ctx, { until: '2026-11-12' }, 50, 0);
    expect(rows.map((r) => r.date).every((d) => d <= '2026-11-12')).toBe(true);
    expect(rows.some((r) => r.description === 'FARMACIA')).toBe(false);
  });

  it('faturas como no banco: paga, pagamento não identificado, fechada, aberta e prevista', async () => {
    const res = await cardBills(env.DB, ctx, { month: '2026-11', today: '2026-11-20' });
    expect(res.months).toEqual(['2026-10', '2026-11', '2026-12', '2027-01', '2027-02']);
    expect(res.cards).toHaveLength(1);
    expect(res.cards[0]!.bills).toEqual([
      { month: '2026-10', status: 'paid', closingDate: '2026-10-02', dueDate: '2026-10-10', estimatedDates: false, totalCents: 100000 },
      // Pagou R$ 1.500 de R$ 2.000 e já venceu.
      { month: '2026-11', status: 'unconfirmed', closingDate: '2026-11-03', dueDate: '2026-11-10', estimatedDates: false, totalCents: 200000 },
      // Aberta: fechamento estimado pelo dia das anteriores; vencimento informado pelo banco.
      { month: '2026-12', status: 'open', closingDate: '2026-12-03', dueDate: '2026-12-10', estimatedDates: true, totalCents: 4000 },
      { month: '2027-01', status: 'future', closingDate: '2027-01-03', dueDate: '2027-01-10', estimatedDates: true, totalCents: 3000 },
      { month: '2027-02', status: 'future', closingDate: '2027-02-03', dueDate: '2027-02-10', estimatedDates: true, totalCents: 0 },
    ]);
    // Antes do vencimento, a de novembro está só fechada.
    const early = await cardBills(env.DB, ctx, { month: '2026-11', today: '2026-11-05' });
    expect(early.cards[0]!.bills[1]).toMatchObject({ status: 'closed' });
  });

  it('pagamento adiantado (antes do fechamento) também conta', async () => {
    await env.DB.batch([tx('inter-card', 'CREDIT', 'Pagamento recebido', 50000, '2026-11-01', { excluded: 1, category: 'Transferências' })]);
    const res = await cardBills(env.DB, ctx, { month: '2026-11', today: '2026-11-20' });
    expect(res.cards[0]!.bills.map((b) => b.status).slice(0, 2)).toEqual(['paid', 'paid']);
  });

  it('cartão privado de outra pessoa não aparece', async () => {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u2', 'Larissa', 'l@teste.local', 1, ?, ?)`).bind(NOW, NOW),
      env.DB.prepare(`INSERT INTO household_members (household_id, user_id, role, created_at) VALUES (?, 'u2', 'member', ?)`).bind(HH, NOW),
      env.DB.prepare(`UPDATE fin_accounts SET owner_user_id = 'u2' WHERE id = 'inter-card'`),
    ]);
    const res = await cardBills(env.DB, ctx, { month: '2026-11', today: '2026-11-20' });
    expect(res.cards).toEqual([]);
  });
});
