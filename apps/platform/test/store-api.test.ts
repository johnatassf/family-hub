import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { type Session, api, invite, json, ownerWith2fa, signUp } from './helpers';

let ana: Session; // dona da família
let lari: Session; // dona da loja (membro da família)
let bid: string;
const base = () => `/api/store/b/${bid}`;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

async function post(s: Session, path: string, body: unknown) {
  const res = await api(path, { method: 'POST', session: s, body });
  if (res.status >= 300) throw new Error(`${path} ${res.status} ${await res.text()}`);
  return json(res);
}

beforeEach(async () => {
  ana = await ownerWith2fa();
  await invite(ana, 'lari@teste.local');
  lari = await signUp('lari@teste.local', 'Larissa');
  bid = (await post(lari, '/api/store/businesses', { name: 'Larissa — Loja de presentes' })).id;
});

describe('privacidade da empresa', () => {
  it('só membros da empresa veem; nem a dona da família', async () => {
    expect((await api(`${base()}/products`, { session: ana })).status).toBe(404);
    expect(await json(await api('/api/store/businesses', { session: ana }))).toEqual([]);
    expect(await json(await api('/api/store/businesses', { session: lari }))).toEqual([{ id: bid, name: 'Larissa — Loja de presentes', kind: 'gift_shop', role: 'owner' }]);
  });

  it('quem só visualiza não altera nada', async () => {
    expect((await api(`${base()}/members/${ana.userId}`, { method: 'PUT', session: lari, body: { role: 'viewer' } })).status).toBe(200);
    expect((await api(`${base()}/products`, { session: ana })).status).toBe(200);
    expect((await api(`${base()}/products`, { method: 'POST', session: ana, body: { kind: 'product', name: 'X' } })).status).toBe(403);
    // e não gerencia membros
    expect((await api(`${base()}/members/${ana.userId}`, { method: 'DELETE', session: ana })).status).toBe(403);
  });

  it('não aceita pessoa de fora da família como membro', async () => {
    await env.DB.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('fora', 'Fora', 'fora@x.local', 1, '2026-01-01', '2026-01-01')`).run();
    expect((await api(`${base()}/members/fora`, { method: 'PUT', session: lari, body: { role: 'editor' } })).status).toBe(400);
  });
});

describe('excluir loja', () => {
  it('só a dona exclui, confirmando o nome, e tudo da loja vai junto', async () => {
    const product = (await post(lari, `${base()}/products`, { kind: 'product', name: 'Kaiak', costCents: 9000, priceCents: 12490, stockQty: 2 })).id;
    await post(lari, `${base()}/sales`, { date: today, items: [{ productId: product, qty: 1, unitPriceCents: 12490 }], paymentMethod: 'pix' });
    expect((await api(`${base()}/members/${ana.userId}`, { method: 'PUT', session: lari, body: { role: 'editor' } })).status).toBe(200);

    // quem só ajuda não exclui; nome errado não exclui
    expect((await api(base(), { method: 'DELETE', session: ana, body: { confirmName: 'Larissa — Loja de presentes' } })).status).toBe(403);
    expect((await api(base(), { method: 'DELETE', session: lari, body: { confirmName: 'outra coisa' } })).status).toBe(400);

    expect((await api(base(), { method: 'DELETE', session: lari, body: { confirmName: 'Larissa — Loja de presentes' } })).status).toBe(200);
    expect(await json(await api('/api/store/businesses', { session: lari }))).toEqual([]);
    expect(await json(await api('/api/store/businesses', { session: ana }))).toEqual([]);
    for (const table of ['biz_members', 'biz_products', 'biz_sales', 'biz_sale_items', 'biz_payments', 'biz_stock_moves']) {
      expect(await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first(), table).toEqual({ n: 0 });
    }
    expect(await env.DB.prepare(`SELECT action FROM audit_log WHERE action = 'store.business_deleted'`).first()).toEqual({ action: 'store.business_deleted' });
  });
});

describe('produtos, kits e vendas', () => {
  async function catalog() {
    const perfume = (await post(lari, `${base()}/products`, { kind: 'product', name: 'Kaiak Pulso', brand: 'Natura', costCents: 9000, priceCents: 12490, stockQty: 5, minStock: 2 })).id;
    const sabonete = (await post(lari, `${base()}/products`, { kind: 'product', name: 'Sabonete Ekos', brand: 'Natura', costCents: 1500, priceCents: 2590, stockQty: 10 })).id;
    const caixa = (await post(lari, `${base()}/products`, { kind: 'supply', name: 'Caixa presente M', costCents: 800, stockQty: 3 })).id;
    const kit = (await post(lari, `${base()}/products`, { kind: 'kit', name: 'Kit Dia dos Pais', priceCents: 17990 })).id;
    const put = await api(`${base()}/products/${kit}/components`, {
      method: 'PUT',
      session: lari,
      body: { components: [{ componentId: perfume, qty: 1 }, { componentId: sabonete, qty: 2 }, { componentId: caixa, qty: 1 }] },
    });
    expect(put.status).toBe(200);
    return { perfume, sabonete, caixa, kit };
  }

  it('kit: custo pelos componentes e quantos dá para montar', async () => {
    const { kit } = await catalog();
    const products = await json(await api(`${base()}/products`, { session: lari }));
    expect(products.find((p: { id: string }) => p.id === kit)).toMatchObject({ costCents: 9000 + 2 * 1500 + 800, buildable: 3, stockQty: null });
    // kit dentro de kit não pode
    const other = (await post(lari, `${base()}/products`, { kind: 'kit', name: 'Outro kit' })).id;
    expect((await api(`${base()}/products/${other}/components`, { method: 'PUT', session: lari, body: { components: [{ componentId: kit, qty: 1 }] } })).status).toBe(400);
  });

  it('venda à vista baixa o estoque (o kit baixa os componentes) e entra no painel com lucro', async () => {
    const { perfume, sabonete, caixa, kit } = await catalog();
    const sale = await post(lari, `${base()}/sales`, {
      date: today,
      items: [
        { productId: kit, qty: 1, unitPriceCents: 17990 },
        { productId: perfume, qty: 1, unitPriceCents: 12490 },
        { description: 'Laço avulso', qty: 1, unitPriceCents: 500 },
      ],
      discountCents: 980,
      paymentMethod: 'pix',
    });
    expect(sale.totalCents).toBe(17990 + 12490 + 500 - 980);

    const stock = Object.fromEntries((await env.DB.prepare(`SELECT id, stock_qty FROM biz_products WHERE stock_qty IS NOT NULL`).all<{ id: string; stock_qty: number }>()).results.map((r) => [r.id, r.stock_qty]));
    expect(stock).toEqual({ [perfume]: 3, [sabonete]: 8, [caixa]: 2 });

    const d = await json(await api(`${base()}/dashboard`, { session: lari }));
    expect(d.sales).toMatchObject({ count: 1, revenueCents: sale.totalCents });
    // Margem dos itens com custo: kit 17990−12800 + perfume 12490−9000; menos o desconto proporcional a eles.
    const withCost = 17990 + 12490;
    expect(d.sales.profitCents).toBe(17990 - 12800 + (12490 - 9000) - Math.round(980 * (withCost / (withCost + 500))));
    expect(d.sales.costCoveragePct).toBe(Math.round((withCost / (withCost + 500)) * 100));
    expect(d.byMethod).toEqual([{ method: 'pix', totalCents: sale.totalCents }]);
    expect(d.lowStock.map((p: { name: string }) => p.name)).toEqual([]);
  });

  it('cancelar devolve o estoque', async () => {
    const { perfume, kit } = await catalog();
    const sale = await post(lari, `${base()}/sales`, { date: today, items: [{ productId: kit, qty: 2, unitPriceCents: 17990 }], paymentMethod: 'dinheiro' });
    expect((await env.DB.prepare(`SELECT stock_qty FROM biz_products WHERE id = ?`).bind(perfume).first())!.stock_qty).toBe(3);
    expect((await api(`${base()}/sales/${sale.id}/cancel`, { method: 'POST', session: lari })).status).toBe(200);
    expect((await env.DB.prepare(`SELECT stock_qty FROM biz_products WHERE id = ?`).bind(perfume).first())!.stock_qty).toBe(5);
    expect((await api(`${base()}/sales/${sale.id}/cancel`, { method: 'POST', session: lari })).status).toBe(409);
  });

  it('entrada de mercadoria recalcula o custo médio', async () => {
    const { perfume } = await catalog();
    const r = await json(await api(`${base()}/products/${perfume}/stock`, { method: 'POST', session: lari, body: { delta: 5, reason: 'purchase', unitCostCents: 10000 } }));
    expect(r).toEqual({ stockQty: 10, costCents: 9500 });
  });

  it('produto sem estoque na venda: só esta venda (sem estoque negativo) ou dar entrada na hora, com custo (#31)', async () => {
    const stockOf = async (id: string) =>
      (await env.DB.prepare(`SELECT stock_qty, cost_cents FROM biz_products WHERE id = ?`).bind(id).first<{ stock_qty: number | null; cost_cents: number | null }>())!;
    const saleItems = async (id: string) =>
      (await json(await api(`${base()}/sales`, { session: lari }))).find((x: { id: string }) => x.id === id).items as { unitCostCents: number | null }[];
    const batom = (await post(lari, `${base()}/products`, { kind: 'product', name: 'Batom Una', priceCents: 3990, stockQty: 1 })).id;
    const creme = (await post(lari, `${base()}/products`, { kind: 'product', name: 'Creme Ekos', priceCents: 4990 })).id;

    // Só esta venda: tem 1, vende 3 → baixa 1 e o estoque não fica negativo; o custo dito na hora entra no produto sem custo.
    const s1 = await post(lari, `${base()}/sales`, { date: today, items: [{ productId: batom, qty: 3, unitPriceCents: 3990, capStock: true, unitCostCents: 1800 }], paymentMethod: 'pix' });
    expect(await stockOf(batom)).toEqual({ stock_qty: 0, cost_cents: 1800 });
    expect((await saleItems(s1.id))[0]!.unitCostCents).toBe(1800);
    // Cancelar devolve só o que saiu do estoque.
    await api(`${base()}/sales/${s1.id}/cancel`, { method: 'POST', session: lari });
    expect((await stockOf(batom)).stock_qty).toBe(1);

    // Dar entrada: o creme nunca teve estoque; chegam 3 a R$ 26 e vende 1 → fica 2.
    const s2 = await post(lari, `${base()}/sales`, {
      date: today,
      items: [{ productId: creme, qty: 1, unitPriceCents: 4990, stockIn: 3, capStock: true, unitCostCents: 2600 }],
      paymentMethod: 'dinheiro',
    });
    expect(await stockOf(creme)).toEqual({ stock_qty: 2, cost_cents: 2600 });
    expect((await saleItems(s2.id))[0]!.unitCostCents).toBe(2600);
    // Com estoque, a entrada faz a média (2 a R$ 26 + 2 a R$ 30 = R$ 28); vende 5 com 4 → zera, sem ficar negativo.
    await post(lari, `${base()}/sales`, { date: today, items: [{ productId: creme, qty: 5, unitPriceCents: 4990, stockIn: 2, capStock: true, unitCostCents: 3000 }], paymentMethod: 'pix' });
    expect(await stockOf(creme)).toEqual({ stock_qty: 0, cost_cents: 2800 });
    // Cancelar a venda com entrada: a mercadoria que chegou continua; volta só o que foi vendido.
    await api(`${base()}/sales/${s2.id}/cancel`, { method: 'POST', session: lari });
    expect((await stockOf(creme)).stock_qty).toBe(1);
    const moves = (await env.DB.prepare(`SELECT reason, qty_delta FROM biz_stock_moves WHERE product_id = ? ORDER BY created_at, rowid`).bind(creme).all()).results;
    expect(moves.filter((m) => m.reason === 'purchase').map((m) => m.qty_delta)).toEqual([3, 2]);

    // Sem as opções, continua como antes (a venda baixa tudo).
    await post(lari, `${base()}/sales`, { date: today, items: [{ productId: batom, qty: 2, unitPriceCents: 3990 }], paymentMethod: 'pix' });
    expect((await stockOf(batom)).stock_qty).toBe(-1);
    // Kit não tem estoque próprio.
    const kit = (await post(lari, `${base()}/products`, { kind: 'kit', name: 'Kit', priceCents: 9000 })).id;
    const bad = await api(`${base()}/sales`, { method: 'POST', session: lari, body: { date: today, items: [{ productId: kit, qty: 1, unitPriceCents: 9000, stockIn: 1 }], paymentMethod: 'pix' } });
    expect(bad.status).toBe(400);
  });
});

describe('fiado (a receber)', () => {
  it('venda fiado fica em aberto; pagamentos parciais quitam; não aceita pagar a mais', async () => {
    const cust = (await post(lari, `${base()}/customers`, { name: 'Maria', phone: '11 98888-7777', birthday: today.slice(5) })).id;
    expect((await api(`${base()}/sales`, { method: 'POST', session: lari, body: { date: today, items: [{ description: 'Perfume', qty: 1, unitPriceCents: 30000 }], paymentMethod: 'fiado' } })).status).toBe(400); // fiado sem cliente
    const sale = await post(lari, `${base()}/sales`, { date: today, customerId: cust, items: [{ description: 'Perfume', qty: 1, unitPriceCents: 30000 }], paymentMethod: 'fiado', dueDate: today });

    let customers = await json(await api(`${base()}/customers`, { session: lari }));
    expect(customers[0]).toMatchObject({ name: 'Maria', balanceCents: 30000, openSales: 1 });

    expect((await api(`${base()}/sales/${sale.id}/payments`, { method: 'POST', session: lari, body: { amountCents: 40000 } })).status).toBe(400);
    expect(await post(lari, `${base()}/sales/${sale.id}/payments`, { amountCents: 10000, method: 'pix' })).toEqual({ balanceCents: 20000 });
    const d = await json(await api(`${base()}/dashboard`, { session: lari }));
    expect(d.receivable).toMatchObject({ totalCents: 20000, customers: 1 });
    expect(d.birthdays.map((b: { name: string }) => b.name)).toEqual(['Maria']);

    await post(lari, `${base()}/sales/${sale.id}/payments`, { amountCents: 20000, method: 'dinheiro' });
    customers = await json(await api(`${base()}/customers`, { session: lari }));
    expect(customers[0]).toMatchObject({ balanceCents: 0, openSales: 0, totalSpentCents: 30000 });
    const open = await json(await api(`${base()}/sales?status=open`, { session: lari }));
    expect(open).toEqual([]);
  });

  it('fiado parcelado: uma data por parcela, recebimentos quitam em ordem e a cobrança anda para a próxima', async () => {
    const plus = (d: number) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400_000).toISOString().slice(0, 10);
    const [late, second, third] = [plus(-5), plus(40), plus(70)];
    const cust = (await post(lari, `${base()}/customers`, { name: 'Bia' })).id;
    const body = (installments: { dueDate: string; amountCents: number }[]) => ({
      date: plus(-10),
      customerId: cust,
      items: [{ description: 'Kit presente', qty: 1, unitPriceCents: 30000 }],
      paymentMethod: 'fiado',
      installments,
    });
    const saleOf = async (id: string) => (await json(await api(`${base()}/sales`, { session: lari }))).find((x: { id: string }) => x.id === id);
    const dash = async () => (await json(await api(`${base()}/dashboard`, { session: lari }))).receivable;

    // a soma tem de bater com o total, e as datas em ordem
    expect((await api(`${base()}/sales`, { method: 'POST', session: lari, body: body([{ dueDate: late, amountCents: 10000 }, { dueDate: second, amountCents: 10000 }]) })).status).toBe(400);
    expect((await api(`${base()}/sales`, { method: 'POST', session: lari, body: body([{ dueDate: second, amountCents: 15000 }, { dueDate: late, amountCents: 15000 }]) })).status).toBe(400);

    const plan = [
      { dueDate: late, amountCents: 10000 },
      { dueDate: second, amountCents: 10000 },
      { dueDate: third, amountCents: 10000 },
    ];
    const sale = await post(lari, `${base()}/sales`, body(plan));
    let s = await saleOf(sale.id);
    expect(s.dueDate).toBe(late);
    expect(s.installments.map((i: { number: number; dueDate: string; status: string }) => [i.number, i.dueDate, i.status])).toEqual([
      [1, late, 'open'],
      [2, second, 'open'],
      [3, third, 'open'],
    ]);
    // vencido é só a 1ª parcela, não a venda toda
    expect(await dash()).toMatchObject({ totalCents: 30000, overdueCents: 10000 });

    // pagou a 1ª e metade da 2ª: a cobrança passa para a 2ª
    await post(lari, `${base()}/sales/${sale.id}/payments`, { amountCents: 15000, method: 'pix' });
    s = await saleOf(sale.id);
    expect(s.dueDate).toBe(second);
    expect(s.installments.map((i: { status: string; paidCents: number }) => [i.status, i.paidCents])).toEqual([
      ['paid', 10000],
      ['partial', 5000],
      ['open', 0],
    ]);
    expect(await dash()).toMatchObject({ totalCents: 15000, overdueCents: 0 });

    // trocar a data da 3ª à mão (editar a venda) mantém o que já foi pago
    const moved = plus(55);
    expect((await api(`${base()}/sales/${sale.id}`, { method: 'PUT', session: lari, body: body([plan[0]!, plan[1]!, { dueDate: moved, amountCents: 10000 }]) })).status).toBe(200);
    s = await saleOf(sale.id);
    expect(s).toMatchObject({ dueDate: second, paidCents: 15000, balanceCents: 15000, status: 'open' });
    expect(s.installments[2]).toMatchObject({ dueDate: moved, status: 'open' });

    // pagar o resto quita todas as parcelas e fecha a venda
    await post(lari, `${base()}/sales/${sale.id}/payments`, { amountCents: 15000, method: 'dinheiro' });
    s = await saleOf(sale.id);
    expect(s).toMatchObject({ status: 'paid', balanceCents: 0 });
    expect(s.installments.every((i: { status: string }) => i.status === 'paid')).toBe(true);
  });

  it('fiado parcelado com valores diferentes: 100 + 100 + 150, e os valores mudam ao editar', async () => {
    const plus = (d: number) => new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400_000).toISOString().slice(0, 10);
    const cust = (await post(lari, `${base()}/customers`, { name: 'Rose' })).id;
    const body = (amounts: number[]) => ({
      date: today,
      customerId: cust,
      items: [{ description: 'Cesta', qty: 1, unitPriceCents: 35000 }],
      paymentMethod: 'fiado',
      installments: amounts.map((amountCents, k) => ({ dueDate: plus(10 + 30 * k), amountCents })),
    });
    const saleOf = async (id: string) => (await json(await api(`${base()}/sales`, { session: lari }))).find((x: { id: string }) => x.id === id);

    const sale = await post(lari, `${base()}/sales`, body([10000, 10000, 15000]));
    await post(lari, `${base()}/sales/${sale.id}/payments`, { amountCents: 10000, method: 'pix' });
    let s = await saleOf(sale.id);
    expect(s.installments.map((i: { amountCents: number; status: string }) => [i.amountCents, i.status])).toEqual([
      [10000, 'paid'],
      [10000, 'open'],
      [15000, 'open'],
    ]);
    expect(s.dueDate).toBe(plus(40));

    // editar: a 2ª vira R$ 50 e a 3ª R$ 200; o que já foi pago continua
    expect((await api(`${base()}/sales/${sale.id}`, { method: 'PUT', session: lari, body: body([10000, 5000, 20000]) })).status).toBe(200);
    s = await saleOf(sale.id);
    expect(s).toMatchObject({ paidCents: 10000, balanceCents: 25000 });
    expect(s.installments.map((i: { amountCents: number }) => i.amountCents)).toEqual([10000, 5000, 20000]);
    // soma diferente do total é recusada
    expect((await api(`${base()}/sales/${sale.id}`, { method: 'PUT', session: lari, body: body([10000, 5000, 5000]) })).status).toBe(400);
  });
});

describe('editar venda', () => {
  const put = (id: string, body: unknown) => api(`${base()}/sales/${id}`, { method: 'PUT', session: lari, body });
  const stockOf = async (id: string) => (await env.DB.prepare(`SELECT stock_qty FROM biz_products WHERE id = ?`).bind(id).first<{ stock_qty: number }>())!.stock_qty;
  const saleOf = async (id: string) => (await json(await api(`${base()}/sales`, { session: lari }))).find((x: { id: string }) => x.id === id);

  it('troca produto, quantidade e forma de pagamento: estoque pela diferença, pagamento refeito, custo do dia mantido', async () => {
    const perfume = (await post(lari, `${base()}/products`, { kind: 'product', name: 'Kaiak', costCents: 9000, priceCents: 12490, stockQty: 5 })).id;
    const batom = (await post(lari, `${base()}/products`, { kind: 'product', name: 'Batom', costCents: 2000, priceCents: 3990, stockQty: 4 })).id;
    const sale = await post(lari, `${base()}/sales`, { date: today, items: [{ productId: perfume, qty: 2, unitPriceCents: 12490 }], paymentMethod: 'pix' });
    expect(await stockOf(perfume)).toBe(3);
    // o custo do perfume muda depois da venda; o item que ficou mantém o custo do dia
    await env.DB.prepare(`UPDATE biz_products SET cost_cents = 9999 WHERE id = ?`).bind(perfume).run();
    const item = (await saleOf(sale.id)).items[0];

    const res = await put(sale.id, {
      date: today,
      items: [
        { id: item.id, productId: perfume, qty: 1, unitPriceCents: 12490 },
        { productId: batom, qty: 2, unitPriceCents: 3990 },
      ],
      paymentMethod: 'dinheiro',
      notes: 'Era 1 perfume e 2 batons; pagou em dinheiro',
    });
    expect(res.status).toBe(200);
    expect(await stockOf(perfume)).toBe(4);
    expect(await stockOf(batom)).toBe(2);
    const s1 = await saleOf(sale.id);
    expect(s1).toMatchObject({ totalCents: 12490 + 7980, paidCents: 12490 + 7980, balanceCents: 0, status: 'paid', paymentMethod: 'dinheiro', notes: 'Era 1 perfume e 2 batons; pagou em dinheiro' });
    expect(s1.editedAt).toBeTruthy();
    expect(s1.payments).toHaveLength(1);
    expect(s1.payments[0]).toMatchObject({ amountCents: 12490 + 7980, method: 'dinheiro' });
    expect(s1.items.find((i: { productId: string }) => i.productId === perfume).unitCostCents).toBe(9000);
    expect(s1.items.find((i: { productId: string }) => i.productId === batom).unitCostCents).toBe(2000);

    // virou fiado: sem pagamento, em aberto (precisa de cliente)
    expect((await put(sale.id, { date: today, items: [{ productId: batom, qty: 1, unitPriceCents: 3990 }], paymentMethod: 'fiado' })).status).toBe(400);
    const cust = (await post(lari, `${base()}/customers`, { name: 'Clarita' })).id;
    expect((await put(sale.id, { date: today, customerId: cust, items: [{ productId: batom, qty: 1, unitPriceCents: 3990 }], paymentMethod: 'fiado', dueDate: today })).status).toBe(200);
    expect(await saleOf(sale.id)).toMatchObject({ customerId: cust, totalCents: 3990, paidCents: 0, balanceCents: 3990, status: 'open', payments: [] });
    expect(await stockOf(perfume)).toBe(5);
    expect(await stockOf(batom)).toBe(3);

    // cancelar depois da edição devolve tudo
    expect((await api(`${base()}/sales/${sale.id}/cancel`, { method: 'POST', session: lari })).status).toBe(200);
    expect(await stockOf(perfume)).toBe(5);
    expect(await stockOf(batom)).toBe(4);
    expect((await put(sale.id, { date: today, items: [{ productId: batom, qty: 1, unitPriceCents: 3990 }], paymentMethod: 'pix' })).status).toBe(409);
  });

  it('fiado com recebimento: os pagamentos ficam; não deixa o total ficar abaixo do já recebido; virar à vista recebe o que faltava', async () => {
    const cust = (await post(lari, `${base()}/customers`, { name: 'Maria' })).id;
    const sale = await post(lari, `${base()}/sales`, { date: today, customerId: cust, items: [{ description: 'Perfume', qty: 1, unitPriceCents: 30000 }], paymentMethod: 'fiado', dueDate: today });
    await post(lari, `${base()}/sales/${sale.id}/payments`, { amountCents: 10000, method: 'pix' });

    expect((await put(sale.id, { date: today, customerId: cust, items: [{ description: 'Perfume', qty: 1, unitPriceCents: 8000 }], paymentMethod: 'fiado' })).status).toBe(400);
    expect((await put(sale.id, { date: today, customerId: cust, items: [{ description: 'Perfume', qty: 1, unitPriceCents: 25000 }], paymentMethod: 'fiado', dueDate: today })).status).toBe(200);
    expect(await saleOf(sale.id)).toMatchObject({ totalCents: 25000, paidCents: 10000, balanceCents: 15000, status: 'open' });

    expect((await put(sale.id, { date: today, customerId: cust, items: [{ description: 'Perfume', qty: 1, unitPriceCents: 25000 }], paymentMethod: 'credito' })).status).toBe(200);
    const s = await saleOf(sale.id);
    expect(s).toMatchObject({ paymentMethod: 'credito', paidCents: 25000, balanceCents: 0, status: 'paid', dueDate: null });
    expect(s.payments.map((p: { amountCents: number; method: string }) => [p.amountCents, p.method])).toEqual([
      [10000, 'pix'],
      [15000, 'credito'],
    ]);
  });
});

describe('boletos', () => {
  it('marcar como pago usa o valor cheio; painel soma o que está em aberto e o compartilhado', async () => {
    const a = (await post(lari, `${base()}/payables`, { supplier: 'Natura', dueDate: today, amountCents: 33123, shared: true, notes: 'Dividido' })).id;
    await post(lari, `${base()}/payables`, { supplier: 'O Boticário', dueDate: '2099-01-01', amountCents: 50000 });
    let d = await json(await api(`${base()}/dashboard`, { session: lari }));
    expect(d.payable).toMatchObject({ openCents: 83123, sharedOpenCents: 33123 });

    expect((await api(`${base()}/payables/${a}`, { method: 'PATCH', session: lari, body: { status: 'paid' } })).status).toBe(200);
    const row = await env.DB.prepare(`SELECT status, paid_cents, paid_date FROM biz_payables WHERE id = ?`).bind(a).first();
    expect(row).toEqual({ status: 'paid', paid_cents: 33123, paid_date: today });
    d = await json(await api(`${base()}/dashboard`, { session: lari }));
    expect(d.payable).toMatchObject({ openCents: 50000, sharedOpenCents: 0 });
  });

  it('boleto parcelado (#42): todas as parcelas de uma vez; com uma inválida, nenhuma entra', async () => {
    const count = async () => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM biz_payables WHERE business_id = ?`).bind(bid).first<{ n: number }>())!.n;
    const parcel = (dueDate: string, amountCents: number, k: number) => ({ supplier: 'Natura', dueDate, amountCents, notes: `parcela ${k}/3` });
    const before = await count();
    const bad = await api(`${base()}/payables/batch`, { method: 'POST', session: lari, body: { items: [parcel('2027-01-03', 72659, 1), parcel('2027-01-30', 0, 2)] } });
    expect(bad.status).toBe(400);
    expect(await count()).toBe(before);
    const r = await post(lari, `${base()}/payables/batch`, {
      items: [parcel('2027-01-03', 72660, 1), parcel('2027-01-30', 72658, 2), parcel('2027-02-26', 72658, 3)],
    });
    expect(r.ids).toHaveLength(3);
    const rows = (await env.DB.prepare(`SELECT due_date, amount_cents FROM biz_payables WHERE business_id = ? AND notes LIKE 'parcela %' ORDER BY due_date`).bind(bid).all()).results;
    expect(rows.map((x) => [x.due_date, x.amount_cents])).toEqual([
      ['2027-01-03', 72660],
      ['2027-01-30', 72658],
      ['2027-02-26', 72658],
    ]);
  });
});

describe('importação via API', () => {
  const sheets = {
    'Contas a Pagar': [['Marca', 'Data de vencimento', 'Valor', 'Status'], ['Natura', '2026-09-02', 100, 'Pago']],
    'Compras Clientes': [['2026-08-12', 'João', 'Perfume Humor', 114.9, 'Pago']],
    Cliente: [['Cliente', 'Produtos retirados', 'Data da compra', 'Valor da compra', 'Data do pagamento combinado', 'Valor pago', 'Data que pagou', 'Saldo devedor', 'Status'], ['Maria', '1 Kaiak Pulso', null, 120, null, null, null, 120, null]],
  };

  it('importa numa loja vazia e recusa importar de novo', async () => {
    const r = await post(lari, `${base()}/import`, { sheets });
    expect(r).toMatchObject({ customers: 2, products: 1, sales: 2, payables: 1 });
    const open = await json(await api(`${base()}/sales?status=open`, { session: lari }));
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ customerName: 'Maria', balanceCents: 12000 });
    expect((await api(`${base()}/import`, { method: 'POST', session: lari, body: { sheets } })).status).toBe(409);
  });

  it('só a dona importa', async () => {
    await api(`${base()}/members/${ana.userId}`, { method: 'PUT', session: lari, body: { role: 'editor' } });
    expect((await api(`${base()}/import`, { method: 'POST', session: ana, body: { sheets } })).status).toBe(403);
  });
});

describe('saída da família', () => {
  it('quem sai leva a empresa dela', async () => {
    await post(lari, `${base()}/customers`, { name: 'Cliente' });
    await api(`/api/household/members/${lari.userId}`, { method: 'DELETE', session: ana });
    const left = await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM biz_businesses) AS b, (SELECT COUNT(*) FROM biz_customers) AS c`).first();
    expect(left).toEqual({ b: 0, c: 0 });
  });
});
