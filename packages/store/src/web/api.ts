import { apiFetch } from '@familia/ui';
import type { BizRole, BrandOrder, Business, Customer, OrderItem, OrderItemInput, Payable, PaymentMethod, Product, ProductKind, ReceiptReading, Sale, SaleItemInput, StoreDashboard } from '../shared';

const enc = encodeURIComponent;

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
}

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
    createCustomer: (c: { name: string; phone?: string | null; birthday?: string | null; notes?: string | null }) => apiFetch<{ id: string }>(`${b}/customers`, { method: 'POST', body: c }),
    updateCustomer: (id: string, c: { name?: string; phone?: string | null; birthday?: string | null; notes?: string | null }) => apiFetch(`${b}/customers/${enc(id)}`, { method: 'PATCH', body: c }),
    sales: (q: { month?: string; status?: Sale['status']; customerId?: string } = {}) =>
      apiFetch<Sale[]>(`${b}/sales?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][])}`),
    createSale: (s: { date: string; customerId?: string | null; items: SaleItemInput[]; discountCents?: number; paymentMethod: PaymentMethod; dueDate?: string | null; notes?: string | null }) =>
      apiFetch<{ id: string; totalCents: number }>(`${b}/sales`, { method: 'POST', body: s }),
    addPayment: (id: string, p: { amountCents: number; method: Exclude<PaymentMethod, 'fiado'>; date?: string }) => apiFetch<{ balanceCents: number }>(`${b}/sales/${enc(id)}/payments`, { method: 'POST', body: p }),
    cancelSale: (id: string) => apiFetch(`${b}/sales/${enc(id)}/cancel`, { method: 'POST' }),
    payables: (status?: 'open' | 'paid') => apiFetch<Payable[]>(`${b}/payables${status ? `?status=${status}` : ''}`),
    createPayable: (p: PayableInput) => apiFetch<{ id: string }>(`${b}/payables`, { method: 'POST', body: p }),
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
      r: { date: string; arrived: { itemId: string; unitCostCents?: number | null }[]; extras?: { description: string; code?: string | null; qty: number; unitCostCents?: number | null; unitPriceCents?: number | null }[] },
    ) => apiFetch<{ arrived: number; missing: number; createdProducts: number }>(`${b}/brand-orders/${enc(id)}/receive`, { method: 'POST', body: r }),
    deliver: (d: { customerId: string; itemIds: string[]; paymentMethod: PaymentMethod; dueDate?: string | null; discountCents?: number }) =>
      apiFetch<{ id: string; totalCents: number }>(`${b}/deliveries`, { method: 'POST', body: d }),
    readReceipt: (f: { mediaType: string; data: string }) => apiFetch<ReceiptReading>(`${b}/ai/read`, { method: 'POST', body: f }),
    aiUsage: () => apiFetch<{ enabled: boolean; model: string; readings: number; usd: number }>(`${b}/ai/usage`),
    /** Exclui a loja inteira; o servidor exige o nome exato da loja como confirmação. */
    deleteBusiness: (confirmName: string) => apiFetch(b, { method: 'DELETE', body: { confirmName } }),
  };
}

export type StoreApi = ReturnType<typeof storeApi>;

/** Data de hoje em Brasília (AAAA-MM-DD). */
export const todayBR = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
export const addDays = (isoDay: string, days: number) => new Date(Date.parse(`${isoDay}T12:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);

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
