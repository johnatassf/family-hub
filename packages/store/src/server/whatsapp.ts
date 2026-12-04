// WhatsApp da loja (#25): conversa com as clientes dentro da plataforma.
// Hoje o envio e a leitura passam pelo conector que roda no computador da dona (apps/whatsapp-bridge, Baileys).
// Ele busca a fila de saída e entrega o que chegou; a plataforma nunca precisa alcançar o computador.
// Para a API oficial no futuro: o provider 'cloud' enviaria direto daqui e o webhook da Meta cairia em ingestMessages.
import { fail, newId, nowIso } from '@familia/core';
import {
  type BridgeConfig,
  type BridgeHello,
  type BridgeInbound,
  type BridgeOutgoing,
  type BridgeReceipt,
  type ChatOrderCandidate,
  type ChatOrderSuggestion,
  type WaLink,
  type WaLinkStatus,
  type WaMessage,
  type WaMessageKind,
  type WaMessageStatus,
  matchProduct,
  nameSimilarity,
  phoneKey,
  waPhone,
} from '../shared';
import { type BizCtx, canWrite, isBizOwner, todayBR } from './access';
import { type CatalogAiEnv, readChatOrder } from './ai';
import { activeOffers } from './catalogs';
import { listProducts } from './service';

/** O conector conta como ligado se deu sinal nos últimos 2 minutos (ele avisa a cada minuto). */
const ONLINE_MS = 2 * 60_000;
/** Envio que o conector pegou e não confirmou em 10 minutos vira falha (dá para reenviar). */
const STALE_SENDING_MS = 10 * 60_000;
/** Limite de mensagens enviadas pela plataforma por dia: uso manual, nunca disparo em massa. */
export const DAILY_SEND_LIMIT = 60;

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const randomKey = () => {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

interface LinkRow {
  business_id: string;
  provider: 'bridge' | 'cloud';
  token_hash: string | null;
  status: WaLinkStatus;
  phone: string | null;
  last_seen_at: string | null;
  history_days: number;
}

const toLink = (r: LinkRow | null): WaLink =>
  r
    ? {
        configured: Boolean(r.token_hash),
        provider: r.provider,
        status: r.status,
        online: Boolean(r.last_seen_at && Date.now() - Date.parse(r.last_seen_at) < ONLINE_MS),
        phone: r.phone,
        lastSeenAt: r.last_seen_at,
        historyDays: r.history_days,
      }
    : { configured: false, provider: 'bridge', status: 'offline', online: false, phone: null, lastSeenAt: null, historyDays: 30 };

interface MessageRow {
  id: string;
  customer_id: string | null;
  direction: 'in' | 'out';
  kind: WaMessageKind;
  body: string | null;
  status: WaMessageStatus;
  error: string | null;
  sent_at: string;
}
const toMessage = (r: MessageRow): WaMessage => ({ id: r.id, customerId: r.customer_id, direction: r.direction, kind: r.kind, body: r.body, status: r.status, error: r.error, sentAt: r.sent_at });

// ---------- Lado da loja (pessoa logada) ----------

export async function getLink(db: D1Database, biz: BizCtx): Promise<WaLink> {
  return toLink(await db.prepare(`SELECT * FROM biz_wa_links WHERE business_id = ?`).bind(biz.businessId).first<LinkRow>());
}

/**
 * Gera a chave do conector (só a dona). A chave aparece uma vez; a plataforma guarda só o hash.
 * Gerar de novo invalida a anterior.
 */
export async function createKey(db: D1Database, biz: BizCtx) {
  isBizOwner(biz);
  const key = `${biz.businessId}.${randomKey()}`;
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO biz_wa_links (business_id, provider, token_hash, status, created_at, updated_at) VALUES (?, 'bridge', ?, 'offline', ?, ?)
       ON CONFLICT(business_id) DO UPDATE SET token_hash = excluded.token_hash, status = 'offline', updated_at = excluded.updated_at`,
    )
    .bind(biz.businessId, await sha256(key), now, now)
    .run();
  return { key };
}

/** Desliga o conector (a chave para de valer). As conversas gravadas ficam. */
export async function removeLink(db: D1Database, biz: BizCtx) {
  isBizOwner(biz);
  await db.prepare(`DELETE FROM biz_wa_links WHERE business_id = ?`).bind(biz.businessId).run();
}

export async function customerMessages(db: D1Database, biz: BizCtx, customerId: string, limit = 300): Promise<WaMessage[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM (SELECT id, customer_id, direction, kind, body, status, error, sent_at, created_at FROM biz_wa_messages
         WHERE business_id = ? AND customer_id = ? ORDER BY sent_at DESC, created_at DESC LIMIT ?) ORDER BY sent_at ASC, created_at ASC`,
    )
    .bind(biz.businessId, customerId, limit)
    .all<MessageRow>();
  return results.map(toMessage);
}

/** Mensagem escrita na plataforma: entra na fila e o conector envia, com pausa e "digitando…", como uma pessoa. */
export async function sendToCustomer(db: D1Database, biz: BizCtx, customerId: string, body: string): Promise<WaMessage> {
  canWrite(biz);
  const text = body.trim();
  if (!text) fail(400, 'VALIDATION', 'Escreva a mensagem.');
  const [link, customer, today] = await db.batch([
    db.prepare(`SELECT token_hash FROM biz_wa_links WHERE business_id = ?`).bind(biz.businessId),
    db.prepare(`SELECT phone FROM biz_customers WHERE id = ? AND business_id = ?`).bind(customerId, biz.businessId),
    db
      .prepare(`SELECT COUNT(*) AS n FROM biz_wa_messages WHERE business_id = ? AND direction = 'out' AND created_by IS NOT NULL AND created_at >= ?`)
      .bind(biz.businessId, new Date(Date.now() - 86400_000).toISOString()),
  ]);
  if (!(link!.results[0] as { token_hash: string | null } | undefined)?.token_hash) fail(409, 'CONFLICT', 'Conecte o WhatsApp em Configurações antes de enviar.');
  const c = customer!.results[0] as { phone: string | null } | undefined;
  if (!c) fail(404, 'NOT_FOUND', 'Cliente não encontrado.');
  const phone = waPhone(c!.phone);
  if (!phone) fail(400, 'VALIDATION', 'Essa cliente não tem um WhatsApp válido na ficha.');
  if ((today!.results[0] as { n: number }).n >= DAILY_SEND_LIMIT) {
    fail(429, 'RATE_LIMITED', `Limite de ${DAILY_SEND_LIMIT} mensagens por dia pela plataforma (para o WhatsApp não estranhar). Use o celular por hoje.`);
  }
  const now = nowIso();
  const row: MessageRow = { id: newId(), customer_id: customerId, direction: 'out', kind: 'text', body: text, status: 'queued', error: null, sent_at: now };
  await db
    .prepare(
      `INSERT INTO biz_wa_messages (id, business_id, customer_id, phone, direction, kind, body, status, sent_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'out', 'text', ?, 'queued', ?, ?, ?, ?)`,
    )
    .bind(row.id, biz.businessId, customerId, phone, text, now, biz.userId, now, now)
    .run();
  return toMessage(row);
}

/** Tenta de novo uma mensagem que falhou (ou cancela uma que ainda está na fila). */
export async function retryMessage(db: D1Database, biz: BizCtx, id: string) {
  canWrite(biz);
  const res = await db
    .prepare(`UPDATE biz_wa_messages SET status = 'queued', error = NULL, updated_at = ? WHERE id = ? AND business_id = ? AND status = 'failed'`)
    .bind(nowIso(), id, biz.businessId)
    .run();
  if (!res.meta.changes) fail(409, 'CONFLICT', 'Só dá para reenviar mensagem que falhou.');
}

export async function cancelQueued(db: D1Database, biz: BizCtx, id: string) {
  canWrite(biz);
  const res = await db.prepare(`DELETE FROM biz_wa_messages WHERE id = ? AND business_id = ? AND status IN ('queued', 'failed')`).bind(id, biz.businessId).run();
  if (!res.meta.changes) fail(409, 'CONFLICT', 'Essa mensagem já saiu.');
}

// ---------- Registrar pedido pela conversa ----------

const short = (iso: string) => {
  const d = new Date(iso);
  const p = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d);
  return p.replace(',', '');
};
const KIND_LABEL: Record<WaMessageKind, string> = { text: '', image: '[foto]', video: '[vídeo]', audio: '[áudio]', document: '[documento]', sticker: '[figurinha]', other: '[mensagem]' };

/**
 * Lê as mensagens escolhidas com a IA (só quando a dona pede) e procura cada item no nosso banco:
 * produtos do cadastro (código, apelido, nome) e itens da revista em vigor. A tela mostra os candidatos para confirmar.
 */
export async function chatOrder(env: CatalogAiEnv, db: D1Database, biz: BizCtx, customerId: string, messageIds: string[]): Promise<{ items: ChatOrderSuggestion[] }> {
  canWrite(biz);
  const ids = [...new Set(messageIds)].slice(0, 80);
  if (!ids.length) fail(400, 'VALIDATION', 'Escolha as mensagens do pedido.');
  const { results } = await db
    .prepare(`SELECT * FROM biz_wa_messages WHERE business_id = ? AND customer_id = ? AND id IN (${ids.map(() => '?').join(',')}) ORDER BY sent_at, created_at`)
    .bind(biz.businessId, customerId, ...ids)
    .all<MessageRow>();
  const lines = results
    .map((m) => {
      const text = [KIND_LABEL[m.kind], m.body ?? ''].filter(Boolean).join(' ').trim();
      return text ? `[${short(m.sent_at)}] ${m.direction === 'in' ? 'Cliente' : 'Loja'}: ${text}` : '';
    })
    .filter(Boolean);
  if (!lines.length) fail(400, 'VALIDATION', 'As mensagens escolhidas não têm texto para ler.');
  const transcript = lines.join('\n').slice(0, 12000);
  const read = await readChatOrder(env, db, biz, transcript);

  const [products, offers] = await Promise.all([listProducts(db, biz), activeOffers(db, biz, todayBR())]);
  const catalog = products.filter((p) => p.active && p.kind !== 'supply');
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const items = read.map((it): ChatOrderSuggestion => {
    const candidates: ChatOrderCandidate[] = [];
    for (const m of matchProduct(it.description, catalog, { brand: it.brand, code: it.code, limit: 3 })) {
      const p = byId.get(m.productId)!;
      candidates.push({ kind: 'product', productId: p.id, offerId: null, name: p.name, brand: p.brand, code: p.sku, priceCents: p.priceCents, stockQty: p.stockQty, cycleName: null, score: m.score });
    }
    const code = it.code;
    const offerHits = offers
      .map((o) => ({ o, score: code && o.code && o.code.replace(/\D/g, '') === code ? 100 : Math.round(nameSimilarity(it.description, o.name) * 70) }))
      .filter((x) => x.score >= 45 && (!it.brand || !x.o.brand || x.o.brand.toLowerCase() === it.brand.toLowerCase()))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    for (const { o, score } of offerHits) {
      const p = o.productId ? byId.get(o.productId) : undefined;
      candidates.push({ kind: 'offer', productId: p?.id ?? null, offerId: o.id, name: o.name, brand: o.brand, code: o.code, priceCents: o.priceCents, stockQty: p?.stockQty ?? null, cycleName: o.cycleName, score });
    }
    candidates.sort((a, b) => b.score - a.score || (a.kind === 'offer' ? -1 : 1));
    return { ...it, candidates };
  });
  return { items };
}

// ---------- Lado do conector (chave própria, sem login) ----------

/** "Authorization: Bearer <id da loja>.<segredo>" → id da loja. */
export async function bridgeAuth(db: D1Database, header: string | undefined): Promise<string> {
  const key = /^Bearer\s+(\S+)$/i.exec(header ?? '')?.[1] ?? '';
  const bid = key.slice(0, key.indexOf('.'));
  if (!bid || key.indexOf('.') < 0) fail(401, 'UNAUTHENTICATED', 'Chave do conector inválida.');
  const row = await db.prepare(`SELECT token_hash FROM biz_wa_links WHERE business_id = ?`).bind(bid).first<{ token_hash: string | null }>();
  if (!row?.token_hash || row.token_hash !== (await sha256(key))) fail(401, 'UNAUTHENTICATED', 'Chave do conector inválida. Gere uma nova em Configurações → WhatsApp.');
  return bid;
}

/** Números das clientes da loja, pela chave de telefone. */
async function customerPhones(db: D1Database, bid: string) {
  const { results } = await db.prepare(`SELECT id, phone FROM biz_customers WHERE business_id = ? AND phone IS NOT NULL`).bind(bid).all<{ id: string; phone: string }>();
  const map = new Map<string, string>();
  for (const c of results) {
    const k = phoneKey(c.phone);
    if (k && !map.has(k)) map.set(k, c.id);
  }
  return map;
}

/** Sinal do conector: guarda a situação e devolve quanto histórico trazer e de quais números. */
export async function bridgeHello(db: D1Database, bid: string, hello: BridgeHello): Promise<BridgeConfig> {
  const now = nowIso();
  await db
    .prepare(`UPDATE biz_wa_links SET status = ?, phone = COALESCE(?, phone), last_seen_at = ?, updated_at = ? WHERE business_id = ?`)
    .bind(hello.status, hello.phone ? waPhone(hello.phone) : null, now, now, bid)
    .run();
  const [link, phones] = await Promise.all([db.prepare(`SELECT history_days FROM biz_wa_links WHERE business_id = ?`).bind(bid).first<{ history_days: number }>(), customerPhones(db, bid)]);
  return { historyDays: link?.history_days ?? 30, phones: [...phones.keys()] };
}

/** Fila de saída: entrega ao conector o que está esperando (poucas por vez) e marca como "enviando". */
export async function bridgeOutbox(db: D1Database, bid: string): Promise<BridgeOutgoing[]> {
  const now = nowIso();
  await db.batch([
    db
      .prepare(`UPDATE biz_wa_messages SET status = 'failed', error = 'O conector não confirmou o envio.', updated_at = ? WHERE business_id = ? AND status = 'sending' AND updated_at < ?`)
      .bind(now, bid, new Date(Date.now() - STALE_SENDING_MS).toISOString()),
    db.prepare(`UPDATE biz_wa_links SET last_seen_at = ? WHERE business_id = ?`).bind(now, bid),
  ]);
  const { results } = await db
    .prepare(`SELECT id, phone, body FROM biz_wa_messages WHERE business_id = ? AND status = 'queued' AND direction = 'out' ORDER BY created_at LIMIT 3`)
    .bind(bid)
    .all<{ id: string; phone: string; body: string }>();
  if (results.length) {
    await db
      .prepare(`UPDATE biz_wa_messages SET status = 'sending', updated_at = ? WHERE business_id = ? AND status = 'queued' AND id IN (${results.map(() => '?').join(',')})`)
      .bind(now, bid, ...results.map((r) => r.id))
      .run();
  }
  return results.map((r) => ({ id: r.id, phone: r.phone, body: r.body }));
}

/** O conector conta como foi o envio. */
export async function bridgeReport(db: D1Database, bid: string, id: string, r: { ok: boolean; waId?: string | null; error?: string | null; sentAt?: string | null }) {
  const now = nowIso();
  const res = r.ok
    ? await db
        .prepare(`UPDATE biz_wa_messages SET status = 'sent', wa_id = ?, error = NULL, sent_at = COALESCE(?, sent_at), updated_at = ? WHERE id = ? AND business_id = ? AND status = 'sending'`)
        .bind(r.waId ?? null, r.sentAt ?? null, now, id, bid)
        .run()
    : await db
        .prepare(`UPDATE biz_wa_messages SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND business_id = ? AND status = 'sending'`)
        .bind((r.error ?? 'Não foi possível enviar.').slice(0, 300), now, id, bid)
        .run();
  if (!res.meta.changes) fail(409, 'CONFLICT', 'Mensagem não está sendo enviada.');
}

/**
 * Mensagens que o conector viu (chegaram, ou a dona mandou pelo celular). Só as de clientes cadastradas entram,
 * dentro do período de histórico; repetidas são ignoradas pelo id do WhatsApp.
 */
export async function ingestMessages(db: D1Database, bid: string, messages: BridgeInbound[]) {
  if (!messages.length) return { saved: 0, skipped: 0 };
  const [phones, link] = await Promise.all([customerPhones(db, bid), db.prepare(`SELECT history_days FROM biz_wa_links WHERE business_id = ?`).bind(bid).first<{ history_days: number }>()]);
  const since = Date.now() - (link?.history_days ?? 30) * 86400_000;
  const now = nowIso();
  const stmts: D1PreparedStatement[] = [];
  let skipped = 0;
  for (const m of messages) {
    const key = phoneKey(m.phone);
    const customerId = key ? phones.get(key) : undefined;
    const at = Date.parse(m.sentAt);
    if (!customerId || !Number.isFinite(at) || at < since) {
      skipped++;
      continue;
    }
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO biz_wa_messages (id, business_id, customer_id, phone, wa_id, direction, kind, body, status, sent_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(newId(), bid, customerId, waPhone(m.phone) ?? m.phone, m.waId, m.fromMe ? 'out' : 'in', m.kind, m.body?.slice(0, 4000) ?? null, m.fromMe ? 'sent' : 'received', new Date(at).toISOString(), now, now),
    );
  }
  let saved = 0;
  if (stmts.length) for (const r of await db.batch(stmts)) saved += r.meta.changes ?? 0;
  await db.prepare(`UPDATE biz_wa_links SET last_seen_at = ? WHERE business_id = ?`).bind(now, bid).run();
  return { saved, skipped: skipped + (stmts.length - saved) };
}

/** Entregue / lida: só avança (nunca volta de "lida" para "entregue"). */
export async function bridgeReceipts(db: D1Database, bid: string, updates: BridgeReceipt[]) {
  if (!updates.length) return;
  const now = nowIso();
  await db.batch(
    updates.map((u) =>
      db
        .prepare(
          `UPDATE biz_wa_messages SET status = ?, updated_at = ? WHERE business_id = ? AND wa_id = ? AND direction = 'out'
             AND status IN (${u.status === 'read' ? `'sending', 'sent', 'delivered'` : `'sending', 'sent'`})`,
        )
        .bind(u.status, now, bid, u.waId),
    ),
  );
}
