import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { addMonths, averageBill, currentMonth, detectBills, matchesText, monthRange } from '../../../packages/finance/src/planning';
import { type Session, api, json, ownerWith2fa } from './helpers';

const C = currentMonth();
const NOW = '2026-11-01T00:00:00Z';

describe('funções dos gastos fixos', () => {
  it('acha o texto a partir do começo de uma palavra, sem acento e sem números', () => {
    expect(matchesText('PAG*ENEL SP 0012345', 'enel')).toBe(true);
    expect(matchesText('CONTA DE AGUA SABESP', 'Água')).toBe(true);
    expect(matchesText('PIX ENVIADO IMOBILIARIA SOL', 'imobiliária sol')).toBe(true);
    expect(matchesText('PAG*ENEL SP', 'nel')).toBe(false);
    expect(matchesText('QUALQUER COISA', '  ')).toBe(false);
  });

  it('entende sinônimos: prefeitura, luz, água, telefone', () => {
    expect(matchesText('Pix enviado  - Municipio De Mongagua', 'prefeitura')).toBe(true);
    expect(matchesText('Pix enviado  - Município De Mongaguá', 'Prefeitura')).toBe(true);
    expect(matchesText('Pix enviado  - Neoenergia Elektro', 'luz')).toBe(true);
    expect(matchesText('Pagamento efetuado|SABESP SAO PAULO', 'água')).toBe(true);
    expect(matchesText('Transferência enviada|TELEFONICA BRASIL S.A.', 'telefone')).toBe(true);
    // Sinônimo só vale para a palavra sozinha; "luz e água" é procurado como texto.
    expect(matchesText('Pix enviado  - Neoenergia Elektro', 'luz e agua')).toBe(false);
    expect(matchesText('NETFLIX.COM', 'internet')).toBe(false);
    // A palavra-chave sozinha não conta: "luz" não pega a padaria, "gás" não pega o posto.
    expect(matchesText('Pix enviado  - Bolaria Luz', 'luz')).toBe(false);
    expect(matchesText('POSTO GASOLINA SHELL', 'gás')).toBe(false);
    expect(matchesText('Transferência enviada|COMPANHIA PIRATININGA DE FORCA E LUZ', 'luz')).toBe(true);
  });

  it('média começa no primeiro mês com conta e não distorce com conta paga atrasada', () => {
    const m = (k: number) => addMonths(C, k);
    expect(averageBill(new Map([[m(-3), 18000], [m(-2), 22000], [m(-1), 20000]]), C, 3)).toBe(20000);
    // Conexão nova: só 2 meses de histórico numa média de 6 → divide por 2, não por 6.
    expect(averageBill(new Map([[m(-2), 22000], [m(-1), 20000]]), C, 6)).toBe(21000);
    // Atrasou: nada em −2 e duas contas em −1.
    expect(averageBill(new Map([[m(-3), 18000], [m(-1), 40000]]), C, 3)).toBe(19333);
    // O mês atual não entra na média.
    expect(averageBill(new Map([[C, 50000]]), C, 3)).toBeNull();
  });

  it('sugere contas mensais mesmo com valor variando, mas não gasto do dia a dia', () => {
    const months = monthRange(addMonths(C, -6), 6);
    const txs = months.flatMap((mo, i) => [
      { description: 'PAG*ENEL SP 0012345', amountCents: -(15000 + i * 2000), referenceMonth: mo, date: `${mo}-12` },
      { description: 'NETFLIX.COM', amountCents: -5590, referenceMonth: mo, date: `${mo}-03` },
      ...[1, 2, 3].map((d) => ({ description: 'MERCADO DIA', amountCents: -8000, referenceMonth: mo, date: `${mo}-0${d}` })),
    ]);
    const s = detectBills(txs, months);
    expect(s.map((x) => [x.matchText, x.variable, x.monthsSeen, x.dayOfMonth])).toEqual([
      ['PAG ENEL SP', true, 6, 12],
      ['NETFLIX COM', false, 6, 3],
    ]);
    expect(s[0]!.averageCents).toBe(20000);
  });
});

describe('API de gastos fixos', () => {
  let ana: Session;

  const tx = (id: string, description: string, cents: number, date: string) =>
    env.DB.prepare(
      `INSERT INTO fin_transactions (id, account_id, household_id, description, amount_cents, date, reference_month, category, confidence, created_at, updated_at)
       VALUES (?, 'BANK1', ?, ?, ?, ?, ?, 'Casa', 'Alta', ?, ?)`,
    ).bind(id, ana.household!, description, -cents, date, date.slice(0, 7), NOW, NOW);

  beforeEach(async () => {
    ana = await ownerWith2fa();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO fin_items (id, household_id, owner_user_id, pluggy_item_id, created_at) VALUES ('item-b', ?, ?, 'p-b', ?)`).bind(ana.household!, ana.userId, NOW),
      env.DB.prepare(
        `INSERT INTO fin_accounts (id, item_id, household_id, owner_user_id, type, name, visibility, balance_cents, created_at, updated_at)
         VALUES ('BANK1', 'item-b', ?, ?, 'BANK', 'Conta', 'family', 0, ?, ?)`,
      ).bind(ana.household!, ana.userId, NOW, NOW),
      // Luz: 180, 220, 200 nos 3 meses fechados e 210 já paga neste mês.
      tx('l3', 'PAG*ENEL SP 0012345', 18000, `${addMonths(C, -3)}-12`),
      tx('l2', 'PAG*ENEL SP 0012399', 22000, `${addMonths(C, -2)}-12`),
      tx('l1', 'PAG*ENEL SP 0012401', 20000, `${addMonths(C, -1)}-12`),
      tx('l0', 'PAG*ENEL SP 0012500', 21000, `${C}-05`),
      // Aluguel: todo mês, ainda não pago neste.
      ...[-4, -3, -2, -1].map((k) => tx(`a${-k}`, 'PIX ENVIADO IMOBILIARIA SOL', 150000, `${addMonths(C, k)}-01`)),
    ]);
  });

  const create = (body: Record<string, unknown>) =>
    api('/api/finance/plan/entries', { method: 'POST', session: ana, body: { kind: 'expense', frequency: 'monthly', startMonth: addMonths(C, -6), visibility: 'family', ...body } });

  it('calcula a média, vê se o mês foi pago e soma o que falta pagar', async () => {
    expect((await create({ name: 'Luz', amountCents: 15000, amountMode: 'average', matchText: 'enel', dueDay: 10 })).status).toBe(201);
    expect((await create({ name: 'Aluguel', amountCents: 150000, matchText: 'imobiliaria sol', dueDay: 31 })).status).toBe(201);
    expect((await create({ name: 'Escola', amountCents: 80000 })).status).toBe(201);

    const r = await json(await api('/api/finance/plan/fixed', { session: ana }));
    const byName = Object.fromEntries(r.items.map((i: { name: string }) => [i.name, i]));
    expect(byName.Luz).toMatchObject({ expectedCents: 20000, averageCents: 20000, paidThisMonthCents: 21000, status: 'paid', lastPaidDate: `${C}-05` });
    expect(byName.Luz.history.at(-1)).toEqual({ month: C, cents: 21000 });
    expect(byName.Aluguel).toMatchObject({ expectedCents: 150000, paidThisMonthCents: 0, status: 'waiting' });
    expect(byName.Escola).toMatchObject({ expectedCents: 80000, status: 'unlinked' });
    expect(r.totals).toEqual({ monthCents: 250000, paidCents: 21000, pendingCents: 230000, unlinked: 1 });

    // A projeção usa a média da luz (200), não a estimativa cadastrada (150).
    const proj = await json(await api('/api/finance/plan/projection?scope=family', { session: ana }));
    expect(proj.months[0].fixedCents).toBe(250000);
  });

  it('avisa quando passou do vencimento e o pagamento não apareceu', async () => {
    const day = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).slice(8, 10));
    await create({ name: 'Aluguel', amountCents: 150000, matchText: 'imobiliaria', dueDay: 1 });
    const r = await json(await api('/api/finance/plan/fixed', { session: ana }));
    expect(r.items[0].status).toBe(day > 1 ? 'not_found' : 'waiting');
  });

  it('média exige texto de busca; edição troca o modo', async () => {
    expect((await create({ name: 'Luz', amountCents: 15000, amountMode: 'average' })).status).toBe(400);
    const { id } = await json(await create({ name: 'Luz', amountCents: 15000 }));
    expect((await api(`/api/finance/plan/entries/${id}`, { method: 'PATCH', session: ana, body: { amountMode: 'average' } })).status).toBe(400);
    expect((await api(`/api/finance/plan/entries/${id}`, { method: 'PATCH', session: ana, body: { amountMode: 'average', matchText: 'enel', avgMonths: 2 } })).status).toBe(200);
    const r = await json(await api('/api/finance/plan/fixed', { session: ana }));
    expect(r.items[0]).toMatchObject({ amountMode: 'average', matchText: 'enel', avgMonths: 2, expectedCents: 21000 });
    // Texto vazio vira "sem busca".
    await api(`/api/finance/plan/entries/${id}`, { method: 'PATCH', session: ana, body: { amountMode: 'fixed', matchText: '  ' } });
    expect((await json(await api('/api/finance/plan/fixed', { session: ana }))).items[0]).toMatchObject({ matchText: null, status: 'unlinked' });
  });

  it('"prefeitura" acha o Pix para o município, mesmo com acento na descrição', async () => {
    await env.DB.batch([
      tx('p1', 'Pix enviado  - Município De Mongaguá', 29257, `${addMonths(C, -1)}-10`),
      tx('p0', 'Pix enviado  - Municipio De Mongagua', 29257, `${C}-12`),
    ]);
    const p = await json(await api('/api/finance/plan/fixed/preview?match=prefeitura&avgMonths=3', { session: ana }));
    expect(p.samples.map((s: { description: string }) => s.description)).toEqual(['Pix enviado  - Municipio De Mongagua', 'Pix enviado  - Município De Mongaguá']);
    expect(p.averageCents).toBe(29257);
  });

  it('prévia mostra o que o texto acha; sugestões trazem as contas do mês', async () => {
    const p = await json(await api('/api/finance/plan/fixed/preview?match=enel&avgMonths=3', { session: ana }));
    expect(p.averageCents).toBe(20000);
    expect(p.samples).toHaveLength(4);
    expect(p.samples[0]).toMatchObject({ date: `${C}-05`, amountCents: -21000, accountLabel: 'Conta' });
    expect(p.months.at(-1)).toEqual({ month: C, cents: 21000, count: 1 });

    const s = await json(await api('/api/finance/plan/fixed/suggestions', { session: ana }));
    expect(s.map((x: { matchText: string; variable: boolean }) => [x.matchText, x.variable])).toEqual([
      ['PIX ENVIADO IMOBILIARIA SOL', false],
      ['PAG ENEL SP', true],
    ]);
  });
});
