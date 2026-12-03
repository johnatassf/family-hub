// Catálogo da loja (#4): apelidos dos produtos, busca por código/apelido/nome, juntar duplicados e foto.
import { fail, newId, nowIso } from '@familia/core';
import { type MatchCandidate, foldKey } from '../shared';
import { type BizCtx, canWrite } from './access';
import { type FilesEnv, deleteFiles, getFile, putFile } from './files';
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
