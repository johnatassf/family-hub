// WhatsApp da loja (#25): chave do conector, filtro de clientes, fila de envio, situação e pedido pela conversa.
import { SELF } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { type Session, ORIGIN, api, invite, json, ownerWith2fa, runMinuteCron, signUp } from './helpers';

let lari: Session;
let ana: Session;
let bid: string;
const base = () => `/api/store/b/${bid}`;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const daysAgo = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);

async function call(method: string, path: string, body?: unknown, s: Session = lari) {
  const res = await api(path, { method, session: s, body });
  if (res.status >= 300) throw new Error(`${method} ${path} ${res.status} ${await res.text()}`);
  return json(res);
}
const post = (path: string, body?: unknown) => call('POST', path, body ?? {});
const get = (path: string) => call('GET', path);

/** O conector: sem login, só com a chave (e o Origin do app, como qualquer POST da API). */
function bridge(key: string) {
  const go = (method: string, path: string, body?: unknown) =>
    SELF.fetch(`${ORIGIN}/api/connect/store/whatsapp${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, Origin: ORIGIN, 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.90' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return {
    raw: go,
    async call(method: string, path: string, body?: unknown) {
      const res = await go(method, path, body);
      if (res.status >= 300) throw new Error(`${method} ${path} ${res.status} ${await res.text()}`);
      return json(res);
    },
  };
}

const iso = (minutesAgo = 0) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

beforeEach(async () => {
  ana = await ownerWith2fa();
  await invite(ana, 'lari@teste.local');
  lari = await signUp('lari@teste.local', 'Larissa');
  bid = (await post('/api/store/businesses', { name: 'Lari Presentes' })).id;
});

describe('conector do WhatsApp', () => {
  it('chave só da dona; conector sem chave ou com chave antiga é recusado; sinal deixa a loja "online"', async () => {
    expect(await get(`${base()}/whatsapp`)).toMatchObject({ configured: false, online: false });
    // Ajudante não gera chave.
    await call('PUT', `${base()}/members/${ana.userId}`, { role: 'editor' });
    expect((await api(`${base()}/whatsapp/key`, { method: 'POST', session: ana })).status).toBe(403);

    const { key } = await post(`${base()}/whatsapp/key`);
    expect(key.startsWith(`${bid}.`)).toBe(true);
    expect((await bridge('nada').raw('POST', '/hello', { status: 'online' })).status).toBe(401);
    expect((await bridge(`${bid}.errada`).raw('POST', '/hello', { status: 'online' })).status).toBe(401);

    await post(`${base()}/customers`, { name: 'Clarita', phone: '(11) 98888-7777' });
    const cfg = await bridge(key).call('POST', '/hello', { status: 'online', phone: '5511912345678' });
    // A chave de telefone tira o nono dígito: 55 11 9xxxx-xxxx e 55 11 xxxx-xxxx são a mesma pessoa.
    expect(cfg).toEqual({ historyDays: 30, phones: ['551188887777'] });
    expect(await get(`${base()}/whatsapp`)).toMatchObject({ configured: true, online: true, status: 'online', phone: '5511912345678' });

    // Gerar de novo invalida a anterior.
    const { key: key2 } = await post(`${base()}/whatsapp/key`);
    expect((await bridge(key).raw('POST', '/hello', { status: 'online' })).status).toBe(401);
    expect((await bridge(key2).raw('POST', '/hello', { status: 'online' })).status).toBe(200);
  });

  it('só grava conversa de cliente cadastrada, dentro do histórico, sem repetir', async () => {
    const { key } = await post(`${base()}/whatsapp/key`);
    const clarita = (await post(`${base()}/customers`, { name: 'Clarita', phone: '11 98888-7777' })).id;
    const res = await bridge(key).call('POST', '/messages', {
      messages: [
        // número salvo sem o nono dígito no WhatsApp: é a Clarita
        { waId: 'A1', phone: '551188887777', fromMe: false, kind: 'text', body: 'Oi! Quero o Kaiak', sentAt: iso(30) },
        { waId: 'A2', phone: '5511988887777', fromMe: true, kind: 'text', body: 'Tenho sim', sentAt: iso(29) },
        { waId: 'A3', phone: '5511988887777', fromMe: false, kind: 'image', body: 'esse aqui', sentAt: iso(28) },
        // não é cliente: não entra
        { waId: 'B1', phone: '5521977776666', fromMe: false, kind: 'text', body: 'conversa pessoal', sentAt: iso(10) },
        // antiga demais: não entra
        { waId: 'A0', phone: '5511988887777', fromMe: false, kind: 'text', body: 'velha', sentAt: new Date(Date.now() - 40 * 86400_000).toISOString() },
      ],
    });
    expect(res).toEqual({ saved: 3, skipped: 2 });
    // repetida (o histórico pode vir de novo) não duplica
    expect(await bridge(key).call('POST', '/messages', { messages: [{ waId: 'A1', phone: '5511988887777', fromMe: false, kind: 'text', body: 'Oi! Quero o Kaiak', sentAt: iso(30) }] })).toEqual({ saved: 0, skipped: 1 });

    const msgs = await get(`${base()}/customers/${clarita}/messages`);
    expect(msgs.map((m: { direction: string; kind: string; body: string; status: string }) => [m.direction, m.kind, m.body, m.status])).toEqual([
      ['in', 'text', 'Oi! Quero o Kaiak', 'received'],
      ['out', 'text', 'Tenho sim', 'sent'],
      ['in', 'image', 'esse aqui', 'received'],
    ]);
  });

  it('envio pela plataforma: fila → conector envia → entregue → lida; falha volta para reenviar', async () => {
    const clarita = (await post(`${base()}/customers`, { name: 'Clarita', phone: '11 98888-7777' })).id;
    const semFone = (await post(`${base()}/customers`, { name: 'Sem fone' })).id;
    // sem conector, não enfileira
    expect((await api(`${base()}/customers/${clarita}/messages`, { method: 'POST', session: lari, body: { body: 'Oi' } })).status).toBe(409);
    const { key } = await post(`${base()}/whatsapp/key`);
    const b = bridge(key);
    expect((await api(`${base()}/customers/${semFone}/messages`, { method: 'POST', session: lari, body: { body: 'Oi' } })).status).toBe(400);

    const m = await post(`${base()}/customers/${clarita}/messages`, { body: 'Oi Clarita, chegou seu Kaiak!' });
    expect(m).toMatchObject({ direction: 'out', status: 'queued' });
    const out = await b.call('GET', '/outbox');
    expect(out).toEqual([{ id: m.id, phone: '5511988887777', body: 'Oi Clarita, chegou seu Kaiak!' }]);
    expect(await b.call('GET', '/outbox')).toEqual([]); // já está "enviando"
    await b.call('POST', `/outbox/${m.id}`, { ok: true, waId: 'W1', sentAt: iso() });
    // o conector também vê a própria mensagem no WhatsApp: não duplica
    await b.call('POST', '/messages', { messages: [{ waId: 'W1', phone: '5511988887777', fromMe: true, kind: 'text', body: 'Oi Clarita, chegou seu Kaiak!', sentAt: iso() }] });
    await b.call('POST', '/receipts', { updates: [{ waId: 'W1', status: 'read' }] });
    await b.call('POST', '/receipts', { updates: [{ waId: 'W1', status: 'delivered' }] }); // não volta
    let msgs = await get(`${base()}/customers/${clarita}/messages`);
    expect(msgs.map((x: { status: string }) => x.status)).toEqual(['read']);

    const m2 = await post(`${base()}/customers/${clarita}/messages`, { body: 'Segunda' });
    await b.call('GET', '/outbox');
    await b.call('POST', `/outbox/${m2.id}`, { ok: false, error: 'sem internet' });
    msgs = await get(`${base()}/customers/${clarita}/messages`);
    expect(msgs.at(-1)).toMatchObject({ status: 'failed', error: 'sem internet' });
    await post(`${base()}/messages/${m2.id}/retry`);
    expect((await b.call('GET', '/outbox')).map((x: { id: string }) => x.id)).toEqual([m2.id]);
  });

  it('registrar pedido pela conversa: a IA lê só as mensagens escolhidas e o de-para vem do cadastro e da revista', async () => {
    const kaiak = (await post(`${base()}/products`, { kind: 'product', name: 'Kaiak Masculino', brand: 'Natura', sku: '171117', priceCents: 12000, stockQty: 2 })).id;
    // revista em vigor com o Ekos
    const cat = await post(`${base()}/catalogs`, { brand: 'Natura', title: 'Natura 18', fileName: 'r.pdf', pages: 2 });
    const pdf = `%PDF-1.4 teste\n${JSON.stringify({
      items: [{ page: 1, code: '88001', name: 'Ekos Castanha Polpa Hidratante', size: '400 ml', price: 59.9, regular_price: null, discount_pct: null, promo: null, is_promo: false }],
      cycle: { name: 'Ciclo 18', start: daysAgo(2), end: daysAgo(-18) },
    })}`;
    await SELF.fetch(`${ORIGIN}${base()}/catalogs/${cat.id}/parts/1`, {
      method: 'PUT',
      body: pdf,
      headers: { 'Content-Type': 'application/pdf', Origin: ORIGIN, Cookie: lari.cookie, 'cf-connecting-ip': '198.51.100.77' },
    });
    // A leitura é do servidor, na rotina a cada minuto.
    await runMinuteCron();

    const clarita = (await post(`${base()}/customers`, { name: 'Clarita', phone: '11 98888-7777' })).id;
    const { key } = await post(`${base()}/whatsapp/key`);
    // No modo de teste a "IA" lê o JSON escrito na conversa.
    const said = JSON.stringify({
      items: [
        { description: 'Kaiak', code: '171117', brand: 'Natura', qty: 1, unit_price: null },
        { description: 'Ekos castanha polpa', code: null, brand: 'Natura', qty: 2, unit_price: 59.9 },
      ],
    });
    await bridge(key).call('POST', '/messages', {
      messages: [
        { waId: 'C1', phone: '5511988887777', fromMe: false, kind: 'text', body: `quero ${said}`, sentAt: iso(5) },
        { waId: 'C2', phone: '5511988887777', fromMe: true, kind: 'text', body: 'Anotado!', sentAt: iso(4) },
      ],
    });
    const ids = (await get(`${base()}/customers/${clarita}/messages`)).map((m: { id: string }) => m.id);
    expect((await api(`${base()}/customers/${clarita}/chat-order`, { method: 'POST', session: lari, body: { messageIds: [] } })).status).toBe(400);
    const { items } = await post(`${base()}/customers/${clarita}/chat-order`, { messageIds: ids });
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ description: 'Kaiak', qty: 1 });
    expect(items[0].candidates[0]).toMatchObject({ kind: 'product', productId: kaiak, stockQty: 2, score: 100 });
    expect(items[1]).toMatchObject({ qty: 2, unitPriceCents: 5990 });
    expect(items[1].candidates[0]).toMatchObject({ kind: 'offer', name: 'Ekos Castanha Polpa Hidratante', priceCents: 5990, cycleName: 'Ciclo 18' });
  });
});
