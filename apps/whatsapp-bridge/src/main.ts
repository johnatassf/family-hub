// Conector do WhatsApp da loja (#25).
// Roda no computador da dona (Mac, Windows ou Linux) e liga o WhatsApp dela como "aparelho conectado" (Baileys),
// igual ao WhatsApp Web. Faz três coisas:
//   1. Entrega à plataforma as mensagens das conversas com CLIENTES CADASTRADAS (as outras nunca saem daqui).
//   2. Envia as mensagens escritas na plataforma, uma de cada vez, com pausa e "digitando…", como uma pessoa.
//   3. Conta à plataforma quando a mensagem foi entregue e lida.
// Nada é enviado sozinho: toda mensagem que sai foi escrita e mandada por alguém na plataforma.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  Browsers,
  DisconnectReason,
  type WAMessage,
  type WAMessageKey,
  type WASocket,
  getContentType,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isLidUser,
  isPnUser,
  jidDecode,
  makeCacheableSignalKeyStore,
  makeWASocket,
  normalizeMessageContent,
  proto,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import { type BridgeInbound, type BridgeOutgoing, type BridgeReceipt, type WaLinkStatus, type WaMessageKind, phoneKey } from '@familia/store/shared';
import { KeyError, Platform } from './platform';
import { LocalStore } from './store';

// ---------- Configuração: arquivo .env ao lado do package.json (veja .env.example) ----------

const root = resolve(import.meta.dirname, '..');
if (existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'));
const URL_ = process.env.FAMILIA_URL || 'https://familia-hub.hub-family.workers.dev';
const KEY = process.env.FAMILIA_KEY ?? '';
const DATA = resolve(root, process.env.DATA_DIR || 'data');
/** Conectar por código de 8 dígitos em vez de QR (número com DDI e DDD, só dígitos). */
const PAIR_PHONE = (process.env.PAIR_PHONE ?? '').replace(/\D/g, '');
if (!KEY) {
  console.error('Falta a chave do conector. Gere em Loja → Configurações → WhatsApp e ponha em FAMILIA_KEY no arquivo .env.');
  process.exit(1);
}

// ---------- Ritmo de envio: parecido com uma pessoa usando o WhatsApp Web ----------

const PACE = {
  /** Pausa entre mensagens para conversas diferentes. */
  switchChatMs: [15_000, 40_000] as const,
  /** Pausa entre mensagens seguidas na mesma conversa. */
  sameChatMs: [3_000, 8_000] as const,
  /** "Digitando…" proporcional ao tamanho do texto, entre 2 e 9 segundos. */
  typingMsPerChar: 55,
  typingMs: [2_000, 9_000] as const,
  /** Limites do conector (a plataforma também limita por dia). */
  perHour: 20,
  perDay: 60,
};

// ---------- Estado ----------

const log = pino({ level: process.env.LOG_LEVEL || 'silent' });
const store = new LocalStore(resolve(DATA, 'conector.sqlite'));
const platform = new Platform(URL_, KEY);

let sock: WASocket | null = null;
let status: WaLinkStatus = 'connecting';
/** Chaves de telefone das clientes cadastradas (vem da plataforma a cada minuto). */
let allow = new Set<string>();
let historyDays = 30;
/** Motivo para segurar os envios (o próprio WhatsApp limitou a conta). */
let paused: string | null = null;
/** Mensagens que saíram pela plataforma: não voltam como "mensagem vista". */
const platformSent = new Set<string>();
/** Mensagens nossas de conversas com clientes: só delas mandamos "entregue/lida". */
const tracked = new Set<string>();
const jidCache = new Map<string, string>();
let lastChat = '';
let retry = 0;
let pairingAsked = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = ([a, b]: readonly [number, number]) => a + Math.random() * (b - a);
const say = (...a: unknown[]) => console.log(new Date().toLocaleTimeString('pt-BR'), ...a);
const mask = (p: string | null | undefined) => (p ? `•••${p.slice(-4)}` : '?');
const myPhone = () => (sock?.user?.id ? (jidDecode(sock.user.id)?.user ?? null) : null);

const timers: NodeJS.Timeout[] = [];
let quitting = false;

/** Encerra com calma: no Windows, sair no meio de uma requisição derruba o Node com um erro feio. */
function quit(code: number) {
  if (quitting) return;
  quitting = true;
  for (const t of timers) clearInterval(t);
  try {
    sock?.end(undefined);
  } catch {
    // já fechado
  }
  process.exitCode = code;
  setTimeout(() => process.exit(code), 1500);
}

function platformError(e: unknown) {
  if (e instanceof KeyError) {
    console.error(e.message);
    return quit(1);
  }
  say('⚠ plataforma fora do ar ou sem internet:', e instanceof Error ? e.message : e);
}

async function hello(s: WaLinkStatus) {
  status = s;
  try {
    const cfg = await platform.hello({ status: s, phone: myPhone() });
    allow = new Set(cfg.phones);
    historyDays = cfg.historyDays;
  } catch (e) {
    platformError(e);
  }
}

// ---------- Mensagens que chegam (e as que a dona manda pelo celular) ----------

const tsOf = (m: WAMessage) => {
  const t = m.messageTimestamp;
  const n = typeof t === 'number' ? t : t ? Number(t.toString()) : 0;
  return n * 1000;
};

function contentOf(m: WAMessage): { kind: WaMessageKind; body: string | null } | null {
  const c = normalizeMessageContent(m.message);
  if (!c) return null;
  switch (getContentType(c)) {
    case 'conversation':
      return { kind: 'text', body: c.conversation ?? '' };
    case 'extendedTextMessage':
      return { kind: 'text', body: c.extendedTextMessage?.text ?? '' };
    case 'imageMessage':
      return { kind: 'image', body: c.imageMessage?.caption ?? null };
    case 'videoMessage':
      return { kind: 'video', body: c.videoMessage?.caption ?? null };
    case 'audioMessage':
      return { kind: 'audio', body: null };
    case 'documentMessage':
      return { kind: 'document', body: c.documentMessage?.caption ?? c.documentMessage?.fileName ?? null };
    case 'stickerMessage':
      return { kind: 'sticker', body: null };
    case 'contactMessage':
    case 'locationMessage':
      return { kind: 'other', body: null };
    default:
      // reações, enquetes, mensagens de sistema e de protocolo não entram
      return null;
  }
}

/** Número de quem conversa: pelo JID de telefone, pelo alternativo, ou pelo mapa LID→telefone que o Baileys aprendeu. */
async function phoneOf(key: WAMessageKey): Promise<string | null> {
  for (const jid of [key.remoteJid, key.remoteJidAlt]) if (jid && isPnUser(jid)) return jidDecode(jid)?.user ?? null;
  if (key.remoteJid && isLidUser(key.remoteJid) && sock) {
    const pn = await sock.signalRepository.lidMapping.getPNForLID(key.remoteJid).catch(() => null);
    if (pn) return jidDecode(pn)?.user ?? null;
  }
  return null;
}

let inbox: BridgeInbound[] = [];
let receipts: BridgeReceipt[] = [];

async function collect(messages: WAMessage[]) {
  const since = Date.now() - historyDays * 86400_000;
  for (const m of messages) {
    const jid = m.key.remoteJid;
    if (!jid || !m.key.id || isJidGroup(jid) || isJidBroadcast(jid) || isJidNewsletter(jid)) continue;
    if (m.key.fromMe && platformSent.has(m.key.id)) continue;
    const at = tsOf(m);
    if (!at || at < since) continue;
    const content = contentOf(m);
    if (!content) continue;
    const phone = await phoneOf(m.key);
    const k = phoneKey(phone);
    // Conversa que não é de cliente cadastrada: não sai do computador.
    if (!phone || !k || !allow.has(k)) continue;
    if (m.key.fromMe) tracked.add(m.key.id);
    inbox.push({ waId: m.key.id, phone, fromMe: Boolean(m.key.fromMe), kind: content.kind, body: content.body?.slice(0, 4000) ?? null, sentAt: new Date(at).toISOString() });
  }
}

async function flush() {
  while (inbox.length) {
    const batch = inbox.splice(0, 200);
    try {
      const r = await platform.messages(batch);
      if (r.saved) say(`💬 ${r.saved} mensagem(ns) de clientes gravada(s) na plataforma`);
    } catch (e) {
      inbox = [...batch, ...inbox];
      return platformError(e);
    }
  }
  if (receipts.length) {
    const batch = receipts.splice(0, 500);
    await platform.receipts(batch).catch((e) => ((receipts = [...batch, ...receipts]), platformError(e)));
  }
}

// ---------- Envio (só o que foi escrito na plataforma) ----------

async function resolveJid(phone: string) {
  const cached = jidCache.get(phone);
  if (cached) return cached;
  const tries = [phone];
  // Celular brasileiro antigo pode estar no WhatsApp sem o nono dígito.
  if (phone.startsWith('55') && phone.length === 13 && phone[4] === '9') tries.push(phone.slice(0, 4) + phone.slice(5));
  for (const p of tries) {
    const hit = (await sock!.onWhatsApp(p))?.find((x) => x.exists);
    if (hit) {
      jidCache.set(phone, hit.jid);
      return hit.jid;
    }
  }
  return null;
}

/** Tenta avisar a plataforma algumas vezes (se a mensagem saiu e a plataforma não souber, ela poderia ser reenviada). */
async function report(id: string, r: Parameters<Platform['report']>[1]) {
  for (let i = 0; i < 5; i++) {
    try {
      return await platform.report(id, r);
    } catch (e) {
      if (e instanceof KeyError) return platformError(e);
      await sleep(3000 * (i + 1));
    }
  }
}

const overLimit = () => store.sendsSince(3600_000) >= PACE.perHour || store.sendsSince(86400_000) >= PACE.perDay;

async function deliver(it: BridgeOutgoing) {
  const s = sock!;
  try {
    if (paused) throw new Error(paused);
    if (overLimit()) throw new Error(`Limite do conector (${PACE.perHour} por hora, ${PACE.perDay} por dia). Reenvie mais tarde.`);
    const jid = await resolveJid(it.phone);
    if (!jid) throw new Error('Esse número não tem WhatsApp.');
    // Pausa entre mensagens: curta na mesma conversa, maior ao trocar de conversa.
    const gap = rand(jid === lastChat ? PACE.sameChatMs : PACE.switchChatMs);
    const wait = store.lastSendAt() + gap - Date.now();
    if (wait > 0) await sleep(wait);
    // Abre a conversa, "digita" e envia.
    await s.presenceSubscribe(jid).catch(() => undefined);
    await sleep(rand([700, 1800]));
    let typing = Math.min(PACE.typingMs[1], Math.max(PACE.typingMs[0], it.body.length * PACE.typingMsPerChar)) + rand([0, 1200]);
    while (typing > 0) {
      await s.sendPresenceUpdate('composing', jid);
      const step = Math.min(typing, 8000); // o "digitando…" some em ~10 s se não for renovado
      await sleep(step);
      typing -= step;
    }
    await s.sendPresenceUpdate('paused', jid);
    const sent = await s.sendMessage(jid, { text: it.body });
    if (!sent?.key.id) throw new Error('O WhatsApp não confirmou o envio.');
    platformSent.add(sent.key.id);
    tracked.add(sent.key.id);
    store.saveSent(sent);
    store.recordSend();
    lastChat = jid;
    await report(it.id, { ok: true, waId: sent.key.id, sentAt: new Date().toISOString() });
    say(`✉ mensagem enviada para ${mask(it.phone)}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    say(`✖ não enviou para ${mask(it.phone)}: ${msg}`);
    await report(it.id, { ok: false, error: msg.slice(0, 300) });
  }
}

async function outboxLoop() {
  while (!quitting) {
    await sleep(rand([5_000, 9_000]));
    if (status !== 'online' || !sock || paused || overLimit()) continue;
    let items: BridgeOutgoing[];
    try {
      items = await platform.outbox();
    } catch (e) {
      platformError(e);
      continue;
    }
    if (!items.length) continue;
    // "Abre" o WhatsApp Web, envia e "fecha": fora disso o celular continua recebendo as notificações.
    await sock.sendPresenceUpdate('available').catch(() => undefined);
    for (const it of items) await deliver(it);
    await sleep(rand([1_500, 4_000]));
    await sock?.sendPresenceUpdate('unavailable').catch(() => undefined);
  }
}

// ---------- Conexão ----------

async function connect() {
  const { state, saveCreds } = store.authState();
  const s = makeWASocket({
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, log) },
    logger: log,
    browser: Browsers.appropriate('Desktop'),
    // Não aparece "online" ao conectar: o celular continua recebendo notificações.
    markOnlineOnConnect: false,
    // Só o histórico recente que o WhatsApp manda ao conectar (o filtro de 30 dias e de clientes vem depois).
    syncFullHistory: false,
    // Grupos, listas e canais nem são abertos.
    shouldIgnoreJid: (jid) => Boolean(isJidGroup(jid) || isJidBroadcast(jid) || isJidNewsletter(jid)),
    getMessage: async (key) => store.getSent(key.id),
  });
  sock = s;
  s.ev.on('creds.update', saveCreds);
  s.ev.on('connection.update', async (u) => {
    if (u.qr) {
      if (PAIR_PHONE && !s.authState.creds.registered && !pairingAsked) {
        pairingAsked = true;
        const code = await s.requestPairingCode(PAIR_PHONE);
        say(`Código para conectar: ${code}  (WhatsApp → Aparelhos conectados → Conectar aparelho → Conectar com número de telefone)`);
      } else if (!PAIR_PHONE) {
        say('Escaneie o QR no celular: WhatsApp → Aparelhos conectados → Conectar aparelho');
        qrcode.generate(u.qr, { small: true });
      }
      await hello('qr');
    }
    if (u.reachoutTimeLock) {
      paused = u.reachoutTimeLock.isActive
        ? `O WhatsApp limitou o envio desta conta até ${u.reachoutTimeLock.timeEnforcementEnds?.toLocaleString('pt-BR') ?? 'mais tarde'}. Envios pausados.`
        : null;
      if (paused) say('⏸', paused);
    }
    if (u.connection === 'open') {
      retry = 0;
      say(`✔ conectado como ${mask(myPhone())}. Gravando só conversas de ${allow.size} cliente(s) cadastrada(s).`);
      await hello('online');
    }
    if (u.connection === 'close') {
      const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        store.clearAuth();
        await hello('logged_out');
        say('Desconectado pelo celular. Rode de novo para conectar com um QR novo.');
        return quit(0);
      }
      if (code === DisconnectReason.connectionReplaced) {
        await hello('offline');
        say('Outro conector abriu com esta mesma sessão. Este aqui vai fechar.');
        return quit(1);
      }
      if (quitting) return;
      await hello('connecting');
      const delay = code === DisconnectReason.restartRequired ? 0 : Math.min(60_000, 2000 * 2 ** retry++);
      say(`… conexão caiu (${code ?? 'sem código'}), conectando de novo em ${Math.round(delay / 1000)} s`);
      setTimeout(() => void connect(), delay);
    }
  });
  s.ev.on('message-capping.update', (cap) => {
    if (cap.total_quota && cap.used_quota !== undefined) say(`ℹ WhatsApp: ${cap.used_quota} de ${cap.total_quota} conversas novas usadas neste período.`);
  });
  s.ev.on('messaging-history.set', ({ messages }) => void collect(messages));
  s.ev.on('messages.upsert', ({ messages }) => void collect(messages));
  s.ev.on('messages.update', (updates) => {
    for (const u of updates) {
      const id = u.key.id;
      const st = u.update.status;
      if (!u.key.fromMe || !id || st == null || !tracked.has(id)) continue;
      if (st >= proto.WebMessageInfo.Status.READ) receipts.push({ waId: id, status: 'read' });
      else if (st >= proto.WebMessageInfo.Status.DELIVERY_ACK) receipts.push({ waId: id, status: 'delivered' });
    }
  });
}

async function main() {
  say(`Conector do WhatsApp → ${new URL(URL_).host}`);
  // Só liga o WhatsApp depois que a plataforma aceitar a chave (e mandar a lista de clientes).
  for (let i = 0; ; i++) {
    try {
      const cfg = await platform.hello({ status: 'connecting', phone: null });
      allow = new Set(cfg.phones);
      historyDays = cfg.historyDays;
      break;
    } catch (e) {
      platformError(e);
      if (quitting) return;
      await sleep(Math.min(60_000, 3000 * 2 ** i));
    }
  }
  await connect();
  timers.push(setInterval(() => void hello(status), 60_000));
  timers.push(setInterval(() => void flush(), 3_000));
  void outboxLoop();
  const stop = async () => {
    say('Fechando o conector…');
    await flush();
    await hello('offline');
    quit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
}

void main();
