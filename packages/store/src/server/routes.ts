import { Hono } from 'hono';
import { z } from 'zod';
import { fail, parseJson } from '@familia/core';
import { CATALOG_PART_PAGES, CATEGORIES, MAX_INSTALLMENTS, PAYMENT_METHODS } from '../shared';
import { type StoreEnv, requireBusiness, todayBR } from './access';
import * as ai from './ai';
import * as brands from './brands';
import * as catalog from './catalog';
import * as catalogs from './catalogs';
import * as insights from './insights';
import * as orders from './orders';
import * as svc from './service';
import * as wa from './whatsapp';

const id = z.string().min(1).max(100);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use AAAA-MM');
const money = z.number().int().min(0).max(1_000_000_000);
const text = (max: number) => z.string().trim().max(max);

const productSchema = z
  .object({
    kind: z.enum(['product', 'kit', 'supply']),
    name: text(120).min(1),
    brand: text(40).nullable().optional(),
    category: z.enum(CATEGORIES).nullable().optional(),
    sku: text(40).nullable().optional(),
    costCents: money.nullable().optional(),
    priceCents: money.nullable().optional(),
    stockQty: z.number().int().min(-100000).max(100000).nullable().optional(),
    minStock: z.number().int().min(0).max(100000).nullable().optional(),
    active: z.boolean().optional(),
    notes: text(500).nullable().optional(),
    size: text(40).nullable().optional(),
    durationDays: z.number().int().min(1).max(730).nullable().optional(),
    needsReview: z.boolean().optional(),
  })
  .strict();

const customerSchema = z
  .object({
    name: text(120).min(1),
    phone: z.string().trim().regex(/^[\d\s()+-]{8,20}$/, 'telefone inválido').nullable().optional(),
    birthday: z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'use MM-DD').nullable().optional(),
    notes: text(500).nullable().optional(),
  })
  .strict();

/** Fiado parcelado: data e valor de cada parcela (a soma é conferida no serviço). */
const installmentsSchema = z
  .array(z.object({ dueDate: day, amountCents: money.min(1) }).strict())
  .max(MAX_INSTALLMENTS)
  .nullable()
  .optional();

const saleSchema = z
  .object({
    date: day,
    customerId: id.nullable().optional(),
    items: z
      .array(
        z
          .object({
            id: id.optional(),
            productId: id.nullable().optional(),
            description: text(200).nullable().optional(),
            qty: z.number().int().min(1).max(1000),
            unitPriceCents: money,
            stockIn: z.number().int().min(1).max(1000).nullable().optional(),
            capStock: z.boolean().optional(),
            unitCostCents: money.nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(60),
    discountCents: money.optional(),
    paymentMethod: z.enum(PAYMENT_METHODS),
    dueDate: day.nullable().optional(),
    installments: installmentsSchema,
    notes: text(500).nullable().optional(),
  })
  .strict();

const paymentSchema = z.object({ amountCents: money.min(1), date: day.optional(), method: z.enum(PAYMENT_METHODS).exclude(['fiado']).default('pix') }).strict();

const payableSchema = z
  .object({
    supplier: text(80).min(1),
    description: text(200).nullable().optional(),
    dueDate: day,
    amountCents: money.min(1),
    status: z.enum(['open', 'paid']).optional(),
    paidCents: money.nullable().optional(),
    paidDate: day.nullable().optional(),
    shared: z.boolean().optional(),
    notes: text(500).nullable().optional(),
  })
  .strict();

const cell = z.union([z.string().max(2000), z.number(), z.null()]);
const workbookSchema = z.object({ sheets: z.record(z.string().max(100), z.array(z.array(cell).max(50)).max(5000)) }).strict();

export function storeRoutes() {
  const r = new Hono<StoreEnv>();

  // Empresas da pessoa (onde ela é membro) e criação da loja.
  r.get('/businesses', async (c) => c.json(await svc.listBusinesses(c.env.DB, c.var.ctx)));
  r.post('/businesses', async (c) => {
    const { name } = await parseJson(c.req.raw, z.object({ name: text(80).min(2) }).strict());
    return c.json(await svc.createBusiness(c.env.DB, c.var.ctx, name), 201);
  });

  const b = new Hono<StoreEnv>();
  b.use('*', requireBusiness);

  /** Exclui a loja inteira (só a dona, confirmando o nome). */
  b.delete('/', async (c) => {
    const { confirmName } = await parseJson(c.req.raw, z.object({ confirmName: text(80) }).strict());
    await svc.deleteBusiness(c.env.DB, c.var.biz, c.var.ctx.householdId, confirmName, c.env);
    return c.json({ ok: true });
  });

  b.get('/members', async (c) => c.json(await svc.listMembers(c.env.DB, c.var.biz)));
  b.put('/members/:userId', async (c) => {
    const { role } = await parseJson(c.req.raw, z.object({ role: z.enum(['editor', 'viewer']) }).strict());
    await svc.setMember(c.env.DB, c.var.biz, c.var.ctx.householdId, c.req.param('userId'), role);
    return c.json({ ok: true });
  });
  b.delete('/members/:userId', async (c) => {
    await svc.removeMember(c.env.DB, c.var.biz, c.req.param('userId'));
    return c.json({ ok: true });
  });

  b.get('/dashboard', async (c) => {
    const m = month.safeParse(c.req.query('month'));
    return c.json(await svc.dashboard(c.env.DB, c.var.biz, m.success ? m.data : todayBR().slice(0, 7)));
  });

  b.get('/products', async (c) => c.json(await svc.listProducts(c.env.DB, c.var.biz)));
  b.post('/products', async (c) => c.json(await svc.createProduct(c.env.DB, c.var.biz, await parseJson(c.req.raw, productSchema)), 201));
  b.patch('/products/:id', async (c) => {
    await svc.updateProduct(c.env.DB, c.var.biz, c.req.param('id'), await parseJson(c.req.raw, productSchema.omit({ kind: true }).partial()));
    return c.json({ ok: true });
  });
  b.put('/products/:id/components', async (c) => {
    const body = await parseJson(c.req.raw, z.object({ components: z.array(z.object({ componentId: id, qty: z.number().int().min(1).max(100) }).strict()).max(40) }).strict());
    await svc.setKitComponents(c.env.DB, c.var.biz, c.req.param('id'), body.components);
    return c.json({ ok: true });
  });
  b.post('/products/:id/stock', async (c) => {
    const body = await parseJson(
      c.req.raw,
      z.object({ delta: z.number().int().min(-100000).max(100000).refine((v) => v !== 0, 'quantidade não pode ser zero'), reason: z.enum(['purchase', 'adjust']), unitCostCents: money.nullable().optional() }).strict(),
    );
    return c.json(await svc.moveStock(c.env.DB, c.var.biz, c.req.param('id'), body));
  });

  b.get('/customers', async (c) => {
    const q = c.req.query();
    const f = day.safeParse(q.from);
    const t = day.safeParse(q.to);
    return c.json(await svc.listCustomers(c.env.DB, c.var.biz, { from: f.success ? f.data : undefined, to: t.success ? t.data : undefined, brand: q.brand?.slice(0, 40) || undefined }));
  });
  b.post('/customers', async (c) => c.json(await svc.createCustomer(c.env.DB, c.var.biz, await parseJson(c.req.raw, customerSchema)), 201));
  b.patch('/customers/:id', async (c) => {
    await svc.updateCustomer(c.env.DB, c.var.biz, c.req.param('id'), await parseJson(c.req.raw, customerSchema.partial()));
    return c.json({ ok: true });
  });

  b.get('/sales', async (c) => {
    const q = c.req.query();
    const m = month.safeParse(q.month);
    const s = z.enum(['paid', 'open', 'canceled']).safeParse(q.status);
    const cid = id.safeParse(q.customerId);
    const f = day.safeParse(q.from);
    const t = day.safeParse(q.to);
    return c.json(await svc.listSales(c.env.DB, c.var.biz, { month: m.success ? m.data : undefined, status: s.success ? s.data : undefined, customerId: cid.success ? cid.data : undefined, from: f.success ? f.data : undefined, to: t.success ? t.data : undefined }));
  });
  b.post('/sales', async (c) => c.json(await svc.createSale(c.env.DB, c.var.biz, await parseJson(c.req.raw, saleSchema)), 201));
  b.put('/sales/:id', async (c) => c.json(await svc.updateSale(c.env.DB, c.var.biz, c.req.param('id'), await parseJson(c.req.raw, saleSchema))));
  b.post('/sales/:id/payments', async (c) => {
    const p = await parseJson(c.req.raw, paymentSchema);
    return c.json(await svc.addPayment(c.env.DB, c.var.biz, c.req.param('id'), { amountCents: p.amountCents, date: p.date ?? todayBR(), method: p.method }), 201);
  });
  b.post('/sales/:id/cancel', async (c) => {
    await svc.cancelSale(c.env.DB, c.var.biz, c.req.param('id'));
    return c.json({ ok: true });
  });

  b.get('/payables', async (c) => {
    const s = z.enum(['open', 'paid']).safeParse(c.req.query('status'));
    return c.json(await svc.listPayables(c.env.DB, c.var.biz, s.success ? s.data : undefined));
  });
  b.post('/payables', async (c) => c.json(await svc.createPayable(c.env.DB, c.var.biz, await parseJson(c.req.raw, payableSchema)), 201));
  b.post('/payables/batch', async (c) => {
    const body = await parseJson(c.req.raw, z.object({ items: z.array(payableSchema).min(1).max(24) }).strict());
    return c.json(await svc.createPayables(c.env.DB, c.var.biz, body.items), 201);
  });
  b.patch('/payables/:id', async (c) => {
    await svc.updatePayable(c.env.DB, c.var.biz, c.req.param('id'), await parseJson(c.req.raw, payableSchema.partial()));
    return c.json({ ok: true });
  });
  b.delete('/payables/:id', async (c) => {
    await svc.deletePayable(c.env.DB, c.var.biz, c.req.param('id'));
    return c.json({ ok: true });
  });

  b.post('/import', async (c) => {
    const wb = await parseJson(c.req.raw, workbookSchema);
    return c.json(await svc.importSpreadsheet(c.env.DB, c.var.biz, wb, c.var.ctx.householdId), 201);
  });

  registerOrderRoutes(b);
  registerCatalogRoutes(b);
  registerInsightRoutes(b);
  registerWhatsAppRoutes(b);
  r.route('/b/:bid', b);
  return r;
}

// ---------- WhatsApp (#25) ----------

const WA_KINDS = ['text', 'image', 'video', 'audio', 'document', 'sticker', 'other'] as const;
const WA_STATUS = ['offline', 'qr', 'connecting', 'online', 'logged_out'] as const;

function registerWhatsAppRoutes(b: Hono<StoreEnv>) {
  b.get('/whatsapp', async (c) => c.json(await wa.getLink(c.env.DB, c.var.biz)));
  b.post('/whatsapp/key', async (c) => c.json(await wa.createKey(c.env.DB, c.var.biz), 201));
  b.delete('/whatsapp', async (c) => {
    await wa.removeLink(c.env.DB, c.var.biz);
    return c.json({ ok: true });
  });
  b.get('/customers/:cid/messages', async (c) => c.json(await wa.customerMessages(c.env.DB, c.var.biz, c.req.param('cid'))));
  b.post('/customers/:cid/messages', async (c) => {
    const { body } = await parseJson(c.req.raw, z.object({ body: text(4000).min(1) }).strict());
    return c.json(await wa.sendToCustomer(c.env.DB, c.var.biz, c.req.param('cid'), body), 201);
  });
  b.post('/messages/:id/retry', async (c) => {
    await wa.retryMessage(c.env.DB, c.var.biz, c.req.param('id'));
    return c.json({ ok: true });
  });
  b.delete('/messages/:id', async (c) => {
    await wa.cancelQueued(c.env.DB, c.var.biz, c.req.param('id'));
    return c.json({ ok: true });
  });
  b.post('/customers/:cid/chat-order', async (c) => {
    const { messageIds } = await parseJson(c.req.raw, z.object({ messageIds: z.array(id).min(1).max(80) }).strict());
    return c.json(await wa.chatOrder(c.env, c.env.DB, c.var.biz, c.req.param('cid'), messageIds));
  });
}

/**
 * Rotas do conector do WhatsApp (o programa no computador da dona). Não usam login: a chave do conector
 * (Authorization: Bearer) diz de qual loja é. Montadas em /api/connect/store/whatsapp.
 */
export function storeConnectRoutes() {
  const r = new Hono<{ Bindings: StoreEnv['Bindings']; Variables: { bid: string } }>();
  r.use('/whatsapp/*', async (c, next) => {
    c.set('bid', await wa.bridgeAuth(c.env.DB, c.req.header('authorization')));
    await next();
  });
  r.post('/whatsapp/hello', async (c) => {
    const body = await parseJson(c.req.raw, z.object({ status: z.enum(WA_STATUS), phone: text(20).nullable().optional() }).strict());
    return c.json(await wa.bridgeHello(c.env.DB, c.var.bid, body));
  });
  r.get('/whatsapp/outbox', async (c) => c.json(await wa.bridgeOutbox(c.env.DB, c.var.bid)));
  r.post('/whatsapp/outbox/:id', async (c) => {
    const body = await parseJson(
      c.req.raw,
      z.object({ ok: z.boolean(), waId: text(128).nullable().optional(), error: text(300).nullable().optional(), sentAt: z.string().datetime().nullable().optional() }).strict(),
    );
    await wa.bridgeReport(c.env.DB, c.var.bid, c.req.param('id'), body);
    return c.json({ ok: true });
  });
  r.post('/whatsapp/messages', async (c) => {
    const { messages } = await parseJson(
      c.req.raw,
      z
        .object({
          messages: z
            .array(
              z
                .object({
                  waId: text(128).min(1),
                  phone: text(20).min(8),
                  fromMe: z.boolean(),
                  kind: z.enum(WA_KINDS),
                  body: z.string().max(4000).nullable(),
                  sentAt: z.string().datetime(),
                })
                .strict(),
            )
            .max(200),
        })
        .strict(),
    );
    return c.json(await wa.ingestMessages(c.env.DB, c.var.bid, messages));
  });
  r.post('/whatsapp/receipts', async (c) => {
    const { updates } = await parseJson(
      c.req.raw,
      z.object({ updates: z.array(z.object({ waId: text(128).min(1), status: z.enum(['delivered', 'read']) }).strict()).max(500) }).strict(),
    );
    await wa.bridgeReceipts(c.env.DB, c.var.bid, updates);
    return c.json({ ok: true });
  });
  return r;
}

// ---------- Fase 2: pedidos, pedido à marca, recebimento, entrega e IA ----------

const brand = text(40);
const orderItemSchema = z
  .object({
    productId: id.nullable().optional(),
    brand: brand.nullable().optional(),
    code: text(40).nullable().optional(),
    description: text(200).min(1),
    qty: z.number().int().min(1).max(1000),
    unitPriceCents: money.nullable().optional(),
    unitCostCents: money.nullable().optional(),
    notes: text(500).nullable().optional(),
  })
  .strict();

function registerOrderRoutes(b: Hono<StoreEnv>) {
  b.get('/orders', async (c) => {
    const cid = id.safeParse(c.req.query('customerId'));
    return c.json(await orders.listOrderItems(c.env.DB, c.var.biz, { customerId: cid.success ? cid.data : undefined, all: c.req.query('all') === '1' }));
  });
  b.post('/orders', async (c) => {
    const body = await parseJson(
      c.req.raw,
      z.object({ customerId: id.nullable().optional(), cycle: text(20).nullable().optional(), items: z.array(orderItemSchema).min(1).max(100) }).strict(),
    );
    return c.json(await orders.createOrder(c.env.DB, c.var.biz, body), 201);
  });
  b.patch('/orders/items/:id', async (c) => {
    const body = await parseJson(
      c.req.raw,
      orderItemSchema
        .partial()
        .extend({ status: z.enum(['pending', 'unavailable', 'canceled']).optional(), customerId: id.nullable().optional(), cycle: text(20).nullable().optional() })
        .strict(),
    );
    await orders.updateOrderItem(c.env.DB, c.var.biz, c.req.param('id'), body);
    return c.json({ ok: true });
  });

  b.get('/brand-orders', async (c) => c.json(await orders.listBrandOrders(c.env.DB, c.var.biz)));
  b.post('/brand-orders', async (c) => {
    const body = await parseJson(
      c.req.raw,
      z
        .object({
          brand: text(40).min(1),
          cycle: text(20).nullable().optional(),
          date: day,
          itemIds: z.array(id).min(1).max(300),
          notes: text(500).nullable().optional(),
          bills: z.array(z.object({ dueDate: day, amountCents: money.min(1) }).strict()).max(12).optional(),
        })
        .strict(),
    );
    return c.json(await orders.placeBrandOrder(c.env.DB, c.var.biz, body), 201);
  });
  b.delete('/brand-orders/:id', async (c) => {
    await orders.undoBrandOrder(c.env.DB, c.var.biz, c.req.param('id'));
    return c.json({ ok: true });
  });
  b.post('/brand-orders/:id/receive', async (c) => {
    const body = await parseJson(
      c.req.raw,
      z
        .object({
          date: day,
          arrived: z.array(z.object({ itemId: id, unitCostCents: money.nullable().optional(), readAs: text(200).nullable().optional() }).strict()).max(300),
          extras: z
            .array(z.object({ description: text(200).min(1), code: text(40).nullable().optional(), qty: z.number().int().min(1).max(1000), unitCostCents: money.nullable().optional(), unitPriceCents: money.nullable().optional() }).strict())
            .max(100)
            .optional(),
        })
        .strict(),
    );
    return c.json(await orders.receiveBrandOrder(c.env.DB, c.var.biz, c.req.param('id'), body));
  });

  b.post('/deliveries', async (c) => {
    const body = await parseJson(
      c.req.raw,
      z
        .object({
          customerId: id,
          itemIds: z.array(id).min(1).max(100),
          paymentMethod: z.enum(PAYMENT_METHODS),
          dueDate: day.nullable().optional(),
          installments: installmentsSchema,
          discountCents: money.optional(),
          date: day.optional(),
        })
        .strict(),
    );
    return c.json(await orders.deliverItems(c.env.DB, c.var.biz, body), 201);
  });

  // Arquivo em base64: foto (já reduzida no aparelho) ou PDF de até ~4 MB.
  b.post('/ai/read', async (c) => {
    const body = await parseJson(
      c.req.raw,
      z.object({ mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']), data: z.string().min(10).max(6_000_000) }).strict(),
    );
    return c.json(await ai.readReceipt(c.env, c.env.DB, c.var.biz, body));
  });
  b.get('/ai/usage', async (c) => c.json(await ai.aiUsage(c.env, c.env.DB, c.var.biz, todayBR().slice(0, 7))));
}

// ---------- Marcas, ciclos, configurações, catálogo e revista ----------

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'cor inválida');
const brandSchema = z
  .object({
    name: text(40).min(1),
    color: hex.nullable().optional(),
    active: z.boolean().optional(),
    cycleDays: z.number().int().min(1).max(120).nullable().optional(),
    billDays: z.number().int().min(0).max(120).nullable().optional(),
    marginPct: z.number().min(0).max(95).nullable().optional(),
    minOrderCents: money.nullable().optional(),
    minOrderPoints: z.number().int().min(0).max(100000).nullable().optional(),
    keywords: text(300).nullable().optional(),
  })
  .strict();

const cycleSchema = z
  .object({ brandId: id, name: text(40).min(1), startDate: day, endDate: day, orderDeadline: day.nullable().optional(), notes: text(300).nullable().optional() })
  .strict();

const settingsSchema = z
  .object({
    goneDays: z.number().int().min(7).max(730).optional(),
    leadDays: z.number().int().min(0).max(60).optional(),
    categoryDays: z.record(text(60), z.number().int().min(1).max(730)).optional(),
  })
  .strict();

/** Corpo binário (foto ou parte do PDF), com limite de tamanho. */
async function binaryBody(req: Request, max: number) {
  const tooBig = () => fail(413, 'VALIDATION', `Arquivo grande demais (até ${Math.round(max / 1024 / 1024)} MB).`);
  if (Number(req.headers.get('content-length') ?? 0) > max) tooBig();
  const buf = await req.arrayBuffer();
  if (buf.byteLength > max) tooBig();
  return buf;
}

const fileResponse = (f: { body: ReadableStream | ArrayBuffer; contentType: string } | null) =>
  f
    ? new Response(f.body, { headers: { 'Content-Type': f.contentType, 'Cache-Control': 'private, max-age=300' } })
    : Response.json({ error: 'Arquivo não encontrado.', code: 'NOT_FOUND' }, { status: 404 });

const partNumber = (v: string) => z.coerce.number().int().min(1).max(100).parse(v);

function registerCatalogRoutes(b: Hono<StoreEnv>) {
  b.get('/brands', async (c) => c.json(await brands.listBrands(c.env.DB, c.var.biz)));
  b.post('/brands', async (c) => c.json(await brands.createBrand(c.env.DB, c.var.biz, await parseJson(c.req.raw, brandSchema)), 201));
  b.patch('/brands/:id', async (c) => {
    await brands.updateBrand(c.env.DB, c.var.biz, c.req.param('id'), await parseJson(c.req.raw, brandSchema.partial()));
    return c.json({ ok: true });
  });

  b.get('/cycles', async (c) => c.json(await brands.listCycles(c.env.DB, c.var.biz)));
  b.get('/cycles/suggest', async (c) => {
    const bid = id.safeParse(c.req.query('brandId'));
    if (!bid.success) fail(400, 'VALIDATION', 'Escolha a marca.');
    return c.json(await brands.suggestCycle(c.env.DB, c.var.biz, bid.data!));
  });
  b.post('/cycles', async (c) => c.json(await brands.createCycle(c.env.DB, c.var.biz, await parseJson(c.req.raw, cycleSchema)), 201));
  b.patch('/cycles/:id', async (c) => {
    await brands.updateCycle(c.env.DB, c.var.biz, c.req.param('id'), await parseJson(c.req.raw, cycleSchema.partial()));
    return c.json({ ok: true });
  });
  b.delete('/cycles/:id', async (c) => {
    await brands.deleteCycle(c.env.DB, c.var.biz, c.req.param('id'));
    return c.json({ ok: true });
  });

  b.get('/settings', async (c) => c.json(await brands.getSettings(c.env.DB, c.var.biz.businessId)));
  b.patch('/settings', async (c) => c.json(await brands.updateSettings(c.env.DB, c.var.biz, await parseJson(c.req.raw, settingsSchema))));

  // Cadastro pela nota / PDF / foto da compra, já conferido na tela.
  b.post('/products/import', async (c) => {
    const body = await parseJson(
      c.req.raw,
      z
        .object({
          brand: text(40).nullable().optional(),
          addStock: z.boolean(),
          items: z
            .array(
              z
                .object({
                  productId: id.nullable().optional(),
                  name: text(120).min(1),
                  code: text(40).nullable().optional(),
                  readAs: text(200).nullable().optional(),
                  qty: z.number().int().min(0).max(10000),
                  unitCostCents: money.nullable().optional(),
                  priceCents: money.nullable().optional(),
                  category: z.enum(CATEGORIES).nullable().optional(),
                  size: text(40).nullable().optional(),
                })
                .strict(),
            )
            .min(1)
            .max(300),
        })
        .strict(),
    );
    return c.json(await catalog.importProducts(c.env.DB, c.var.biz, body), 201);
  });

  // Catálogo: apelidos, juntar duplicados e foto.
  b.put('/products/:id/aliases', async (c) => {
    const { aliases } = await parseJson(c.req.raw, z.object({ aliases: z.array(text(200)).max(30) }).strict());
    await catalog.setAliases(c.env.DB, c.var.biz, c.req.param('id'), aliases);
    return c.json({ ok: true });
  });
  b.post('/products/:id/merge', async (c) => {
    const { intoId } = await parseJson(c.req.raw, z.object({ intoId: id }).strict());
    await catalog.mergeProducts(c.env.DB, c.var.biz, c.req.param('id'), intoId);
    return c.json({ ok: true });
  });
  b.get('/products/:id/photo', async (c) => fileResponse(await catalog.getPhoto(c.env, c.env.DB, c.var.biz, c.req.param('id'))));
  b.put('/products/:id/photo', async (c) => {
    const body = await binaryBody(c.req.raw, 2 * 1024 * 1024);
    await catalog.setPhoto(c.env, c.env.DB, c.var.biz, c.req.param('id'), body, c.req.header('content-type') ?? '');
    return c.json({ ok: true });
  });
  b.delete('/products/:id/photo', async (c) => {
    await catalog.removePhoto(c.env, c.env.DB, c.var.biz, c.req.param('id'));
    return c.json({ ok: true });
  });
  b.post('/customers/:id/merge', async (c) => {
    const { intoId } = await parseJson(c.req.raw, z.object({ intoId: id }).strict());
    await svc.mergeCustomers(c.env.DB, c.var.biz, c.req.param('id'), intoId);
    return c.json({ ok: true });
  });

  // Revista: cria, recebe cada parte (PDF já cortado no navegador), põe na fila de leitura e liga os itens aos produtos.
  b.get('/catalogs', async (c) => c.json(await catalogs.listCatalogs(c.env.DB, c.var.biz)));
  // Para o aviso de revista pronta (o app consulta enquanto há partes na fila).
  b.get('/catalog-news', async (c) => c.json(await catalogs.catalogNews(c.env.DB, c.var.biz)));
  b.post('/catalogs', async (c) => {
    const body = await parseJson(
      c.req.raw,
      z.object({ brand: text(40).min(1), cycleId: id.nullable().optional(), title: text(120).min(1), fileName: text(200).nullable().optional(), pages: z.number().int().min(1).max(600) }).strict(),
    );
    return c.json(await catalogs.createCatalog(c.env, c.env.DB, c.var.biz, { ...body, partPages: CATALOG_PART_PAGES }), 201);
  });
  b.delete('/catalogs/:id', async (c) => {
    await catalogs.deleteCatalog(c.env, c.env.DB, c.var.biz, c.req.param('id'));
    return c.json({ ok: true });
  });
  b.put('/catalogs/:id/parts/:part', async (c) => {
    if (c.req.header('content-type') !== 'application/pdf') fail(415, 'VALIDATION', 'Envie a parte da revista em PDF.');
    const pdf = await binaryBody(c.req.raw, 24 * 1024 * 1024);
    return c.json(await catalogs.uploadPart(c.env, c.env.DB, c.var.biz, c.req.param('id'), partNumber(c.req.param('part')), pdf));
  });
  b.post('/catalogs/:id/parts/:part/read', async (c) => c.json(await catalogs.rereadPart(c.env.DB, c.var.biz, c.req.param('id'), partNumber(c.req.param('part')))));
  b.post('/catalogs/:id/reread', async (c) => {
    const { all } = await parseJson(c.req.raw, z.object({ all: z.boolean().optional() }).strict());
    return c.json(await catalogs.rereadCatalog(c.env.DB, c.var.biz, c.req.param('id'), all ?? false));
  });
  b.post('/catalogs/:id/seen', async (c) => {
    await catalogs.markCatalogSeen(c.env.DB, c.var.biz, c.req.param('id'));
    return c.json({ ok: true });
  });
  b.get('/catalogs/:id/parts/:part/file', async (c) => fileResponse(await catalogs.partFile(c.env, c.env.DB, c.var.biz, c.req.param('id'), partNumber(c.req.param('part')))));
  b.put('/catalogs/:id/cycle', async (c) => {
    const body = await parseJson(
      c.req.raw,
      z.object({ cycleId: id.nullable().optional(), name: text(40).nullable().optional(), startDate: day.nullable().optional(), endDate: day.nullable().optional() }).strict(),
    );
    return c.json(await catalogs.setCatalogCycle(c.env.DB, c.var.biz, c.req.param('id'), body));
  });
  b.get('/catalog-offers', async (c) => c.json(await catalogs.activeOffers(c.env.DB, c.var.biz)));
  b.get('/catalogs/:id/items', async (c) => c.json(await catalogs.listCatalogItems(c.env.DB, c.var.biz, c.req.param('id'))));
  b.post('/catalogs/:id/relink', async (c) => c.json(await catalogs.relinkCatalog(c.env.DB, c.var.biz, c.req.param('id'))));
  b.patch('/catalog-items/:id', async (c) => {
    const { productId } = await parseJson(c.req.raw, z.object({ productId: id.nullable() }).strict());
    await catalogs.linkItem(c.env.DB, c.var.biz, c.req.param('id'), productId);
    return c.json({ ok: true });
  });
  b.post('/catalog-items/:id/product', async (c) => {
    const { category } = await parseJson(c.req.raw, z.object({ category: z.enum(CATEGORIES).nullable().optional() }).strict());
    return c.json(await catalogs.productFromItem(c.env.DB, c.var.biz, c.req.param('id'), category ?? null), 201);
  });
  b.post('/catalog-items/:id/apply-price', async (c) => c.json(await catalogs.applyItemPrice(c.env.DB, c.var.biz, c.req.param('id'))));
}

function registerInsightRoutes(b: Hono<StoreEnv>) {
  b.get('/replenishment', async (c) => {
    const cid = id.safeParse(c.req.query('customerId'));
    return c.json(await insights.replenishment(c.env.DB, c.var.biz, cid.success ? cid.data : undefined));
  });
  b.get('/overview', async (c) => c.json(await insights.overview(c.env.DB, c.var.biz, c.req.query('from'), c.req.query('to'))));
  b.get('/reports', async (c) => {
    const q = c.req.query();
    const stale = z.coerce.number().int().min(1).max(730).safeParse(q.staleDays);
    return c.json(await insights.reports(c.env.DB, c.var.biz, { from: q.from, to: q.to, brand: q.brand?.slice(0, 40), staleDays: stale.success ? stale.data : undefined }));
  });
}
