// Catálogo da loja (#4): apelidos dos produtos, busca por código/apelido/nome, juntar duplicados e foto.
import { fail, newId, nowIso } from '@familia/core';
import { type MatchCandidate, foldKey } from '../shared';
import { type BizCtx, canWrite } from './access';
import { type FilesEnv, deleteFiles, getFile, putFile } from './files';
import { resolveBrand } from './brands';
import { ownProduct } from './service';

/** Produtos (e apelidos) para casar textos lidos. Só produtos e kits ativos. */
export async function matchCandidates(db: D1Database, businessId: string): Promise<MatchCandidate[]> {
  const [products, aliases] = await db.batch([
    db.prepare(`SELECT id, name, brand, sku FROM biz_products WHERE business_id = ? AND active = 1 AND kind <> 'supply'`).bind(businessId),
    db.prepare(`SELECT product_id, alias FROM biz_product_aliases WHERE business_id = ?`).bind(businessId),
  ]);
  const by = new Map<string, string[]>();
  for (const a of aliases!.results as { product_id: string; alias: string }[]) by.set(a.product_id, [...(by.get(a.product_id) ?? []), a.alias]);
  return (products!.results as { id: string; name: string; brand: string | null; sku: string | null }[]).map((p) => ({ ...p, aliases: by.get(p.id) ?? [] }));
}

/** Instrução que grava um apelido (se for diferente do nome e ainda não existir). */
export function aliasStatement(db: D1Database, businessId: string, productId: string, productName: string, alias: string, source: 'manual' | 'receipt' | 'catalog') {
  const key = foldKey(alias);
  if (!key || key === foldKey(productName)) return null;
  return db
    .prepare(`INSERT OR IGNORE INTO biz_product_aliases (id, business_id, product_id, alias, alias_key, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(newId(), businessId, productId, alias.trim().slice(0, 200), key, source, nowIso());
}

/** Troca a lista de apelidos do produto pela informada (tela de produto). */
export async function setAliases(db: D1Database, biz: BizCtx, productId: string, aliases: string[]) {
  canWrite(biz);
  const p = await ownProduct(db, biz, productId);
  const keep = new Map<string, string>();
  for (const a of aliases) {
    const k = foldKey(a);
    if (k && k !== foldKey(p.name) && !keep.has(k)) keep.set(k, a.trim());
  }
  await db.batch([
    db.prepare(`DELETE FROM biz_product_aliases WHERE product_id = ? AND business_id = ?`).bind(productId, biz.businessId),
    ...[...keep.values()].map((a) => aliasStatement(db, biz.businessId, productId, p.name, a, 'manual')!),
  ]);
}

/**
 * Junta dois produtos duplicados: vendas, encomendas, estoque (somado, com custo médio), histórico do estoque,
 * kits, itens da revista e apelidos passam para `intoId`; o nome do duplicado vira apelido. O duplicado some.
 */
export async function mergeProducts(db: D1Database, biz: BizCtx, fromId: string, intoId: string) {
  canWrite(biz);
  if (fromId === intoId) fail(400, 'VALIDATION', 'Escolha outro produto para juntar.');
  const from = await ownProduct(db, biz, fromId);
  const into = await ownProduct(db, biz, intoId);
  if (from.kind === 'kit' || into.kind === 'kit') fail(400, 'VALIDATION', 'Kits não podem ser juntados. Ajuste os componentes do kit.');
  const tracked = from.stock_qty !== null || into.stock_qty !== null;
  const qa = Math.max(0, from.stock_qty ?? 0);
  const qb = Math.max(0, into.stock_qty ?? 0);
  const cost =
    into.cost_cents !== null && from.cost_cents !== null && qa + qb > 0
      ? Math.round((into.cost_cents * qb + from.cost_cents * qa) / (qa + qb))
      : (into.cost_cents ?? from.cost_cents);
  const now = nowIso();
  const b = biz.businessId;
  // Kit que tinha os dois: soma as quantidades no destino.
  const { results: kitBoth } = await db
    .prepare(`SELECT f.kit_id, f.qty FROM biz_kit_items f JOIN biz_kit_items t ON t.kit_id = f.kit_id AND t.component_id = ? WHERE f.component_id = ?`)
    .bind(intoId, fromId)
    .all<{ kit_id: string; qty: number }>();
  const alias = aliasStatement(db, b, intoId, into.name, from.name, 'manual');
  await db.batch([
    db.prepare(`UPDATE biz_sale_items SET product_id = ? WHERE product_id = ?`).bind(intoId, fromId),
    db.prepare(`UPDATE biz_order_items SET product_id = ? WHERE product_id = ? AND business_id = ?`).bind(intoId, fromId, b),
    db.prepare(`UPDATE biz_stock_moves SET product_id = ? WHERE product_id = ? AND business_id = ?`).bind(intoId, fromId, b),
    db.prepare(`UPDATE biz_catalog_items SET product_id = ? WHERE product_id = ? AND business_id = ?`).bind(intoId, fromId, b),
    ...kitBoth.map((k) => db.prepare(`UPDATE biz_kit_items SET qty = qty + ? WHERE kit_id = ? AND component_id = ?`).bind(k.qty, k.kit_id, intoId)),
    db.prepare(`DELETE FROM biz_kit_items WHERE component_id = ? AND kit_id IN (SELECT kit_id FROM biz_kit_items WHERE component_id = ?)`).bind(fromId, intoId),
    db.prepare(`UPDATE biz_kit_items SET component_id = ? WHERE component_id = ?`).bind(intoId, fromId),
    db.prepare(`UPDATE OR IGNORE biz_product_aliases SET product_id = ? WHERE product_id = ?`).bind(intoId, fromId),
    ...(alias ? [alias] : []),
    db
      .prepare(`UPDATE biz_products SET stock_qty = ?, cost_cents = ?, sku = COALESCE(sku, ?), updated_at = ? WHERE id = ?`)
      .bind(tracked ? (from.stock_qty ?? 0) + (into.stock_qty ?? 0) : null, cost, from.sku, now, intoId),
    db.prepare(`DELETE FROM biz_products WHERE id = ?`).bind(fromId),
  ]);
}

// ---------- Foto do produto ----------

const photoKey = (businessId: string, productId: string) => `biz/${businessId}/products/${productId}.jpg`;

export async function setPhoto(env: FilesEnv, db: D1Database, biz: BizCtx, productId: string, body: ArrayBuffer, contentType: string) {
  canWrite(biz);
  await ownProduct(db, biz, productId);
  if (!/^image\/(jpeg|png|webp)$/.test(contentType)) fail(400, 'VALIDATION', 'Envie uma foto (JPEG, PNG ou WebP).');
  if (!body.byteLength || body.byteLength > 2 * 1024 * 1024) fail(400, 'VALIDATION', 'A foto precisa ter até 2 MB.');
  const key = photoKey(biz.businessId, productId);
  await putFile(env, key, body, contentType);
  await db.prepare(`UPDATE biz_products SET photo_key = ?, updated_at = ? WHERE id = ?`).bind(key, nowIso(), productId).run();
}

export async function getPhoto(env: FilesEnv, db: D1Database, biz: BizCtx, productId: string) {
  const r = await db.prepare(`SELECT photo_key FROM biz_products WHERE id = ? AND business_id = ?`).bind(productId, biz.businessId).first<{ photo_key: string | null }>();
  return r?.photo_key ? getFile(env, r.photo_key) : null;
}

export async function removePhoto(env: FilesEnv, db: D1Database, biz: BizCtx, productId: string) {
  canWrite(biz);
  await ownProduct(db, biz, productId);
  await deleteFiles(env, [photoKey(biz.businessId, productId)]);
  await db.prepare(`UPDATE biz_products SET photo_key = NULL, updated_at = ? WHERE id = ?`).bind(nowIso(), productId).run();
}

// ---------- Cadastro pela nota / PDF da compra ----------

export interface ImportItem {
  /** Produto do cadastro escolhido na conferência; vazio = cadastrar novo. */
  productId?: string | null;
  name: string;
  code?: string | null;
  /** Como a nota escreveu (vira outro nome do produto). */
  readAs?: string | null;
  qty: number;
  unitCostCents?: number | null;
  priceCents?: number | null;
  category?: string | null;
  size?: string | null;
}

/**
 * Cadastra de uma vez os produtos lidos na nota ou no PDF da compra (já conferidos na tela).
 * Novo: entra com código, custo e preço; sem preço fica "a conferir". Já cadastrado: completa código, custo e preço que faltam
 * e guarda o nome da nota como outro nome. Com `addStock`, a quantidade entra no estoque como compra (custo médio).
 */
export async function importProducts(db: D1Database, biz: BizCtx, input: { brand?: string | null; addStock: boolean; items: ImportItem[] }) {
  canWrite(biz);
  if (!input.items.length) fail(400, 'VALIDATION', 'Nenhum item para cadastrar.');
  const brand = await resolveBrand(db, biz.businessId, input.brand);
  const { results } = await db
    .prepare(`SELECT id, kind, name, sku, brand_id, stock_qty, cost_cents, price_cents FROM biz_products WHERE business_id = ?`)
    .bind(biz.businessId)
    .all<{ id: string; kind: string; name: string; sku: string | null; brand_id: string | null; stock_qty: number | null; cost_cents: number | null; price_cents: number | null }>();
  const byId = new Map(results.map((p) => [p.id, { ...p }]));
  const codeKey = (code: string, brandId: string | null) => `${brandId ?? ''}|${code}`;
  const byCode = new Map(results.filter((p) => p.sku).map((p) => [codeKey(p.sku!, p.brand_id), p.id]));
  const now = nowIso();
  const b = biz.businessId;
  const stmts: D1PreparedStatement[] = [];
  const touched = new Set<string>();
  let created = 0;
  let units = 0;
  for (const it of input.items) {
    const code = it.code?.replace(/\D/g, '') || null;
    let pid = it.productId ?? null;
    if (pid && !byId.has(pid)) fail(404, 'NOT_FOUND', `Produto não encontrado: ${it.name}.`);
    // Código que já existe na marca é o mesmo produto, mesmo que a tela não tenha achado.
    if (!pid && code) pid = byCode.get(codeKey(code, brand?.id ?? null)) ?? null;
    const qty = input.addStock ? Math.max(0, it.qty) : 0;
    if (!pid) {
      pid = newId();
      created++;
      stmts.push(
        db
          .prepare(
            `INSERT INTO biz_products (id, business_id, kind, name, brand, brand_id, category, sku, cost_cents, price_cents, stock_qty, active, size, needs_review, notes, created_at, updated_at)
             VALUES (?, ?, 'product', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'Cadastrado pela nota da compra', ?, ?)`,
          )
          .bind(pid, b, it.name.trim(), brand?.name ?? null, brand?.id ?? null, it.category ?? null, code, it.unitCostCents ?? null, it.priceCents ?? null, qty || null, it.size?.trim() || null, it.priceCents == null ? 1 : 0, now, now),
      );
      byId.set(pid, { id: pid, kind: 'product', name: it.name.trim(), sku: code, brand_id: brand?.id ?? null, stock_qty: qty || null, cost_cents: it.unitCostCents ?? null, price_cents: it.priceCents ?? null });
      if (code) byCode.set(codeKey(code, brand?.id ?? null), pid);
      // Nome corrigido na conferência: o da nota vira outro nome, para a próxima leitura achar.
      const alias = it.readAs ? aliasStatement(db, b, pid, it.name, it.readAs, 'receipt') : null;
      if (alias) stmts.push(alias);
    } else {
      const p = byId.get(pid)!;
      if (p.kind === 'kit') fail(400, 'VALIDATION', `“${p.name}” é um kit: escolha um produto.`);
      const old = p.stock_qty ?? 0;
      if (qty > 0) {
        if (it.unitCostCents != null) p.cost_cents = old > 0 && p.cost_cents !== null ? Math.round((p.cost_cents * old + it.unitCostCents * qty) / (old + qty)) : it.unitCostCents;
        p.stock_qty = old + qty;
      } else if (p.cost_cents === null && it.unitCostCents != null) p.cost_cents = it.unitCostCents;
      // Preço do cadastro não muda pela nota; só preenche quando falta.
      if (p.price_cents === null && it.priceCents != null) p.price_cents = it.priceCents;
      if (!p.sku && code && !byCode.has(codeKey(code, p.brand_id))) {
        p.sku = code;
        byCode.set(codeKey(code, p.brand_id), pid);
      }
      touched.add(pid);
      const alias = aliasStatement(db, b, pid, p.name, it.readAs || it.name, 'receipt');
      if (alias) stmts.push(alias);
    }
    if (qty > 0) {
      units += qty;
      stmts.push(db.prepare(`INSERT INTO biz_stock_moves (id, business_id, product_id, qty_delta, reason, created_at) VALUES (?, ?, ?, ?, 'purchase', ?)`).bind(newId(), b, pid, qty, now));
    }
  }
  for (const id of touched) {
    const p = byId.get(id)!;
    stmts.push(db.prepare(`UPDATE biz_products SET stock_qty = ?, cost_cents = ?, price_cents = ?, sku = ?, updated_at = ? WHERE id = ?`).bind(p.stock_qty, p.cost_cents, p.price_cents, p.sku, now, id));
  }
  await db.batch(stmts);
  return { created, updated: touched.size, units };
}
