// Fase 3: marcas e ciclos, catálogo (apelidos, juntar, foto), revista lida pela IA (simulada), painel, relatórios e reposição.
import { SELF, env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { type Session, ORIGIN, api, invite, json, ownerWith2fa, runMinuteCron, signUp } from './helpers';

let lari: Session;
let bid: string;
const base = () => `/api/store/b/${bid}`;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const daysAgo = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);

async function call(method: string, path: string, body?: unknown) {
  const res = await api(path, { method, session: lari, body });
  if (res.status >= 300) throw new Error(`${method} ${path} ${res.status} ${await res.text()}`);
  return json(res);
}
const post = (path: string, body?: unknown) => call('POST', path, body ?? {});
const get = (path: string) => call('GET', path);

/** Envia um arquivo cru (PDF/foto), como o navegador faz. */
async function sendFile(method: string, path: string, body: string | Uint8Array, type: string) {
  return SELF.fetch(`${ORIGIN}${path}`, {
    method,
    body,
    headers: { 'Content-Type': type, Origin: ORIGIN, Cookie: lari.cookie, 'cf-connecting-ip': '198.51.100.77' },
  });
}

/** PDF "falso": no modo de teste a IA lê os itens escritos em JSON dentro do arquivo. */
const fakePdf = (items: object[]) => `%PDF-1.4 teste\n${JSON.stringify({ items })}`;
/** Roda a rotina a cada minuto, que lê as partes na fila (#29). */
const runQueue = runMinuteCron;
/** Faz a próxima tentativa valer agora (em vez de esperar 1, 3 ou 10 minutos). */
const skipWait = () => env.DB.prepare(`UPDATE biz_catalog_parts SET next_try_at = '2000-01-01T00:00:00.000Z' WHERE next_try_at IS NOT NULL`).run();
type Part = { status: string; error: string | null; attempts: number; nextTryAt: string | null; reading: boolean };
const partsOf = async () => ((await get(`${base()}/catalogs`)) as { parts: Part[] }[])[0]!.parts;

const item = (o: Partial<Record<string, unknown>>) => ({ page: 1, code: null, name: 'X', size: null, price: null, regular_price: null, discount_pct: null, promo: null, is_promo: false, ...o });

beforeEach(async () => {
  const ana = await ownerWith2fa();
  await invite(ana, 'lari@teste.local');
  lari = await signUp('lari@teste.local', 'Larissa');
  bid = (await post('/api/store/businesses', { name: 'Lari Presentes' })).id;
});

describe('marcas e ciclos', () => {
  it('loja nova já vem com Natura, Avon e Jequiti; marca nova e renomear atualizam os produtos', async () => {
    const brands = (await get(`${base()}/brands`)) as { id: string; name: string }[];
    expect(brands.map((b) => b.name).sort()).toEqual(['Avon', 'Jequiti', 'Natura']);
    const boti = (await post(`${base()}/brands`, { name: 'O Boticário', color: '#2e7d5b', keywords: 'malbec, egeo' })).id;
    expect((await api(`${base()}/brands`, { method: 'POST', session: lari, body: { name: 'o boticario' } })).status).toBe(409);
    // Marca escrita diferente cai na cadastrada; marca desconhecida é recusada.
    const p = (await post(`${base()}/products`, { kind: 'product', name: 'Malbec', brand: 'o boticario' })).id;
    expect((await api(`${base()}/products`, { method: 'POST', session: lari, body: { kind: 'product', name: 'X', brand: 'Marca Nenhuma' } })).status).toBe(400);
    await call('PATCH', `${base()}/brands/${boti}`, { name: 'Boticário' });
    const prods = (await get(`${base()}/products`)) as { id: string; brand: string; brandId: string }[];
    expect(prods.find((x) => x.id === p)).toMatchObject({ brand: 'Boticário', brandId: boti });
  });

  it('pedido sem ciclo pega o ciclo vigente da marca; sugere o próximo', async () => {
    const natura = ((await get(`${base()}/brands`)) as { id: string; name: string }[]).find((b) => b.name === 'Natura')!;
    await post(`${base()}/cycles`, { brandId: natura.id, name: 'Ciclo 17', startDate: daysAgo(3), endDate: daysAgo(-17), orderDeadline: daysAgo(-15) });
    expect((await api(`${base()}/cycles`, { method: 'POST', session: lari, body: { brandId: natura.id, name: 'Ruim', startDate: today, endDate: daysAgo(1) } })).status).toBe(400);
    await post(`${base()}/orders`, { customerId: null, items: [{ brand: 'Natura', description: 'Kaiak', qty: 1 }] });
    const items = (await get(`${base()}/orders`)) as { cycle: string | null }[];
    expect(items[0]!.cycle).toBe('Ciclo 17');
    const next = await get(`${base()}/cycles/suggest?brandId=${natura.id}`);
    expect(next).toMatchObject({ name: 'Ciclo 18', startDate: daysAgo(-18) });
  });

  it('configurações: lê o padrão e salva', async () => {
    expect(await get(`${base()}/settings`)).toMatchObject({ goneDays: 60, leadDays: 5 });
    await call('PATCH', `${base()}/settings`, { goneDays: 90, categoryDays: { Rosto: 20 } });
    expect(await get(`${base()}/settings`)).toMatchObject({ goneDays: 90, categoryDays: { Rosto: 20 } });
  });
});

describe('catálogo', () => {
  it('juntar produtos duplicados leva vendas, estoque e o nome vira apelido', async () => {
    const a = (await post(`${base()}/products`, { kind: 'product', name: 'Kaiak Masculino', brand: 'Natura', sku: '171117', costCents: 8000, priceCents: 12000, stockQty: 2 })).id;
    const b = (await post(`${base()}/products`, { kind: 'product', name: 'KAIAK DES COL', brand: 'Natura', costCents: 9000, priceCents: 12000, stockQty: 2 })).id;
    // Mesmo código na mesma marca é recusado.
    expect((await api(`${base()}/products`, { method: 'POST', session: lari, body: { kind: 'product', name: 'Outro', brand: 'Natura', sku: '171117' } })).status).toBe(409);
    await post(`${base()}/sales`, { date: today, items: [{ productId: b, qty: 1, unitPriceCents: 12000 }], paymentMethod: 'pix' });
    await post(`${base()}/products/${b}/merge`, { intoId: a });
    const prods = (await get(`${base()}/products`)) as { id: string; stockQty: number; costCents: number; aliases: string[] }[];
    expect(prods.find((p) => p.id === b)).toBeUndefined();
    expect(prods.find((p) => p.id === a)).toMatchObject({ stockQty: 3, costCents: 8333, aliases: ['KAIAK DES COL'] });
    const sales = (await get(`${base()}/sales`)) as { items: { productId: string }[] }[];
    expect(sales[0]!.items[0]!.productId).toBe(a);
    // Apelidos editáveis.
    await call('PUT', `${base()}/products/${a}/aliases`, { aliases: ['Kaiak 100ml', 'KAIAK 100ML', 'Kaiak Masculino'] });
    expect(((await get(`${base()}/products`)) as { aliases: string[] }[])[0]!.aliases).toEqual(['Kaiak 100ml']);
  });

  it('juntar clientes leva as compras', async () => {
    const x = (await post(`${base()}/customers`, { name: 'Gah' })).id;
    const y = (await post(`${base()}/customers`, { name: 'Gabriela' })).id;
    await post(`${base()}/sales`, { date: today, customerId: x, items: [{ description: 'Avulso', qty: 1, unitPriceCents: 1000 }], paymentMethod: 'fiado' });
    await post(`${base()}/customers/${x}/merge`, { intoId: y });
    const list = (await get(`${base()}/customers`)) as { id: string; balanceCents: number }[];
    expect(list.map((c) => c.id)).toEqual([y]);
    expect(list[0]!.balanceCents).toBe(1000);
  });

  it('foto do produto: guarda, devolve e tira', async () => {
    const p = (await post(`${base()}/products`, { kind: 'product', name: 'Kaiak', brand: 'Natura' })).id;
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    expect((await sendFile('PUT', `${base()}/products/${p}/photo`, jpeg, 'image/jpeg')).status).toBe(200);
    expect((await sendFile('PUT', `${base()}/products/${p}/photo`, 'x', 'text/plain')).status).toBe(400);
    const res = await api(`${base()}/products/${p}/photo`, { session: lari });
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(jpeg);
    expect(((await get(`${base()}/products`)) as { hasPhoto: boolean }[])[0]!.hasPhoto).toBe(true);
    await call('DELETE', `${base()}/products/${p}/photo`);
    expect((await api(`${base()}/products/${p}/photo`, { session: lari })).status).toBe(404);
  });

  it('cadastra pela nota da compra: novos com código, já cadastrados com custo médio e outro nome', async () => {
    const kaiak = (await post(`${base()}/products`, { kind: 'product', name: 'Kaiak Masculino', brand: 'Natura', costCents: 8000, priceCents: 12000, stockQty: 2 })).id;
    const luna = (await post(`${base()}/products`, { kind: 'product', name: 'Luna Radiante', brand: 'Natura', sku: '84321', priceCents: 15000 })).id;
    const r = await post(`${base()}/products/import`, {
      brand: 'natura',
      addStock: true,
      items: [
        // Já cadastrado, escolhido na conferência: soma estoque (custo médio), ganha código e o nome da nota.
        { productId: kaiak, name: 'Kaiak Masculino', code: '171117', readAs: 'KAIAK DES COL MASC 100ML', qty: 1, unitCostCents: 9000, priceCents: 13000 },
        // Código que já existe na marca: é o mesmo produto, sem duplicar; completa o custo que faltava.
        { name: 'LUNA RADIANTE 75ML', code: '84321', qty: 2, unitCostCents: 7000 },
        // Novo com preço; novo sem preço fica a conferir; nome corrigido guarda o da nota.
        { name: 'Ekos Maracujá Óleo', code: '00987', readAs: 'EKOS OLEO TRIF MARACUJA', qty: 3, unitCostCents: 3000, priceCents: 5000 },
        { name: 'Tododia Ameixa', code: '55555', qty: 0 },
      ],
    });
    expect(r).toEqual({ created: 2, updated: 2, units: 6 });
    const prods = (await get(`${base()}/products`)) as {
      id: string; name: string; brand: string; sku: string | null; stockQty: number | null; costCents: number | null; priceCents: number | null; needsReview: boolean; aliases: string[];
    }[];
    expect(prods).toHaveLength(4);
    // Preço do cadastro não muda pela nota.
    expect(prods.find((p) => p.id === kaiak)).toMatchObject({ sku: '171117', stockQty: 3, costCents: 8333, priceCents: 12000, aliases: ['KAIAK DES COL MASC 100ML'] });
    expect(prods.find((p) => p.id === luna)).toMatchObject({ stockQty: 2, costCents: 7000, priceCents: 15000, aliases: ['LUNA RADIANTE 75ML'] });
    expect(prods.find((p) => p.name === 'Ekos Maracujá Óleo')).toMatchObject({ brand: 'Natura', sku: '00987', stockQty: 3, costCents: 3000, priceCents: 5000, needsReview: false, aliases: ['EKOS OLEO TRIF MARACUJA'] });
    expect(prods.find((p) => p.name === 'Tododia Ameixa')).toMatchObject({ stockQty: null, priceCents: null, needsReview: true });

    // Sem entrada no estoque: só cadastra/completa, o estoque não muda.
    await post(`${base()}/products/import`, { brand: 'Natura', addStock: false, items: [{ name: 'Kaiak', code: '171117', qty: 5, unitCostCents: 1 }] });
    const again = (await get(`${base()}/products`)) as { id: string; stockQty: number | null; costCents: number | null }[];
    expect(again).toHaveLength(4);
    expect(again.find((p) => p.id === kaiak)).toMatchObject({ stockQty: 3, costCents: 8333 });

    // Marca desconhecida e lista vazia são recusadas.
    expect((await api(`${base()}/products/import`, { method: 'POST', session: lari, body: { brand: 'Marca Nenhuma', addStock: true, items: [{ name: 'X', qty: 1 }] } })).status).toBe(400);
    expect((await api(`${base()}/products/import`, { method: 'POST', session: lari, body: { addStock: true, items: [] } })).status).toBe(400);
  });
});

describe('revista do ciclo', () => {
  it('lê o ciclo na capa, liga a revista ao ciclo e mostra os itens em vigor na venda', async () => {
    const kaiak = (await post(`${base()}/products`, { kind: 'product', name: 'Kaiak Masculino', brand: 'Natura', sku: '171117', priceCents: 12000, stockQty: 1 })).id;
    const cat = await post(`${base()}/catalogs`, { brand: 'Natura', title: 'Natura 18', fileName: 'r.pdf', pages: 4 });
    const cover = `%PDF-1.4 teste\n${JSON.stringify({
      items: [item({ page: 2, code: '171117', name: 'Kaiak Colônia', price: 99.9, regular_price: 129.9, is_promo: true }), item({ page: 3, name: 'Ekos Castanha', price: 39.9 })],
      cycle: { name: 'Ciclo 18/2026', start: daysAgo(2), end: daysAgo(-18) },
    })}`;
    // O envio volta na hora: a leitura fica na fila do servidor.
    expect(await json(await sendFile('PUT', `${base()}/catalogs/${cat.id}/parts/1`, cover, 'application/pdf'))).toMatchObject({ status: 'pending', items: 0 });
    expect((await partsOf())[0]).toMatchObject({ status: 'pending', attempts: 0 });
    await runQueue();
    const [c] = (await get(`${base()}/catalogs`)) as { cycleName: string; cycleStart: string; cycleEnd: string; cycleSuggestion: unknown }[];
    expect(c).toMatchObject({ cycleName: 'Ciclo 18/2026', cycleStart: daysAgo(2), cycleEnd: daysAgo(-18), cycleSuggestion: null });
    expect(((await get(`${base()}/cycles`)) as { name: string }[]).map((y) => y.name)).toEqual(['Ciclo 18/2026']);

    // Itens da revista em vigor: a promoção primeiro, ligada ao produto.
    const offers = (await get(`${base()}/catalog-offers`)) as { name: string; productId: string | null; priceCents: number; cycleName: string; isPromo: boolean }[];
    expect(offers.map((o) => o.name)).toEqual(['Kaiak Colônia', 'Ekos Castanha']);
    expect(offers[0]).toMatchObject({ productId: kaiak, priceCents: 9990, cycleName: 'Ciclo 18/2026', isPromo: true });

    // A mesma capa lida de novo não cria outro ciclo.
    await post(`${base()}/catalogs/${cat.id}/parts/1/read`);
    await runQueue();
    expect((await get(`${base()}/cycles`)) as unknown[]).toHaveLength(1);
  });

  it('sem validade na capa: sugere pela duração de sempre da marca e liga quando a dona informa', async () => {
    const natura = ((await get(`${base()}/brands`)) as { id: string; name: string }[]).find((b) => b.name === 'Natura')!;
    // Dois ciclos de 20 dias: a marca passa a "durar" 20 dias.
    await post(`${base()}/cycles`, { brandId: natura.id, name: 'Ciclo 15', startDate: daysAgo(60), endDate: daysAgo(41) });
    await post(`${base()}/cycles`, { brandId: natura.id, name: 'Ciclo 16', startDate: daysAgo(40), endDate: daysAgo(21) });
    expect(((await get(`${base()}/brands`)) as { name: string; learnedCycleDays: number | null }[]).find((b) => b.name === 'Natura')!.learnedCycleDays).toBe(20);

    const cat = await post(`${base()}/catalogs`, { brand: 'Natura', title: 'Natura sem data', fileName: 'r.pdf', pages: 2 });
    await sendFile('PUT', `${base()}/catalogs/${cat.id}/parts/1`, fakePdf([item({ name: 'Luna Radiante', price: 150 })]), 'application/pdf');
    await runQueue();
    const [c] = (await get(`${base()}/catalogs`)) as { cycleEnd: string | null; cycleSuggestion: { name: string; startDate: string; endDate: string; days: number } }[];
    expect(c!.cycleEnd).toBeNull();
    expect(c!.cycleSuggestion).toMatchObject({ name: 'Ciclo 17', startDate: today, endDate: daysAgo(-19), days: 20 });
    expect(await get(`${base()}/catalog-offers`)).toEqual([]);

    expect((await api(`${base()}/catalogs/${cat.id}/cycle`, { method: 'PUT', session: lari, body: {} })).status).toBe(400);
    await call('PUT', `${base()}/catalogs/${cat.id}/cycle`, { name: 'Ciclo 17', endDate: daysAgo(-10) });
    const [c2] = (await get(`${base()}/catalogs`)) as { cycleEnd: string | null; cycleSuggestion: unknown }[];
    expect(c2).toMatchObject({ cycleEnd: daysAgo(-10), cycleSuggestion: null });
    expect(((await get(`${base()}/catalog-offers`)) as { name: string }[]).map((o) => o.name)).toEqual(['Luna Radiante']);
    // Sugestão do próximo ciclo usa a duração aprendida.
    expect(await get(`${base()}/cycles/suggest?brandId=${natura.id}`)).toMatchObject({ name: 'Ciclo 18', startDate: daysAgo(-11) });
  });

  it('lê as partes, liga aos produtos, cadastra, aplica preço e mostra a promoção no produto', async () => {
    const kaiak = (await post(`${base()}/products`, { kind: 'product', name: 'Kaiak Masculino', brand: 'Natura', sku: '171117', priceCents: 12000 })).id;
    const essencial = (await post(`${base()}/products`, { kind: 'product', name: 'Essencial Feminino', brand: 'Natura' })).id;
    const cat = await post(`${base()}/catalogs`, { brand: 'Natura', title: 'Natura ciclo 17', fileName: 'revista.pdf', pages: 15 });
    expect(cat.parts).toEqual([
      { part: 1, firstPage: 1, lastPage: 12 },
      { part: 2, firstPage: 13, lastPage: 15 },
    ]);
    // Parte 1: Kaiak (pelo código) em promoção e um produto que não existe no cadastro.
    const p1 = await sendFile(
      'PUT',
      `${base()}/catalogs/${cat.id}/parts/1`,
      fakePdf([
        item({ page: 3, code: '171117', name: 'Kaiak Desodorante Colônia', price: 99.9, regular_price: 129.9, is_promo: true }),
        item({ page: 5, code: '88888', name: 'Tododia Ameixa Hidratante', size: '400 ml', price: 49.9 }),
      ]),
      'application/pdf',
    );
    expect(await json(p1)).toMatchObject({ status: 'pending' });
    // Parte 2: página relativa 2 → página 14 da revista; o nome do Essencial com outra grafia.
    await sendFile('PUT', `${base()}/catalogs/${cat.id}/parts/2`, fakePdf([item({ page: 2, name: 'Essencial Exclusivo Feminino', promo: 'leve 2 pague 1', price: 150 })]), 'application/pdf');
    await runQueue();

    const [c] = (await get(`${base()}/catalogs`)) as { items: number; promos: number; linked: number; parts: { status: string; hasFile: boolean }[] }[];
    // Kaiak pelo código; Essencial pelo nome bem parecido.
    expect(c).toMatchObject({ items: 3, promos: 2, linked: 2 });
    expect(c!.parts.every((p) => p.status === 'done' && p.hasFile)).toBe(true);
    let items = (await get(`${base()}/catalogs/${cat.id}/items`)) as { id: string; page: number; name: string; productId: string | null; discountPct: number | null }[];
    expect(items.find((i) => i.name.startsWith('Kaiak'))).toMatchObject({ productId: kaiak, page: 3, discountPct: 23 });
    const ess = items.find((i) => i.name.startsWith('Essencial'))!;
    expect(ess.page).toBe(14);

    expect(ess.productId).toBe(essencial);
    // Ligar à mão grava o nome da revista como apelido do produto.
    await call('PATCH', `${base()}/catalog-items/${ess.id}`, { productId: essencial });
    // Cadastra o que não existe (preço de venda = preço da revista, código e tamanho vêm junto).
    const tododia = items.find((i) => i.name.startsWith('Tododia'))!;
    const created = (await post(`${base()}/catalog-items/${tododia.id}/product`, { category: 'Corpo e banho' })).id;
    // Usa o preço "de" da revista no Kaiak.
    const kaiakItem = items.find((i) => i.name.startsWith('Kaiak'))!;
    expect(await post(`${base()}/catalog-items/${kaiakItem.id}/apply-price`)).toEqual({ priceCents: 12990 });

    const prods = (await get(`${base()}/products`)) as { id: string; sku: string | null; size: string | null; priceCents: number; aliases: string[]; needsReview: boolean; promo: { discountPct: number | null } | null }[];
    expect(prods.find((p) => p.id === essencial)!.aliases).toEqual(['Essencial Exclusivo Feminino']);
    expect(prods.find((p) => p.id === created)).toMatchObject({ sku: '88888', size: '400 ml', priceCents: 4990 });
    expect(prods.find((p) => p.id === kaiak)).toMatchObject({ priceCents: 12990, promo: { discountPct: 23 } });

    // Reler uma parte usa o arquivo guardado e troca os itens dela.
    expect(await post(`${base()}/catalogs/${cat.id}/parts/2/read`)).toMatchObject({ status: 'pending' });
    await runQueue();
    items = (await get(`${base()}/catalogs/${cat.id}/items`)) as typeof items;
    expect(items).toHaveLength(3);
    // O PDF da parte pode ser aberto.
    const file = await api(`${base()}/catalogs/${cat.id}/parts/1/file`, { session: lari });
    expect(file.headers.get('content-type')).toBe('application/pdf');

    // Excluir apaga os arquivos guardados.
    await call('DELETE', `${base()}/catalogs/${cat.id}`);
    expect((await env.KV.list({ prefix: `files:biz/${bid}/catalogs/` })).keys).toHaveLength(0);
    expect(await get(`${base()}/catalogs`)).toEqual([]);
  });

  it('parte com erro de leitura fica marcada e não derruba as outras', async () => {
    const cat = await post(`${base()}/catalogs`, { brand: 'Natura', title: 'Revista', pages: 3 });
    const r = await json(await sendFile('PUT', `${base()}/catalogs/${cat.id}/parts/1`, '%PDF sem json', 'application/pdf'));
    expect(r).toMatchObject({ status: 'pending', items: 0 });
    // Erro que não passa sozinho: não tenta de novo.
    await runQueue();
    const [c] = (await get(`${base()}/catalogs`)) as { parts: { status: string; error: string }[] }[];
    expect(c!.parts[0]!.status).toBe('error');
    expect((await sendFile('PUT', `${base()}/catalogs/${cat.id}/parts/1`, '{}', 'application/json')).status).toBe(415);
  });

  it('em segundo plano: a IA sobrecarregada é tentada de novo sozinha (mais 3 vezes) e a revista avisa quando termina', async () => {
    const cat = await post(`${base()}/catalogs`, { brand: 'Natura', title: 'Natura 19', fileName: 'r.pdf', pages: 24 });
    await sendFile('PUT', `${base()}/catalogs/${cat.id}/parts/1`, fakePdf([item({ name: 'Kaiak Colônia', price: 99.9 })]), 'application/pdf');
    await sendFile('PUT', `${base()}/catalogs/${cat.id}/parts/2`, '%PDF-1.4 teste\n{"fail":"retry"}', 'application/pdf');
    expect(await get(`${base()}/catalog-news`)).toEqual({ reading: 2, finished: [] });

    await runQueue();
    let [p1, p2] = await partsOf();
    expect(p1).toMatchObject({ status: 'done', attempts: 1 });
    // Falhou por um motivo passageiro: volta para a fila, com a hora da próxima tentativa e o motivo.
    expect(p2).toMatchObject({ status: 'pending', attempts: 1, error: 'A IA está sobrecarregada ou fora do ar agora.', reading: false });
    expect(Date.parse(p2!.nextTryAt!) - Date.now()).toBeGreaterThan(30_000);
    // Antes da hora, a rotina não pega a parte de novo.
    await runQueue();
    expect((await partsOf())[1]).toMatchObject({ attempts: 1 });
    expect(await get(`${base()}/catalog-news`)).toEqual({ reading: 1, finished: [] });

    for (const n of [2, 3]) {
      await skipWait();
      await runQueue();
      expect((await partsOf())[1]).toMatchObject({ status: 'pending', attempts: n });
    }
    // 4ª leitura (a 1ª e mais 3): desiste, com o motivo, e a revista termina.
    await skipWait();
    await runQueue();
    [p1, p2] = await partsOf();
    expect(p2).toMatchObject({ status: 'error', attempts: 4, nextTryAt: null, error: 'A IA está sobrecarregada ou fora do ar agora.' });
    const news = await get(`${base()}/catalog-news`);
    expect(news).toEqual({ reading: 0, finished: [{ id: cat.id, title: 'Natura 19', items: 1, promos: 0, errors: 1 }] });
    expect(((await get(`${base()}/catalogs`)) as { finishedAt: string | null }[])[0]!.finishedAt).not.toBeNull();

    // "Ler de novo" põe de volta na fila (do zero) e o aviso só volta quando terminar de novo.
    expect(await post(`${base()}/catalogs/${cat.id}/reread`)).toEqual({ queued: 1 });
    expect((await partsOf())[1]).toMatchObject({ status: 'pending', attempts: 0, error: null });
    expect(await get(`${base()}/catalog-news`)).toEqual({ reading: 1, finished: [] });
    await sendFile('PUT', `${base()}/catalogs/${cat.id}/parts/2`, fakePdf([item({ page: 1, name: 'Ekos Castanha Polpa', price: 59.9 })]), 'application/pdf');
    await runQueue();
    expect((await get(`${base()}/catalog-news`)) as { finished: { errors: number; items: number }[] }).toMatchObject({ reading: 0, finished: [{ errors: 0, items: 2 }] });
    // Visto: some para todos.
    await post(`${base()}/catalogs/${cat.id}/seen`);
    expect(await get(`${base()}/catalog-news`)).toEqual({ reading: 0, finished: [] });
    // Ler a revista inteira de novo: as duas partes voltam para a fila.
    expect(await post(`${base()}/catalogs/${cat.id}/reread`, { all: true })).toEqual({ queued: 2 });
    await runQueue();
    expect((await partsOf()).every((p) => p.status === 'done')).toBe(true);
  });

  it('em segundo plano: erro que não passa sozinho não repete; leitura que travou no meio é retomada e, depois de 4 vezes, desiste', async () => {
    const cat = await post(`${base()}/catalogs`, { brand: 'Natura', title: 'Natura 20', fileName: 'r.pdf', pages: 24 });
    await sendFile('PUT', `${base()}/catalogs/${cat.id}/parts/1`, '%PDF-1.4 teste\n{"fail":"stop"}', 'application/pdf');
    await sendFile('PUT', `${base()}/catalogs/${cat.id}/parts/2`, fakePdf([item({ name: 'Luna Radiante', price: 150 })]), 'application/pdf');
    // A parte 2 "travou": a rotina pegou e o servidor caiu no meio (a trava já venceu).
    await env.DB.prepare(`UPDATE biz_catalog_parts SET attempts = 1, locked_until = '2000-01-01T00:00:00.000Z' WHERE part = 2`).run();
    await runQueue();
    const [p1, p2] = await partsOf();
    expect(p1).toMatchObject({ status: 'error', attempts: 1, error: 'A conta da IA está sem crédito.' });
    expect(p2).toMatchObject({ status: 'done', attempts: 2, error: null });

    // Travou na 4ª tentativa: desiste com o motivo, sem ler de novo.
    await post(`${base()}/catalogs/${cat.id}/parts/2/read`);
    await env.DB.prepare(`UPDATE biz_catalog_parts SET attempts = 4, locked_until = '2000-01-01T00:00:00.000Z' WHERE part = 2`).run();
    await runQueue();
    expect((await partsOf())[1]).toMatchObject({ status: 'error', attempts: 4 });
    expect((await partsOf())[1]!.error).toContain('interrompida várias vezes');
  });

  it('nome genérico ("Refil") ganha o título do bloco ou o nome que o código já tem na loja', async () => {
    await post(`${base()}/products`, { kind: 'product', name: 'Ekos Castanha Óleo Trifásico Refil', brand: 'Natura', sku: '555', priceCents: 5000 });
    const cat = await post(`${base()}/catalogs`, { brand: 'Natura', title: 'Natura 21', fileName: 'r.pdf', pages: 4 });
    await sendFile(
      'PUT',
      `${base()}/catalogs/${cat.id}/parts/1`,
      fakePdf([
        item({ code: '111', line: 'Tododia Algodão Hidratante Corporal', name: 'Regular', size: '400 ml', price: 69.9 }),
        item({ code: '112', line: 'Tododia Algodão Hidratante Corporal', name: 'Refil', size: '400 ml', price: 54.9 }),
        item({ code: '555', name: 'Refil 200 ml', price: 39.9 }),
        item({ code: '777', line: 'Kaiak', name: 'Kaiak Desodorante Colônia Masculino', price: 129.9 }),
      ]),
      'application/pdf',
    );
    await runQueue();
    const items = (await get(`${base()}/catalogs/${cat.id}/items`)) as { code: string; name: string; productId: string | null }[];
    expect(items.map((i) => i.name)).toEqual([
      'Tododia Algodão Hidratante Corporal Regular',
      'Tododia Algodão Hidratante Corporal Refil',
      'Ekos Castanha Óleo Trifásico Refil',
      'Kaiak Desodorante Colônia Masculino',
    ]);
    expect(items[2]!.productId).not.toBeNull();
  });
});

describe('painel, relatórios e reposição', () => {
  it('soma por marca, compara com o período anterior, mostra o funil e o estoque parado', async () => {
    const kaiak = (await post(`${base()}/products`, { kind: 'product', name: 'Kaiak', brand: 'Natura', costCents: 6000, priceCents: 10000, stockQty: 5 })).id;
    const batom = (await post(`${base()}/products`, { kind: 'product', name: 'Batom', brand: 'Avon', priceCents: 3000, stockQty: 4 })).id;
    await post(`${base()}/products`, { kind: 'product', name: 'Parado', brand: 'Jequiti', costCents: 1000, stockQty: 3 });
    const gah = (await post(`${base()}/customers`, { name: 'Gah' })).id;
    await post(`${base()}/sales`, { date: today, customerId: gah, items: [{ productId: kaiak, qty: 2, unitPriceCents: 10000 }, { productId: batom, qty: 1, unitPriceCents: 3000 }], paymentMethod: 'pix' });
    await post(`${base()}/orders`, { customerId: gah, items: [{ brand: 'Natura', description: 'Ekos', qty: 2, unitPriceCents: 5000 }] });

    const from = `${today.slice(0, 7)}-01`;
    const o = await get(`${base()}/overview?from=${from}&to=${today}`);
    expect(o.sales).toMatchObject({ count: 1, revenueCents: 23000, profitCents: 8000 });
    expect(o.previousSales.revenueCents).toBe(0);
    expect(o.byBrand).toEqual([
      { brand: 'Natura', revenueCents: 20000, profitCents: 8000, marginPct: 40, costCoveragePct: 100 },
      { brand: 'Avon', revenueCents: 3000, profitCents: 0, marginPct: null, costCoveragePct: 0 },
    ]);
    expect(o.funnel[0]).toEqual({ stage: 'pending', items: 2, cents: 10000 });
    expect((await api(`${base()}/overview?from=${today}&to=${from}x`, { session: lari })).status).toBe(400);

    const r = await get(`${base()}/reports?from=${from}&to=${today}`);
    expect(r.byBrand.map((b: { brand: string }) => b.brand)).toEqual(['Natura', 'Avon']);
    expect(r.customerProducts).toHaveLength(2);
    expect(r.staleStock.map((s: { name: string }) => s.name)).toEqual(['Parado']);
    const onlyAvon = await get(`${base()}/reports?from=${from}&to=${today}&brand=Avon`);
    expect(onlyAvon.products.map((p: { name: string }) => p.name)).toEqual(['Batom']);
  });

  it('avisa a reposição pela duração do produto e some quando já está encomendado', async () => {
    const creme = (await post(`${base()}/products`, { kind: 'product', name: 'Creme Tododia', brand: 'Natura', category: 'Corpo e banho', priceCents: 5000 })).id;
    await call('PATCH', `${base()}/products/${creme}`, { durationDays: 30 });
    const gah = (await post(`${base()}/customers`, { name: 'Gah', phone: '11 99999-0000' })).id;
    await post(`${base()}/sales`, { date: daysAgo(28), customerId: gah, items: [{ productId: creme, qty: 1, unitPriceCents: 5000 }], paymentMethod: 'pix' });

    const list = (await get(`${base()}/replenishment`)) as { customerName: string; productId: string; daysLeft: number; source: string }[];
    expect(list).toEqual([expect.objectContaining({ customerName: 'Gah', productId: creme, daysLeft: 2, source: 'product' })]);
    expect(await get(`${base()}/replenishment?customerId=${gah}`)).toHaveLength(1);

    await post(`${base()}/orders`, { customerId: gah, items: [{ productId: creme, description: 'Creme Tododia', qty: 1 }] });
    expect(await get(`${base()}/replenishment`)).toEqual([]);
  });
});
