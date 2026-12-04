// Marcas cadastráveis (#3), ciclos/campanhas (#5) e configurações da loja.
// Uma loja só, todas as marcas juntas: a marca filtra e consolida, nunca separa.
import { fail, newId, nowIso } from '@familia/core';
import { type Brand, type Cycle, DEFAULT_SETTINGS, type StoreSettings, cycleAt, cycleLength, foldKey, learnedCycleDays, parseSettings, suggestNextCycle } from '../shared';
import { type BizCtx, canWrite, todayBR } from './access';

const DEFAULT_BRANDS: { name: string; color: string; cycleDays: number; keywords: string }[] = [
  { name: 'Natura', color: '#d9822b', cycleDays: 21, keywords: 'natura, luna, kaiak, ekos, humor, essencial, tododia, chronos, una, mamae e bebe, andiroba, faces, lumina, homem' },
  { name: 'Avon', color: '#c2185b', cycleDays: 21, keywords: 'avon, renew, far away, attraction, musk' },
  { name: 'Jequiti', color: '#1f6fb2', cycleDays: 21, keywords: 'jequiti' },
];

/** Loja nova (ou que ainda não tem marcas) ganha Natura, Avon e Jequiti. */
export async function ensureBrands(db: D1Database, businessId: string) {
  const has = await db.prepare(`SELECT 1 FROM biz_brands WHERE business_id = ? LIMIT 1`).bind(businessId).first();
  if (has) return;
  const now = nowIso();
  await db.batch(
    DEFAULT_BRANDS.map((b) =>
      db
        .prepare(`INSERT OR IGNORE INTO biz_brands (id, business_id, name, color, cycle_days, keywords, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(newId(), businessId, b.name, b.color, b.cycleDays, b.keywords, now, now),
    ),
  );
}

interface BrandRow {
  id: string;
  name: string;
  color: string | null;
  active: number;
  cycle_days: number | null;
  bill_days: number | null;
  margin_pct: number | null;
  min_order_cents: number | null;
  min_order_points: number | null;
  keywords: string | null;
  products: number;
}

const toBrand = (r: BrandRow): Brand => ({
  id: r.id,
  name: r.name,
  color: r.color,
  active: Boolean(r.active),
  cycleDays: r.cycle_days,
  billDays: r.bill_days,
  marginPct: r.margin_pct,
  minOrderCents: r.min_order_cents,
  minOrderPoints: r.min_order_points,
  keywords: r.keywords,
  products: r.products,
});

export async function listBrands(db: D1Database, biz: BizCtx): Promise<Brand[]> {
  await ensureBrands(db, biz.businessId);
  const { results } = await db
    .prepare(
      `SELECT b.*, (SELECT COUNT(*) FROM biz_products p WHERE p.brand_id = b.id) AS products
         FROM biz_brands b WHERE b.business_id = ? ORDER BY b.active DESC, b.name COLLATE NOCASE`,
    )
    .bind(biz.businessId)
    .all<BrandRow>();
  const learned = await brandCycleDays(db, biz.businessId);
  return results.map((r) => ({ ...toBrand(r), learnedCycleDays: learned.get(r.id) ?? null }));
}

/** Duração aprendida dos ciclos de cada marca (marca → dias), pelos ciclos cadastrados. */
export async function brandCycleDays(db: D1Database, businessId: string) {
  const { results } = await db
    .prepare(`SELECT brand_id, start_date, end_date FROM biz_cycles WHERE business_id = ? ORDER BY start_date DESC LIMIT 300`)
    .bind(businessId)
    .all<{ brand_id: string; start_date: string; end_date: string }>();
  return learnedCycleDays(results.map((r) => ({ brandId: r.brand_id, startDate: r.start_date, endDate: r.end_date })));
}

/** Marca cadastrada pelo nome (sem diferenciar acento e maiúsculas). Vazio → null; desconhecida → erro. */
export async function resolveBrand(db: D1Database, businessId: string, name: string | null | undefined): Promise<{ id: string; name: string } | null> {
  const key = foldKey(name);
  if (!key) return null;
  const { results } = await db.prepare(`SELECT id, name FROM biz_brands WHERE business_id = ?`).bind(businessId).all<{ id: string; name: string }>();
  const found = results.find((b) => foldKey(b.name) === key);
  if (!found) fail(400, 'VALIDATION', `A marca “${name}” não está cadastrada. Cadastre em Configurações → Marcas.`);
  return found!;
}

/** Como resolveBrand, mas devolve null em vez de erro (para textos vindos da IA ou de listas coladas). */
export async function findBrand(db: D1Database, businessId: string, name: string | null | undefined) {
  const key = foldKey(name);
  if (!key) return null;
  const { results } = await db.prepare(`SELECT id, name FROM biz_brands WHERE business_id = ?`).bind(businessId).all<{ id: string; name: string }>();
  return results.find((b) => foldKey(b.name) === key) ?? null;
}

export interface BrandInput {
  name: string;
  color?: string | null;
  active?: boolean;
  cycleDays?: number | null;
  billDays?: number | null;
  marginPct?: number | null;
  minOrderCents?: number | null;
  minOrderPoints?: number | null;
  keywords?: string | null;
}

async function checkName(db: D1Database, businessId: string, name: string, exceptId?: string) {
  const { results } = await db.prepare(`SELECT id, name FROM biz_brands WHERE business_id = ?`).bind(businessId).all<{ id: string; name: string }>();
  if (results.some((b) => b.id !== exceptId && foldKey(b.name) === foldKey(name))) fail(409, 'CONFLICT', `Já existe a marca “${name}”.`);
}

export async function createBrand(db: D1Database, biz: BizCtx, b: BrandInput) {
  canWrite(biz);
  await checkName(db, biz.businessId, b.name);
  const id = newId();
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO biz_brands (id, business_id, name, color, active, cycle_days, bill_days, margin_pct, min_order_cents, min_order_points, keywords, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, biz.businessId, b.name.trim(), b.color ?? null, b.active === false ? 0 : 1, b.cycleDays ?? null, b.billDays ?? null, b.marginPct ?? null, b.minOrderCents ?? null, b.minOrderPoints ?? null, b.keywords ?? null, now, now)
    .run();
  return { id };
}

/** Edita regras e nome. Renomear atualiza o nome guardado nos produtos, encomendas, pedidos e revistas. */
export async function updateBrand(db: D1Database, biz: BizCtx, id: string, b: Partial<BrandInput>) {
  canWrite(biz);
  const cur = await db.prepare(`SELECT name FROM biz_brands WHERE id = ? AND business_id = ?`).bind(id, biz.businessId).first<{ name: string }>();
  if (!cur) return fail(404, 'NOT_FOUND', 'Marca não encontrada.');
  const cols: Record<string, string> = {
    name: 'name', color: 'color', cycleDays: 'cycle_days', billDays: 'bill_days', marginPct: 'margin_pct', minOrderCents: 'min_order_cents', minOrderPoints: 'min_order_points', keywords: 'keywords',
  };
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  for (const [k, c] of Object.entries(cols)) {
    const v = b[k as keyof BrandInput];
    if (v === undefined) continue;
    sets.push(`${c} = ?`);
    params.push(typeof v === 'string' ? v.trim() : (v as number | null));
  }
  if (b.active !== undefined) {
    sets.push('active = ?');
    params.push(b.active ? 1 : 0);
  }
  if (!sets.length) fail(400, 'VALIDATION', 'Nenhuma alteração.');
  const renamed = b.name !== undefined && b.name.trim() !== cur.name;
  if (renamed) await checkName(db, biz.businessId, b.name!, id);
  const now = nowIso();
  const stmts = [db.prepare(`UPDATE biz_brands SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).bind(...params, now, id)];
  if (renamed) {
    const n = b.name!.trim();
    stmts.push(
      db.prepare(`UPDATE biz_products SET brand = ?, updated_at = ? WHERE brand_id = ?`).bind(n, now, id),
      db.prepare(`UPDATE biz_order_items SET brand = ? WHERE business_id = ? AND brand = ?`).bind(n, biz.businessId, cur.name),
      db.prepare(`UPDATE biz_brand_orders SET brand = ? WHERE business_id = ? AND brand = ?`).bind(n, biz.businessId, cur.name),
      db.prepare(`UPDATE biz_catalogs SET brand = ? WHERE brand_id = ?`).bind(n, id),
    );
  }
  await db.batch(stmts);
}

// ---------- Ciclos ----------

interface CycleRow {
  id: string;
  brand_id: string;
  brand: string;
  name: string;
  start_date: string;
  end_date: string;
  order_deadline: string | null;
  notes: string | null;
}

const toCycle = (r: CycleRow): Cycle => ({
  id: r.id,
  brandId: r.brand_id,
  brand: r.brand,
  name: r.name,
  startDate: r.start_date,
  endDate: r.end_date,
  orderDeadline: r.order_deadline,
  notes: r.notes,
});

export async function listCycles(db: D1Database, biz: BizCtx): Promise<Cycle[]> {
  const { results } = await db
    .prepare(
      `SELECT c.*, b.name AS brand FROM biz_cycles c JOIN biz_brands b ON b.id = c.brand_id
        WHERE c.business_id = ? ORDER BY c.start_date DESC, b.name LIMIT 500`,
    )
    .bind(biz.businessId)
    .all<CycleRow>();
  return results.map(toCycle);
}

export interface CycleInput {
  brandId: string;
  name: string;
  startDate: string;
  endDate: string;
  orderDeadline?: string | null;
  notes?: string | null;
}

async function ownBrand(db: D1Database, biz: BizCtx, brandId: string) {
  const b = await db.prepare(`SELECT id, name, cycle_days FROM biz_brands WHERE id = ? AND business_id = ?`).bind(brandId, biz.businessId).first<{ id: string; name: string; cycle_days: number | null }>();
  if (!b) fail(400, 'VALIDATION', 'Marca não encontrada.');
  return b!;
}

const checkDates = (c: { startDate: string; endDate: string; orderDeadline?: string | null }) => {
  if (c.endDate < c.startDate) fail(400, 'VALIDATION', 'O fim do ciclo vem antes do começo.');
  if (c.orderDeadline && (c.orderDeadline < c.startDate || c.orderDeadline > c.endDate)) fail(400, 'VALIDATION', 'A data limite do pedido precisa estar dentro do ciclo.');
};

export async function createCycle(db: D1Database, biz: BizCtx, c: CycleInput) {
  canWrite(biz);
  await ownBrand(db, biz, c.brandId);
  checkDates(c);
  const id = newId();
  const now = nowIso();
  await db
    .prepare(`INSERT INTO biz_cycles (id, business_id, brand_id, name, start_date, end_date, order_deadline, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, biz.businessId, c.brandId, c.name.trim(), c.startDate, c.endDate, c.orderDeadline ?? null, c.notes ?? null, now, now)
    .run();
  return { id };
}

export async function updateCycle(db: D1Database, biz: BizCtx, id: string, c: Partial<CycleInput>) {
  canWrite(biz);
  const cur = await db.prepare(`SELECT * FROM biz_cycles WHERE id = ? AND business_id = ?`).bind(id, biz.businessId).first<CycleRow>();
  if (!cur) return fail(404, 'NOT_FOUND', 'Ciclo não encontrado.');
  if (c.brandId) await ownBrand(db, biz, c.brandId);
  const next = {
    brandId: c.brandId ?? cur.brand_id,
    name: c.name?.trim() ?? cur.name,
    startDate: c.startDate ?? cur.start_date,
    endDate: c.endDate ?? cur.end_date,
    orderDeadline: c.orderDeadline === undefined ? cur.order_deadline : c.orderDeadline,
    notes: c.notes === undefined ? cur.notes : c.notes,
  };
  checkDates(next);
  await db
    .prepare(`UPDATE biz_cycles SET brand_id = ?, name = ?, start_date = ?, end_date = ?, order_deadline = ?, notes = ?, updated_at = ? WHERE id = ?`)
    .bind(next.brandId, next.name, next.startDate, next.endDate, next.orderDeadline, next.notes, nowIso(), id)
    .run();
}

export async function deleteCycle(db: D1Database, biz: BizCtx, id: string) {
  canWrite(biz);
  const res = await db.prepare(`DELETE FROM biz_cycles WHERE id = ? AND business_id = ?`).bind(id, biz.businessId).run();
  if (!res.meta.changes) fail(404, 'NOT_FOUND', 'Ciclo não encontrado.');
}

/** Sugestão do próximo ciclo da marca (depois do último cadastrado, com a duração da marca). */
export async function suggestCycle(db: D1Database, biz: BizCtx, brandId: string) {
  const b = await ownBrand(db, biz, brandId);
  const last = await db
    .prepare(`SELECT name, end_date FROM biz_cycles WHERE business_id = ? AND brand_id = ? ORDER BY end_date DESC LIMIT 1`)
    .bind(biz.businessId, brandId)
    .first<{ name: string; end_date: string }>();
  const learned = (await brandCycleDays(db, biz.businessId)).get(brandId);
  return suggestNextCycle(last ? { name: last.name, endDate: last.end_date } : null, cycleLength(learned, b.cycle_days), todayBR());
}

/** Nome do ciclo vigente de cada marca numa data: marca (nome) → nome do ciclo. */
export async function currentCycleNames(db: D1Database, businessId: string, date = todayBR()) {
  const { results } = await db
    .prepare(
      `SELECT c.brand_id AS brandId, b.name AS brand, c.name, c.start_date AS startDate, c.end_date AS endDate
         FROM biz_cycles c JOIN biz_brands b ON b.id = c.brand_id
        WHERE c.business_id = ? AND c.start_date <= ? AND c.end_date >= ?`,
    )
    .bind(businessId, date, date)
    .all<{ brandId: string; brand: string; name: string; startDate: string; endDate: string }>();
  const out = new Map<string, string>();
  for (const brandId of new Set(results.map((r) => r.brandId))) {
    const c = cycleAt(results, brandId, date);
    if (c) out.set(foldKey(c.brand), c.name);
  }
  return out;
}

// ---------- Configurações ----------

export async function getSettings(db: D1Database, businessId: string): Promise<StoreSettings> {
  const r = await db.prepare(`SELECT settings FROM biz_businesses WHERE id = ?`).bind(businessId).first<{ settings: string | null }>();
  return parseSettings(r?.settings);
}

export async function updateSettings(db: D1Database, biz: BizCtx, patch: Partial<StoreSettings>) {
  canWrite(biz);
  const cur = await getSettings(db, biz.businessId);
  const next: StoreSettings = {
    goneDays: patch.goneDays ?? cur.goneDays,
    leadDays: patch.leadDays ?? cur.leadDays,
    categoryDays: patch.categoryDays ?? cur.categoryDays ?? DEFAULT_SETTINGS.categoryDays,
  };
  await db.prepare(`UPDATE biz_businesses SET settings = ? WHERE id = ?`).bind(JSON.stringify(next), biz.businessId).run();
  return next;
}
