import { apiFetch } from '@familia/ui';
import type {
  BizRole,
  Brand,
  BrandOrder,
  Business,
  Catalog,
  CatalogItem,
  CatalogNews,
  CatalogOffer,
  Customer,
  Cycle,
  OrderItem,
  OrderItemInput,
  Payable,
  PaymentMethod,
  Product,
  ProductKind,
  ReceiptReading,
  Replenishment,
  Sale,
  SaleItemInput,
  StoreDashboard,
  StoreOverview,
  StoreReports,
  StoreSettings,
  ChatOrderSuggestion,
  WaLink,
  WaMessage,
} from '../shared';

const enc = encodeURIComponent;
const qs = (q: Record<string, string | number | boolean | null | undefined>) =>
  new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false).map(([k, v]) => [k, String(v)])).toString();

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

export type BrandInput = Partial<Omit<Brand, 'id' | 'products'>> & { name: string };
export type CycleInput = Omit<Cycle, 'id' | 'brand'>;
/** Parte enviada: desde o #29 volta 'pending' (a leitura é do servidor). */
export type PartResult = { part: number; status: 'pending' | 'done' | 'error'; items: number; error: string | null };
/** Item da nota já conferido; productId vazio = cadastrar novo. */
export type ImportProductItem = {
  productId?: string | null;
  name: string;
  code?: string | null;
  readAs?: string | null;
  qty: number;
  unitCostCents?: number | null;
  priceCents?: number | null;
};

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

export const listBusinesses = () => apiFetch<Business[]>('/api/store/businesses');
export const createBusiness = (name: string) => apiFetch<{ id: string }>('/api/store/businesses', { method: 'POST', body: { name } });

/** Cliente da API de uma empresa. */
export function storeApi(bid: string) {
  const b = `/api/store/b/${enc(bid)}`;
  return {
    dashboard: (month?: string) => apiFetch<StoreDashboard>(`${b}/dashboard${month ? `?month=${month}` : ''}`),
    products: () => apiFetch<Product[]>(`${b}/products`),
    createProduct: (p: ProductInput) => apiFetch<{ id: string }>(`${b}/products`, { method: 'POST', body: p }),
    updateProduct: (id: string, p: Partial<ProductInput>) => apiFetch(`${b}/products/${enc(id)}`, { method: 'PATCH', body: p }),
    setComponents: (id: string, components: { componentId: string; qty: number }[]) => apiFetch(`${b}/products/${enc(id)}/components`, { method: 'PUT', body: { components } }),
    moveStock: (id: string, body: { delta: number; reason: 'purchase' | 'adjust'; unitCostCents?: number | null }) =>
      apiFetch<{ stockQty: number; costCents: number | null }>(`${b}/products/${enc(id)}/stock`, { method: 'POST', body }),
    customers: () => apiFetch<Customer[]>(`${b}/customers`),
    /** Com período (mês/ciclo) e marca: quanto cada cliente comprou nele. */
    customersIn: (q: { from?: string; to?: string; brand?: string }) => apiFetch<Customer[]>(`${b}/customers?${qs(q)}`),
    createCustomer: (c: { name: string; phone?: string | null; birthday?: string | null; notes?: string | null }) => apiFetch<{ id: string }>(`${b}/customers`, { method: 'POST', body: c }),
    updateCustomer: (id: string, c: { name?: string; phone?: string | null; birthday?: string | null; notes?: string | null }) => apiFetch(`${b}/customers/${enc(id)}`, { method: 'PATCH', body: c }),
    sales: (q: { month?: string; from?: string; to?: string; status?: Sale['status']; customerId?: string } = {}) => apiFetch<Sale[]>(`${b}/sales?${qs(q)}`),
    createSale: (s: { date: string; customerId?: string | null; items: SaleItemInput[]; discountCents?: number; paymentMethod: PaymentMethod; dueDate?: string | null; installments?: { dueDate: string; amountCents: number }[] | null; notes?: string | null }) =>
      apiFetch<{ id: string; totalCents: number }>(`${b}/sales`, { method: 'POST', body: s }),
    updateSale: (id: string, s: { date: string; customerId?: string | null; items: SaleItemInput[]; discountCents?: number; paymentMethod: PaymentMethod; dueDate?: string | null; installments?: { dueDate: string; amountCents: number }[] | null; notes?: string | null }) =>
      apiFetch<{ id: string; totalCents: number; balanceCents: number }>(`${b}/sales/${enc(id)}`, { method: 'PUT', body: s }),
    addPayment: (id: string, p: { amountCents: number; method: Exclude<PaymentMethod, 'fiado'>; date?: string }) => apiFetch<{ balanceCents: number }>(`${b}/sales/${enc(id)}/payments`, { method: 'POST', body: p }),
    cancelSale: (id: string) => apiFetch(`${b}/sales/${enc(id)}/cancel`, { method: 'POST' }),
    payables: (status?: 'open' | 'paid') => apiFetch<Payable[]>(`${b}/payables${status ? `?status=${status}` : ''}`),
    createPayable: (p: PayableInput) => apiFetch<{ id: string }>(`${b}/payables`, { method: 'POST', body: p }),
    createPayables: (items: PayableInput[]) => apiFetch<{ ids: string[] }>(`${b}/payables/batch`, { method: 'POST', body: { items } }),
    updatePayable: (id: string, p: Partial<PayableInput>) => apiFetch(`${b}/payables/${enc(id)}`, { method: 'PATCH', body: p }),
    deletePayable: (id: string) => apiFetch(`${b}/payables/${enc(id)}`, { method: 'DELETE' }),
    members: () => apiFetch<{ userId: string; name: string; email: string; role: BizRole }[]>(`${b}/members`),
    setMember: (userId: string, role: 'editor' | 'viewer') => apiFetch(`${b}/members/${enc(userId)}`, { method: 'PUT', body: { role } }),
    removeMember: (userId: string) => apiFetch(`${b}/members/${enc(userId)}`, { method: 'DELETE' }),
    // Pedidos (Fase 2)
    orders: (q: { customerId?: string; all?: boolean } = {}) =>
      apiFetch<OrderItem[]>(`${b}/orders?${new URLSearchParams({ ...(q.customerId ? { customerId: q.customerId } : {}), ...(q.all ? { all: '1' } : {}) })}`),
    createOrder: (o: { customerId: string | null; cycle?: string | null; items: OrderItemInput[] }) => apiFetch<{ ids: string[] }>(`${b}/orders`, { method: 'POST', body: o }),
    updateOrderItem: (id: string, p: Partial<OrderItemInput> & { status?: 'pending' | 'unavailable' | 'canceled'; customerId?: string | null; cycle?: string | null }) =>
      apiFetch(`${b}/orders/items/${enc(id)}`, { method: 'PATCH', body: p }),
    brandOrders: () => apiFetch<BrandOrder[]>(`${b}/brand-orders`),
    placeBrandOrder: (o: { brand: string; cycle?: string | null; date: string; itemIds: string[]; notes?: string | null; bills?: { dueDate: string; amountCents: number }[] }) =>
      apiFetch<{ id: string }>(`${b}/brand-orders`, { method: 'POST', body: o }),
    undoBrandOrder: (id: string) => apiFetch(`${b}/brand-orders/${enc(id)}`, { method: 'DELETE' }),
    receiveBrandOrder: (
      id: string,
      r: { date: string; arrived: { itemId: string; unitCostCents?: number | null; readAs?: string | null }[]; extras?: { description: string; code?: string | null; qty: number; unitCostCents?: number | null; unitPriceCents?: number | null }[] },
    ) => apiFetch<{ arrived: number; missing: number; createdProducts: number }>(`${b}/brand-orders/${enc(id)}/receive`, { method: 'POST', body: r }),
    deliver: (d: { customerId: string; itemIds: string[]; paymentMethod: PaymentMethod; dueDate?: string | null; installments?: { dueDate: string; amountCents: number }[] | null; discountCents?: number }) =>
      apiFetch<{ id: string; totalCents: number }>(`${b}/deliveries`, { method: 'POST', body: d }),
    readReceipt: (f: { mediaType: string; data: string }) => apiFetch<ReceiptReading>(`${b}/ai/read`, { method: 'POST', body: f }),
    importProducts: (x: { brand?: string | null; addStock: boolean; items: ImportProductItem[] }) =>
      apiFetch<{ created: number; updated: number; units: number }>(`${b}/products/import`, { method: 'POST', body: x }),
    // WhatsApp (#25)
    whatsapp: () => apiFetch<WaLink>(`${b}/whatsapp`),
    whatsappKey: () => apiFetch<{ key: string }>(`${b}/whatsapp/key`, { method: 'POST' }),
    removeWhatsapp: () => apiFetch(`${b}/whatsapp`, { method: 'DELETE' }),
    messages: (customerId: string) => apiFetch<WaMessage[]>(`${b}/customers/${enc(customerId)}/messages`),
    sendMessage: (customerId: string, body: string) => apiFetch<WaMessage>(`${b}/customers/${enc(customerId)}/messages`, { method: 'POST', body: { body } }),
    retryMessage: (id: string) => apiFetch(`${b}/messages/${enc(id)}/retry`, { method: 'POST' }),
    cancelMessage: (id: string) => apiFetch(`${b}/messages/${enc(id)}`, { method: 'DELETE' }),
    chatOrder: (customerId: string, messageIds: string[]) =>
      apiFetch<{ items: ChatOrderSuggestion[] }>(`${b}/customers/${enc(customerId)}/chat-order`, { method: 'POST', body: { messageIds } }),
    aiUsage: () => apiFetch<{ enabled: boolean; model: string; readings: number; catalogParts: number; usd: number }>(`${b}/ai/usage`),
    // Marcas, ciclos e configurações
    brands: () => apiFetch<Brand[]>(`${b}/brands`),
    createBrand: (x: BrandInput) => apiFetch<{ id: string }>(`${b}/brands`, { method: 'POST', body: x }),
    updateBrand: (id: string, x: Partial<BrandInput>) => apiFetch(`${b}/brands/${enc(id)}`, { method: 'PATCH', body: x }),
    cycles: () => apiFetch<Cycle[]>(`${b}/cycles`),
    suggestCycle: (brandId: string) => apiFetch<{ name: string; startDate: string; endDate: string; orderDeadline: string }>(`${b}/cycles/suggest?${qs({ brandId })}`),
    createCycle: (x: CycleInput) => apiFetch<{ id: string }>(`${b}/cycles`, { method: 'POST', body: x }),
    updateCycle: (id: string, x: Partial<CycleInput>) => apiFetch(`${b}/cycles/${enc(id)}`, { method: 'PATCH', body: x }),
    deleteCycle: (id: string) => apiFetch(`${b}/cycles/${enc(id)}`, { method: 'DELETE' }),
    settings: () => apiFetch<StoreSettings>(`${b}/settings`),
    updateSettings: (x: Partial<StoreSettings>) => apiFetch<StoreSettings>(`${b}/settings`, { method: 'PATCH', body: x }),
    // Catálogo
    setAliases: (id: string, aliases: string[]) => apiFetch(`${b}/products/${enc(id)}/aliases`, { method: 'PUT', body: { aliases } }),
    mergeProduct: (id: string, intoId: string) => apiFetch(`${b}/products/${enc(id)}/merge`, { method: 'POST', body: { intoId } }),
    photo: (id: string) => apiFetch<Blob>(`${b}/products/${enc(id)}/photo`, { blob: true }),
    setPhoto: (id: string, file: Blob) => apiFetch(`${b}/products/${enc(id)}/photo`, { method: 'PUT', file }),
    removePhoto: (id: string) => apiFetch(`${b}/products/${enc(id)}/photo`, { method: 'DELETE' }),
    mergeCustomer: (id: string, intoId: string) => apiFetch(`${b}/customers/${enc(id)}/merge`, { method: 'POST', body: { intoId } }),
    // Revista
    catalogs: () => apiFetch<Catalog[]>(`${b}/catalogs`),
    createCatalog: (x: { brand: string; cycleId?: string | null; title: string; fileName?: string | null; pages: number }) =>
      apiFetch<{ id: string; parts: { part: number; firstPage: number; lastPage: number }[] }>(`${b}/catalogs`, { method: 'POST', body: x }),
    deleteCatalog: (id: string) => apiFetch(`${b}/catalogs/${enc(id)}`, { method: 'DELETE' }),
    uploadCatalogPart: (id: string, part: number, pdf: Blob) => apiFetch<PartResult>(`${b}/catalogs/${enc(id)}/parts/${part}`, { method: 'PUT', file: pdf }),
    rereadCatalogPart: (id: string, part: number) => apiFetch<PartResult>(`${b}/catalogs/${enc(id)}/parts/${part}/read`, { method: 'POST' }),
    /** Põe na fila as partes guardadas que não foram lidas (ou todas, com `all`). */
    rereadCatalog: (id: string, all = false) => apiFetch<{ queued: number }>(`${b}/catalogs/${enc(id)}/reread`, { method: 'POST', body: { all } }),
    catalogNews: () => apiFetch<CatalogNews>(`${b}/catalog-news`),
    markCatalogSeen: (id: string) => apiFetch(`${b}/catalogs/${enc(id)}/seen`, { method: 'POST', body: {} }),
    catalogPartFile: (id: string, part: number) => apiFetch<Blob>(`${b}/catalogs/${enc(id)}/parts/${part}/file`, { blob: true }),
    catalogItems: (id: string) => apiFetch<CatalogItem[]>(`${b}/catalogs/${enc(id)}/items`),
    setCatalogCycle: (id: string, x: { cycleId?: string | null; name?: string | null; startDate?: string | null; endDate?: string | null }) =>
      apiFetch<{ cycleId: string }>(`${b}/catalogs/${enc(id)}/cycle`, { method: 'PUT', body: x }),
    catalogOffers: () => apiFetch<CatalogOffer[]>(`${b}/catalog-offers`),
    relinkCatalog: (id: string) => apiFetch<{ linked: number }>(`${b}/catalogs/${enc(id)}/relink`, { method: 'POST' }),
    linkCatalogItem: (id: string, productId: string | null) => apiFetch(`${b}/catalog-items/${enc(id)}`, { method: 'PATCH', body: { productId } }),
    productFromCatalogItem: (id: string, category?: string | null) => apiFetch<{ id: string }>(`${b}/catalog-items/${enc(id)}/product`, { method: 'POST', body: { category: category ?? null } }),
    applyCatalogPrice: (id: string) => apiFetch<{ priceCents: number }>(`${b}/catalog-items/${enc(id)}/apply-price`, { method: 'POST' }),
    // Indicadores
    replenishment: (customerId?: string) => apiFetch<Replenishment[]>(`${b}/replenishment?${qs({ customerId })}`),
    overview: (from: string, to: string) => apiFetch<StoreOverview>(`${b}/overview?${qs({ from, to })}`),
    reports: (q: { from: string; to: string; brand?: string; staleDays?: number }) => apiFetch<StoreReports>(`${b}/reports?${qs(q)}`),
    /** Exclui a loja inteira; o servidor exige o nome exato da loja como confirmação. */
    deleteBusiness: (confirmName: string) => apiFetch(b, { method: 'DELETE', body: { confirmName } }),
  };
}

export type StoreApi = ReturnType<typeof storeApi>;

/** Data de hoje em Brasília (AAAA-MM-DD). */
export const todayBR = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
export const addDays = (isoDay: string, days: number) => new Date(Date.parse(`${isoDay}T12:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);

/** Foto reduzida (lado maior até `maxPx`) em JPEG, para guardar leve. */
export async function shrinkImage(file: Blob, maxPx = 900, quality = 0.8): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Envie uma foto.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxPx / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Não consegui ler a foto.'))), 'image/jpeg', quality));
}

/**
 * Prepara um arquivo para a IA: foto reduzida para no máximo 1600 px em JPEG (fica leve e rápida de enviar);
 * PDF vai como está (até 4 MB).
 */
export async function fileForAi(file: File): Promise<{ mediaType: string; data: string }> {
  const toBase64 = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  if (file.type === 'application/pdf') {
    if (file.size > 4 * 1024 * 1024) throw new Error('PDF muito grande (máximo 4 MB).');
    return { mediaType: 'application/pdf', data: await toBase64(file) };
  }
  if (!file.type.startsWith('image/')) throw new Error('Envie uma foto ou um PDF.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Não consegui ler a foto.'))), 'image/jpeg', 0.82));
  return { mediaType: 'image/jpeg', data: await toBase64(blob) };
}
