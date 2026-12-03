// Contratos e regras puras da loja (usados pelo Worker e pelo React).

export const BRANDS = ['Natura', 'O Boticário', 'Avon', 'Jequiti', 'Eudora', 'Própria', 'Outra'] as const;
export const CATEGORIES = ['Perfumaria', 'Corpo e banho', 'Rosto', 'Cabelo', 'Maquiagem', 'Infantil', 'Kits e cestas', 'Embalagens e insumos', 'Outros'] as const;
export type ProductKind = 'product' | 'kit' | 'supply';
export const KIND_LABEL: Record<ProductKind, string> = { product: 'Produto', kit: 'Kit / cesta', supply: 'Insumo' };

export const PAYMENT_METHODS = ['dinheiro', 'pix', 'debito', 'credito', 'fiado', 'outro'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  dinheiro: 'Dinheiro',
  pix: 'Pix',
  debito: 'Débito',
  credito: 'Crédito',
  fiado: 'Fiado (a prazo)',
  outro: 'Outro',
};

export type BizRole = 'owner' | 'editor' | 'viewer';
export const BIZ_ROLE_LABEL: Record<BizRole, string> = { owner: 'Dona(o)', editor: 'Pode editar', viewer: 'Só visualiza' };

export interface Business {
  id: string;
  name: string;
  kind: string;
  role: BizRole;
}

export interface Product {
  id: string;
  kind: ProductKind;
  name: string;
  brand: string | null;
  category: string | null;
  sku: string | null;
  costCents: number | null;
  priceCents: number | null;
  stockQty: number | null;
  minStock: number | null;
  active: boolean;
  notes: string | null;
  /** Só kits: componentes e se o custo está completo. */
  components?: { componentId: string; name: string; qty: number; costCents: number | null; stockQty: number | null }[];
  /** Kits: quantos dá para montar com o estoque atual dos componentes controlados. */
  buildable?: number | null;
  soldLast30?: number;
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  birthday: string | null;
  notes: string | null;
  balanceCents: number;
  totalSpentCents: number;
  lastPurchase: string | null;
  openSales: number;
}

export interface SaleItemInput {
  productId?: string | null;
  description?: string | null;
  qty: number;
  unitPriceCents: number;
}

export interface Sale {
  id: string;
  date: string;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  paidCents: number;
  balanceCents: number;
  paymentMethod: PaymentMethod;
  status: 'paid' | 'open' | 'canceled';
  dueDate: string | null;
  notes: string | null;
  items: { id: string; productId: string | null; description: string; qty: number; unitPriceCents: number; unitCostCents: number | null; totalCents: number }[];
  payments: { id: string; date: string; amountCents: number; method: string }[];
}

export interface Payable {
  id: string;
  supplier: string;
  description: string | null;
  dueDate: string;
  amountCents: number;
  status: 'open' | 'paid';
  paidCents: number | null;
  paidDate: string | null;
  shared: boolean;
  notes: string | null;
  /** Pedido à marca que gerou o boleto, quando ligado. */
  brandOrderId?: string | null;
}

export interface StoreDashboard {
  month: string;
  sales: { count: number; revenueCents: number; profitCents: number; costCoveragePct: number; ticketCents: number };
  byMethod: { method: PaymentMethod; totalCents: number }[];
  receivable: { totalCents: number; overdueCents: number; customers: number };
  payable: { openCents: number; next30Cents: number; overdueCents: number; sharedOpenCents: number };
  cashflow: { month: string; inCents: number; outCents: number }[];
  topProducts: { name: string; qty: number; revenueCents: number }[];
  lowStock: { id: string; name: string; stockQty: number; minStock: number }[];
  birthdays: { id: string; name: string; birthday: string; phone: string | null }[];
}

// ---------- Regras puras ----------

/** Custo do kit = soma do custo dos componentes × quantidade. null se algum componente não tem custo. */
export function kitCost(components: { qty: number; costCents: number | null }[]): number | null {
  let total = 0;
  for (const c of components) {
    if (c.costCents === null) return null;
    total += c.costCents * c.qty;
  }
  return total;
}

/** Quantos kits dá para montar com o estoque dos componentes que controlam estoque. */
export function buildableKits(components: { qty: number; stockQty: number | null }[]): number | null {
  const tracked = components.filter((c) => c.stockQty !== null);
  if (!tracked.length) return null;
  return Math.max(0, Math.min(...tracked.map((c) => Math.floor((c.stockQty ?? 0) / c.qty))));
}

/** Margem sobre o preço de venda, em %. */
export const marginPct = (costCents: number | null, priceCents: number | null) =>
  costCents === null || !priceCents ? null : Math.round(((priceCents - costCents) / priceCents) * 1000) / 10;

/** Preço sugerido a partir do custo e da margem desejada sobre o preço (ex.: 40%). */
export const suggestedPrice = (costCents: number, marginPctTarget: number) =>
  Math.ceil(costCents / (1 - Math.min(95, Math.max(0, marginPctTarget)) / 100) / 10) * 10;

const BRAND_KEYWORDS: [string, string[]][] = [
  ['O Boticário', ['boticario', 'egeo', 'botika', 'malbec', 'lily', 'floratta', 'quasar', 'zaad', 'nativa spa', 'cuide-se bem', 'match', 'make b', 'intense', 'coffee']],
  ['Natura', ['natura', 'luna', 'kaiak', 'ekos', 'humor', 'essencial', 'tododia', 'chronos', 'una ', 'mamae e bebe', 'andiroba', 'faces', 'lumina', 'homem']],
  ['Avon', ['avon', 'renew', 'far away', 'attraction', 'musk']],
  ['Jequiti', ['jequiti']],
  ['Eudora', ['eudora', 'siage']],
];

const fold = (s: string) => s.normalize('NFKD').replace(/\p{Mn}/gu, '').toLowerCase();

/** Marca provável pela descrição (palavras-chave de linhas conhecidas). */
export function inferBrand(description: string): string | null {
  const d = ` ${fold(description)} `;
  for (const [brand, keys] of BRAND_KEYWORDS) if (keys.some((k) => d.includes(k))) return brand;
  return null;
}

/** "2 Sabonetes sortidos" → { qty: 2, name: "Sabonetes sortidos" }. */
export function splitQty(text: string): { qty: number; name: string } {
  const m = /^\s*(\d{1,3})\s*(?:x|un|und|unid\.?)?\s+(.+)$/i.exec(text);
  return m ? { qty: Math.max(1, Number(m[1])), name: m[2]!.trim().replace(/[,;]\s*$/, '') } : { qty: 1, name: text.trim().replace(/[,;]\s*$/, '') };
}

export const formatBRL = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);

// ---------- Pedidos (Fase 2) ----------

export type OrderStatus = 'pending' | 'ordered' | 'arrived' | 'delivered' | 'unavailable' | 'canceled';
export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  pending: 'A pedir',
  ordered: 'Pedido à marca',
  arrived: 'Chegou',
  delivered: 'Entregue',
  unavailable: 'Em falta',
  canceled: 'Cancelado',
};

export interface OrderItem {
  id: string;
  /** null = reposição do estoque da loja. */
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  productId: string | null;
  brand: string | null;
  code: string | null;
  description: string;
  qty: number;
  unitPriceCents: number | null;
  unitCostCents: number | null;
  cycle: string | null;
  status: OrderStatus;
  brandOrderId: string | null;
  saleId: string | null;
  notes: string | null;
  createdAt: string;
}

export interface OrderItemInput {
  productId?: string | null;
  brand?: string | null;
  code?: string | null;
  description: string;
  qty: number;
  unitPriceCents?: number | null;
  unitCostCents?: number | null;
  notes?: string | null;
}

export interface BrandOrder {
  id: string;
  brand: string;
  cycle: string | null;
  status: 'placed' | 'received';
  placedDate: string;
  receivedDate: string | null;
  notes: string | null;
  items: OrderItem[];
  payables: { id: string; dueDate: string; amountCents: number; status: 'open' | 'paid' }[];
}

/** O que a IA leu de uma nota, foto ou PDF do pedido que chegou. */
export interface ReceiptReading {
  brand: string | null;
  items: { code: string | null; description: string; qty: number; unitCostCents: number | null }[];
  totalCents: number | null;
}

/** Nome da marca como a loja usa ("o boticario" → "O Boticário"); null se não for uma das conhecidas. */
export function normalizeBrand(brand: string | null | undefined): (typeof BRANDS)[number] | null {
  const f = fold(brand ?? '').trim();
  if (!f) return null;
  return BRANDS.find((b) => fold(b) === f) ?? null;
}

/** "79,90", "R$ 1.234,50", "40.00" → centavos. */
function priceToCents(raw: string): number | null {
  let s = raw.replace(/[R$\s]/gi, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

/**
 * Lê uma lista colada (WhatsApp, bloco de notas) e separa os itens:
 * "- 2 Cremes Ekos — R$ 115,80" → { qty: 2, description: "Cremes Ekos", unitPriceCents: 5790 }.
 * Aceita código do folheto no começo ("135470 Pó compacto") e preço "cada".
 */
export function parseOrderText(text: string): { qty: number; description: string; code: string | null; unitPriceCents: number | null }[] {
  const out: { qty: number; description: string; code: string | null; unitPriceCents: number | null }[] = [];
  for (const raw of text.split(/\r?\n|;/)) {
    let line = raw.replace(/^\s*[-•*·–—]+\s*/, '').trim().replace(/\.$/, '');
    if (!line) continue;
    // preço: o último valor com centavos da linha ("R$ 79,90", "(209,90)", "R$ 40,00 cada")
    let price: number | null = null;
    const each = /\bcada\b/i.test(line);
    const pm = [...line.matchAll(/(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+\.\d{2})(?!\d)/gi)].at(-1);
    if (pm) {
      price = priceToCents(pm[1]!);
      line = (line.slice(0, pm.index) + line.slice(pm.index + pm[0].length)).replace(/\bcada\b/gi, '').replace(/\(\s*\)/g, '');
    }
    line = line.replace(/[\s:—–(-]+$/, '').replace(/\s{2,}/g, ' ').trim();
    // código do folheto: número de 4 a 7 dígitos no começo
    let code: string | null = null;
    const cm = /^(\d{4,7})\s+(.+)$/.exec(line);
    if (cm) {
      code = cm[1]!;
      line = cm[2]!;
    }
    const { qty, name } = splitQty(line);
    if (!name) continue;
    if (price !== null && !each && qty > 1) price = Math.round(price / qty);
    out.push({ qty, description: name, code, unitPriceCents: price });
  }
  return out;
}
