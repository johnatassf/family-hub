// Regras de negócio da loja. Toda função recebe um BizCtx já autorizado (membro da empresa).
import { type RequestCtx, audit, fail, isMember, newId, nowIso } from '@familia/core';
import { type ImportPlan, type RawWorkbook, mapSpreadsheet } from '../import';
import {
  type BizRole,
  type Business,
  type Customer,
  type Payable,
  type PaymentMethod,
  type Product,
  type ProductKind,
  type Sale,
  type SaleItemInput,
  type StoreDashboard,
  MAX_INSTALLMENTS,
  allocateInstallments,
  buildableKits,
  kitCost,
  learnedDuration,
  nextInstallmentDue,
  purchaseIntervals,
} from '../shared';
import { type BizCtx, canWrite, isBizOwner, todayBR } from './access';
import { ensureBrands, resolveBrand } from './brands';
import { type FilesEnv, deleteBusinessFiles } from './files';

const addMonthsYm = (ym: string, k: number) => {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const t = y * 12 + m - 1 + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};

// ---------- Empresas e membros ----------

export async function listBusinesses(db: D1Database, ctx: RequestCtx): Promise<Business[]> {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.name, b.kind, m.role FROM biz_businesses b JOIN biz_members m ON m.business_id = b.id
        WHERE b.household_id = ? AND m.user_id = ? ORDER BY b.created_at`,
    )
    .bind(ctx.householdId, ctx.userId)
    .all<Business>();
  return results;
}

export async function createBusiness(db: D1Database, ctx: RequestCtx, name: string) {
  const id = newId();
  const now = nowIso();
  await db.batch([
    db.prepare(`INSERT INTO biz_businesses (id, household_id, owner_user_id, name, kind, created_at) VALUES (?, ?, ?, ?, 'gift_shop', ?)`).bind(id, ctx.householdId, ctx.userId, name, now),
    db.prepare(`INSERT INTO biz_members (business_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)`).bind(id, ctx.userId, now),
  ]);
  await ensureBrands(db, id);
  await audit(db, { householdId: ctx.householdId, userId: ctx.userId, action: 'store.business_created', target: id, details: { name } });
  return { id };
}

/**
 * Exclui a loja e tudo dela (produtos, kits, clientes, vendas, recebimentos, estoque, boletos e acessos — por
 * cascata no banco). Só a dona(o), digitando o nome da loja para confirmar. Não dá para desfazer.
 */
export async function deleteBusiness(db: D1Database, biz: BizCtx, householdId: string, confirmName: string, files?: FilesEnv) {
  isBizOwner(biz);
  const row = await db.prepare(`SELECT name FROM biz_businesses WHERE id = ?`).bind(biz.businessId).first<{ name: string }>();
  if (!row) return fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
  if (confirmName.trim() !== row.name.trim()) fail(400, 'VALIDATION', 'Para confirmar, digite o nome da loja exatamente como aparece.');
  await db.prepare(`DELETE FROM biz_businesses WHERE id = ?`).bind(biz.businessId).run();
  if (files) await deleteBusinessFiles(files, biz.businessId);
  await audit(db, { householdId, userId: biz.userId, action: 'store.business_deleted', target: biz.businessId, details: { name: row.name } });
}

export async function listMembers(db: D1Database, biz: BizCtx) {
  const { results } = await db
    .prepare(
      `SELECT m.user_id AS userId, u.name, u.email, m.role FROM biz_members m JOIN "user" u ON u.id = m.user_id
        WHERE m.business_id = ? ORDER BY m.created_at`,
    )
    .bind(biz.businessId)
    .all<{ userId: string; name: string; email: string; role: BizRole }>();
  return results;
}

/** A dona adiciona alguém da família (como quem ajuda na loja). */
export async function setMember(db: D1Database, biz: BizCtx, householdId: string, userId: string, role: Exclude<BizRole, 'owner'>) {
  isBizOwner(biz);
  if (userId === biz.userId) fail(400, 'VALIDATION', 'Você já é a dona(o) da empresa.');
  if (!(await isMember(db, householdId, userId))) fail(400, 'VALIDATION', 'Essa pessoa não faz parte da família.');
  await db
    .prepare(
      `INSERT INTO biz_members (business_id, user_id, role, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(business_id, user_id) DO UPDATE SET role = excluded.role`,
    )
    .bind(biz.businessId, userId, role, nowIso())
    .run();
}

export async function removeMember(db: D1Database, biz: BizCtx, userId: string) {
  isBizOwner(biz);
  const res = await db.prepare(`DELETE FROM biz_members WHERE business_id = ? AND user_id = ? AND role <> 'owner'`).bind(biz.businessId, userId).run();
  if (!res.meta.changes) fail(404, 'NOT_FOUND', 'Membro não encontrado.');
}

// ---------- Produtos, kits e estoque ----------

interface ProductRow {
  id: string;
  kind: ProductKind;
  name: string;
  brand: string | null;
  brand_id: string | null;
  category: string | null;
  sku: string | null;
  cost_cents: number | null;
  price_cents: number | null;
  stock_qty: number | null;
  min_stock: number | null;
  active: number;
  notes: string | null;
  size: string | null;
  photo_key: string | null;
  needs_review: number;
  duration_days: number | null;
  sold30: number | null;
}

const toProduct = (r: ProductRow): Product => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  brand: r.brand,
  brandId: r.brand_id,
  category: r.category,
  sku: r.sku,
  costCents: r.cost_cents,
  priceCents: r.price_cents,
  stockQty: r.stock_qty,
  minStock: r.min_stock,
  active: Boolean(r.active),
  notes: r.notes,
  size: r.size,
  hasPhoto: Boolean(r.photo_key),
  needsReview: Boolean(r.needs_review),
  durationDays: r.duration_days,
  soldLast30: r.sold30 ?? 0,
});

export async function listProducts(db: D1Database, biz: BizCtx): Promise<Product[]> {
  const today = todayBR();
  const since = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const recent = new Date(Date.now() - 30 * 86400_000).toISOString();
  const [products, comps, aliases, promos, buys] = await db.batch([
    db
      .prepare(
        `SELECT p.*, (SELECT SUM(i.qty) FROM biz_sale_items i JOIN biz_sales s ON s.id = i.sale_id
                       WHERE i.product_id = p.id AND s.status <> 'canceled' AND s.date >= ?) AS sold30
           FROM biz_products p WHERE p.business_id = ? ORDER BY p.active DESC, p.kind, p.name`,
      )
      .bind(since, biz.businessId),
    db
      .prepare(
        `SELECT k.kit_id, k.component_id, k.qty, c.name, c.cost_cents, c.stock_qty
           FROM biz_kit_items k JOIN biz_products c ON c.id = k.component_id JOIN biz_products kit ON kit.id = k.kit_id
          WHERE kit.business_id = ? ORDER BY c.name`,
      )
      .bind(biz.businessId),
    db.prepare(`SELECT product_id, alias FROM biz_product_aliases WHERE business_id = ? ORDER BY created_at`).bind(biz.businessId),
    // Oferta da revista em vigor: do ciclo atual (ou de uma revista sem ciclo dos últimos 30 dias); a mais nova vence.
    db
      .prepare(
        `SELECT i.product_id, i.price_cents, i.regular_price_cents, i.discount_pct, i.promo_text, i.page, c.title
           FROM biz_catalog_items i JOIN biz_catalogs c ON c.id = i.catalog_id LEFT JOIN biz_cycles y ON y.id = c.cycle_id
          WHERE i.business_id = ? AND i.product_id IS NOT NULL AND i.is_promo = 1
            AND ((y.id IS NOT NULL AND y.start_date <= ? AND y.end_date >= ?) OR (y.id IS NULL AND c.created_at >= ?))
          ORDER BY c.created_at`,
      )
      .bind(biz.businessId, today, today, recent),
    // Compras por cliente e produto, para a duração aprendida (#18).
    db
      .prepare(
        `SELECT i.product_id, s.customer_id, s.date FROM biz_sale_items i JOIN biz_sales s ON s.id = i.sale_id
          WHERE s.business_id = ? AND s.status <> 'canceled' AND s.customer_id IS NOT NULL AND i.product_id IS NOT NULL`,
      )
      .bind(biz.businessId),
  ]);
  type CompRow = { kit_id: string; component_id: string; qty: number; name: string; cost_cents: number | null; stock_qty: number | null };
  const byKit = new Map<string, CompRow[]>();
  for (const c of comps!.results as CompRow[]) byKit.set(c.kit_id, [...(byKit.get(c.kit_id) ?? []), c]);
  const aliasBy = new Map<string, string[]>();
  for (const a of aliases!.results as { product_id: string; alias: string }[]) aliasBy.set(a.product_id, [...(aliasBy.get(a.product_id) ?? []), a.alias]);
  type PromoRow = { product_id: string; price_cents: number | null; regular_price_cents: number | null; discount_pct: number | null; promo_text: string | null; page: number | null; title: string };
  const promoBy = new Map<string, NonNullable<Product['promo']>>();
  for (const r of promos!.results as PromoRow[]) {
    promoBy.set(r.product_id, { priceCents: r.price_cents, regularPriceCents: r.regular_price_cents, discountPct: r.discount_pct, promoText: r.promo_text, catalogTitle: r.title, page: r.page });
  }
  const learned = learnedDurations(buys!.results as { product_id: string; customer_id: string; date: string }[]);
  return (products!.results as ProductRow[]).map((r) => {
    const p: Product = { ...toProduct(r), aliases: aliasBy.get(r.id) ?? [], promo: promoBy.get(r.id) ?? null, learnedDays: learned.get(r.id) ?? null };
    if (p.kind !== 'kit') return p;
    const components = (byKit.get(p.id) ?? []).map((c) => ({ componentId: c.component_id, name: c.name, qty: c.qty, costCents: c.cost_cents, stockQty: c.stock_qty }));
    return { ...p, components, costCents: components.length ? kitCost(components) : null, buildable: buildableKits(components) };
  });
}

/** Duração aprendida de cada produto: mediana das recompras de todas as clientes (#18). */
export function learnedDurations(rows: { product_id: string; customer_id: string; date: string }[]) {
  const dates = new Map<string, Map<string, string[]>>();
  for (const r of rows) {
    const byCustomer = dates.get(r.product_id) ?? new Map<string, string[]>();
    byCustomer.set(r.customer_id, [...(byCustomer.get(r.customer_id) ?? []), r.date]);
    dates.set(r.product_id, byCustomer);
  }
  const out = new Map<string, number>();
  for (const [pid, byCustomer] of dates) {
    const d = learnedDuration([...byCustomer.values()].flatMap((ds) => purchaseIntervals(ds)));
    if (d !== null) out.set(pid, d);
  }
  return out;
}

export interface ProductInput {
  kind: ProductKind;
  name: string;
  brand?: string | null;
  category?: string | null;
  sku?: string | null;
  costCents?: number | null;
  priceCents?: number | null;
  stockQty?: number | null;
  minStock?: number | null;
  active?: boolean;
  notes?: string | null;
  size?: string | null;
  durationDays?: number | null;
  needsReview?: boolean;
}

/** Código da marca é único dentro da marca (dois produtos Natura não podem ter o mesmo código). */
async function checkCode(db: D1Database, businessId: string, code: string | null | undefined, brandId: string | null, exceptId?: string) {
  const c = code?.trim();
  if (!c) return;
  const other = await db
    .prepare(`SELECT name FROM biz_products WHERE business_id = ? AND sku = ? AND COALESCE(brand_id, '') = ? AND id <> ? LIMIT 1`)
    .bind(businessId, c, brandId ?? '', exceptId ?? '')
    .first<{ name: string }>();
  if (other) fail(409, 'CONFLICT', `O código ${c} já é do produto “${other.name}”. Para juntar os dois, use “Juntar com…”.`);
}

export async function createProduct(db: D1Database, biz: BizCtx, p: ProductInput) {
  canWrite(biz);
  const brand = await resolveBrand(db, biz.businessId, p.brand);
  await checkCode(db, biz.businessId, p.sku, brand?.id ?? null);
  const id = newId();
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO biz_products (id, business_id, kind, name, brand, brand_id, category, sku, cost_cents, price_cents, stock_qty, min_stock, active, notes, size, duration_days, needs_review, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id, biz.businessId, p.kind, p.name, brand?.name ?? null, brand?.id ?? null, p.category ?? null, p.sku?.trim() || null,
      p.kind === 'kit' ? null : (p.costCents ?? null), p.priceCents ?? null,
      p.kind === 'kit' ? null : (p.stockQty ?? null), p.kind === 'kit' ? null : (p.minStock ?? null), p.notes ?? null,
      p.size?.trim() || null, p.durationDays ?? null, p.needsReview ? 1 : 0, now, now,
    )
    .run();
  if (p.kind !== 'kit' && p.stockQty) {
    await db.prepare(`INSERT INTO biz_stock_moves (id, business_id, product_id, qty_delta, reason, created_at) VALUES (?, ?, ?, ?, 'adjust', ?)`).bind(newId(), biz.businessId, id, p.stockQty, now).run();
  }
  return { id };
}

export async function ownProduct(db: D1Database, biz: BizCtx, id: string) {
  const row = await db
    .prepare(`SELECT kind, name, sku, brand_id, stock_qty, cost_cents FROM biz_products WHERE id = ? AND business_id = ?`)
    .bind(id, biz.businessId)
    .first<{ kind: ProductKind; name: string; sku: string | null; brand_id: string | null; stock_qty: number | null; cost_cents: number | null }>();
  if (!row) fail(404, 'NOT_FOUND', 'Produto não encontrado.');
  return row!;
}

/**
 * Edita o produto. Salvar pela tela confirma o cadastro: some o "a revisar" (a não ser que venha needsReview).
 */
export async function updateProduct(db: D1Database, biz: BizCtx, id: string, p: Partial<ProductInput>) {
  canWrite(biz);
  const cur = await ownProduct(db, biz, id);
  const cols: Record<string, string> = {
    name: 'name', category: 'category', costCents: 'cost_cents', priceCents: 'price_cents', minStock: 'min_stock', notes: 'notes', durationDays: 'duration_days',
  };
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  for (const [k, c] of Object.entries(cols)) {
    const v = p[k as keyof ProductInput];
    if (v === undefined || (cur.kind === 'kit' && (k === 'costCents' || k === 'minStock'))) continue;
    sets.push(`${c} = ?`);
    params.push(v as string | number | null);
  }
  let brandId = cur.brand_id;
  if (p.brand !== undefined) {
    const brand = await resolveBrand(db, biz.businessId, p.brand);
    brandId = brand?.id ?? null;
    sets.push('brand = ?', 'brand_id = ?');
    params.push(brand?.name ?? null, brandId);
  }
  if (p.sku !== undefined) {
    sets.push('sku = ?');
    params.push(p.sku?.trim() || null);
  }
  if (p.sku !== undefined || p.brand !== undefined) await checkCode(db, biz.businessId, p.sku === undefined ? cur.sku : p.sku, brandId, id);
  if (p.size !== undefined) {
    sets.push('size = ?');
    params.push(p.size?.trim() || null);
  }
  if (p.active !== undefined) {
    sets.push('active = ?');
    params.push(p.active ? 1 : 0);
  }
  if (!sets.length && p.needsReview === undefined) fail(400, 'VALIDATION', 'Nenhuma alteração.');
  sets.push('needs_review = ?');
  params.push(p.needsReview ? 1 : 0);
  await db.prepare(`UPDATE biz_products SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).bind(...params, nowIso(), id).run();
}

/** Componentes do kit (produtos ou insumos, nunca outro kit). */
export async function setKitComponents(db: D1Database, biz: BizCtx, kitId: string, components: { componentId: string; qty: number }[]) {
  canWrite(biz);
  const kit = await ownProduct(db, biz, kitId);
  if (kit.kind !== 'kit') fail(400, 'VALIDATION', 'Só kits têm componentes.');
  const ids = [...new Set(components.map((c) => c.componentId))];
  if (ids.length !== components.length) fail(400, 'VALIDATION', 'Componente repetido.');
  if (ids.includes(kitId)) fail(400, 'VALIDATION', 'Um kit não pode conter ele mesmo.');
  if (ids.length) {
    const { results } = await db
      .prepare(`SELECT id, kind FROM biz_products WHERE business_id = ? AND id IN (${ids.map(() => '?').join(',')})`)
      .bind(biz.businessId, ...ids)
      .all<{ id: string; kind: ProductKind }>();
    if (results.length !== ids.length) fail(400, 'VALIDATION', 'Componente não encontrado.');
    if (results.some((r) => r.kind === 'kit')) fail(400, 'VALIDATION', 'Um kit não pode conter outro kit.');
  }
  await db.batch([
    db.prepare(`DELETE FROM biz_kit_items WHERE kit_id = ?`).bind(kitId),
    ...components.map((c) => db.prepare(`INSERT INTO biz_kit_items (kit_id, component_id, qty) VALUES (?, ?, ?)`).bind(kitId, c.componentId, c.qty)),
    db.prepare(`UPDATE biz_products SET updated_at = ? WHERE id = ?`).bind(nowIso(), kitId),
  ]);
}

/**
 * Entrada de mercadoria ou ajuste de estoque. Na entrada com custo, o custo vira a média ponderada.
 * Produto sem controle de estoque passa a controlar a partir desta contagem.
 */
export async function moveStock(db: D1Database, biz: BizCtx, id: string, input: { delta: number; reason: 'purchase' | 'adjust'; unitCostCents?: number | null }) {
  canWrite(biz);
  const p = await ownProduct(db, biz, id);
  if (p.kind === 'kit') fail(400, 'VALIDATION', 'Kits não têm estoque próprio: o estoque é o dos componentes.');
  const oldQty = p.stock_qty ?? 0;
  const newQty = oldQty + input.delta;
  let cost = p.cost_cents;
  if (input.reason === 'purchase' && input.unitCostCents != null && input.delta > 0) {
    cost = oldQty > 0 && p.cost_cents !== null ? Math.round((p.cost_cents * oldQty + input.unitCostCents * input.delta) / newQty) : input.unitCostCents;
  }
  const now = nowIso();
  await db.batch([
    db.prepare(`UPDATE biz_products SET stock_qty = ?, cost_cents = ?, updated_at = ? WHERE id = ?`).bind(newQty, cost, now, id),
    db.prepare(`INSERT INTO biz_stock_moves (id, business_id, product_id, qty_delta, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)`).bind(newId(), biz.businessId, id, input.delta, input.reason, now),
  ]);
  return { stockQty: newQty, costCents: cost };
}

// ---------- Clientes ----------

/**
 * Clientes com o total comprado, o que devem e a última compra. Com período (mês ou ciclo) e marca:
 * quanto cada uma comprou ali (itens da marca, com o desconto da venda repartido) e quantas unidades.
 */
export async function listCustomers(db: D1Database, biz: BizCtx, f: { from?: string; to?: string; brand?: string } = {}): Promise<Customer[]> {
  const [base, orders, period] = await db.batch([
    db
      .prepare(
        `SELECT c.id, c.name, c.phone, c.birthday, c.notes,
                COALESCE(SUM(CASE WHEN s.status = 'open' THEN s.total_cents - COALESCE(p.paid, 0) END), 0) AS balanceCents,
                COALESCE(SUM(CASE WHEN s.status <> 'canceled' THEN s.total_cents END), 0) AS totalSpentCents,
                MAX(CASE WHEN s.status <> 'canceled' THEN s.date END) AS lastPurchase,
                COUNT(CASE WHEN s.status = 'open' THEN 1 END) AS openSales,
                COUNT(CASE WHEN s.status <> 'canceled' THEN 1 END) AS purchases
           FROM biz_customers c
           LEFT JOIN biz_sales s ON s.customer_id = c.id
           LEFT JOIN (SELECT sale_id, SUM(amount_cents) AS paid FROM biz_payments GROUP BY sale_id) p ON p.sale_id = s.id
          WHERE c.business_id = ? GROUP BY c.id ORDER BY c.name COLLATE NOCASE`,
      )
      .bind(biz.businessId),
    db
      .prepare(
        `SELECT customer_id, COUNT(*) AS n, COUNT(CASE WHEN status = 'arrived' THEN 1 END) AS arrived,
                COALESCE(SUM(CASE WHEN status IN ('pending', 'ordered', 'arrived') THEN qty * COALESCE(unit_price_cents, 0) END), 0) AS cents
           FROM biz_order_items WHERE business_id = ? AND customer_id IS NOT NULL AND status IN ('pending', 'ordered', 'arrived', 'unavailable') GROUP BY customer_id`,
      )
      .bind(biz.businessId),
    db
      .prepare(
        `SELECT s.customer_id, ROUND(SUM(i.total_cents * (CAST(s.total_cents AS REAL) / NULLIF(s.subtotal_cents, 0)))) AS cents, SUM(i.qty) AS qty
           FROM biz_sale_items i JOIN biz_sales s ON s.id = i.sale_id LEFT JOIN biz_products pr ON pr.id = i.product_id
          WHERE s.business_id = ? AND s.status <> 'canceled' AND s.customer_id IS NOT NULL AND s.date >= ? AND s.date <= ?
            AND (? = '' OR pr.brand = ?)
          GROUP BY s.customer_id`,
      )
      .bind(biz.businessId, f.from ?? '0000-00-00', f.to ?? '9999-12-31', f.brand ?? '', f.brand ?? ''),
  ]);
  const openBy = new Map((orders!.results as { customer_id: string; n: number; arrived: number; cents: number }[]).map((r) => [r.customer_id, r]));
  const periodBy = new Map((period!.results as { customer_id: string; cents: number | null; qty: number }[]).map((r) => [r.customer_id, r]));
  const withPeriod = Boolean(f.from || f.to || f.brand);
  return (base!.results as Customer[]).map((c) => ({
    ...c,
    openOrders: openBy.get(c.id)?.n ?? 0,
    arrivedOrders: openBy.get(c.id)?.arrived ?? 0,
    openOrderCents: openBy.get(c.id)?.cents ?? 0,
    ...(withPeriod ? { periodSpentCents: periodBy.get(c.id)?.cents ?? 0, periodItems: periodBy.get(c.id)?.qty ?? 0 } : {}),
  }));
}

/**
 * Junta clientes duplicadas: vendas, fiado (vai junto com a venda) e encomendas passam para `intoId`;
 * telefone, aniversário e observações vazios no destino são completados. A duplicada some.
 */
export async function mergeCustomers(db: D1Database, biz: BizCtx, fromId: string, intoId: string) {
  canWrite(biz);
  if (fromId === intoId) fail(400, 'VALIDATION', 'Escolha outra cliente para juntar.');
  const { results } = await db
    .prepare(`SELECT id, phone, birthday, notes FROM biz_customers WHERE business_id = ? AND id IN (?, ?)`)
    .bind(biz.businessId, fromId, intoId)
    .all<{ id: string; phone: string | null; birthday: string | null; notes: string | null }>();
  const from = results.find((r) => r.id === fromId);
  const into = results.find((r) => r.id === intoId);
  if (!from || !into) return fail(404, 'NOT_FOUND', 'Cliente não encontrado.');
  const now = nowIso();
  const notes = [into.notes, from.notes].filter(Boolean).join(' · ') || null;
  await db.batch([
    db.prepare(`UPDATE biz_sales SET customer_id = ?, updated_at = ? WHERE customer_id = ? AND business_id = ?`).bind(intoId, now, fromId, biz.businessId),
    db.prepare(`UPDATE biz_order_items SET customer_id = ?, updated_at = ? WHERE customer_id = ? AND business_id = ?`).bind(intoId, now, fromId, biz.businessId),
    db.prepare(`UPDATE biz_wa_messages SET customer_id = ?, updated_at = ? WHERE customer_id = ? AND business_id = ?`).bind(intoId, now, fromId, biz.businessId),
    db
      .prepare(`UPDATE biz_customers SET phone = COALESCE(phone, ?), birthday = COALESCE(birthday, ?), notes = ?, updated_at = ? WHERE id = ?`)
      .bind(from.phone, from.birthday, notes, now, intoId),
    db.prepare(`DELETE FROM biz_customers WHERE id = ?`).bind(fromId),
  ]);
}

export interface CustomerInput {
  name: string;
  phone?: string | null;
  birthday?: string | null;
  notes?: string | null;
}

export async function createCustomer(db: D1Database, biz: BizCtx, c: CustomerInput) {
  canWrite(biz);
  const id = newId();
  const now = nowIso();
  await db
    .prepare(`INSERT INTO biz_customers (id, business_id, name, phone, birthday, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, biz.businessId, c.name, c.phone ?? null, c.birthday ?? null, c.notes ?? null, now, now)
    .run();
  return { id };
}

export async function updateCustomer(db: D1Database, biz: BizCtx, id: string, c: Partial<CustomerInput>) {
  canWrite(biz);
  const sets: string[] = [];
  const params: (string | null)[] = [];
  for (const k of ['name', 'phone', 'birthday', 'notes'] as const) {
    if (c[k] !== undefined) {
      sets.push(`${k} = ?`);
      params.push(c[k] ?? null);
    }
  }
  if (!sets.length) fail(400, 'VALIDATION', 'Nenhuma alteração.');
  const res = await db.prepare(`UPDATE biz_customers SET ${sets.join(', ')}, updated_at = ? WHERE id = ? AND business_id = ?`).bind(...params, nowIso(), id, biz.businessId).run();
  if (!res.meta.changes) fail(404, 'NOT_FOUND', 'Cliente não encontrado.');
}

// ---------- Vendas ----------

export interface SaleInput {
  date: string;
  customerId?: string | null;
  items: SaleItemInput[];
  discountCents?: number;
  paymentMethod: PaymentMethod;
  /** Fiado de uma data só (vendas antigas e quem não manda parcelas). */
  dueDate?: string | null;
  /** Fiado parcelado: data e valor de cada parcela, em ordem; a soma é o total da venda. */
  installments?: { dueDate: string; amountCents: number }[] | null;
  notes?: string | null;
}

const brl = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

type InstallmentRow = { number: number; dueDate: string; amountCents: number };

/** Parcelas do fiado conferidas (soma = total, datas em ordem), ou null quando a venda não é parcelada. */
function planInstallments(input: SaleInput, total: number): InstallmentRow[] | null {
  const list = input.installments;
  if (input.paymentMethod !== 'fiado' || !list?.length || total <= 0) return null;
  if (list.length > MAX_INSTALLMENTS) fail(400, 'VALIDATION', `O fiado pode ser dividido em até ${MAX_INSTALLMENTS} vezes.`);
  const sum = list.reduce((a, i) => a + i.amountCents, 0);
  if (sum !== total) fail(400, 'VALIDATION', `As parcelas somam R$ ${brl(sum)}, mas a venda é de R$ ${brl(total)}.`);
  for (let k = 1; k < list.length; k++) {
    if (list[k]!.dueDate < list[k - 1]!.dueDate) fail(400, 'VALIDATION', `A ${k + 1}ª parcela está antes da ${k}ª. Coloque as datas em ordem.`);
  }
  return list.map((i, k) => ({ number: k + 1, dueDate: i.dueDate, amountCents: i.amountCents }));
}

const insertInstallments = (db: D1Database, saleId: string, rows: InstallmentRow[]) =>
  rows.map((r) => db.prepare(`INSERT INTO biz_sale_installments (sale_id, number, due_date, amount_cents) VALUES (?, ?, ?, ?)`).bind(saleId, r.number, r.dueDate, r.amountCents));

/** A data que vale para cobrança: a da próxima parcela em aberto (ou a última, se tudo foi pago). */
const dueOf = (rows: InstallmentRow[], paidCents: number) => nextInstallmentDue(allocateInstallments(rows, paidCents)) ?? rows[rows.length - 1]!.dueDate;

async function checkSaleInput(db: D1Database, biz: BizCtx, input: SaleInput) {
  if (!input.items.length) fail(400, 'VALIDATION', 'Adicione pelo menos um item.');
  if (input.paymentMethod === 'fiado' && !input.customerId) fail(400, 'VALIDATION', 'Venda fiado precisa de cliente.');
  if (input.customerId) {
    const ok = await db.prepare(`SELECT 1 FROM biz_customers WHERE id = ? AND business_id = ?`).bind(input.customerId, biz.businessId).first();
    if (!ok) fail(400, 'VALIDATION', 'Cliente não encontrado.');
  }
}

/**
 * Itens da venda com o custo do momento e quanto cada produto baixa do estoque (kit baixa os componentes).
 * `keep`: na edição, os itens que já estavam na venda mantêm o custo do dia em que foram vendidos.
 * Produto sem estoque registrado (#31): `stockIn` dá entrada antes de vender (custo médio, como em Produtos → Entrada);
 * `capStock` vende sem deixar o estoque negativo; `unitCostCents` é o custo dito na hora.
 */
async function priceItems(db: D1Database, biz: BizCtx, input: SaleItemInput[], keep = new Map<string, { productId: string | null; unitCost: number | null }>()) {
  const productIds = [...new Set(input.map((i) => i.productId).filter((x): x is string => Boolean(x)))];
  const products = new Map<string, { kind: ProductKind; name: string; cost_cents: number | null; stock_qty: number | null }>();
  const kitComponents = new Map<string, { component_id: string; qty: number; cost_cents: number | null; stock_qty: number | null }[]>();
  if (productIds.length) {
    const marks = productIds.map(() => '?').join(',');
    const [prods, comps] = await db.batch([
      db.prepare(`SELECT id, kind, name, cost_cents, stock_qty FROM biz_products WHERE business_id = ? AND id IN (${marks})`).bind(biz.businessId, ...productIds),
      db
        .prepare(`SELECT k.kit_id, k.component_id, k.qty, c.cost_cents, c.stock_qty FROM biz_kit_items k JOIN biz_products c ON c.id = k.component_id WHERE k.kit_id IN (${marks})`)
        .bind(...productIds),
    ]);
    for (const p of prods!.results as { id: string; kind: ProductKind; name: string; cost_cents: number | null; stock_qty: number | null }[]) products.set(p.id, p);
    for (const c of comps!.results as { kit_id: string; component_id: string; qty: number; cost_cents: number | null; stock_qty: number | null }[]) {
      kitComponents.set(c.kit_id, [...(kitComponents.get(c.kit_id) ?? []), c]);
    }
    if (products.size !== productIds.length) fail(400, 'VALIDATION', 'Produto não encontrado.');
  }

  const stockDelta = new Map<string, number>();
  /** Entradas de mercadoria feitas na própria venda: quanto entra e o custo médio que fica. */
  const purchases = new Map<string, { qty: number; cost: number | null }>();
  /** Produto sem custo que ganhou o custo dito na venda. */
  const fillCost = new Map<string, number>();
  // Estoque e custo de cada produto conforme os itens da venda vão sendo vistos (o mesmo produto pode vir 2 vezes).
  const live = new Map([...products].map(([id, p]) => [id, { qty: p.stock_qty, cost: p.cost_cents }]));
  let subtotal = 0;
  const items = input.map((i) => {
    const p = i.productId ? products.get(i.productId)! : null;
    if (!p && !i.description?.trim()) fail(400, 'VALIDATION', 'Item sem produto precisa de descrição.');
    if ((i.stockIn || i.capStock) && p?.kind !== 'product') fail(400, 'VALIDATION', 'Só produto tem estoque próprio (o kit usa o estoque dos componentes).');
    let unitCost: number | null = p?.cost_cents ?? null;
    if (p?.kind === 'kit') {
      const comps = kitComponents.get(i.productId!) ?? [];
      unitCost = comps.length ? kitCost(comps.map((c) => ({ qty: c.qty, costCents: c.cost_cents }))) : null;
      for (const c of comps) if (c.stock_qty !== null) stockDelta.set(c.component_id, (stockDelta.get(c.component_id) ?? 0) - c.qty * i.qty);
    } else if (p) {
      const st = live.get(i.productId!)!;
      const typed = i.unitCostCents ?? null;
      if (i.stockIn) {
        // Entrada: o custo vira a média ponderada (o estoque negativo de antes não entra na média).
        const before = Math.max(st.qty ?? 0, 0);
        const inCost = typed ?? st.cost;
        if (inCost !== null) st.cost = before > 0 && st.cost !== null ? Math.round((st.cost * before + inCost * i.stockIn) / (before + i.stockIn)) : inCost;
        st.qty = (st.qty ?? 0) + i.stockIn;
        const pu = purchases.get(i.productId!) ?? { qty: 0, cost: null };
        purchases.set(i.productId!, { qty: pu.qty + i.stockIn, cost: st.cost });
      } else if (typed !== null && st.cost === null) {
        st.cost = typed;
        fillCost.set(i.productId!, typed);
      }
      unitCost = typed ?? st.cost;
      if (st.qty !== null) {
        const out = i.capStock ? Math.min(i.qty, Math.max(st.qty, 0)) : i.qty;
        st.qty -= out;
        if (out) stockDelta.set(i.productId!, (stockDelta.get(i.productId!) ?? 0) - out);
      }
    }
    const kept = i.id ? keep.get(i.id) : undefined;
    if (kept && kept.productId === (i.productId ?? null)) unitCost = kept.unitCost;
    const total = i.qty * i.unitPriceCents;
    subtotal += total;
    return { id: newId(), productId: i.productId ?? null, description: p?.name ?? i.description!.trim(), qty: i.qty, unitPrice: i.unitPriceCents, unitCost, total };
  });
  return { items, stockDelta, subtotal, purchases, fillCost };
}

const insertItem = (db: D1Database, saleId: string, it: Awaited<ReturnType<typeof priceItems>>['items'][number]) =>
  db
    .prepare(`INSERT INTO biz_sale_items (id, sale_id, product_id, description, qty, unit_price_cents, unit_cost_cents, total_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(it.id, saleId, it.productId, it.description, it.qty, it.unitPrice, it.unitCost, it.total);

/**
 * Registra a venda numa única transação (D1 batch): itens com custo do momento, baixa de estoque
 * (kit baixa os componentes), e o pagamento — exceto no fiado, que fica em aberto até a data combinada.
 */
export async function createSale(db: D1Database, biz: BizCtx, input: SaleInput) {
  canWrite(biz);
  await checkSaleInput(db, biz, input);
  const { items, stockDelta, subtotal, purchases, fillCost } = await priceItems(db, biz, input.items);
  const saleId = newId();
  const now = nowIso();
  const stmts: D1PreparedStatement[] = [];
  const discount = input.discountCents ?? 0;
  if (discount > subtotal) fail(400, 'VALIDATION', 'Desconto maior que o total.');
  const total = subtotal - discount;
  const isFiado = input.paymentMethod === 'fiado';
  const plan = planInstallments(input, total);
  const due = plan ? plan[0]!.dueDate : isFiado ? (input.dueDate ?? null) : null;

  stmts.push(
    db
      .prepare(
        `INSERT INTO biz_sales (id, business_id, customer_id, date, subtotal_cents, discount_cents, total_cents, payment_method, status, due_date, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(saleId, biz.businessId, input.customerId ?? null, input.date, subtotal, discount, total, input.paymentMethod, isFiado && total > 0 ? 'open' : 'paid', due, input.notes ?? null, biz.userId, now, now),
  );
  if (plan) stmts.push(...insertInstallments(db, saleId, plan));
  for (const it of items) stmts.push(insertItem(db, saleId, it));
  // Entrada de mercadoria feita na venda: antes da baixa (o produto passa a controlar estoque, se não controlava).
  for (const [pid, pu] of purchases) {
    stmts.push(db.prepare(`UPDATE biz_products SET stock_qty = COALESCE(stock_qty, 0) + ?, cost_cents = ?, updated_at = ? WHERE id = ?`).bind(pu.qty, pu.cost, now, pid));
    stmts.push(db.prepare(`INSERT INTO biz_stock_moves (id, business_id, product_id, qty_delta, reason, ref_id, created_at) VALUES (?, ?, ?, ?, 'purchase', ?, ?)`).bind(newId(), biz.businessId, pid, pu.qty, saleId, now));
  }
  for (const [pid, cost] of fillCost) {
    stmts.push(db.prepare(`UPDATE biz_products SET cost_cents = ?, updated_at = ? WHERE id = ? AND cost_cents IS NULL`).bind(cost, now, pid));
  }
  for (const [pid, delta] of stockDelta) {
    stmts.push(db.prepare(`UPDATE biz_products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ? AND stock_qty IS NOT NULL`).bind(delta, now, pid));
    stmts.push(db.prepare(`INSERT INTO biz_stock_moves (id, business_id, product_id, qty_delta, reason, ref_id, created_at) VALUES (?, ?, ?, ?, 'sale', ?, ?)`).bind(newId(), biz.businessId, pid, delta, saleId, now));
  }
  if (!isFiado && total > 0) {
    stmts.push(db.prepare(`INSERT INTO biz_payments (id, sale_id, date, amount_cents, method, created_at) VALUES (?, ?, ?, ?, ?, ?)`).bind(newId(), saleId, input.date, total, input.paymentMethod, now));
  }
  await db.batch(stmts);
  return { id: saleId, totalCents: total };
}

/**
 * Corrige uma venda lançada errado (produto, quantidade, preço, desconto, forma de pagamento, cliente, data, observação)
 * sem cancelar e lançar de novo. Numa transação: troca os itens, acerta o estoque pela diferença e refaz o pagamento.
 * - Venda paga na hora: o pagamento é refeito com o total e a forma novos.
 * - Venda fiado: os recebimentos já lançados ficam; se virar paga na hora, entra o que faltava.
 */
export async function updateSale(db: D1Database, biz: BizCtx, saleId: string, input: SaleInput) {
  canWrite(biz);
  const s = await ownSale(db, biz, saleId);
  if (s.status === 'canceled') fail(409, 'CONFLICT', 'Venda cancelada não dá para editar.');
  await checkSaleInput(db, biz, input);
  const [oldItems, oldMoves] = await db.batch([
    db.prepare(`SELECT id, product_id, unit_cost_cents FROM biz_sale_items WHERE sale_id = ?`).bind(saleId),
    db.prepare(`SELECT product_id, SUM(qty_delta) AS qty FROM biz_stock_moves WHERE ref_id = ? AND reason = 'sale' AND business_id = ? GROUP BY product_id`).bind(saleId, biz.businessId),
  ]);
  const keep = new Map(
    (oldItems!.results as { id: string; product_id: string | null; unit_cost_cents: number | null }[]).map((i) => [i.id, { productId: i.product_id, unitCost: i.unit_cost_cents }]),
  );
  // Na edição o estoque acerta pela diferença; entrada de mercadoria fica para Produtos → Entrada.
  const plain = input.items.map(({ stockIn: _in, capStock: _cap, unitCostCents: _cost, ...i }) => i);
  const { items, stockDelta, subtotal } = await priceItems(db, biz, plain, keep);
  const discount = input.discountCents ?? 0;
  if (discount > subtotal) fail(400, 'VALIDATION', 'Desconto maior que o total.');
  const total = subtotal - discount;
  const wasFiado = s.payment_method === 'fiado';
  const isFiado = input.paymentMethod === 'fiado';
  // Recebimentos do fiado ficam; o pagamento automático da venda paga na hora é refeito.
  const kept = wasFiado ? s.paid_cents : 0;
  if (kept > total) fail(400, 'VALIDATION', `Essa venda já recebeu R$ ${brl(kept)}; o total não pode ficar menor que isso.`);
  const missing = total - kept;
  const now = nowIso();
  // Parcelas: as que já foram pagas continuam pagas (os recebimentos quitam em ordem).
  const plan = planInstallments(input, total);
  const due = plan ? dueOf(plan, kept) : isFiado ? (input.dueDate ?? null) : null;

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE biz_sales SET customer_id = ?, date = ?, subtotal_cents = ?, discount_cents = ?, total_cents = ?, payment_method = ?, status = ?, due_date = ?, notes = ?, edited_at = ?, updated_at = ?
          WHERE id = ? AND business_id = ?`,
      )
      .bind(input.customerId ?? null, input.date, subtotal, discount, total, input.paymentMethod, isFiado && missing > 0 ? 'open' : 'paid', due, input.notes ?? null, now, now, saleId, biz.businessId),
    db.prepare(`DELETE FROM biz_sale_installments WHERE sale_id = ?`).bind(saleId),
    ...(plan ? insertInstallments(db, saleId, plan) : []),
    db.prepare(`DELETE FROM biz_sale_items WHERE sale_id = ?`).bind(saleId),
    ...items.map((it) => insertItem(db, saleId, it)),
  ];
  // Estoque: só a diferença entre o que a venda já baixou e o que deve baixar agora.
  const before = new Map((oldMoves!.results as { product_id: string; qty: number }[]).map((m) => [m.product_id, m.qty]));
  for (const pid of new Set([...before.keys(), ...stockDelta.keys()])) {
    const diff = (stockDelta.get(pid) ?? 0) - (before.get(pid) ?? 0);
    if (!diff) continue;
    stmts.push(db.prepare(`UPDATE biz_products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ? AND stock_qty IS NOT NULL`).bind(diff, now, pid));
    stmts.push(db.prepare(`INSERT INTO biz_stock_moves (id, business_id, product_id, qty_delta, reason, ref_id, created_at) VALUES (?, ?, ?, ?, 'sale', ?, ?)`).bind(newId(), biz.businessId, pid, diff, saleId, now));
  }
  if (!wasFiado) stmts.push(db.prepare(`DELETE FROM biz_payments WHERE sale_id = ?`).bind(saleId));
  if (!isFiado && missing > 0) {
    stmts.push(db.prepare(`INSERT INTO biz_payments (id, sale_id, date, amount_cents, method, created_at) VALUES (?, ?, ?, ?, ?, ?)`).bind(newId(), saleId, input.date, missing, input.paymentMethod, now));
  }
  await db.batch(stmts);
  return { id: saleId, totalCents: total, balanceCents: isFiado ? missing : 0 };
}

const SALE_SELECT = `
SELECT s.*, c.name AS customer_name, c.phone AS customer_phone,
       COALESCE((SELECT SUM(amount_cents) FROM biz_payments p WHERE p.sale_id = s.id), 0) AS paid_cents
  FROM biz_sales s LEFT JOIN biz_customers c ON c.id = s.customer_id`;

interface SaleRow {
  id: string;
  date: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  subtotal_cents: number;
  discount_cents: number;
  total_cents: number;
  paid_cents: number;
  payment_method: PaymentMethod;
  status: Sale['status'];
  due_date: string | null;
  notes: string | null;
  edited_at: string | null;
}

export async function listSales(
  db: D1Database,
  biz: BizCtx,
  f: { month?: string; from?: string; to?: string; status?: Sale['status']; customerId?: string; limit?: number },
): Promise<Sale[]> {
  const where = ['s.business_id = ?'];
  const params: (string | number)[] = [biz.businessId];
  if (f.month) {
    where.push(`substr(s.date, 1, 7) = ?`);
    params.push(f.month);
  }
  // Período livre (ciclo de uma marca: do começo ao fim do ciclo).
  if (f.from) {
    where.push('s.date >= ?');
    params.push(f.from);
  }
  if (f.to) {
    where.push('s.date <= ?');
    params.push(f.to);
  }
  if (f.status) {
    where.push('s.status = ?');
    params.push(f.status);
  }
  if (f.customerId) {
    where.push('s.customer_id = ?');
    params.push(f.customerId);
  }
  const order = f.status === 'open' ? 'COALESCE(s.due_date, s.date) ASC' : 's.date DESC, s.created_at DESC';
  const [sales, items, payments, installments] = await db.batch([
    db.prepare(`${SALE_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`).bind(...params, f.limit ?? 500),
    db
      .prepare(`SELECT i.* FROM biz_sale_items i JOIN biz_sales s ON s.id = i.sale_id WHERE ${where.join(' AND ')}`)
      .bind(...params),
    db
      .prepare(`SELECT p.* FROM biz_payments p JOIN biz_sales s ON s.id = p.sale_id WHERE ${where.join(' AND ')} ORDER BY p.date`)
      .bind(...params),
    db
      .prepare(`SELECT n.* FROM biz_sale_installments n JOIN biz_sales s ON s.id = n.sale_id WHERE ${where.join(' AND ')} ORDER BY n.number`)
      .bind(...params),
  ]);
  const instBy = new Map<string, InstallmentRow[]>();
  for (const n of installments!.results as { sale_id: string; number: number; due_date: string; amount_cents: number }[]) {
    instBy.set(n.sale_id, [...(instBy.get(n.sale_id) ?? []), { number: n.number, dueDate: n.due_date, amountCents: n.amount_cents }]);
  }
  type ItemRow = { id: string; sale_id: string; product_id: string | null; description: string; qty: number; unit_price_cents: number; unit_cost_cents: number | null; total_cents: number };
  type PayRow = { id: string; sale_id: string; date: string; amount_cents: number; method: string };
  const itemsBy = new Map<string, ItemRow[]>();
  for (const i of items!.results as ItemRow[]) itemsBy.set(i.sale_id, [...(itemsBy.get(i.sale_id) ?? []), i]);
  const paysBy = new Map<string, PayRow[]>();
  for (const p of payments!.results as PayRow[]) paysBy.set(p.sale_id, [...(paysBy.get(p.sale_id) ?? []), p]);
  return (sales!.results as SaleRow[]).map((s) => ({
    id: s.id,
    date: s.date,
    customerId: s.customer_id,
    customerName: s.customer_name,
    customerPhone: s.customer_phone,
    subtotalCents: s.subtotal_cents,
    discountCents: s.discount_cents,
    totalCents: s.total_cents,
    paidCents: s.paid_cents,
    balanceCents: s.status === 'canceled' ? 0 : Math.max(0, s.total_cents - s.paid_cents),
    paymentMethod: s.payment_method,
    status: s.status,
    dueDate: s.due_date,
    notes: s.notes,
    editedAt: s.edited_at ?? null,
    items: (itemsBy.get(s.id) ?? []).map((i) => ({ id: i.id, productId: i.product_id, description: i.description, qty: i.qty, unitPriceCents: i.unit_price_cents, unitCostCents: i.unit_cost_cents, totalCents: i.total_cents })),
    payments: (paysBy.get(s.id) ?? []).map((p) => ({ id: p.id, date: p.date, amountCents: p.amount_cents, method: p.method })),
    installments: allocateInstallments(instBy.get(s.id) ?? [], s.paid_cents),
  }));
}

async function ownSale(db: D1Database, biz: BizCtx, id: string) {
  const s = await db.prepare(`${SALE_SELECT} WHERE s.id = ? AND s.business_id = ?`).bind(id, biz.businessId).first<SaleRow>();
  if (!s) fail(404, 'NOT_FOUND', 'Venda não encontrada.');
  return s!;
}

/** Recebimento (fiado pago aos poucos). Quita a venda quando o saldo zera. */
export async function addPayment(db: D1Database, biz: BizCtx, saleId: string, p: { amountCents: number; date: string; method: string }) {
  canWrite(biz);
  const s = await ownSale(db, biz, saleId);
  if (s.status === 'canceled') fail(409, 'CONFLICT', 'Venda cancelada.');
  const balance = s.total_cents - s.paid_cents;
  if (balance <= 0) fail(409, 'CONFLICT', 'Essa venda já está quitada.');
  if (p.amountCents > balance) fail(400, 'VALIDATION', `O valor é maior que o saldo devedor (${brl(balance)}).`);
  const now = nowIso();
  // Parcelado: a data de cobrança anda para a próxima parcela que ainda falta.
  const { results: rows } = await db
    .prepare(`SELECT number, due_date AS dueDate, amount_cents AS amountCents FROM biz_sale_installments WHERE sale_id = ? ORDER BY number`)
    .bind(saleId)
    .all<InstallmentRow>();
  const due = rows.length ? dueOf(rows, s.paid_cents + p.amountCents) : s.due_date;
  await db.batch([
    db.prepare(`INSERT INTO biz_payments (id, sale_id, date, amount_cents, method, created_at) VALUES (?, ?, ?, ?, ?, ?)`).bind(newId(), saleId, p.date, p.amountCents, p.method, now),
    db.prepare(`UPDATE biz_sales SET status = ?, due_date = ?, updated_at = ? WHERE id = ?`).bind(p.amountCents >= balance ? 'paid' : 'open', due, now, saleId),
  ]);
  return { balanceCents: balance - p.amountCents };
}

/** Cancela a venda e devolve ao estoque o que ela baixou. */
export async function cancelSale(db: D1Database, biz: BizCtx, saleId: string) {
  canWrite(biz);
  const s = await ownSale(db, biz, saleId);
  if (s.status === 'canceled') fail(409, 'CONFLICT', 'Venda já cancelada.');
  const { results: moves } = await db
    .prepare(`SELECT product_id, qty_delta FROM biz_stock_moves WHERE ref_id = ? AND reason = 'sale' AND business_id = ?`)
    .bind(saleId, biz.businessId)
    .all<{ product_id: string; qty_delta: number }>();
  const now = nowIso();
  await db.batch([
    db.prepare(`UPDATE biz_sales SET status = 'canceled', updated_at = ? WHERE id = ?`).bind(now, saleId),
    // Entrega de encomenda cancelada: os itens voltam a "chegou", para entregar de novo.
    db.prepare(`UPDATE biz_order_items SET status = 'arrived', sale_id = NULL, updated_at = ? WHERE sale_id = ? AND business_id = ?`).bind(now, saleId, biz.businessId),
    ...moves.flatMap((m) => [
      db.prepare(`UPDATE biz_products SET stock_qty = stock_qty - ?, updated_at = ? WHERE id = ? AND stock_qty IS NOT NULL`).bind(m.qty_delta, now, m.product_id),
      db.prepare(`INSERT INTO biz_stock_moves (id, business_id, product_id, qty_delta, reason, ref_id, created_at) VALUES (?, ?, ?, ?, 'cancel', ?, ?)`).bind(newId(), biz.businessId, m.product_id, -m.qty_delta, saleId, now),
    ]),
  ]);
}

// ---------- Contas a pagar (boletos) ----------

export interface PayableInput {
  supplier: string;
  description?: string | null;
  dueDate: string;
  amountCents: number;
  status?: 'open' | 'paid';
  paidCents?: number | null;
  paidDate?: string | null;
  shared?: boolean;
  notes?: string | null;
}

export async function listPayables(db: D1Database, biz: BizCtx, status?: 'open' | 'paid'): Promise<Payable[]> {
  const { results } = await db
    .prepare(
      `SELECT id, supplier, description, due_date AS dueDate, amount_cents AS amountCents, status, paid_cents AS paidCents,
              paid_date AS paidDate, shared, notes, brand_order_id AS brandOrderId
         FROM biz_payables WHERE business_id = ? ${status ? 'AND status = ?' : ''}
        ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, ${status === 'paid' ? 'due_date DESC' : 'due_date ASC'}`,
    )
    .bind(...(status ? [biz.businessId, status] : [biz.businessId]))
    .all<Omit<Payable, 'shared'> & { shared: number }>();
  return results.map((r) => ({ ...r, shared: Boolean(r.shared) }));
}

const insertPayable = (db: D1Database, biz: BizCtx, p: PayableInput, id: string, now: string) => {
  const paid = p.status === 'paid';
  return db
    .prepare(
      `INSERT INTO biz_payables (id, business_id, supplier, description, due_date, amount_cents, status, paid_cents, paid_date, shared, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, biz.businessId, p.supplier, p.description ?? null, p.dueDate, p.amountCents, paid ? 'paid' : 'open', paid ? (p.paidCents ?? p.amountCents) : null, paid ? (p.paidDate ?? todayBR()) : null, p.shared ? 1 : 0, p.notes ?? null, now, now);
};

export async function createPayable(db: D1Database, biz: BizCtx, p: PayableInput) {
  canWrite(biz);
  const id = newId();
  await insertPayable(db, biz, p, id, nowIso()).run();
  return { id };
}

/** Boleto parcelado (#42): grava todas as parcelas de uma vez (ou nenhuma, se algo der errado). */
export async function createPayables(db: D1Database, biz: BizCtx, list: PayableInput[]) {
  canWrite(biz);
  if (!list.length) fail(400, 'VALIDATION', 'Nenhum boleto para lançar.');
  const now = nowIso();
  const ids = list.map(() => newId());
  await db.batch(list.map((p, k) => insertPayable(db, biz, p, ids[k]!, now)));
  return { ids };
}

export async function updatePayable(db: D1Database, biz: BizCtx, id: string, p: Partial<PayableInput>) {
  canWrite(biz);
  const cur = await db.prepare(`SELECT amount_cents, status FROM biz_payables WHERE id = ? AND business_id = ?`).bind(id, biz.businessId).first<{ amount_cents: number; status: string }>();
  if (!cur) fail(404, 'NOT_FOUND', 'Conta não encontrada.');
  const next = { ...p };
  // Marcar como pago sem informar valor/data: considera o valor cheio, hoje.
  if (p.status === 'paid' && cur!.status !== 'paid') {
    next.paidCents ??= p.amountCents ?? cur!.amount_cents;
    next.paidDate ??= todayBR();
  }
  if (p.status === 'open') {
    next.paidCents = null;
    next.paidDate = null;
  }
  const cols: Record<string, string> = {
    supplier: 'supplier', description: 'description', dueDate: 'due_date', amountCents: 'amount_cents', status: 'status',
    paidCents: 'paid_cents', paidDate: 'paid_date', notes: 'notes',
  };
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  for (const [k, c] of Object.entries(cols)) {
    const v = next[k as keyof PayableInput];
    if (v !== undefined) {
      sets.push(`${c} = ?`);
      params.push(v as string | number | null);
    }
  }
  if (next.shared !== undefined) {
    sets.push('shared = ?');
    params.push(next.shared ? 1 : 0);
  }
  if (!sets.length) fail(400, 'VALIDATION', 'Nenhuma alteração.');
  await db.prepare(`UPDATE biz_payables SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).bind(...params, nowIso(), id).run();
}

export async function deletePayable(db: D1Database, biz: BizCtx, id: string) {
  canWrite(biz);
  const res = await db.prepare(`DELETE FROM biz_payables WHERE id = ? AND business_id = ?`).bind(id, biz.businessId).run();
  if (!res.meta.changes) fail(404, 'NOT_FOUND', 'Conta não encontrada.');
}

// ---------- Painel ----------

export async function dashboard(db: D1Database, biz: BizCtx, month: string): Promise<StoreDashboard> {
  const today = todayBR();
  const in30 = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  const b = biz.businessId;
  const [sales, items, methods, recv, pay, top, low, bdays] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS revenue, COALESCE(SUM(discount_cents), 0) AS discount FROM biz_sales WHERE business_id = ? AND status <> 'canceled' AND substr(date, 1, 7) = ?`).bind(b, month),
    db
      .prepare(
        `SELECT COALESCE(SUM(i.total_cents), 0) AS gross,
                COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.total_cents END), 0) AS gross_with_cost,
                COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.total_cents - i.unit_cost_cents * i.qty END), 0) AS margin
           FROM biz_sale_items i JOIN biz_sales s ON s.id = i.sale_id WHERE s.business_id = ? AND s.status <> 'canceled' AND substr(s.date, 1, 7) = ?`,
      )
      .bind(b, month),
    db.prepare(`SELECT payment_method AS method, SUM(total_cents) AS totalCents FROM biz_sales WHERE business_id = ? AND status <> 'canceled' AND substr(date, 1, 7) = ? GROUP BY payment_method ORDER BY totalCents DESC`).bind(b, month),
    db
      .prepare(
        `SELECT s.id, s.customer_id, COALESCE(s.due_date, ?) AS due, COALESCE((SELECT SUM(amount_cents) FROM biz_payments p WHERE p.sale_id = s.id), 0) AS paid,
                s.total_cents - COALESCE((SELECT SUM(amount_cents) FROM biz_payments p WHERE p.sale_id = s.id), 0) AS balance,
                (SELECT json_group_array(json_object('number', n.number, 'dueDate', n.due_date, 'amountCents', n.amount_cents))
                   FROM (SELECT * FROM biz_sale_installments WHERE sale_id = s.id ORDER BY number) n) AS plan
           FROM biz_sales s WHERE s.business_id = ? AND s.status = 'open'`,
      )
      .bind(today, b),
    db.prepare(`SELECT due_date AS due, amount_cents AS amount, shared FROM biz_payables WHERE business_id = ? AND status = 'open'`).bind(b),
    db
      .prepare(
        `SELECT i.description AS name, SUM(i.qty) AS qty, SUM(i.total_cents) AS revenueCents
           FROM biz_sale_items i JOIN biz_sales s ON s.id = i.sale_id WHERE s.business_id = ? AND s.status <> 'canceled' AND substr(s.date, 1, 7) = ?
          GROUP BY COALESCE(i.product_id, i.description) ORDER BY revenueCents DESC LIMIT 5`,
      )
      .bind(b, month),
    db
      .prepare(`SELECT id, name, stock_qty AS stockQty, min_stock AS minStock FROM biz_products WHERE business_id = ? AND active = 1 AND stock_qty IS NOT NULL AND min_stock IS NOT NULL AND stock_qty <= min_stock ORDER BY stock_qty - min_stock LIMIT 10`)
      .bind(b),
    db.prepare(`SELECT id, name, birthday, phone FROM biz_customers WHERE business_id = ? AND substr(birthday, 1, 2) = ? ORDER BY birthday`).bind(b, month.slice(5, 7)),
  ]);
  const s = sales!.results[0] as { n: number; revenue: number; discount: number };
  const it = items!.results[0] as { gross: number; gross_with_cost: number; margin: number };
  // Fiado parcelado entra no mês de cada parcela que ainda falta; o resto, na data combinada.
  const receivables = (recv!.results as { customer_id: string | null; due: string; paid: number; balance: number; plan: string | null }[]).flatMap((r) => {
    const plan = r.plan ? (JSON.parse(r.plan) as InstallmentRow[]) : [];
    if (!plan.length) return [{ customer_id: r.customer_id, due: r.due, balance: r.balance }];
    return allocateInstallments(plan, r.paid)
      .filter((i) => i.status !== 'paid')
      .map((i) => ({ customer_id: r.customer_id, due: i.dueDate, balance: i.amountCents - i.paidCents }));
  });
  const payables = pay!.results as { due: string; amount: number; shared: number }[];

  const current = today.slice(0, 7);
  const cashMonths = [0, 1, 2].map((k) => addMonthsYm(current, k));
  const bucket = (due: string) => (due.slice(0, 7) < current ? current : due.slice(0, 7)); // atrasado entra no mês atual
  const cashflow = cashMonths.map((m) => ({
    month: m,
    inCents: receivables.filter((r) => r.balance > 0 && bucket(r.due) === m).reduce((a, r) => a + r.balance, 0),
    outCents: payables.filter((p) => bucket(p.due) === m).reduce((a, p) => a + p.amount, 0),
  }));

  // Lucro: margem dos itens com custo conhecido, menos o desconto proporcional a eles.
  const discountShare = it.gross ? Math.round(s.discount * (it.gross_with_cost / it.gross)) : 0;
  return {
    month,
    sales: {
      count: s.n,
      revenueCents: s.revenue,
      profitCents: it.margin - discountShare,
      costCoveragePct: it.gross ? Math.round((it.gross_with_cost / it.gross) * 100) : 0,
      ticketCents: s.n ? Math.round(s.revenue / s.n) : 0,
    },
    byMethod: methods!.results as StoreDashboard['byMethod'],
    receivable: {
      totalCents: receivables.reduce((a, r) => a + Math.max(0, r.balance), 0),
      overdueCents: receivables.filter((r) => r.due < today).reduce((a, r) => a + Math.max(0, r.balance), 0),
      customers: new Set(receivables.filter((r) => r.balance > 0).map((r) => r.customer_id)).size,
    },
    payable: {
      openCents: payables.reduce((a, p) => a + p.amount, 0),
      next30Cents: payables.filter((p) => p.due >= today && p.due <= in30).reduce((a, p) => a + p.amount, 0),
      overdueCents: payables.filter((p) => p.due < today).reduce((a, p) => a + p.amount, 0),
      sharedOpenCents: payables.filter((p) => p.shared).reduce((a, p) => a + p.amount, 0),
    },
    cashflow,
    topProducts: top!.results as StoreDashboard['topProducts'],
    lowStock: low!.results as StoreDashboard['lowStock'],
    birthdays: bdays!.results as StoreDashboard['birthdays'],
  };
}

// ---------- Importação da planilha ----------

/**
 * Importa a planilha atual da loja. Só roda numa loja ainda vazia (sem vendas e sem contas),
 * para não duplicar dados. Grava tudo em poucas instruções (lotes via json_each).
 */
export async function importSpreadsheet(db: D1Database, biz: BizCtx, wb: RawWorkbook, householdId: string) {
  isBizOwner(biz);
  const has = await db
    .prepare(`SELECT (SELECT COUNT(*) FROM biz_sales WHERE business_id = ?) + (SELECT COUNT(*) FROM biz_payables WHERE business_id = ?) AS n`)
    .bind(biz.businessId, biz.businessId)
    .first<{ n: number }>();
  if (has?.n) fail(409, 'CONFLICT', 'A loja já tem vendas ou contas cadastradas. A importação só roda numa loja vazia.');

  const plan: ImportPlan = mapSpreadsheet(wb, todayBR());
  const now = nowIso();
  const customerIds = new Map(plan.customers.map((c) => [c.key, newId()]));
  const productIds = new Map(plan.products.map((p) => [p.key, newId()]));
  const sales = plan.sales.map((s) => ({ ...s, id: newId() }));
  const b = biz.businessId;

  const json = (v: unknown) => JSON.stringify(v);
  await db.batch([
    db
      .prepare(
        `INSERT INTO biz_customers (id, business_id, name, created_at, updated_at)
         SELECT json_extract(value, '$.id'), ?2, json_extract(value, '$.name'), ?3, ?3 FROM json_each(?1)`,
      )
      .bind(json(plan.customers.map((c) => ({ id: customerIds.get(c.key), name: c.name }))), b, now),
    db
      .prepare(
        `INSERT INTO biz_products (id, business_id, kind, name, brand, price_cents, notes, created_at, updated_at)
         SELECT json_extract(value, '$.id'), ?2, 'product', json_extract(value, '$.name'), json_extract(value, '$.brand'),
                json_extract(value, '$.price'), 'Importado da planilha: confira marca, custo e estoque', ?3, ?3 FROM json_each(?1)`,
      )
      .bind(json(plan.products.map((p) => ({ id: productIds.get(p.key), name: p.name, brand: p.brand, price: p.priceCents }))), b, now),
    db
      .prepare(
        `INSERT INTO biz_sales (id, business_id, customer_id, date, subtotal_cents, discount_cents, total_cents, payment_method, status, due_date, notes, created_by, created_at, updated_at)
         SELECT json_extract(value, '$.id'), ?2, json_extract(value, '$.customer'), json_extract(value, '$.date'), json_extract(value, '$.total'), 0,
                json_extract(value, '$.total'), json_extract(value, '$.method'), json_extract(value, '$.status'), json_extract(value, '$.due'),
                json_extract(value, '$.notes'), ?3, ?4, ?4 FROM json_each(?1)`,
      )
      .bind(
        json(
          sales.map((s) => ({
            id: s.id,
            customer: s.customerKey ? (customerIds.get(s.customerKey) ?? null) : null,
            date: s.date,
            total: s.totalCents,
            method: s.paymentMethod,
            status: s.payments.reduce((a, p) => a + p.amountCents, 0) >= s.totalCents ? 'paid' : 'open',
            due: s.dueDate,
            notes: s.notes,
          })),
        ),
        b,
        biz.userId,
        now,
      ),
    db
      .prepare(
        `INSERT INTO biz_sale_items (id, sale_id, product_id, description, qty, unit_price_cents, unit_cost_cents, total_cents)
         SELECT json_extract(value, '$.id'), json_extract(value, '$.sale'), json_extract(value, '$.product'), json_extract(value, '$.description'),
                json_extract(value, '$.qty'), json_extract(value, '$.unit'), NULL, json_extract(value, '$.total') FROM json_each(?1)`,
      )
      .bind(
        json(
          sales.flatMap((s) =>
            s.items.map((i) => ({
              id: newId(),
              sale: s.id,
              product: i.productKey ? (productIds.get(i.productKey) ?? null) : null,
              description: i.description,
              qty: i.qty,
              unit: i.unitPriceCents,
              total: i.qty * i.unitPriceCents,
            })),
          ),
        ),
      ),
    db
      .prepare(
        `INSERT INTO biz_payments (id, sale_id, date, amount_cents, method, created_at)
         SELECT json_extract(value, '$.id'), json_extract(value, '$.sale'), json_extract(value, '$.date'), json_extract(value, '$.amount'), 'outro', ?2 FROM json_each(?1)`,
      )
      .bind(json(sales.flatMap((s) => s.payments.map((p) => ({ id: newId(), sale: s.id, date: p.date, amount: p.amountCents })))), now),
    db
      .prepare(
        `INSERT INTO biz_payables (id, business_id, supplier, due_date, amount_cents, status, paid_cents, paid_date, shared, notes, created_at, updated_at)
         SELECT json_extract(value, '$.id'), ?2, json_extract(value, '$.supplier'), json_extract(value, '$.due'), json_extract(value, '$.amount'),
                json_extract(value, '$.status'), json_extract(value, '$.paid'), json_extract(value, '$.paidDate'), json_extract(value, '$.shared'),
                json_extract(value, '$.notes'), ?3, ?3 FROM json_each(?1)`,
      )
      .bind(
        json(
          plan.payables.map((p) => ({
            id: newId(),
            supplier: p.supplier,
            due: p.dueDate,
            amount: p.amountCents,
            status: p.status,
            paid: p.paidCents,
            paidDate: p.status === 'paid' ? p.dueDate : null,
            shared: p.shared ? 1 : 0,
            notes: p.notes,
          })),
        ),
        b,
        now,
      ),
  ]);
  await audit(db, { householdId, userId: biz.userId, action: 'store.imported', target: b, details: { customers: plan.customers.length, sales: sales.length, payables: plan.payables.length } });
  return { customers: plan.customers.length, products: plan.products.length, sales: sales.length, payables: plan.payables.length, warnings: plan.warnings };
}
