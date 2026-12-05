// Revista do ciclo (#17): o PDF chega em partes (o navegador corta), cada parte é guardada e lida pela IA,
// e os itens são ligados aos produtos do cadastro pelo código, apelido ou nome. Desde o #29 a leitura é do servidor, em fila.
import { fail, newId, nowIso } from '@familia/core';
import {
  CATALOG_MAX_ATTEMPTS,
  CATALOG_RETRY_MINUTES,
  type Catalog,
  type CatalogItem,
  type CatalogNews,
  type CatalogOffer,
  type CatalogReadingItem,
  type CycleHint,
  bestMatch,
  catalogCycleSuggestion,
  cycleLength,
  foldKey,
  isGenericName,
  splitPages,
} from '../shared';
import { type BizCtx, canWrite, todayBR } from './access';
import { type CatalogAiEnv, CatalogReadError, fakeAi, readCatalogPart } from './ai';
import { brandCycleDays, createCycle, resolveBrand } from './brands';
import { aliasStatement, matchCandidates } from './catalog';
import { type FilesEnv, MAX_FILE_BYTES, deleteFiles, getFile, getFileBytes, putFile } from './files';
import { createProduct } from './service';

export type CatalogEnv = FilesEnv & CatalogAiEnv & { DB: D1Database };
type Env = CatalogEnv;

/** Revistas cujo PDF fica guardado; das mais antigas fica só o que foi extraído. */
export const KEEP_FILES = 6;

interface CatalogRow {
  id: string;
  brand: string;
  brand_id: string | null;
  cycle_id: string | null;
  cycle_name: string | null;
  cycle_start: string | null;
  cycle_end: string | null;
  cycle_hint: string | null;
  title: string;
  file_name: string | null;
  pages: number;
  files_kept: number;
  created_at: string;
  finished_at: string | null;
  items: number;
  promos: number;
  linked: number;
}

interface PartRow {
  catalog_id: string;
  part: number;
  first_page: number;
  last_page: number;
  status: 'pending' | 'done' | 'error';
  file_key: string | null;
  items: number;
  error: string | null;
  attempts: number;
  next_try_at: string | null;
  locked_until: string | null;
}

export async function listCatalogs(db: D1Database, biz: BizCtx): Promise<Catalog[]> {
  const [cats, parts, cycleRows, brandRows] = await db.batch([
    db
      .prepare(
        `SELECT c.*, y.name AS cycle_name, y.start_date AS cycle_start, y.end_date AS cycle_end,
                (SELECT COUNT(*) FROM biz_catalog_items i WHERE i.catalog_id = c.id) AS items,
                (SELECT COUNT(*) FROM biz_catalog_items i WHERE i.catalog_id = c.id AND i.is_promo = 1) AS promos,
                (SELECT COUNT(*) FROM biz_catalog_items i WHERE i.catalog_id = c.id AND i.product_id IS NOT NULL) AS linked
           FROM biz_catalogs c LEFT JOIN biz_cycles y ON y.id = c.cycle_id
          WHERE c.business_id = ? ORDER BY c.created_at DESC`,
      )
      .bind(biz.businessId),
    db.prepare(`SELECT p.* FROM biz_catalog_parts p JOIN biz_catalogs c ON c.id = p.catalog_id WHERE c.business_id = ? ORDER BY p.part`).bind(biz.businessId),
    db.prepare(`SELECT y.brand_id, y.name, y.end_date FROM biz_cycles y WHERE y.business_id = ? ORDER BY y.end_date`).bind(biz.businessId),
    db.prepare(`SELECT id, cycle_days FROM biz_brands WHERE business_id = ?`).bind(biz.businessId),
  ]);
  const lastCycle = new Map<string, { name: string; endDate: string }>();
  for (const y of cycleRows!.results as { brand_id: string; name: string; end_date: string }[]) lastCycle.set(y.brand_id, { name: y.name, endDate: y.end_date });
  const brandDays = new Map((brandRows!.results as { id: string; cycle_days: number | null }[]).map((b) => [b.id, b.cycle_days]));
  const learned = await brandCycleDays(db, biz.businessId);
  const now = nowIso();
  const partsBy = new Map<string, Catalog['parts']>();
  for (const p of parts!.results as PartRow[]) {
    partsBy.set(p.catalog_id, [
      ...(partsBy.get(p.catalog_id) ?? []),
      {
        part: p.part,
        firstPage: p.first_page,
        lastPage: p.last_page,
        status: p.status,
        items: p.items,
        error: p.error,
        hasFile: Boolean(p.file_key),
        attempts: p.attempts,
        nextTryAt: p.next_try_at,
        reading: p.locked_until !== null && p.locked_until > now,
      },
    ]);
  }
  return (cats!.results as CatalogRow[]).map((c) => {
    const hint = parseHint(c.cycle_hint);
    const days = cycleLength(c.brand_id ? learned.get(c.brand_id) : null, c.brand_id ? brandDays.get(c.brand_id) : null);
    return {
    id: c.id,
    brand: c.brand,
    brandId: c.brand_id,
    cycleId: c.cycle_id,
    cycleName: c.cycle_name,
    title: c.title,
    fileName: c.file_name,
    pages: c.pages,
    filesKept: Boolean(c.files_kept),
    createdAt: c.created_at,
    parts: partsBy.get(c.id) ?? [],
    items: c.items,
    promos: c.promos,
    linked: c.linked,
    cycleStart: c.cycle_start,
    cycleEnd: c.cycle_end,
    cycleHint: hint,
    cycleSuggestion: c.cycle_id ? null : catalogCycleSuggestion(hint, (c.brand_id && lastCycle.get(c.brand_id)) || null, days, todayBR(new Date(c.created_at))),
    finishedAt: c.finished_at,
  };
  });
}

const parseHint = (raw: string | null): CycleHint | null => {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CycleHint;
  } catch {
    return null;
  }
};

/** Registra a revista e as partes (o navegador corta o PDF com o mesmo `partPages`). */
export async function createCatalog(
  env: Env,
  db: D1Database,
  biz: BizCtx,
  input: { brand: string; cycleId?: string | null; title: string; fileName?: string | null; pages: number; partPages: number },
) {
  canWrite(biz);
  if (!env.ANTHROPIC_API_KEY && !fakeAi(env)) fail(503, 'AI_NOT_CONFIGURED', 'A leitura por IA ainda não foi ligada. Peça para cadastrar a chave da IA.');
  const brand = (await resolveBrand(db, biz.businessId, input.brand))!;
  if (!brand) fail(400, 'VALIDATION', 'Escolha a marca da revista.');
  if (input.cycleId) {
    const ok = await db.prepare(`SELECT 1 FROM biz_cycles WHERE id = ? AND business_id = ?`).bind(input.cycleId, biz.businessId).first();
    if (!ok) fail(400, 'VALIDATION', 'Ciclo não encontrado.');
  }
  const id = newId();
  const now = nowIso();
  const parts = splitPages(input.pages, input.partPages);
  await db.batch([
    db
      .prepare(`INSERT INTO biz_catalogs (id, business_id, brand_id, brand, cycle_id, title, file_name, pages, files_kept, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`)
      .bind(id, biz.businessId, brand.id, brand.name, input.cycleId ?? null, input.title.trim(), input.fileName ?? null, input.pages, biz.userId, now, now),
    ...parts.map((p, k) =>
      db.prepare(`INSERT INTO biz_catalog_parts (catalog_id, part, first_page, last_page, status, updated_at) VALUES (?, ?, ?, ?, 'pending', ?)`).bind(id, k + 1, p.firstPage, p.lastPage, now),
    ),
  ]);
  await pruneFiles(env, db, biz.businessId);
  return { id, parts: parts.map((p, k) => ({ part: k + 1, ...p })) };
}

/** Guarda o PDF só das revistas mais recentes. */
async function pruneFiles(env: FilesEnv, db: D1Database, businessId: string) {
  const { results } = await db
    .prepare(`SELECT id FROM biz_catalogs WHERE business_id = ? AND files_kept = 1 ORDER BY created_at DESC LIMIT -1 OFFSET ?`)
    .bind(businessId, KEEP_FILES)
    .all<{ id: string }>();
  for (const c of results) {
    const { results: parts } = await db.prepare(`SELECT file_key FROM biz_catalog_parts WHERE catalog_id = ? AND file_key IS NOT NULL`).bind(c.id).all<{ file_key: string }>();
    await deleteFiles(env, parts.map((p) => p.file_key));
    await db.batch([
      db.prepare(`UPDATE biz_catalog_parts SET file_key = NULL WHERE catalog_id = ?`).bind(c.id),
      db.prepare(`UPDATE biz_catalogs SET files_kept = 0 WHERE id = ?`).bind(c.id),
    ]);
  }
}

async function ownCatalog(db: D1Database, biz: BizCtx, id: string) {
  const c = await db
    .prepare(`SELECT id, brand, brand_id, cycle_id, pages, created_at FROM biz_catalogs WHERE id = ? AND business_id = ?`)
    .bind(id, biz.businessId)
    .first<{ id: string; brand: string; brand_id: string | null; cycle_id: string | null; pages: number; created_at: string }>();
  if (!c) fail(404, 'NOT_FOUND', 'Revista não encontrada.');
  return c!;
}

async function ownPart(db: D1Database, catalogId: string, part: number) {
  const p = await db.prepare(`SELECT * FROM biz_catalog_parts WHERE catalog_id = ? AND part = ?`).bind(catalogId, part).first<PartRow>();
  if (!p) fail(404, 'NOT_FOUND', 'Parte da revista não encontrada.');
  return p!;
}

// ---------- Leitura em segundo plano (#29) ----------
// O navegador só envia as partes; quem lê é o servidor, numa rotina que roda a cada minuto. A dona pode fechar a tela.
// Cada parte é "pega" por uma rotina de cada vez (locked_until); se a IA falhar por um motivo que passa sozinho,
// a parte volta para a fila com uma espera (1, 3 e 10 min). Se o servidor cair no meio da leitura, a trava vence e
// outra rotina tenta de novo. Quando não sobra parte na fila, a revista ganha finished_at e o app avisa.

/** Tempo máximo de uma leitura: depois disso a parte é tida como interrompida e volta para a fila. */
const LOCK_MS = 10 * 60_000;
/** Leituras ao mesmo tempo, somando todas as lojas (para não estourar o limite por minuto da IA). */
const MAX_READING = 3;
/** Quanto tempo uma rotina fica pegando partes novas (a rotina pode durar até 15 min). */
const RUN_BUDGET_MS = 8 * 60_000;

const INTERRUPTED = 'A leitura foi interrompida no meio (o servidor parou antes de terminar).';
const GAVE_UP = 'A leitura foi interrompida várias vezes: o servidor não aguentou ler essa parte. Tente de novo mais tarde.';

const isoIn = (ms: number) => new Date(Date.now() + ms).toISOString();

/** Põe a parte na fila de leitura, do zero (envio novo ou "ler de novo"). Parte sendo lida agora fica como está. */
function queueStatement(db: D1Database, catalogId: string, part: number) {
  const now = nowIso();
  return db
    .prepare(
      `UPDATE biz_catalog_parts SET status = 'pending', attempts = 0, next_try_at = NULL, locked_until = NULL, error = NULL, updated_at = ?
        WHERE catalog_id = ? AND part = ? AND file_key IS NOT NULL AND (locked_until IS NULL OR locked_until < ?)`,
    )
    .bind(now, catalogId, part, now);
}
const reopenStatement = (db: D1Database, catalogId: string) =>
  db.prepare(`UPDATE biz_catalogs SET finished_at = NULL, seen_at = NULL, updated_at = ? WHERE id = ?`).bind(nowIso(), catalogId);

/** Recebe o PDF de uma parte e guarda; a leitura fica com o servidor (a resposta volta na hora). */
export async function uploadPart(env: Env, db: D1Database, biz: BizCtx, catalogId: string, part: number, pdf: ArrayBuffer) {
  canWrite(biz);
  await ownCatalog(db, biz, catalogId);
  await ownPart(db, catalogId, part);
  if (!pdf.byteLength) fail(400, 'VALIDATION', 'Arquivo vazio.');
  if (pdf.byteLength > MAX_FILE_BYTES) fail(400, 'VALIDATION', 'Essa parte do PDF passou de 24 MB.');
  const key = `biz/${biz.businessId}/catalogs/${catalogId}/${part}.pdf`;
  await putFile(env, key, pdf, 'application/pdf');
  await db.batch([
    db.prepare(`UPDATE biz_catalog_parts SET file_key = ?, updated_at = ? WHERE catalog_id = ? AND part = ?`).bind(key, nowIso(), catalogId, part),
    queueStatement(db, catalogId, part),
    reopenStatement(db, catalogId),
  ]);
  return { part, status: 'pending' as const, items: 0, error: null };
}

/** "Ler de novo": põe na fila uma parte cujo arquivo está guardado. */
export async function rereadPart(db: D1Database, biz: BizCtx, catalogId: string, part: number) {
  canWrite(biz);
  await ownCatalog(db, biz, catalogId);
  const p = await ownPart(db, catalogId, part);
  if (!p.file_key) fail(409, 'CONFLICT', 'O arquivo dessa parte não está mais guardado. Envie a revista de novo.');
  await db.batch([queueStatement(db, catalogId, part), reopenStatement(db, catalogId)]);
  return { part, status: 'pending' as const, items: 0, error: null };
}

/** Põe na fila as partes guardadas que não foram lidas (ou todas, com `all`, para ler a revista inteira de novo). */
export async function rereadCatalog(db: D1Database, biz: BizCtx, catalogId: string, all: boolean) {
  canWrite(biz);
  await ownCatalog(db, biz, catalogId);
  const { results } = await db
    .prepare(`SELECT part FROM biz_catalog_parts WHERE catalog_id = ? AND file_key IS NOT NULL AND (? = 1 OR status <> 'done') ORDER BY part`)
    .bind(catalogId, all ? 1 : 0)
    .all<{ part: number }>();
  if (results.length) await db.batch([...results.map((r) => queueStatement(db, catalogId, r.part)), reopenStatement(db, catalogId)]);
  return { queued: results.length };
}

/** Pega a próxima parte da fila (uma rotina por parte); null se não houver ou se já há leituras demais. */
async function claimPart(db: D1Database) {
  const now = nowIso();
  return db
    .prepare(
      `UPDATE biz_catalog_parts
          SET attempts = attempts + 1, locked_until = ?1, updated_at = ?2,
              error = CASE WHEN locked_until IS NOT NULL THEN ?5 ELSE error END
        WHERE rowid = (SELECT rowid FROM biz_catalog_parts
                        WHERE status = 'pending' AND file_key IS NOT NULL AND attempts < ?3
                          AND (locked_until IS NULL OR locked_until < ?2) AND (next_try_at IS NULL OR next_try_at <= ?2)
                        ORDER BY updated_at LIMIT 1)
          AND (SELECT COUNT(*) FROM biz_catalog_parts WHERE locked_until > ?2) < ?4
        RETURNING catalog_id, part, attempts`,
    )
    .bind(isoIn(LOCK_MS), now, CATALOG_MAX_ATTEMPTS, MAX_READING, INTERRUPTED)
    .first<{ catalog_id: string; part: number; attempts: number }>();
}

/** Partes que travaram (o servidor caiu no meio) e já gastaram as tentativas: ficam com erro. */
async function giveUpStuck(db: D1Database) {
  const now = nowIso();
  const { results } = await db
    .prepare(
      `UPDATE biz_catalog_parts SET status = 'error', locked_until = NULL, error = ?, updated_at = ?
        WHERE status = 'pending' AND locked_until IS NOT NULL AND locked_until < ? AND attempts >= ?
        RETURNING catalog_id`,
    )
    .bind(GAVE_UP, now, now, CATALOG_MAX_ATTEMPTS)
    .all<{ catalog_id: string }>();
  for (const id of new Set(results.map((r) => r.catalog_id))) await finishIfDone(db, id);
}

/** Sem parte enviada na fila: a revista terminou (o app avisa). */
async function finishIfDone(db: D1Database, catalogId: string) {
  const now = nowIso();
  await db
    .prepare(
      `UPDATE biz_catalogs SET finished_at = ?, updated_at = ? WHERE id = ? AND finished_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM biz_catalog_parts WHERE catalog_id = ? AND status = 'pending' AND file_key IS NOT NULL)`,
    )
    .bind(now, now, catalogId, catalogId)
    .run();
}

/**
 * Rotina da fila (a cada minuto): lê as partes que estão esperando, duas por vez, até acabar a fila ou o tempo.
 * Roda sem ninguém logado: age em nome de quem enviou a revista.
 */
export async function processCatalogQueue(env: Env, opts: { budgetMs?: number } = {}) {
  const started = Date.now();
  await giveUpStuck(env.DB);
  const worker = async () => {
    while (Date.now() - started < (opts.budgetMs ?? RUN_BUDGET_MS)) {
      const job = await claimPart(env.DB);
      if (!job) return;
      const owner = await env.DB.prepare(`SELECT business_id, created_by FROM biz_catalogs WHERE id = ?`)
        .bind(job.catalog_id)
        .first<{ business_id: string; created_by: string | null }>();
      if (!owner) continue;
      const biz: BizCtx = { businessId: owner.business_id, userId: owner.created_by ?? '', role: 'owner' };
      try {
        await readPart(env, env.DB, biz, job.catalog_id, job.part, job.attempts);
      } catch (e) {
        // Falha fora da IA (banco, arquivo): a trava vence e a parte volta para a fila sozinha.
        console.error('[revista] leitura falhou', job.catalog_id, job.part, e);
      }
    }
  };
  await Promise.all([worker(), worker()]);
}

/**
 * Lê uma parte com a IA e troca os itens dela. Se a IA falhar por um motivo passageiro e ainda houver tentativas,
 * a parte volta para a fila com uma espera; senão fica com erro, com o motivo, para tentar de novo depois.
 */
async function readPart(env: Env, db: D1Database, biz: BizCtx, catalogId: string, part: number, attempt: number) {
  const cat = await ownCatalog(db, biz, catalogId);
  const p = await ownPart(db, catalogId, part);
  let items: CatalogReadingItem[];
  let hint: CycleHint | null;
  try {
    const bytes = p.file_key ? await getFileBytes(env, p.file_key) : null;
    if (!bytes) throw new CatalogReadError('O arquivo dessa parte não está mais guardado. Envie a revista de novo.', false);
    ({ items, cycle: hint } = await readCatalogPart(env, db, biz, { pdf: bytes, brand: cat.brand, firstPage: p.first_page, lastPage: p.last_page }));
  } catch (e) {
    const message = (e instanceof Error ? e.message : 'Falha na leitura.').slice(0, 300);
    const retry = e instanceof CatalogReadError && e.retry && attempt < CATALOG_MAX_ATTEMPTS;
    await db
      .prepare(`UPDATE biz_catalog_parts SET status = ?, error = ?, next_try_at = ?, locked_until = NULL, updated_at = ? WHERE catalog_id = ? AND part = ?`)
      .bind(retry ? 'pending' : 'error', message, retry ? isoIn((CATALOG_RETRY_MINUTES[attempt - 1] ?? 10) * 60_000) : null, nowIso(), catalogId, part)
      .run();
    if (!retry) await finishIfDone(db, catalogId);
    return;
  }
  items = await completeNames(db, biz.businessId, items);
  const candidates = await matchCandidates(db, biz.businessId);
  const now = nowIso();
  await db.batch([
    db.prepare(`DELETE FROM biz_catalog_items WHERE catalog_id = ? AND part = ?`).bind(catalogId, part),
    ...items.map((i) =>
      db
        .prepare(
          `INSERT INTO biz_catalog_items (id, business_id, catalog_id, part, page, code, name, size, price_cents, regular_price_cents, discount_pct, promo_text, is_promo, product_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          newId(), biz.businessId, catalogId, part, i.page, i.code, i.name, i.size, i.priceCents, i.regularPriceCents, i.discountPct, i.promoText, i.isPromo ? 1 : 0,
          bestMatch(i.name, candidates, { brand: cat.brand, code: i.code })?.productId ?? null, now,
        ),
    ),
    db
      .prepare(`UPDATE biz_catalog_parts SET status = 'done', items = ?, error = NULL, next_try_at = NULL, locked_until = NULL, updated_at = ? WHERE catalog_id = ? AND part = ?`)
      .bind(items.length, now, catalogId, part),
    db.prepare(`UPDATE biz_catalogs SET updated_at = ? WHERE id = ?`).bind(now, catalogId),
  ]);
  // A capa diz o ciclo: guarda o que foi lido e, com a data de fim, já liga a revista ao ciclo da marca.
  if (hint) {
    await db.prepare(`UPDATE biz_catalogs SET cycle_hint = ? WHERE id = ?`).bind(JSON.stringify(hint), catalogId).run();
    if (!cat.cycle_id && cat.brand_id && hint.endDate) await attachCycle(db, biz, cat, hint);
  }
  await finishIfDone(db, catalogId);
}

/**
 * Item que ficou com nome genérico ("Refil") mesmo depois de juntar o título do bloco: usa o nome que esse código já
 * tem na loja (produto cadastrado ou outra revista).
 */
async function completeNames(db: D1Database, businessId: string, items: CatalogReadingItem[]) {
  const codes = [...new Set(items.filter((i) => i.code && isGenericName(i.name)).map((i) => i.code!))].slice(0, 90);
  if (!codes.length) return items;
  const marks = codes.map(() => '?').join(', ');
  const [prods, seen] = await db.batch<{ code: string; name: string }>([
    db.prepare(`SELECT sku AS code, name FROM biz_products WHERE business_id = ? AND sku IN (${marks})`).bind(businessId, ...codes),
    db.prepare(`SELECT code, name FROM biz_catalog_items WHERE business_id = ? AND code IN (${marks}) ORDER BY created_at DESC`).bind(businessId, ...codes),
  ]);
  const known = new Map<string, string>();
  for (const r of [...prods!.results, ...seen!.results]) if (!known.has(r.code) && !isGenericName(r.name)) known.set(r.code, r.name);
  return items.map((i) => (i.code && isGenericName(i.name) && known.has(i.code) ? { ...i, name: known.get(i.code)! } : i));
}

/** Para o aviso do app: partes na fila e revistas que terminaram de ler e a loja ainda não viu. */
export async function catalogNews(db: D1Database, biz: BizCtx): Promise<CatalogNews> {
  const [queue, done] = await db.batch([
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM biz_catalog_parts p JOIN biz_catalogs c ON c.id = p.catalog_id
          WHERE c.business_id = ? AND p.status = 'pending' AND p.file_key IS NOT NULL`,
      )
      .bind(biz.businessId),
    db
      .prepare(
        `SELECT c.id, c.title,
                (SELECT COUNT(*) FROM biz_catalog_items i WHERE i.catalog_id = c.id) AS items,
                (SELECT COUNT(*) FROM biz_catalog_items i WHERE i.catalog_id = c.id AND i.is_promo = 1) AS promos,
                (SELECT COUNT(*) FROM biz_catalog_parts p WHERE p.catalog_id = c.id AND p.status = 'error') AS errors
           FROM biz_catalogs c WHERE c.business_id = ? AND c.finished_at IS NOT NULL AND c.seen_at IS NULL ORDER BY c.finished_at`,
      )
      .bind(biz.businessId),
  ]);
  return { reading: (queue!.results[0] as { n: number }).n, finished: done!.results as CatalogNews['finished'] };
}

/** O aviso da revista pronta foi visto (some para todos da loja). */
export async function markCatalogSeen(db: D1Database, biz: BizCtx, catalogId: string) {
  await ownCatalog(db, biz, catalogId);
  await db.prepare(`UPDATE biz_catalogs SET seen_at = ? WHERE id = ? AND finished_at IS NOT NULL`).bind(nowIso(), catalogId).run();
}

/**
 * Liga a revista a um ciclo da marca: o mesmo ciclo se já existir (mesmo nome ou mesmas datas), senão cria.
 * O que faltar (começo, nome) vem da duração de sempre da marca.
 */
async function attachCycle(db: D1Database, biz: BizCtx, cat: { id: string; brand_id: string | null; created_at: string }, hint: CycleHint) {
  if (!cat.brand_id) fail(400, 'VALIDATION', 'A revista está sem marca.');
  const brandId = cat.brand_id!;
  const { results } = await db
    .prepare(`SELECT id, name, start_date, end_date FROM biz_cycles WHERE business_id = ? AND brand_id = ? ORDER BY end_date`)
    .bind(biz.businessId, brandId)
    .all<{ id: string; name: string; start_date: string; end_date: string }>();
  const b = await db.prepare(`SELECT cycle_days FROM biz_brands WHERE id = ?`).bind(brandId).first<{ cycle_days: number | null }>();
  const days = cycleLength((await brandCycleDays(db, biz.businessId)).get(brandId), b?.cycle_days);
  const last = results.at(-1);
  const want = catalogCycleSuggestion(hint, last ? { name: last.name, endDate: last.end_date } : null, days, cat.created_at.slice(0, 10));
  const same = results.find(
    (y) =>
      (y.start_date === want.startDate && y.end_date === want.endDate) ||
      (hint.name !== null && foldKey(y.name) === foldKey(hint.name) && y.start_date <= want.endDate && y.end_date >= want.startDate),
  );
  const cycleId = same?.id ?? (await createCycle(db, biz, { brandId, name: want.name, startDate: want.startDate, endDate: want.endDate })).id;
  await db.prepare(`UPDATE biz_catalogs SET cycle_id = ?, updated_at = ? WHERE id = ?`).bind(cycleId, nowIso(), cat.id).run();
  return cycleId;
}

/** Até quando vale a revista: um ciclo já cadastrado ou as datas (cria o ciclo da marca, se ainda não existir). */
export async function setCatalogCycle(
  db: D1Database,
  biz: BizCtx,
  catalogId: string,
  input: { cycleId?: string | null; name?: string | null; startDate?: string | null; endDate?: string | null },
) {
  canWrite(biz);
  const cat = await ownCatalog(db, biz, catalogId);
  if (input.cycleId) {
    const ok = await db.prepare(`SELECT 1 FROM biz_cycles WHERE id = ? AND business_id = ? AND brand_id IS ?`).bind(input.cycleId, biz.businessId, cat.brand_id).first();
    if (!ok) fail(400, 'VALIDATION', 'Ciclo não encontrado nesta marca.');
    await db.prepare(`UPDATE biz_catalogs SET cycle_id = ?, updated_at = ? WHERE id = ?`).bind(input.cycleId, nowIso(), catalogId).run();
    return { cycleId: input.cycleId };
  }
  if (!input.endDate) fail(400, 'VALIDATION', 'Informe até quando a revista vale.');
  return { cycleId: await attachCycle(db, biz, cat, { name: input.name?.trim() || null, startDate: input.startDate ?? null, endDate: input.endDate! }) };
}

/** Itens das revistas com ciclo em vigor hoje: entram na busca da venda e do pedido. */
export async function activeOffers(db: D1Database, biz: BizCtx, date = todayBR()): Promise<CatalogOffer[]> {
  const { results } = await db
    .prepare(
      `SELECT i.id, i.catalog_id, c.brand, y.name AS cycle_name, y.end_date, i.code, i.name, i.size, i.price_cents, i.regular_price_cents, i.discount_pct,
              i.promo_text, i.is_promo, i.product_id, i.page
         FROM biz_catalog_items i JOIN biz_catalogs c ON c.id = i.catalog_id JOIN biz_cycles y ON y.id = c.cycle_id
        WHERE i.business_id = ? AND y.start_date <= ? AND y.end_date >= ?
        ORDER BY i.is_promo DESC, i.name COLLATE NOCASE
        LIMIT 5000`,
    )
    .bind(biz.businessId, date, date)
    .all<{
      id: string;
      catalog_id: string;
      brand: string;
      cycle_name: string;
      end_date: string;
      code: string | null;
      name: string;
      size: string | null;
      price_cents: number | null;
      regular_price_cents: number | null;
      discount_pct: number | null;
      promo_text: string | null;
      is_promo: number;
      product_id: string | null;
      page: number | null;
    }>();
  return results.map((r) => ({
    id: r.id,
    catalogId: r.catalog_id,
    brand: r.brand,
    cycleName: r.cycle_name,
    cycleEnd: r.end_date,
    code: r.code,
    name: r.name,
    size: r.size,
    priceCents: r.price_cents,
    regularPriceCents: r.regular_price_cents,
    discountPct: r.discount_pct,
    promoText: r.promo_text,
    isPromo: Boolean(r.is_promo),
    productId: r.product_id,
    page: r.page,
  }));
}

export async function partFile(env: FilesEnv, db: D1Database, biz: BizCtx, catalogId: string, part: number) {
  await ownCatalog(db, biz, catalogId);
  const p = await ownPart(db, catalogId, part);
  return p.file_key ? getFile(env, p.file_key) : null;
}

export async function deleteCatalog(env: FilesEnv, db: D1Database, biz: BizCtx, id: string) {
  canWrite(biz);
  await ownCatalog(db, biz, id);
  const { results } = await db.prepare(`SELECT file_key FROM biz_catalog_parts WHERE catalog_id = ? AND file_key IS NOT NULL`).bind(id).all<{ file_key: string }>();
  await deleteFiles(env, results.map((r) => r.file_key));
  await db.prepare(`DELETE FROM biz_catalogs WHERE id = ?`).bind(id).run();
}

// ---------- Itens ----------

interface ItemRow {
  id: string;
  catalog_id: string;
  part: number;
  page: number | null;
  code: string | null;
  name: string;
  size: string | null;
  price_cents: number | null;
  regular_price_cents: number | null;
  discount_pct: number | null;
  promo_text: string | null;
  is_promo: number;
  product_id: string | null;
  product_name: string | null;
  product_price_cents: number | null;
}

const toItem = (r: ItemRow): CatalogItem => ({
  id: r.id,
  catalogId: r.catalog_id,
  part: r.part,
  page: r.page,
  code: r.code,
  name: r.name,
  size: r.size,
  priceCents: r.price_cents,
  regularPriceCents: r.regular_price_cents,
  discountPct: r.discount_pct,
  promoText: r.promo_text,
  isPromo: Boolean(r.is_promo),
  productId: r.product_id,
  productName: r.product_name,
  productPriceCents: r.product_price_cents,
});

export async function listCatalogItems(db: D1Database, biz: BizCtx, catalogId: string): Promise<CatalogItem[]> {
  await ownCatalog(db, biz, catalogId);
  const { results } = await db
    .prepare(
      `SELECT i.*, p.name AS product_name, p.price_cents AS product_price_cents
         FROM biz_catalog_items i LEFT JOIN biz_products p ON p.id = i.product_id
        WHERE i.catalog_id = ? ORDER BY i.page, i.rowid LIMIT 5000`,
    )
    .bind(catalogId)
    .all<ItemRow>();
  return results.map(toItem);
}

async function ownItem(db: D1Database, biz: BizCtx, id: string) {
  const r = await db
    .prepare(`SELECT i.*, c.brand FROM biz_catalog_items i JOIN biz_catalogs c ON c.id = i.catalog_id WHERE i.id = ? AND i.business_id = ?`)
    .bind(id, biz.businessId)
    .first<ItemRow & { brand: string }>();
  if (!r) fail(404, 'NOT_FOUND', 'Item da revista não encontrado.');
  return r!;
}

/**
 * Liga (ou desliga, com null) o item da revista a um produto. O nome da revista vira apelido do produto,
 * e o código da revista entra no produto que ainda não tem código.
 */
export async function linkItem(db: D1Database, biz: BizCtx, itemId: string, productId: string | null) {
  canWrite(biz);
  const it = await ownItem(db, biz, itemId);
  if (!productId) {
    await db.prepare(`UPDATE biz_catalog_items SET product_id = NULL WHERE id = ?`).bind(itemId).run();
    return;
  }
  const p = await db.prepare(`SELECT id, name, sku FROM biz_products WHERE id = ? AND business_id = ?`).bind(productId, biz.businessId).first<{ id: string; name: string; sku: string | null }>();
  if (!p) return fail(404, 'NOT_FOUND', 'Produto não encontrado.');
  const alias = aliasStatement(db, biz.businessId, p.id, p.name, it.name, 'catalog');
  await db.batch([
    db.prepare(`UPDATE biz_catalog_items SET product_id = ? WHERE id = ?`).bind(p.id, itemId),
    // Outros itens com o mesmo código, na mesma revista, vão junto.
    ...(it.code ? [db.prepare(`UPDATE biz_catalog_items SET product_id = ? WHERE catalog_id = ? AND code = ? AND product_id IS NULL`).bind(p.id, it.catalog_id, it.code)] : []),
    ...(alias ? [alias] : []),
    ...(it.code && !p.sku
      ? [
          db
            .prepare(
              `UPDATE biz_products SET sku = ?, updated_at = ? WHERE id = ? AND NOT EXISTS
                 (SELECT 1 FROM biz_products o WHERE o.business_id = ? AND o.sku = ? AND o.id <> ? AND COALESCE(o.brand_id, '') = COALESCE(biz_products.brand_id, ''))`,
            )
            .bind(it.code, nowIso(), p.id, biz.businessId, it.code, p.id),
        ]
      : []),
  ]);
}

/** Cadastra o produto a partir do item da revista (preço de catálogo = o "de", ou o único preço). */
export async function productFromItem(db: D1Database, biz: BizCtx, itemId: string, category: string | null) {
  canWrite(biz);
  const it = await ownItem(db, biz, itemId);
  if (it.product_id) fail(409, 'CONFLICT', 'Esse item já está ligado a um produto.');
  const { id } = await createProduct(db, biz, {
    kind: 'product',
    name: it.name,
    brand: it.brand,
    category,
    sku: it.code,
    size: it.size,
    priceCents: it.regular_price_cents ?? it.price_cents,
  });
  await linkItem(db, biz, itemId, id);
  return { id };
}

/** Atualiza o preço de venda do produto ligado com o preço de catálogo da revista. */
export async function applyItemPrice(db: D1Database, biz: BizCtx, itemId: string) {
  canWrite(biz);
  const it = await ownItem(db, biz, itemId);
  if (!it.product_id) fail(400, 'VALIDATION', 'Ligue o item a um produto antes.');
  const price = it.regular_price_cents ?? it.price_cents;
  if (price === null) fail(400, 'VALIDATION', 'A revista não trouxe preço para esse item.');
  await db.prepare(`UPDATE biz_products SET price_cents = ?, updated_at = ? WHERE id = ? AND business_id = ?`).bind(price, nowIso(), it.product_id, biz.businessId).run();
  return { priceCents: price };
}

/** Religa sozinho os itens sem produto (depois de cadastrar produtos ou apelidos novos). */
export async function relinkCatalog(db: D1Database, biz: BizCtx, catalogId: string) {
  canWrite(biz);
  const cat = await ownCatalog(db, biz, catalogId);
  const { results } = await db.prepare(`SELECT id, name, code FROM biz_catalog_items WHERE catalog_id = ? AND product_id IS NULL`).bind(catalogId).all<{ id: string; name: string; code: string | null }>();
  const candidates = await matchCandidates(db, biz.businessId);
  const stmts = results.flatMap((i) => {
    const m = bestMatch(i.name, candidates, { brand: cat.brand, code: i.code });
    return m ? [db.prepare(`UPDATE biz_catalog_items SET product_id = ? WHERE id = ?`).bind(m.productId, i.id)] : [];
  });
  if (stmts.length) await db.batch(stmts);
  return { linked: stmts.length };
}

