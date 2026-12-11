// Fase 2 da loja: pedidos de clientes, pedido à marca, recebimento da mercadoria e entrega.
// Caminho de um item: a pedir → pedido à marca → chegou → entregue (vira venda). Item da loja chega direto no estoque.
import { fail, newId, nowIso } from '@familia/core';
import { type BrandOrder, type OrderItem, type OrderItemInput, type OrderStatus, type PaymentMethod, bestMatch, foldKey } from '../shared';
import { type BizCtx, canWrite, todayBR } from './access';
import { currentCycleNames, findBrand } from './brands';
import { aliasStatement, matchCandidates } from './catalog';
import { createSale } from './service';

/** Marca cadastrada pelo nome (sem diferenciar acento/maiúsculas); null se vazia ou desconhecida. */
async function brandsOf(db: D1Database, businessId: string) {
  const { results } = await db.prepare(`SELECT id, name FROM biz_brands WHERE business_id = ?`).bind(businessId).all<{ id: string; name: string }>();
  return (name: string | null | undefined) => {
    const k = foldKey(name);
    return k ? (results.find((b) => foldKey(b.name) === k) ?? null) : null;
  };
}

interface ItemRow {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  product_id: string | null;
  brand: string | null;
  code: string | null;
  description: string;
  qty: number;
  unit_price_cents: number | null;
  unit_cost_cents: number | null;
  cycle: string | null;
  status: OrderStatus;
  brand_order_id: string | null;
  sale_id: string | null;
  notes: string | null;
  created_at: string;
}

const ITEM_SELECT = `SELECT i.*, c.name AS customer_name, c.phone AS customer_phone
  FROM biz_order_items i LEFT JOIN biz_customers c ON c.id = i.customer_id`;

const toItem = (r: ItemRow): OrderItem => ({
  id: r.id,
  customerId: r.customer_id,
  customerName: r.customer_name,
  customerPhone: r.customer_phone,
  productId: r.product_id,
  brand: r.brand,
  code: r.code,
  description: r.description,
  qty: r.qty,
  unitPriceCents: r.unit_price_cents,
  unitCostCents: r.unit_cost_cents,
  cycle: r.cycle,
  status: r.status,
  brandOrderId: r.brand_order_id,
  saleId: r.sale_id,
  notes: r.notes,
  createdAt: r.created_at,
});

/** Itens em andamento (e os que terminaram nos últimos 60 dias). `customerId` filtra uma cliente; `all` traz tudo. */
export async function listOrderItems(db: D1Database, biz: BizCtx, f: { customerId?: string; all?: boolean } = {}): Promise<OrderItem[]> {
  const where = ['i.business_id = ?'];
  const params: string[] = [biz.businessId];
  if (f.customerId) {
    where.push('i.customer_id = ?');
    params.push(f.customerId);
  }
  if (!f.all) {
    where.push(`(i.status IN ('pending', 'ordered', 'arrived', 'unavailable') OR i.updated_at >= ?)`);
    params.push(new Date(Date.now() - 60 * 86400_000).toISOString());
  }
  const { results } = await db.prepare(`${ITEM_SELECT} WHERE ${where.join(' AND ')} ORDER BY i.created_at DESC LIMIT 2000`).bind(...params).all<ItemRow>();
  return results.map(toItem);
}

async function checkCustomer(db: D1Database, biz: BizCtx, customerId: string | null | undefined) {
  if (!customerId) return;
  const ok = await db.prepare(`SELECT 1 FROM biz_customers WHERE id = ? AND business_id = ?`).bind(customerId, biz.businessId).first();
  if (!ok) fail(400, 'VALIDATION', 'Cliente não encontrado.');
}

/** Pedido de cliente (ou reposição da loja, sem cliente): cada item entra "a pedir". */
export async function createOrder(db: D1Database, biz: BizCtx, input: { customerId?: string | null; cycle?: string | null; items: OrderItemInput[] }) {
  canWrite(biz);
  await checkCustomer(db, biz, input.customerId);
  const productIds = [...new Set(input.items.map((i) => i.productId).filter((x): x is string => Boolean(x)))];
  const products = new Map<string, { name: string; brand: string | null; sku: string | null; price_cents: number | null; cost_cents: number | null }>();
  if (productIds.length) {
    const { results } = await db
      .prepare(`SELECT id, name, brand, sku, price_cents, cost_cents FROM biz_products WHERE business_id = ? AND id IN (${productIds.map(() => '?').join(',')})`)
      .bind(biz.businessId, ...productIds)
      .all<{ id: string; name: string; brand: string | null; sku: string | null; price_cents: number | null; cost_cents: number | null }>();
    for (const p of results) products.set(p.id, p);
    if (products.size !== productIds.length) fail(400, 'VALIDATION', 'Produto não encontrado.');
  }
  const now = nowIso();
  const ids: string[] = [];
  const brandOf = await brandsOf(db, biz.businessId);
  // Sem ciclo informado, cada item recebe o ciclo vigente da marca dele (#5).
  const cycles = input.cycle?.trim() ? null : await currentCycleNames(db, biz.businessId);
  const stmts = input.items.map((i) => {
    const p = i.productId ? products.get(i.productId)! : null;
    const brand = brandOf(i.brand)?.name ?? p?.brand ?? null;
    const id = newId();
    ids.push(id);
    return db
      .prepare(
        `INSERT INTO biz_order_items (id, business_id, customer_id, product_id, brand, code, description, qty, unit_price_cents, unit_cost_cents, cycle, status, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
      )
      .bind(
        id,
        biz.businessId,
        input.customerId ?? null,
        p ? i.productId : null,
        brand,
        i.code?.trim() || p?.sku || null,
        i.description.trim() || p?.name || 'Item',
        i.qty,
        i.unitPriceCents ?? p?.price_cents ?? null,
        i.unitCostCents ?? p?.cost_cents ?? null,
        input.cycle?.trim() || (brand ? (cycles?.get(foldKey(brand)) ?? null) : null),
        i.notes ?? null,
        biz.userId,
        now,
        now,
      );
  });
  if (!stmts.length) fail(400, 'VALIDATION', 'Adicione pelo menos um item.');
  await db.batch(stmts);
  return { ids };
}

async function ownItem(db: D1Database, biz: BizCtx, id: string) {
  const r = await db.prepare(`SELECT * FROM biz_order_items WHERE id = ? AND business_id = ?`).bind(id, biz.businessId).first<ItemRow>();
  if (!r) fail(404, 'NOT_FOUND', 'Item do pedido não encontrado.');
  return r!;
}

/**
 * Ajusta um item. A situação só muda à mão entre "a pedir", "em falta" e "cancelado";
 * pedido à marca, chegada e entrega têm as ações próprias.
 */
export async function updateOrderItem(
  db: D1Database,
  biz: BizCtx,
  id: string,
  p: Partial<OrderItemInput> & { status?: 'pending' | 'unavailable' | 'canceled'; customerId?: string | null; cycle?: string | null },
) {
  canWrite(biz);
  const cur = await ownItem(db, biz, id);
  if (cur.status === 'delivered') fail(409, 'CONFLICT', 'Item já entregue: para desfazer, cancele a venda.');
  if (p.status && !['pending', 'unavailable', 'canceled'].includes(cur.status)) {
    fail(409, 'CONFLICT', 'Esse item já foi pedido à marca. Para tirar do pedido, desfaça o pedido à marca.');
  }
  if (
    (cur.status === 'ordered' || cur.status === 'arrived') &&
    [p.productId, p.description, p.qty, p.brand, p.code].some((v) => v !== undefined)
  ) {
    fail(409, 'CONFLICT', 'Esse item já foi pedido à marca: dá para mudar só o preço e a observação. Para trocar o item, desfaça o pedido à marca.');
  }
  if (p.customerId !== undefined) await checkCustomer(db, biz, p.customerId);
  if (p.productId) {
    const found = await db.prepare(`SELECT id FROM biz_products WHERE business_id = ? AND id = ?`).bind(biz.businessId, p.productId).first();
    if (!found) fail(400, 'VALIDATION', 'Produto não encontrado.');
  }
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  const set = (col: string, v: string | number | null | undefined) => {
    if (v === undefined) return;
    sets.push(`${col} = ?`);
    params.push(v);
  };
  // Trocar o produto (ou digitar outro nome, que solta o vínculo) muda o que entra no estoque quando chegar.
  set('product_id', p.productId);
  set('description', p.description?.trim());
  set('qty', p.qty);
  set('unit_price_cents', p.unitPriceCents);
  set('unit_cost_cents', p.unitCostCents);
  if (p.brand !== undefined) set('brand', (await brandsOf(db, biz.businessId))(p.brand)?.name ?? null);
  set('code', p.code === undefined ? undefined : p.code?.trim() || null);
  set('notes', p.notes);
  set('status', p.status);
  set('customer_id', p.customerId);
  set('cycle', p.cycle === undefined ? undefined : p.cycle?.trim() || null);
  if (!sets.length) fail(400, 'VALIDATION', 'Nenhuma alteração.');
  await db.prepare(`UPDATE biz_order_items SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).bind(...params, nowIso(), id).run();
}

// ---------- Pedido à marca ----------

export async function listBrandOrders(db: D1Database, biz: BizCtx): Promise<BrandOrder[]> {
  const [orders, items, bills] = await db.batch([
    db.prepare(`SELECT * FROM biz_brand_orders WHERE business_id = ? ORDER BY placed_date DESC, created_at DESC LIMIT 200`).bind(biz.businessId),
    db.prepare(`${ITEM_SELECT} WHERE i.business_id = ? AND i.brand_order_id IS NOT NULL ORDER BY i.created_at`).bind(biz.businessId),
    db
      .prepare(`SELECT id, brand_order_id, due_date, amount_cents, status FROM biz_payables WHERE business_id = ? AND brand_order_id IS NOT NULL ORDER BY due_date`)
      .bind(biz.businessId),
  ]);
  type OrderRow = { id: string; brand: string; cycle: string | null; status: 'placed' | 'received'; placed_date: string; received_date: string | null; notes: string | null };
  type BillRow = { id: string; brand_order_id: string; due_date: string; amount_cents: number; status: 'open' | 'paid' };
  const itemsBy = new Map<string, OrderItem[]>();
  for (const r of items!.results as ItemRow[]) itemsBy.set(r.brand_order_id!, [...(itemsBy.get(r.brand_order_id!) ?? []), toItem(r)]);
  const billsBy = new Map<string, BrandOrder['payables']>();
  for (const b of bills!.results as BillRow[]) billsBy.set(b.brand_order_id, [...(billsBy.get(b.brand_order_id) ?? []), { id: b.id, dueDate: b.due_date, amountCents: b.amount_cents, status: b.status }]);
  return (orders!.results as OrderRow[]).map((o) => ({
    id: o.id,
    brand: o.brand,
    cycle: o.cycle,
    status: o.status,
    placedDate: o.placed_date,
    receivedDate: o.received_date,
    notes: o.notes,
    items: itemsBy.get(o.id) ?? [],
    payables: billsBy.get(o.id) ?? [],
  }));
}

/** "Fiz o pedido": os itens a pedir escolhidos viram um pedido à marca. Boletos opcionais (parcelas). */
export async function placeBrandOrder(
  db: D1Database,
  biz: BizCtx,
  input: { brand: string; cycle?: string | null; date: string; itemIds: string[]; notes?: string | null; bills?: { dueDate: string; amountCents: number }[] },
) {
  canWrite(biz);
  const brand = (await findBrand(db, biz.businessId, input.brand))?.name ?? input.brand.trim();
  const cycle = input.cycle?.trim() || (await currentCycleNames(db, biz.businessId)).get(foldKey(brand)) || null;
  const ids = [...new Set(input.itemIds)];
  const { results } = await db
    .prepare(`SELECT id, status FROM biz_order_items WHERE business_id = ? AND id IN (${ids.map(() => '?').join(',')})`)
    .bind(biz.businessId, ...ids)
    .all<{ id: string; status: OrderStatus }>();
  if (results.length !== ids.length) fail(400, 'VALIDATION', 'Item do pedido não encontrado.');
  if (results.some((r) => r.status !== 'pending' && r.status !== 'unavailable')) fail(409, 'CONFLICT', 'Algum item já foi pedido à marca.');
  const id = newId();
  const now = nowIso();
  const marks = ids.map(() => '?').join(',');
  await db.batch([
    db
      .prepare(`INSERT INTO biz_brand_orders (id, business_id, brand, cycle, status, placed_date, notes, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'placed', ?, ?, ?, ?, ?)`)
      .bind(id, biz.businessId, brand, cycle, input.date, input.notes ?? null, biz.userId, now, now),
    db.prepare(`UPDATE biz_order_items SET status = 'ordered', brand_order_id = ?, updated_at = ? WHERE business_id = ? AND id IN (${marks})`).bind(id, now, biz.businessId, ...ids),
    ...(input.bills ?? []).map((b, k, all) =>
      db
        .prepare(
          `INSERT INTO biz_payables (id, business_id, supplier, description, due_date, amount_cents, status, shared, brand_order_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'open', 0, ?, ?, ?)`,
        )
        .bind(newId(), biz.businessId, brand, `Pedido ${brand}${cycle ? ` ${/^\d+$/.test(cycle) ? `ciclo ${cycle}` : cycle}` : ''}${all.length > 1 ? ` · parcela ${k + 1}/${all.length}` : ''}`, b.dueDate, b.amountCents, id, now, now),
    ),
  ]);
  return { id };
}

async function ownBrandOrder(db: D1Database, biz: BizCtx, id: string) {
  const o = await db.prepare(`SELECT * FROM biz_brand_orders WHERE id = ? AND business_id = ?`).bind(id, biz.businessId).first<{ id: string; brand: string; status: 'placed' | 'received' }>();
  if (!o) fail(404, 'NOT_FOUND', 'Pedido à marca não encontrado.');
  return o!;
}

/** Desfaz o "Fiz o pedido": os itens voltam para "a pedir" e os boletos em aberto criados junto saem. */
export async function undoBrandOrder(db: D1Database, biz: BizCtx, id: string) {
  canWrite(biz);
  const o = await ownBrandOrder(db, biz, id);
  if (o.status !== 'placed') fail(409, 'CONFLICT', 'A mercadoria desse pedido já chegou: não dá para desfazer.');
  const now = nowIso();
  await db.batch([
    db.prepare(`UPDATE biz_order_items SET status = 'pending', brand_order_id = NULL, updated_at = ? WHERE brand_order_id = ? AND business_id = ?`).bind(now, id, biz.businessId),
    db.prepare(`DELETE FROM biz_payables WHERE brand_order_id = ? AND business_id = ? AND status = 'open'`).bind(id, biz.businessId),
    db.prepare(`DELETE FROM biz_brand_orders WHERE id = ?`).bind(id),
  ]);
}

interface ProductLite {
  id: string;
  name: string;
  brand: string | null;
  sku: string | null;
  stock_qty: number | null;
  cost_cents: number | null;
}

/**
 * Chegou a caixa: os itens conferidos entram no estoque (custo médio atualizado) e ficam "chegou";
 * os que não vieram voltam para "a pedir". Item da loja (sem cliente) já fica no estoque como entregue.
 * `extras`: o que veio sem estar no pedido (entra no estoque da loja).
 * O produto é achado pelo código, apelido ou nome (#4); se não existir, é criado “a revisar”.
 * `readAs`: o nome como a nota trouxe; se for diferente do produto, vira apelido (a próxima leitura acerta sozinha).
 */
export async function receiveBrandOrder(
  db: D1Database,
  biz: BizCtx,
  id: string,
  input: {
    date: string;
    arrived: { itemId: string; unitCostCents?: number | null; readAs?: string | null }[];
    extras?: { description: string; code?: string | null; qty: number; unitCostCents?: number | null; unitPriceCents?: number | null }[];
  },
) {
  canWrite(biz);
  const o = await ownBrandOrder(db, biz, id);
  if (o.status !== 'placed') fail(409, 'CONFLICT', 'Esse pedido já foi conferido.');
  const { results: items } = await db.prepare(`SELECT * FROM biz_order_items WHERE brand_order_id = ? AND business_id = ?`).bind(id, biz.businessId).all<ItemRow>();
  const arrived = new Map(input.arrived.map((a) => [a.itemId, a]));
  for (const k of arrived.keys()) if (!items.some((i) => i.id === k)) fail(400, 'VALIDATION', 'Item não pertence a esse pedido.');

  const { results: catalog } = await db.prepare(`SELECT id, name, brand, sku, stock_qty, cost_cents FROM biz_products WHERE business_id = ? AND kind = 'product'`).bind(biz.businessId).all<ProductLite>();
  const now = nowIso();
  const stmts: D1PreparedStatement[] = [];
  // Estado do estoque durante a conferência (vários itens do mesmo produto somam).
  const stock = new Map<string, { qty: number; cost: number | null; tracked: boolean }>();
  const created = new Map<string, string>(); // chave código/nome → produto criado agora

  const candidates = (await matchCandidates(db, biz.businessId)).filter((p) => catalog.some((c) => c.id === p.id));
  const brandOf = await brandsOf(db, biz.businessId);
  const productFor = (desc: string, code: string | null, brand: string | null, priceCents: number | null, cost: number | null) => {
    const found = bestMatch(desc, candidates, { brand, code });
    if (found) return found.productId;
    const key = code ? `c:${code}` : `n:${foldKey(desc)}`;
    const existing = created.get(key);
    if (existing) return existing;
    const pid = newId();
    created.set(key, pid);
    const b = brandOf(brand);
    stmts.push(
      db
        .prepare(
          `INSERT INTO biz_products (id, business_id, kind, name, brand, brand_id, sku, cost_cents, price_cents, stock_qty, notes, needs_review, created_at, updated_at)
           VALUES (?, ?, 'product', ?, ?, ?, ?, ?, ?, 0, 'Cadastrado ao receber o pedido da marca', 1, ?, ?)`,
        )
        .bind(pid, biz.businessId, desc, b?.name ?? brand, b?.id ?? null, code, cost, priceCents, now, now),
    );
    stock.set(pid, { qty: 0, cost, tracked: true });
    return pid;
  };
  const addStock = (pid: string, qty: number, unitCost: number | null) => {
    const base = catalog.find((p) => p.id === pid);
    const cur = stock.get(pid) ?? { qty: base?.stock_qty ?? 0, cost: base?.cost_cents ?? null, tracked: true };
    const newQty = cur.qty + qty;
    const cost = unitCost === null ? cur.cost : cur.qty > 0 && cur.cost !== null ? Math.round((cur.cost * cur.qty + unitCost * qty) / newQty) : unitCost;
    stock.set(pid, { qty: newQty, cost, tracked: true });
    stmts.push(db.prepare(`INSERT INTO biz_stock_moves (id, business_id, product_id, qty_delta, reason, ref_id, created_at) VALUES (?, ?, ?, ?, 'purchase', ?, ?)`).bind(newId(), biz.businessId, pid, qty, id, now));
  };

  for (const it of items) {
    const a = arrived.get(it.id);
    if (!a) {
      // Não veio: fica "em falta" (aparece para a cliente e no resumo da conta) e pode ser pedido de novo.
      stmts.push(db.prepare(`UPDATE biz_order_items SET status = 'unavailable', brand_order_id = NULL, updated_at = ? WHERE id = ?`).bind(now, it.id));
      continue;
    }
    const cost = a.unitCostCents ?? it.unit_cost_cents;
    const pid = it.product_id ?? productFor(it.description, it.code, it.brand ?? o.brand, it.unit_price_cents, cost);
    addStock(pid, it.qty, cost);
    if (a.readAs) {
      const alias = aliasStatement(db, biz.businessId, pid, catalog.find((p) => p.id === pid)?.name ?? it.description, a.readAs, 'receipt');
      if (alias) stmts.push(alias);
    }
    stmts.push(
      db
        .prepare(`UPDATE biz_order_items SET status = ?, product_id = ?, unit_cost_cents = ?, updated_at = ? WHERE id = ?`)
        .bind(it.customer_id ? 'arrived' : 'delivered', pid, cost, now, it.id),
    );
  }
  for (const e of input.extras ?? []) {
    const pid = productFor(e.description.trim(), e.code?.trim() || null, o.brand, e.unitPriceCents ?? null, e.unitCostCents ?? null);
    addStock(pid, e.qty, e.unitCostCents ?? null);
  }
  // Estoque e custo médio finais de cada produto mexido.
  for (const [pid, s] of stock) {
    stmts.push(db.prepare(`UPDATE biz_products SET stock_qty = ?, cost_cents = ?, updated_at = ? WHERE id = ? AND business_id = ?`).bind(s.qty, s.cost, now, pid, biz.businessId));
  }
  stmts.push(db.prepare(`UPDATE biz_brand_orders SET status = 'received', received_date = ?, updated_at = ? WHERE id = ?`).bind(input.date, now, id));
  await db.batch(stmts);
  return { arrived: input.arrived.length, missing: items.length - input.arrived.length, createdProducts: created.size };
}

// ---------- Entrega ----------

/**
 * Entrega à cliente o que chegou: vira uma venda (com a forma de pagamento; fiado com data combinada ou parcelado) e os itens
 * ficam "entregue". O estoque baixa pela própria venda.
 */
export async function deliverItems(
  db: D1Database,
  biz: BizCtx,
  input: {
    customerId: string;
    itemIds: string[];
    paymentMethod: PaymentMethod;
    dueDate?: string | null;
    /** Fiado parcelado (#45): data e valor de cada parcela, como na venda. */
    installments?: { dueDate: string; amountCents: number }[] | null;
    discountCents?: number;
    date?: string;
  },
) {
  canWrite(biz);
  const ids = [...new Set(input.itemIds)];
  const { results } = await db
    .prepare(`SELECT * FROM biz_order_items WHERE business_id = ? AND id IN (${ids.map(() => '?').join(',')})`)
    .bind(biz.businessId, ...ids)
    .all<ItemRow>();
  if (results.length !== ids.length) fail(400, 'VALIDATION', 'Item do pedido não encontrado.');
  if (results.some((r) => r.customer_id !== input.customerId)) fail(400, 'VALIDATION', 'Todos os itens precisam ser da mesma cliente.');
  if (results.some((r) => r.status !== 'arrived')) fail(409, 'CONFLICT', 'Só dá para entregar o que já chegou.');
  if (results.some((r) => r.unit_price_cents === null)) fail(400, 'VALIDATION', 'Informe o preço de todos os itens antes de entregar.');
  const sale = await createSale(db, biz, {
    date: input.date ?? todayBR(),
    customerId: input.customerId,
    items: results.map((r) => ({ productId: r.product_id, description: r.product_id ? null : r.description, qty: r.qty, unitPriceCents: r.unit_price_cents! })),
    discountCents: input.discountCents ?? 0,
    paymentMethod: input.paymentMethod,
    dueDate: input.dueDate ?? null,
    installments: input.installments ?? null,
    notes: 'Entrega de encomenda',
  });
  const now = nowIso();
  await db.prepare(`UPDATE biz_order_items SET status = 'delivered', sale_id = ?, updated_at = ? WHERE business_id = ? AND id IN (${ids.map(() => '?').join(',')})`).bind(sale.id, now, biz.businessId, ...ids).run();
  return sale;
}
