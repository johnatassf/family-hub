import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { classify, descriptionPattern, searchWords, similarity, similarityTokens } from '@familia/finance/server';
import { type Session, api, invite, json, ownerWith2fa, signUp } from './helpers';

/**
 * Listas de transações: busca (LIKE sem acento), ordenação, sugestão de parecidos depois de trocar a
 * categoria, troca em lote e criação de categoria. Ana é a dona; Bia é membro com a própria conta.
 */
let ana: Session;
let bia: Session;
const NOW = '2026-11-01T00:00:00Z';

async function seed(household: string, owner: string, account: string, rows: [id: string, description: string, cents: number, date: string][]) {
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO fin_items (id, household_id, owner_user_id, pluggy_item_id, created_at) VALUES (?, ?, ?, ?, ?)`).bind(
      `item-${account}`, household, owner, `pluggy-${account}`, NOW,
    ),
    env.DB.prepare(
      `INSERT INTO fin_accounts (id, item_id, household_id, owner_user_id, type, name, visibility, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'CREDIT', ?, 'family', ?, ?)`,
    ).bind(account, `item-${account}`, household, owner, `Cartão ${account}`, NOW, NOW),
    ...rows.map(([id, description, cents, date]) =>
      env.DB.prepare(
        `INSERT INTO fin_transactions (id, account_id, household_id, description, amount_cents, date, reference_month, category, confidence, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Outros', 'Baixa', ?, ?)`,
      ).bind(id, account, household, description, cents, date, date.slice(0, 7), NOW, NOW),
    ),
  ]);
}

const list = async (s: Session, query: string) =>
  json<{ id: string; description: string; amountCents: number }[]>(await api(`/api/finance/transactions?${query}`, { session: s }));
const ids = async (s: Session, query: string) => (await list(s, query)).map((t) => t.id);

beforeEach(async () => {
  ana = await ownerWith2fa();
  await invite(ana, 'bia@teste.local');
  bia = await signUp('bia@teste.local', 'Bia Membro');
  await seed(ana.household!, ana.userId, 'A1', [
    ['h4', 'Hopevet Internacoes 4/6', -50000, '2026-09-10'],
    ['h5', 'Hopevet Internacoes 5/6', -50000, '2026-10-10'],
    ['h6', 'Hopevet Internacoes 6/6', -50000, '2026-11-10'],
    ['hc', 'HOPEVET CONSULTA', -18000, '2026-08-02'],
    ['u1', 'UBER *TRIP', -2500, '2026-11-03'],
    ['u2', 'UBER *EATS', -6000, '2026-11-04'],
    ['pc', 'Padaria São José', -1200, '2026-11-05'],
    ['pct', 'Desconto 100% off_promo', 700, '2026-11-06'],
    ['sal', 'Salário', 900000, '2026-11-05'],
  ]);
  // Mesma loja, mas na conta da Bia (compartilhada): Ana vê, mas não muda.
  await seed(ana.household!, bia.userId, 'B1', [['bh', 'Hopevet Internacoes 3/6', -50000, '2026-08-10']]);
});

describe('busca na descrição', () => {
  it('não diferencia maiúsculas nem acentos, nos dois sentidos', async () => {
    expect(await ids(ana, 'search=hopevet')).toEqual(['h6', 'h5', 'h4', 'bh', 'hc']);
    expect(await ids(ana, 'search=SAO%20JOSE')).toEqual(['pc']);
    expect(await ids(ana, 'search=salario')).toEqual(['sal']);
    expect(await ids(ana, `search=${encodeURIComponent('internações')}`)).toEqual(['h6', 'h5', 'h4', 'bh']);
  });

  it('cada palavra precisa aparecer, em qualquer ordem', async () => {
    expect(await ids(ana, 'search=6/6%20hopevet')).toEqual(['h6']);
    expect(await ids(ana, 'search=uber%20eats')).toEqual(['u2']);
  });

  it('% e _ digitados são texto, não curinga do LIKE', async () => {
    expect(await ids(ana, 'search=100%25')).toEqual(['pct']);
    expect(await ids(ana, 'search=off_promo')).toEqual(['pct']);
    expect(await ids(ana, 'search=%25')).toEqual(['pct']);
    expect(searchWords('a_b 50%')).toEqual(['%a\\_b%', '%50\\%%']);
  });

  it('junta com os outros filtros e com a visibilidade', async () => {
    expect(await ids(ana, 'search=hopevet&scope=mine')).toEqual(['h6', 'h5', 'h4', 'hc']);
    expect(await ids(ana, 'search=hopevet&month=2026-10')).toEqual(['h5']);
    expect(await ids(bia, 'search=uber&scope=mine')).toEqual([]);
  });
});

describe('ordenação', () => {
  it('padrão: data mais recente primeiro', async () => {
    expect((await ids(ana, 'search=uber'))).toEqual(['u2', 'u1']);
  });

  it('valor ordena pelo tamanho (maiores compras e entradas juntas)', async () => {
    const rows = await list(ana, 'sort=amount&dir=desc&limit=3');
    expect(rows.map((r) => r.id)).toEqual(['sal', 'h6', 'h5']);
    const asc = await list(ana, 'sort=amount&dir=asc&limit=2');
    expect(asc.map((r) => r.id)).toEqual(['pct', 'pc']);
  });

  it('descrição em ordem alfabética, sem diferenciar maiúsculas', async () => {
    const rows = await list(ana, 'sort=description&dir=asc&scope=mine');
    expect(rows.map((r) => r.description.toLowerCase())).toEqual(rows.map((r) => r.description.toLowerCase()).sort());
  });

  it('coluna desconhecida não chega ao SQL', async () => {
    const res = await api('/api/finance/transactions?sort=amount_cents;DROP%20TABLE%20x', { session: ana });
    expect(res.status).toBe(200);
  });

  it('o CSV sai na ordem e com a busca da tela', async () => {
    const csv = await (await api('/api/finance/export.csv?search=hopevet&sort=date&dir=asc&scope=mine', { session: ana })).text();
    const lines = csv.trim().split('\r\n').slice(1);
    expect(lines.map((l) => l.split(',')[0])).toEqual(['2026-08-02', '2026-09-10', '2026-10-10', '2026-11-10']);
  });
});

describe('lançamentos parecidos', () => {
  it('regra: tira a parcela, compara a loja e não junta Uber com Uber Eats', () => {
    expect(descriptionPattern('Hopevet Internacoes 5/6')).toBe('HOPEVET INTERNACOES');
    expect(descriptionPattern('IFD*BURGER KING PARC 02/03')).toBe('IFD*BURGER KING');
    expect(descriptionPattern('Compra no débito - PADARIA SÃO JOSÉ')).toBe('COMPRA NO DEBITO - PADARIA SAO JOSE');
    const t = similarityTokens;
    expect(similarity(t('Hopevet Internacoes 5/6'), t('HOPEVET INTERNACOES 4/6'))).toBe('same');
    expect(similarity(t('AMAZON PRIME BR 12/12'), t('Amazon Prime 3/12'))).toBe('same');
    expect(similarity(t('Compra no débito - PADARIA SAO JOSE'), t('COMPRA NO DEBITO PADARIA SAO JOSE'))).toBe('same');
    // Mesma loja, outra coisa: aparece, mas a tela não marca sozinha.
    expect(similarity(t('Hopevet Internacoes 5/6'), t('HOPEVET CONSULTA'))).toBe('related');
    expect(similarity(t('AMAZON PRIME BR 12/12'), t('AMAZON MARKETPLACE'))).toBe('related');
    expect(similarity(t('UBER *TRIP'), t('UBER *EATS'))).toBeNull();
    expect(similarity(t('Pix enviado - Johnatas Freitas'), t('Pix enviado - Josefa Santos'))).toBeNull();
  });

  it('depois de trocar a categoria, sugere os outros da mesma loja que são da pessoa', async () => {
    await api('/api/finance/transactions/h5', { method: 'PATCH', session: ana, body: { category: 'Saúde/Farmácia' } });
    const res = await json<{ pattern: string; category: string; transactions: { id: string }[]; sameIds: string[] }>(
      await api('/api/finance/transactions/h5/similar', { session: ana }),
    );
    expect(res.pattern).toBe('HOPEVET INTERNACOES');
    expect(res.category).toBe('Saúde/Farmácia');
    // Não traz o próprio, nem o da Bia (Ana não pode mudar), nem o que já está na categoria.
    // As outras parcelas vêm antes; a consulta na mesma loja vem depois, fora de `sameIds`.
    expect(res.transactions.map((t) => t.id)).toEqual(['h6', 'h4', 'hc']);
    expect(res.sameIds).toEqual(['h6', 'h4']);
  });

  it('não sugere para quem não é dono do lançamento', async () => {
    expect((await api('/api/finance/transactions/h5/similar', { session: bia })).status).toBe(404);
    expect((await api('/api/finance/transactions/nao-existe/similar', { session: ana })).status).toBe(404);
  });

  it('troca em lote só muda os lançamentos da própria pessoa e marca como manual', async () => {
    const res = await api('/api/finance/transactions/categorize', {
      method: 'POST',
      session: ana,
      body: { ids: ['h4', 'h6', 'bh'], category: 'Saúde/Farmácia' },
    });
    expect(await json(res)).toEqual({ updated: 2 });
    const { results } = await env.DB.prepare(`SELECT id, category, confidence FROM fin_transactions WHERE id IN ('h4', 'h6', 'bh') ORDER BY id`).all();
    expect(results).toEqual([
      { id: 'bh', category: 'Outros', confidence: 'Baixa' },
      { id: 'h4', category: 'Saúde/Farmácia', confidence: 'Manual' },
      { id: 'h6', category: 'Saúde/Farmácia', confidence: 'Manual' },
    ]);
    const bad = await api('/api/finance/transactions/categorize', { method: 'POST', session: ana, body: { ids: ['h4'], category: 'Inventada' } });
    expect(bad.status).toBe(400);
  });
});

describe('categorias e regras', () => {
  it('cria categoria nova e reaproveita a existente quando muda só acento ou maiúscula', async () => {
    const created = await api('/api/finance/categories', { method: 'POST', session: ana, body: { name: '  Pets   e  vet ' } });
    expect(created.status).toBe(201);
    expect(await json(created)).toMatchObject({ name: 'Pets e vet', created: true });

    const same = await api('/api/finance/categories', { method: 'POST', session: ana, body: { name: 'saude/farmacia' } });
    expect(same.status).toBe(200);
    expect(await json(same)).toMatchObject({ name: 'Saúde/Farmácia', created: false });

    const cats = await json<{ categories: string[] }>(await api('/api/finance/categories', { session: ana }));
    expect(cats.categories).toContain('Pets e vet');
    expect(cats.categories.filter((c) => c.toLowerCase().startsWith('sa'))).toEqual(['Saúde/Farmácia']);

    // A categoria nova já pode ser usada no lançamento.
    const patch = await api('/api/finance/transactions/h5', { method: 'PATCH', session: ana, body: { category: 'Pets e vet' } });
    expect(patch.status).toBe(200);
  });

  it('membro comum não cria categoria', async () => {
    const res = await api('/api/finance/categories', { method: 'POST', session: bia, body: { name: 'Minha' } });
    expect(res.status).toBe(403);
  });

  it('regra nova vale antes das padrão (UBER EATS ganha de UBER)', async () => {
    const res = await api('/api/finance/rules', { method: 'POST', session: ana, body: { pattern: 'uber eats', category: 'Alimentação' } });
    expect(res.status).toBe(201);
    const { rules } = await json<{ rules: { pattern: string; category: string }[] }>(await api('/api/finance/categories', { session: ana }));
    expect(rules[0]).toMatchObject({ pattern: 'UBER EATS', category: 'Alimentação' });
    expect(classify('UBER *EATS', rules).category).toBe('Transporte'); // o "*" separa: o texto da regra precisa aparecer igual
    expect(classify('UBER EATS PEDIDO', rules).category).toBe('Alimentação');
    expect(classify('UBER TRIP', rules).category).toBe('Transporte');
  });
});
