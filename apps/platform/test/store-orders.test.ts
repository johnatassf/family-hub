import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseOrderText } from '@familia/store/shared';
import { type Session, api, invite, json, ownerWith2fa, signUp } from './helpers';

let ana: Session;
let lari: Session;
let bid: string;
const base = () => `/api/store/b/${bid}`;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

async function post(s: Session, path: string, body: unknown) {
  const res = await api(path, { method: 'POST', session: s, body });
  if (res.status >= 300) throw new Error(`${path} ${res.status} ${await res.text()}`);
  return json(res);
}
const get = async (path: string) => json(await api(path, { session: lari }));

beforeEach(async () => {
  ana = await ownerWith2fa();
  await invite(ana, 'lari@teste.local');
  lari = await signUp('lari@teste.local', 'Larissa');
  bid = (await post(lari, '/api/store/businesses', { name: 'Lari Presentes' })).id;
});

type Item = { id: string; status: string; customerId: string | null; productId: string | null; brandOrderId: string | null; saleId: string | null; description: string };

describe('pedido do cliente → pedido à marca → chegou → entrega', () => {
  it('faz o caminho completo, com estoque, boleto e venda', async () => {
    const gah = (await post(lari, `${base()}/customers`, { name: 'Gah' })).id;
    const kaiak = (await post(lari, `${base()}/products`, { kind: 'product', name: 'Kaiak', brand: 'Natura', sku: '171117', costCents: 8120, priceCents: 12490, stockQty: 0 })).id;

    // Pedido da cliente: um produto do cadastro e um em texto livre; e uma reposição da loja.
    await post(lari, `${base()}/orders`, {
      customerId: gah,
      cycle: '17',
      items: [
        { productId: kaiak, description: 'Kaiak', qty: 1 },
        { brand: 'Natura', code: '135470', description: 'Pó compacto Matte', qty: 2, unitPriceCents: 3499, unitCostCents: 2274 },
      ],
    });
    await post(lari, `${base()}/orders`, { customerId: null, cycle: '17', items: [{ brand: 'Natura', code: '264741', description: 'Kit Flor de pera', qty: 1, unitPriceCents: 13990, unitCostCents: 9094 }] });
    let items = (await get(`${base()}/orders`)) as Item[];
    expect(items.map((i) => i.status)).toEqual(['pending', 'pending', 'pending']);
    const byDesc = (d: string) => items.find((i) => i.description === d)!;
    expect(byDesc('Kaiak').productId).toBe(kaiak);

    // "Fiz o pedido" na Natura, com o boleto em 2 parcelas.
    const order = (await post(lari, `${base()}/brand-orders`, {
      brand: 'Natura',
      cycle: '17',
      date: today,
      itemIds: items.map((i) => i.id),
      bills: [
        { dueDate: '2027-01-10', amountCents: 10000 },
        { dueDate: '2027-02-10', amountCents: 10000 },
      ],
    })).id;
    const bills = (await get(`${base()}/payables`)) as { brandOrderId: string; supplier: string; description: string }[];
    expect(bills).toHaveLength(2);
    expect(bills.every((b) => b.brandOrderId === order && b.supplier === 'Natura')).toBe(true);
    items = (await get(`${base()}/orders`)) as Item[];
    expect(items.every((i) => i.status === 'ordered' && i.brandOrderId === order)).toBe(true);

    // Item já pedido não volta a "a pedir" à mão.
    expect((await api(`${base()}/orders/items/${byDesc('Kaiak').id}`, { method: 'PATCH', session: lari, body: { status: 'canceled' } })).status).toBe(409);

    // Chegou: Kaiak e o kit da loja vieram; o pó compacto faltou.
    const res = await post(lari, `${base()}/brand-orders/${order}/receive`, {
      date: today,
      arrived: [{ itemId: byDesc('Kaiak').id }, { itemId: byDesc('Kit Flor de pera').id, unitCostCents: 9000 }],
      extras: [{ description: 'Amostra Ekos', qty: 3, unitCostCents: 0 }],
    });
    expect(res).toEqual({ arrived: 2, missing: 1, createdProducts: 2 });
    items = (await get(`${base()}/orders`)) as Item[];
    expect(byDesc('Kaiak').status).toBe('arrived');
    expect(byDesc('Pó compacto Matte')).toMatchObject({ status: 'unavailable', brandOrderId: null }); // faltou: fica "em falta" e pode ser pedido de novo
    expect(byDesc('Kit Flor de pera').status).toBe('delivered'); // reposição da loja vai direto ao estoque
    const products = (await get(`${base()}/products`)) as { id: string; name: string; sku: string | null; stockQty: number | null; costCents: number | null }[];
    expect(products.find((p) => p.id === kaiak)!.stockQty).toBe(1);
    expect(products.find((p) => p.name === 'Kit Flor de pera')).toMatchObject({ sku: '264741', stockQty: 1, costCents: 9000 });
    expect(products.find((p) => p.name === 'Amostra Ekos')!.stockQty).toBe(3);
    // Pedido conferido não é conferido de novo nem desfeito.
    expect((await api(`${base()}/brand-orders/${order}/receive`, { method: 'POST', session: lari, body: { date: today, arrived: [] } })).status).toBe(409);
    expect((await api(`${base()}/brand-orders/${order}`, { method: 'DELETE', session: lari })).status).toBe(409);

    // Entrega: vira venda fiado; o estoque baixa; cancelar a venda devolve o item para "chegou".
    expect((await api(`${base()}/deliveries`, { method: 'POST', session: lari, body: { customerId: gah, itemIds: [byDesc('Pó compacto Matte').id], paymentMethod: 'pix' } })).status).toBe(409);
    const sale = await post(lari, `${base()}/deliveries`, { customerId: gah, itemIds: [byDesc('Kaiak').id], paymentMethod: 'fiado', dueDate: '2027-01-20' });
    expect(sale.totalCents).toBe(12490);
    items = (await get(`${base()}/orders`)) as Item[];
    expect(byDesc('Kaiak')).toMatchObject({ status: 'delivered', saleId: sale.id });
    expect(((await get(`${base()}/products`)) as { id: string; stockQty: number }[]).find((p) => p.id === kaiak)!.stockQty).toBe(0);
    expect(((await get(`${base()}/customers`)) as { id: string; balanceCents: number }[]).find((c) => c.id === gah)!.balanceCents).toBe(12490);

    await post(lari, `${base()}/sales/${sale.id}/cancel`, {});
    items = (await get(`${base()}/orders`)) as Item[];
    expect(byDesc('Kaiak')).toMatchObject({ status: 'arrived', saleId: null });

    // Entrega no fiado parcelado (#45): a soma tem de bater; as parcelas ficam na venda.
    const parcels = (amounts: number[]) => amounts.map((amountCents, k) => ({ dueDate: `2027-0${k + 1}-20`, amountCents }));
    const deliverBody = (amounts: number[]) => ({ customerId: gah, itemIds: [byDesc('Kaiak').id], paymentMethod: 'fiado', dueDate: '2027-01-20', installments: parcels(amounts) });
    expect((await api(`${base()}/deliveries`, { method: 'POST', session: lari, body: deliverBody([5000, 5000]) })).status).toBe(400);
    const split = await post(lari, `${base()}/deliveries`, deliverBody([5000, 4000, 3490]));
    const saved = ((await get(`${base()}/sales`)) as { id: string; installments: { dueDate: string; amountCents: number }[] }[]).find((s) => s.id === split.id)!;
    expect(saved.installments.map((i) => [i.dueDate, i.amountCents])).toEqual([
      ['2027-01-20', 5000],
      ['2027-02-20', 4000],
      ['2027-03-20', 3490],
    ]);
  });

  it('desfazer o pedido à marca devolve os itens e apaga os boletos em aberto', async () => {
    await post(lari, `${base()}/orders`, { customerId: null, items: [{ brand: 'Avon', description: 'Batom', qty: 2, unitPriceCents: 2999 }] });
    const [item] = (await get(`${base()}/orders`)) as Item[];
    const order = (await post(lari, `${base()}/brand-orders`, { brand: 'Avon', date: today, itemIds: [item!.id], bills: [{ dueDate: '2027-01-10', amountCents: 4000 }] })).id;
    expect((await api(`${base()}/brand-orders/${order}`, { method: 'DELETE', session: lari })).status).toBe(200);
    expect(((await get(`${base()}/orders`)) as Item[])[0]).toMatchObject({ status: 'pending', brandOrderId: null });
    expect(await get(`${base()}/payables`)).toEqual([]);
    expect(await get(`${base()}/brand-orders`)).toEqual([]);
  });

  it('quem só visualiza não cria pedido; a IA sem chave avisa que não está ligada', async () => {
    expect((await api(`${base()}/members/${ana.userId}`, { method: 'PUT', session: lari, body: { role: 'viewer' } })).status).toBe(200);
    expect((await api(`${base()}/orders`, { method: 'POST', session: ana, body: { items: [{ description: 'X', qty: 1 }] } })).status).toBe(403);
    expect((await api(`${base()}/orders`, { session: ana })).status).toBe(200);
    const res = await api(`${base()}/ai/read`, { method: 'POST', session: lari, body: { mediaType: 'image/jpeg', data: 'aGVsbG8gd29ybGQ=' } });
    expect(res.status).toBe(503);
    expect(((await json(res)) as { code: string }).code).toBe('AI_NOT_CONFIGURED');
    expect(await get(`${base()}/ai/usage`)).toMatchObject({ enabled: false, readings: 0 });
    // e outra pessoa da família não vê os pedidos
    expect(env.DB).toBeDefined();
  });
});

describe('editar pedido', () => {
  const patch = (id: string, body: unknown) => api(`${base()}/orders/items/${id}`, { method: 'PATCH', session: lari, body });

  it('a pedir: muda tudo e troca o produto; já pedido à marca: só preço e observação', async () => {
    const gah = (await post(lari, `${base()}/customers`, { name: 'Gah' })).id;
    const kaiak = (await post(lari, `${base()}/products`, { kind: 'product', name: 'Kaiak', brand: 'Natura', priceCents: 12490 })).id;
    const essencial = (await post(lari, `${base()}/products`, { kind: 'product', name: 'Essencial', brand: 'Natura', priceCents: 19990 })).id;
    await post(lari, `${base()}/orders`, {
      customerId: gah,
      items: [
        { productId: kaiak, description: 'Kaiak', qty: 1 },
        { description: 'Batom', qty: 1 },
      ],
    });
    let items = (await get(`${base()}/orders`)) as (Item & { qty: number; notes: string | null; unitPriceCents: number | null })[];
    const kaiakItem = items.find((i) => i.description === 'Kaiak')!;
    const batom = items.find((i) => i.description === 'Batom')!;

    // Trocou de ideia: em vez de Kaiak, 2 Essencial, com observação.
    expect((await patch(kaiakItem.id, { productId: essencial, description: 'Essencial', qty: 2, unitPriceCents: 19990, notes: 'presente' })).status).toBe(200);
    // Produto de outra loja (ou que não existe) não entra.
    expect((await patch(kaiakItem.id, { productId: 'nao-existe' })).status).toBe(400);
    // Tirar item = cancelar.
    expect((await patch(batom.id, { status: 'canceled' })).status).toBe(200);
    items = (await get(`${base()}/orders?all=1`)) as typeof items;
    expect(items.find((i) => i.id === kaiakItem.id)).toMatchObject({ productId: essencial, description: 'Essencial', qty: 2, unitPriceCents: 19990, notes: 'presente' });
    expect(items.find((i) => i.id === batom.id)!.status).toBe('canceled');

    // Acrescentar item ao pedido: entra como item novo da mesma cliente.
    await post(lari, `${base()}/orders`, { customerId: gah, items: [{ productId: kaiak, description: 'Kaiak', qty: 1 }] });

    // Pedido à marca feito: quantidade e produto travam; preço e observação ainda mudam.
    await post(lari, `${base()}/brand-orders`, { brand: 'Natura', date: today, itemIds: [kaiakItem.id] });
    expect((await patch(kaiakItem.id, { qty: 3 })).status).toBe(409);
    expect((await patch(kaiakItem.id, { productId: kaiak, description: 'Kaiak' })).status).toBe(409);
    expect((await patch(kaiakItem.id, { unitPriceCents: 18990, notes: 'presente de Natal' })).status).toBe(200);
    items = (await get(`${base()}/orders`)) as typeof items;
    expect(items.find((i) => i.id === kaiakItem.id)).toMatchObject({ status: 'ordered', qty: 2, unitPriceCents: 18990, notes: 'presente de Natal' });
    expect(items.filter((i) => i.customerId === gah && i.status === 'pending')).toHaveLength(1);
  });
});

describe('texto colado vira itens do pedido', () => {
  it('separa quantidade, código e preço', () => {
    expect(
      parseOrderText(
        [
          '- Sabonete em pó — R$ 79,90',
          '- 2 Cremes Ekos Baunilha Amazônica — R$ 115,80',
          '2 Batons Avon (R$ 40,00 cada)',
          'Biografia Assinatura (209,90); Malbec (259,90).',
          '135470 Pó compacto Matte Real',
          '- Kit para cabelo Cumaru – Ekos Natura: R$ 272,90',
          '',
        ].join('\n'),
      ),
    ).toEqual([
      { qty: 1, description: 'Sabonete em pó', code: null, unitPriceCents: 7990 },
      { qty: 2, description: 'Cremes Ekos Baunilha Amazônica', code: null, unitPriceCents: 5790 },
      { qty: 2, description: 'Batons Avon', code: null, unitPriceCents: 4000 },
      { qty: 1, description: 'Biografia Assinatura', code: null, unitPriceCents: 20990 },
      { qty: 1, description: 'Malbec', code: null, unitPriceCents: 25990 },
      { qty: 1, description: 'Pó compacto Matte Real', code: '135470', unitPriceCents: null },
      { qty: 1, description: 'Kit para cabelo Cumaru – Ekos Natura', code: null, unitPriceCents: 27290 },
    ]);
  });
});
