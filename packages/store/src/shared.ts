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
  brandId?: string | null;
  /** Volume/tamanho, ex.: 100 ml. */
  size?: string | null;
  hasPhoto?: boolean;
  /** Criado pela IA ou por texto livre: conferir. */
  needsReview?: boolean;
  /** Quanto tempo o produto dura (dias), para a recompra. */
  durationDays?: number | null;
  /** Duração aprendida pelas recompras de todas as clientes. */
  learnedDays?: number | null;
  aliases?: string[];
  /** Oferta na revista mais recente da marca. */
  promo?: { priceCents: number | null; regularPriceCents: number | null; discountPct: number | null; promoText: string | null; catalogTitle: string; page: number | null } | null;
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
  /** Encomendas em andamento (a pedir, na marca, chegou, em falta). */
  openOrders?: number;
  /** Itens que chegaram e esperam a entrega. */
  arrivedOrders?: number;
  /** Quanto as encomendas em andamento vão cobrar na entrega (a pedir, na marca e chegou; itens sem preço contam zero). */
  openOrderCents?: number;
  /** Com período (mês/ciclo) e marca escolhidos: quanto comprou e quantas unidades. */
  periodSpentCents?: number;
  periodItems?: number;
  purchases?: number;
}

export interface SaleItemInput {
  /** Na edição: o item que já estava na venda (mantém o custo do dia da venda). */
  id?: string;
  productId?: string | null;
  description?: string | null;
  qty: number;
  unitPriceCents: number;
  /** Produto sem estoque registrado (#31): entram N unidades no estoque antes da venda (entrada de mercadoria). */
  stockIn?: number | null;
  /** Vende sem deixar o estoque negativo: baixa só o que tem e o resto sai só nesta venda. */
  capStock?: boolean;
  /** Custo unitário informado na hora: custo da entrada e do item (para o lucro). Produto sem custo passa a ter este. */
  unitCostCents?: number | null;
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
  /** Última edição (produto, pagamento, valores), quando houve. */
  editedAt: string | null;
  items: { id: string; productId: string | null; description: string; qty: number; unitPriceCents: number; unitCostCents: number | null; totalCents: number }[];
  payments: { id: string; date: string; amountCents: number; method: string }[];
  /** Fiado parcelado: as parcelas combinadas, em ordem (vazio nas vendas antigas, de uma data só). */
  installments: SaleInstallment[];
}

// ---------- Fiado parcelado ----------

/** Até quantas vezes o fiado pode ser dividido. */
export const MAX_INSTALLMENTS = 12;

/** Parcela combinada. Os recebimentos quitam as parcelas em ordem: a 1ª primeiro. */
export interface SaleInstallment {
  number: number;
  dueDate: string;
  amountCents: number;
  paidCents: number;
  status: 'paid' | 'partial' | 'open';
}

/** O mesmo dia, `k` meses depois (dia 31 num mês de 30 dias cai no último dia). */
export function sameDayMonthsLater(isoDay: string, k: number) {
  const [y, m, d] = isoDay.split('-').map(Number) as [number, number, number];
  const t = y * 12 + (m - 1) + k;
  const year = Math.floor(t / 12);
  const month = t % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Uma data por mês, sempre no dia da primeira. */
export const monthlyDates = (first: string, count: number) => Array.from({ length: count }, (_, k) => sameDayMonthsLater(first, k));

/** Intervalo entre as parcelas: um número de dias (a Natura cobra a cada 27) ou 'month' (mesmo dia de cada mês). */
export type Every = number | 'month';

/** `count` datas a partir da primeira, a cada `every` (#42). */
export function scheduleDates(first: string, count: number, every: Every = 'month') {
  if (every === 'month') return monthlyDates(first, count);
  const t = Date.parse(`${first}T12:00:00Z`);
  return Array.from({ length: count }, (_, k) => new Date(t + k * every * 86_400_000).toISOString().slice(0, 10));
}

/** Intervalo que a tela começa sugerindo para o boleto de cada fornecedor. */
export const defaultBillEvery = (supplier: string): Every => (supplier.trim().toLowerCase() === 'natura' ? 27 : 'month');

/** Divide o total em parcelas iguais; os centavos que sobram vão na 1ª. */
export function splitInstallments(totalCents: number, count: number) {
  const n = Math.max(1, Math.floor(count));
  const base = Math.floor(totalCents / n);
  return Array.from({ length: n }, (_, k) => base + (k === 0 ? totalCents - base * n : 0));
}

/** Parcela sendo montada na tela: a data e o valor digitado à mão (null = automático). */
export interface InstallmentDraft {
  dueDate: string;
  manualCents: number | null;
}

/**
 * Valor de cada parcela: as digitadas à mão ficam como estão e o que falta do total é dividido igual
 * entre as automáticas (ex.: R$ 350 em 3x com a 1ª em R$ 100 → 100, 125, 125).
 */
export function installmentAmounts(plan: InstallmentDraft[], totalCents: number) {
  if (plan.length <= 1) return plan.map(() => totalCents);
  const fixed = plan.reduce((a, p) => a + (p.manualCents ?? 0), 0);
  const autoCount = plan.filter((p) => p.manualCents === null).length;
  const split = autoCount ? splitInstallments(totalCents - fixed, autoCount) : [];
  let k = 0;
  return plan.map((p) => p.manualCents ?? split[k++]!);
}

/** Problema nos valores das parcelas (soma diferente do total, parcela zerada), ou null. */
export function installmentAmountsError(plan: InstallmentDraft[], totalCents: number) {
  if (plan.length <= 1 || totalCents <= 0) return null;
  const amounts = installmentAmounts(plan, totalCents);
  const brl = (c: number) => formatBRL(Math.abs(c));
  const sum = amounts.reduce((a, c) => a + c, 0);
  const typed = plan.reduce((a, p) => a + (p.manualCents ?? 0), 0);
  if (plan.some((p) => p.manualCents !== null && p.manualCents <= 0)) return 'Toda parcela precisa de um valor maior que zero.';
  if (sum !== totalCents) {
    return `As parcelas somam ${brl(sum)}, mas a venda é de ${brl(totalCents)}: ${sum < totalCents ? `faltam ${brl(totalCents - sum)}` : `passou ${brl(sum - totalCents)}`}. Ajuste algum valor.`;
  }
  if (amounts.some((c) => c <= 0)) return `As parcelas digitadas já somam ${brl(typed)} e a venda é de ${brl(totalCents)}. Diminua algum valor.`;
  return null;
}

/** Quanto de cada parcela já foi pago, quitando em ordem com o total recebido. */
export function allocateInstallments(rows: { number: number; dueDate: string; amountCents: number }[], paidCents: number): SaleInstallment[] {
  let left = Math.max(0, paidCents);
  return rows.map((r) => {
    const paid = Math.min(left, r.amountCents);
    left -= paid;
    return { ...r, paidCents: paid, status: paid >= r.amountCents ? 'paid' : paid > 0 ? 'partial' : 'open' };
  });
}

/** Data da próxima parcela que ainda falta (null quando tudo foi pago). */
export const nextInstallmentDue = (installments: SaleInstallment[]) => installments.find((i) => i.status !== 'paid')?.dueDate ?? null;

/** O que falta receber da venda, por data: cada parcela em aberto, ou o saldo todo na data combinada. */
export function pendingParts(s: Pick<Sale, 'installments' | 'dueDate' | 'balanceCents'>): { dueDate: string | null; amountCents: number }[] {
  if (s.balanceCents <= 0) return [];
  if (!s.installments.length) return [{ dueDate: s.dueDate, amountCents: s.balanceCents }];
  return s.installments.filter((i) => i.status !== 'paid').map((i) => ({ dueDate: i.dueDate, amountCents: i.amountCents - i.paidCents }));
}

// ---------- Conta da cliente (#43) e resumo no WhatsApp (#44) ----------

/** Encomendas de um grupo (chegou, na marca, a pedir, em falta) e quanto valem. */
export interface AccountGroup {
  items: OrderItem[];
  cents: number;
  /** Itens ainda sem preço (não entram no valor). */
  noPrice: number;
}

/** Tudo o que a cliente tem com a loja: encomendas por situação e o fiado das compras já entregues. */
export interface CustomerAccount {
  arrived: AccountGroup;
  ordered: AccountGroup;
  toOrder: AccountGroup;
  missing: AccountGroup;
  /** Fiado em aberto das compras já entregues. */
  owedCents: number;
  /** Parte do fiado que já venceu. */
  overdueCents: number;
  /** A próxima data de pagamento (hoje ou depois; o que venceu fica em `overdueCents`) e quanto vence nela. */
  nextDue: { dueDate: string; amountCents: number } | null;
  /** O que as encomendas vão cobrar na entrega (chegou + na marca + a pedir; em falta não conta). */
  onDeliveryCents: number;
  /** Deve agora + o que vai cobrar na entrega. */
  totalCents: number;
  /** Compras em aberto (fiado), da mais antiga para a mais nova. */
  openSales: Sale[];
}

const groupOf = (items: OrderItem[]): AccountGroup => ({
  items,
  cents: items.reduce((a, i) => a + i.qty * (i.unitPriceCents ?? 0), 0),
  noPrice: items.filter((i) => i.unitPriceCents === null).length,
});

export function customerAccount(orders: OrderItem[], sales: Sale[], today: string): CustomerAccount {
  const by = (s: OrderStatus) => groupOf(orders.filter((i) => i.status === s));
  const arrived = by('arrived');
  const ordered = by('ordered');
  const toOrder = by('pending');
  const missing = by('unavailable');
  const openSales = sales.filter((s) => s.status !== 'canceled' && s.balanceCents > 0).sort((a, b) => a.date.localeCompare(b.date));
  const parts = openSales.flatMap((s) => pendingParts(s));
  const owedCents = openSales.reduce((a, s) => a + s.balanceCents, 0);
  const overdueCents = parts.filter((p) => p.dueDate && p.dueDate < today).reduce((a, p) => a + p.amountCents, 0);
  const next = parts.filter((p) => p.dueDate && p.dueDate >= today).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))[0];
  const nextDue = next ? { dueDate: next.dueDate!, amountCents: parts.filter((p) => p.dueDate === next.dueDate).reduce((a, p) => a + p.amountCents, 0) } : null;
  const onDeliveryCents = arrived.cents + ordered.cents + toOrder.cents;
  return { arrived, ordered, toOrder, missing, owedCents, overdueCents, nextDue, onDeliveryCents, totalCents: owedCents + onDeliveryCents, openSales };
}

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const itemLine = (i: { qty: number; description: string; unitPriceCents?: number | null; totalCents?: number }) => {
  const cents = i.totalCents ?? (i.unitPriceCents != null ? i.qty * i.unitPriceCents : null);
  return `• ${i.qty}x ${i.description}${cents != null ? ` — ${formatBRL(cents)}` : ''}`;
};

/**
 * Resumo da conta para mandar no WhatsApp: o que chegou (ou foi entregue agora), o que está na marca, o que
 * ficou em falta e o total da conta. Só aparecem os grupos que têm itens.
 */
export function accountMessage(input: {
  name: string;
  businessName: string;
  account: CustomerAccount;
  today: string;
  /** Recibo da entrega feita agora: os itens entregues, o total e a forma de pagamento. */
  delivered?: { items: { qty: number; description: string; totalCents: number }[]; totalCents: number; payment: string };
}) {
  const { account: a, delivered } = input;
  const first = input.name.trim().split(/\s+/)[0] || input.name;
  const lines: string[] = [`Oi, ${first}! Segue o resumo da sua conta na *${input.businessName}* 🎁`];
  const block = (title: string, items: string[]) => items.length && lines.push('', title, ...items);
  if (delivered) {
    block(`✅ *Entregue hoje (${ddmm(input.today)})*`, delivered.items.map(itemLine));
    lines.push(`Total desta entrega: ${formatBRL(delivered.totalCents)}`, `Pagamento: ${delivered.payment}`);
  }
  block('📦 *Chegou, pronto para entregar*', a.arrived.items.map(itemLine));
  block('⏳ *Aguardando a marca*', a.ordered.items.map(itemLine));
  block('📝 *Ainda vou pedir*', a.toOrder.items.map(itemLine));
  block('❌ *Ficou em falta* (a marca não enviou)', a.missing.items.map((i) => `• ${i.qty}x ${i.description}`));
  lines.push('');
  if (a.owedCents > 0) {
    const next = a.nextDue ? ` · próximo pagamento ${formatBRL(a.nextDue.amountCents)} em ${ddmm(a.nextDue.dueDate)}` : '';
    lines.push(`Em aberto${delivered ? ' (já com esta entrega)' : ''}: ${formatBRL(a.owedCents)}${next}`);
    if (a.overdueCents > 0) lines.push(`Vencido: ${formatBRL(a.overdueCents)}`);
  }
  if (a.onDeliveryCents > 0) lines.push(`A pagar na entrega das encomendas: ${formatBRL(a.onDeliveryCents)}`);
  lines.push(a.totalCents > 0 ? `*Total da sua conta: ${formatBRL(a.totalCents)}*` : delivered && a.owedCents === 0 ? '*Tudo pago, obrigada!* 💕' : '*Nada em aberto* 💕');
  lines.push('', 'Qualquer dúvida é só me chamar! 💕');
  return lines.join('\n');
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

/** Texto para comparar nomes: sem acento, minúsculo, só letras/números e espaços simples. */
export const foldKey = (s: string | null | undefined) =>
  fold(s ?? '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Marca provável pela descrição. Com as marcas cadastradas da loja, usa o nome e as palavras-chave de cada uma;
 * sem elas (ou sem acerto), as palavras-chave conhecidas de cada marca.
 */
export function inferBrand(description: string, brands?: { name: string; keywords?: string | null; active?: boolean }[]): string | null {
  const d = ` ${fold(description)} `;
  if (brands?.length) {
    for (const b of brands) {
      if (b.active === false) continue;
      const keys = [fold(b.name), ...(b.keywords ?? '').split(',').map((k) => fold(k).trim())].filter((k) => k.length >= 3);
      if (keys.some((k) => d.includes(` ${k}`))) return b.name;
    }
  }
  for (const [brand, keys] of BRAND_KEYWORDS) {
    if (!keys.some((k) => d.includes(k))) continue;
    if (!brands?.length) return brand;
    const own = brands.find((b) => fold(b.name) === fold(brand));
    if (own) return own.name;
  }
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
  /** unitPriceCents: preço de venda impresso na nota (preço da revista), quando aparece. */
  items: { code: string | null; description: string; qty: number; unitCostCents: number | null; unitPriceCents?: number | null }[];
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

// ---------- Marcas, ciclos e configurações (#3, #5) ----------

export interface Brand {
  id: string;
  name: string;
  color: string | null;
  active: boolean;
  cycleDays: number | null;
  billDays: number | null;
  marginPct: number | null;
  minOrderCents: number | null;
  minOrderPoints: number | null;
  keywords: string | null;
  products: number;
  /** Quanto os ciclos da marca costumam durar, pelos ciclos já cadastrados (a maioria vem das revistas); null com menos de 2. */
  learnedCycleDays?: number | null;
}

export interface Cycle {
  id: string;
  brandId: string;
  brand: string;
  name: string;
  startDate: string;
  endDate: string;
  orderDeadline: string | null;
  notes: string | null;
}

/** Configurações da loja (guardadas em JSON). */
export interface StoreSettings {
  /** Sem comprar há mais que isso: cliente "sumida". */
  goneDays: number;
  /** Duração padrão (dias) por categoria, para a reposição quando o produto não tem duração própria. */
  categoryDays: Record<string, number>;
  /** Avisar a reposição com quantos dias de antecedência. */
  leadDays: number;
}

export const DEFAULT_SETTINGS: StoreSettings = {
  goneDays: 60,
  categoryDays: { Perfumaria: 90, 'Corpo e banho': 30, Rosto: 45, Cabelo: 45, Maquiagem: 90, Infantil: 30 },
  leadDays: 5,
};

/** Lê o JSON guardado, completando o que faltar com o padrão. */
export function parseSettings(raw: string | null | undefined): StoreSettings {
  let v: Partial<StoreSettings> = {};
  try {
    v = raw ? (JSON.parse(raw) as Partial<StoreSettings>) : {};
  } catch {
    v = {};
  }
  return {
    goneDays: Number.isInteger(v.goneDays) && v.goneDays! > 0 ? v.goneDays! : DEFAULT_SETTINGS.goneDays,
    leadDays: Number.isInteger(v.leadDays) && v.leadDays! >= 0 ? v.leadDays! : DEFAULT_SETTINGS.leadDays,
    categoryDays: { ...DEFAULT_SETTINGS.categoryDays, ...(v.categoryDays ?? {}) },
  };
}

const dayMs = 86400_000;
const toMs = (iso: string) => Date.parse(`${iso.slice(0, 10)}T12:00:00Z`);
/** Soma dias a uma data AAAA-MM-DD. */
export const plusDays = (iso: string, days: number) => new Date(toMs(iso) + days * dayMs).toISOString().slice(0, 10);
/** Dias de `from` até `to` (negativo se `to` vem antes). */
export const daysBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / dayMs);

/** Ciclo da marca vigente na data (o que começou mais tarde, se houver sobreposição). */
export function cycleAt<T extends { brandId: string; startDate: string; endDate: string }>(cycles: T[], brandId: string, date: string): T | null {
  const d = date.slice(0, 10);
  return cycles.filter((c) => c.brandId === brandId && c.startDate <= d && d <= c.endDate).sort((a, b) => b.startDate.localeCompare(a.startDate))[0] ?? null;
}

/**
 * Próximo ciclo sugerido: começa no dia seguinte ao fim do último e dura `cycleDays` (padrão 21);
 * o nome soma 1 ao primeiro número ("Ciclo 17/2026" → "Ciclo 18/2026"). O pedido fecha 2 dias antes do fim.
 */
export function suggestNextCycle(last: { name: string; endDate: string } | null, cycleDays: number | null, today: string) {
  const days = cycleDays && cycleDays > 0 ? cycleDays : 21;
  const startDate = last ? plusDays(last.endDate, 1) : today;
  const endDate = plusDays(startDate, days - 1);
  let name = `Ciclo ${startDate.slice(8, 10)}/${startDate.slice(5, 7)}`;
  if (last) {
    const m = /\d+/.exec(last.name);
    name = m ? `${last.name.slice(0, m.index)}${Number(m[0]) + 1}${last.name.slice(m.index + m[0].length)}` : `${last.name} (seguinte)`;
  }
  return { name, startDate, endDate, orderDeadline: plusDays(endDate, -2) };
}

/** Duração do ciclo da marca: a aprendida (mediana dos ciclos), senão a informada na marca, senão 21 dias. */
export const cycleLength = (learned: number | null | undefined, brandDays: number | null | undefined) => learned || (brandDays && brandDays > 0 ? brandDays : 21);

/** Mediana das durações dos ciclos de cada marca (2 ciclos ou mais). */
export function learnedCycleDays(cycles: { brandId: string; startDate: string; endDate: string }[]) {
  const by = new Map<string, number[]>();
  for (const c of cycles) {
    const d = daysBetween(c.startDate, c.endDate) + 1;
    if (d >= 3 && d <= 120) by.set(c.brandId, [...(by.get(c.brandId) ?? []), d]);
  }
  const out = new Map<string, number>();
  for (const [b, ds] of by) if (ds.length >= 2) out.set(b, median(ds)!);
  return out;
}

/**
 * Até quando vale uma revista: usa o que foi lido na capa e completa o resto com a duração de sempre da marca.
 * Sem nada lido, emenda no último ciclo da marca (se ele terminou há pouco) ou começa no dia em que a revista subiu.
 */
export function catalogCycleSuggestion(hint: CycleHint | null, last: { name: string; endDate: string } | null, days: number, day: string) {
  const next = suggestNextCycle(last, days, day);
  let startDate = hint?.startDate ?? null;
  let endDate = hint?.endDate ?? null;
  if (!startDate) startDate = endDate ? plusDays(endDate, 1 - days) : last && last.endDate >= plusDays(day, -days) && last.endDate < day ? next.startDate : day;
  if (!endDate || endDate < startDate) endDate = plusDays(startDate, days - 1);
  return { name: hint?.name ?? next.name, startDate, endDate, days };
}

// ---------- Catálogo: busca do produto pelo código, apelido ou nome (#4) ----------

export interface MatchCandidate {
  id: string;
  name: string;
  brand: string | null;
  sku: string | null;
  aliases?: string[];
}

export interface ProductMatch {
  productId: string;
  score: number;
  reason: 'code' | 'alias' | 'name' | 'similar';
}

const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com', 'para', 'p', 'a', 'o', 'em', 'ml', 'g', 'un', 'kit']);
const words = (s: string) => foldKey(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w));

/** Parecença entre dois nomes (0 a 1): palavras em comum sobre as palavras do menor, com leve peso pela diferença de tamanho. */
export function nameSimilarity(a: string, b: string) {
  const wa = new Set(words(a));
  const wb = new Set(words(b));
  if (!wa.size || !wb.size) return 0;
  let common = 0;
  for (const w of wa) if (wb.has(w) || [...wb].some((x) => x.length >= 4 && w.length >= 4 && (x.startsWith(w) || w.startsWith(x)))) common++;
  const small = Math.min(wa.size, wb.size);
  return (common / small) * (small / Math.max(wa.size, wb.size)) ** 0.25;
}

/**
 * Candidatos para um texto lido (nota, revista, mensagem), do mais provável para o menos:
 * código exato (100) > apelido exato (90) > nome exato (85) > nome parecido (até 70).
 * Com a marca informada, produtos de outra marca saem e os sem marca perdem um pouco.
 */
export function matchProduct(text: string, products: MatchCandidate[], opts: { brand?: string | null; code?: string | null; limit?: number } = {}): ProductMatch[] {
  const key = foldKey(text);
  const code = (opts.code ?? '').replace(/\D/g, '') || /^\s*(\d{4,7})\b/.exec(text)?.[1] || null;
  const brand = opts.brand ? fold(opts.brand) : null;
  const out: ProductMatch[] = [];
  for (const p of products) {
    if (brand && p.brand && fold(p.brand) !== brand) continue;
    const penalty = brand && !p.brand ? 5 : 0;
    let best: ProductMatch | null = null;
    if (code && p.sku && p.sku.replace(/\D/g, '') === code) best = { productId: p.id, score: 100, reason: 'code' };
    else if (key && p.aliases?.some((a) => foldKey(a) === key)) best = { productId: p.id, score: 90, reason: 'alias' };
    else if (key && foldKey(p.name) === key) best = { productId: p.id, score: 85, reason: 'name' };
    else if (key) {
      const sim = Math.max(nameSimilarity(text, p.name), ...(p.aliases ?? []).map((a) => nameSimilarity(text, a)));
      if (sim >= 0.5) best = { productId: p.id, score: Math.round(sim * 70), reason: 'similar' };
    }
    if (best) out.push({ ...best, score: best.score - penalty });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 5);
}

/** O melhor candidato, só se for seguro ligar sozinho (código, apelido, nome exato ou muito parecido e sem empate). */
export function bestMatch(text: string, products: MatchCandidate[], opts: { brand?: string | null; code?: string | null } = {}) {
  const [first, second] = matchProduct(text, products, { ...opts, limit: 2 });
  if (!first) return null;
  if (first.reason !== 'similar') return first;
  return first.score >= 56 && (!second || first.score - second.score >= 10) ? first : null;
}

// ---------- Recompra e reposição (#12, #18) ----------

/** Mediana (arredondada); null sem valores. */
export function median(values: number[]) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2);
}

/** Intervalos (dias) entre compras seguidas do mesmo produto; compras no mesmo dia contam como uma. */
export function purchaseIntervals(dates: string[]) {
  const days = [...new Set(dates.map((d) => d.slice(0, 10)))].sort();
  const out: number[] = [];
  for (let i = 1; i < days.length; i++) out.push(daysBetween(days[i - 1]!, days[i]!));
  return out.filter((d) => d > 0);
}

/** Duração aprendida de um produto: mediana das recompras de todas as clientes (com pelo menos 3 recompras). */
export function learnedDuration(intervals: number[]) {
  const ok = intervals.filter((d) => d >= 3 && d <= 400);
  return ok.length >= 3 ? median(ok) : null;
}

export type RepurchaseSource = 'history' | 'product' | 'category';

/**
 * Quando a cliente deve precisar do produto de novo.
 * 1º o intervalo dela (2 compras ou mais); 2º a duração do produto; 3º a da categoria.
 * Pela duração, a quantidade da última compra estende a previsão (2 unidades duram o dobro).
 */
export function repurchaseEstimate(purchases: { date: string; qty: number }[], durations: { product?: number | null; category?: number | null }) {
  if (!purchases.length) return null;
  const sorted = [...purchases].sort((a, b) => a.date.localeCompare(b.date));
  const last = sorted.at(-1)!;
  const lastDay = last.date.slice(0, 10);
  const lastQty = sorted.filter((p) => p.date.slice(0, 10) === lastDay).reduce((a, p) => a + p.qty, 0);
  const own = median(purchaseIntervals(sorted.map((p) => p.date)));
  let intervalDays: number;
  let source: RepurchaseSource;
  if (own !== null && own >= 3) {
    intervalDays = own;
    source = 'history';
  } else if (durations.product && durations.product > 0) {
    intervalDays = durations.product * Math.max(1, Math.min(lastQty, 6));
    source = 'product';
  } else if (durations.category && durations.category > 0) {
    intervalDays = durations.category * Math.max(1, Math.min(lastQty, 6));
    source = 'category';
  } else return null;
  return { lastDate: lastDay, intervalDays, source, dueDate: plusDays(lastDay, intervalDays), purchases: new Set(sorted.map((p) => p.date.slice(0, 10))).size };
}

export interface Replenishment {
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  productId: string;
  productName: string;
  brand: string | null;
  lastDate: string;
  intervalDays: number;
  source: RepurchaseSource;
  dueDate: string;
  /** Dias até a data prevista (negativo = já passou). */
  daysLeft: number;
  purchases: number;
}

export const REPURCHASE_SOURCE_LABEL: Record<RepurchaseSource, string> = {
  history: 'pelo intervalo dela',
  product: 'pela duração do produto',
  category: 'pela duração da categoria',
};

export function replenishMessage(r: Pick<Replenishment, 'customerName' | 'productName'>) {
  return `Oi, ${r.customerName.split(' ')[0]}! Tudo bem? Seu ${r.productName} já deve estar acabando 😊 Quer que eu separe outro pra você?`;
}

// ---------- Períodos (mês ou ciclo) ----------

export interface Period {
  from: string;
  to: string;
}

/** "2026-12" → 1º e último dia do mês. */
export function monthPeriod(ym: string): Period {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` };
}

/** Período anterior de mesmo tamanho (mês inteiro → mês anterior inteiro). */
export function previousPeriod(p: Period): Period {
  if (p.from.endsWith('-01') && monthPeriod(p.from.slice(0, 7)).to === p.to) {
    const d = new Date(`${p.from}T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - 1);
    return monthPeriod(d.toISOString().slice(0, 7));
  }
  const len = daysBetween(p.from, p.to) + 1;
  return { from: plusDays(p.from, -len), to: plusDays(p.from, -1) };
}

/** Variação em % (null sem base). */
export const changePct = (now: number, before: number) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);

// ---------- Painel consolidado (#11) ----------

export type FunnelStage = 'pending' | 'ordered' | 'arrived' | 'unpaid';
export const FUNNEL_LABEL: Record<FunnelStage, string> = {
  pending: 'A pedir',
  ordered: 'Pedido à marca',
  arrived: 'Chegou, falta entregar',
  unpaid: 'Entregue, não pago',
};

export interface StoreOverview {
  period: Period;
  previous: Period;
  sales: { count: number; revenueCents: number; profitCents: number; costCoveragePct: number; ticketCents: number };
  previousSales: { count: number; revenueCents: number; profitCents: number; ticketCents: number };
  byBrand: { brand: string; revenueCents: number; profitCents: number; marginPct: number | null; costCoveragePct: number }[];
  funnel: { stage: FunnelStage; items: number; cents: number }[];
}

// ---------- Relatórios (#13) ----------

export interface ReportRow {
  productId: string | null;
  name: string;
  brand: string | null;
  category: string | null;
  qty: number;
  revenueCents: number;
  /** Lucro dos itens com custo conhecido. */
  profitCents: number;
  /** Receita dos itens com custo conhecido (base da margem). */
  costedRevenueCents: number;
}

export interface StoreReports {
  period: Period;
  products: ReportRow[];
  byBrand: { brand: string; qty: number; revenueCents: number; profitCents: number; costedRevenueCents: number }[];
  byCategory: { category: string; qty: number; revenueCents: number; profitCents: number; costedRevenueCents: number }[];
  customerProducts: { customerId: string; customerName: string; productId: string | null; name: string; brand: string | null; qty: number; revenueCents: number; times: number }[];
  staleStock: { productId: string; name: string; brand: string | null; stockQty: number; costCents: number | null; valueCents: number; lastSale: string | null; days: number | null }[];
}

/** Margem de uma linha de relatório (só sobre o que tem custo). */
export const reportMargin = (r: { profitCents: number; costedRevenueCents: number }) =>
  r.costedRevenueCents ? Math.round((r.profitCents / r.costedRevenueCents) * 1000) / 10 : null;

/** Linhas → CSV (separador ;, para abrir direto no Excel em português). */
export function toCsv(header: string[], rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'number' ? String(v).replace('.', ',') : v;
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n');
}

// ---------- Revista do ciclo (#17) ----------

export interface CatalogPart {
  part: number;
  firstPage: number;
  lastPage: number;
  status: 'pending' | 'done' | 'error';
  items: number;
  /** Motivo da falha (na fila: o da última tentativa, antes de tentar de novo). */
  error: string | null;
  hasFile: boolean;
  /** Leituras já tentadas desde o envio. */
  attempts: number;
  /** Depois de uma falha: quando o servidor tenta de novo. */
  nextTryAt: string | null;
  /** Sendo lida agora pelo servidor. */
  reading: boolean;
}

export interface Catalog {
  id: string;
  brand: string;
  brandId: string | null;
  cycleId: string | null;
  cycleName: string | null;
  title: string;
  fileName: string | null;
  pages: number;
  filesKept: boolean;
  createdAt: string;
  parts: CatalogPart[];
  items: number;
  promos: number;
  linked: number;
  /** Validade da revista (do ciclo ligado). */
  cycleStart: string | null;
  cycleEnd: string | null;
  /** O que a IA leu da capa. */
  cycleHint: CycleHint | null;
  /** Sem ciclo: a sugestão para a tela pedir até quando vale. */
  cycleSuggestion: { name: string; startDate: string; endDate: string; days: number } | null;
  /** Quando o servidor terminou de ler todas as partes enviadas (null: lendo, ou revista de antes do #29). */
  finishedAt: string | null;
}

/** Revistas lidas que a loja ainda não viu, e quantas partes ainda estão na fila (para o aviso). */
export interface CatalogNews {
  reading: number;
  finished: { id: string; title: string; items: number; promos: number; errors: number }[];
}

/** Leituras de uma parte antes de desistir: a primeira e mais 3 tentativas. */
export const CATALOG_MAX_ATTEMPTS = 4;
/** Espera antes de tentar de novo, em minutos, depois da 1ª, 2ª e 3ª falha. */
export const CATALOG_RETRY_MINUTES = [1, 3, 10] as const;

/** Item de revista de um ciclo em vigor, para escolher na venda e no pedido. */
export interface CatalogOffer {
  id: string;
  catalogId: string;
  brand: string;
  cycleName: string;
  cycleEnd: string;
  code: string | null;
  name: string;
  size: string | null;
  priceCents: number | null;
  regularPriceCents: number | null;
  discountPct: number | null;
  promoText: string | null;
  isPromo: boolean;
  productId: string | null;
  page: number | null;
}

export interface CatalogItem {
  id: string;
  catalogId: string;
  part: number;
  page: number | null;
  code: string | null;
  name: string;
  size: string | null;
  priceCents: number | null;
  regularPriceCents: number | null;
  discountPct: number | null;
  promoText: string | null;
  isPromo: boolean;
  productId: string | null;
  productName: string | null;
  productPriceCents: number | null;
}

export interface CatalogReadingItem {
  page: number | null;
  code: string | null;
  name: string;
  size: string | null;
  priceCents: number | null;
  regularPriceCents: number | null;
  discountPct: number | null;
  promoText: string | null;
  isPromo: boolean;
}

/** Ciclo lido na capa da revista (o que deu para ler). */
export interface CycleHint {
  name: string | null;
  startDate: string | null;
  endDate: string | null;
}

/** Páginas por parte enviada à IA (fica bem abaixo de 100 mil tokens por leitura). */
export const CATALOG_PART_PAGES = 12;

/** Divide N páginas em partes de até `size` páginas (1-based). */
export function splitPages(pages: number, size = CATALOG_PART_PAGES) {
  const out: { firstPage: number; lastPage: number }[] = [];
  for (let first = 1; first <= pages; first += size) out.push({ firstPage: first, lastPage: Math.min(pages, first + size - 1) });
  return out;
}

// Nome genérico (#29): na revista o nome costuma ficar no título do bloco e, junto do código, só a variação
// ("Refil", "Regular", "Kit", o tamanho). Esse nome sozinho não serve para buscar nem para comparar.
const GENERIC_WORDS = new Set([
  'refil', 'refis', 'refill', 'recarga', 'kit', 'regular', 'embalagem', 'unidade', 'unid', 'und', 'tradicional', 'normal', 'mini', 'miniatura',
  'tamanho', 'grande', 'pequeno', 'medio', 'versao', 'opcao', 'produto', 'item', 'cor', 'tom', 'novo', 'nova', 'com', 'sem', 'para', 'promocional',
]);
const SIZE_TOKEN = /^(\d+([.,]\d+)?(ml|g|kg|l|mg|un)?|ml|g|kg|l|mg|un|x)$/;

/** O nome não diz qual é o produto ("Refil", "Kit", "Refil 400 ml"). */
export function isGenericName(name: string | null | undefined) {
  const words = foldKey(name).split(' ').filter((w) => w && !SIZE_TOKEN.test(w));
  return !words.some((w) => w.length >= 3 && !GENERIC_WORDS.has(w));
}

/** Nome completo do item: o genérico ("Refil") ganha o título do bloco ("Tododia Algodão Hidratante Refil"). */
export function fullCatalogName(name: string, line: string | null | undefined) {
  const title = line?.trim();
  if (!isGenericName(name) || !title || isGenericName(title)) return name;
  return foldKey(title).includes(foldKey(name)) ? title : `${title} ${name}`;
}

/** Promoção de verdade: preço "de" maior que o "por", % de desconto ou um texto de oferta. */
export function normalizeCatalogItem(i: CatalogReadingItem): CatalogReadingItem {
  let { regularPriceCents, discountPct } = i;
  const { priceCents } = i;
  if (regularPriceCents !== null && priceCents !== null && regularPriceCents <= priceCents) regularPriceCents = null;
  if (discountPct === null && regularPriceCents !== null && priceCents !== null) discountPct = Math.round((1 - priceCents / regularPriceCents) * 100);
  if (discountPct !== null && (discountPct <= 0 || discountPct >= 100)) discountPct = null;
  const promoText = i.promoText?.trim() || null;
  const isPromo = i.isPromo || regularPriceCents !== null || discountPct !== null || promoText !== null;
  return { ...i, regularPriceCents, discountPct, promoText, isPromo };
}

// ---------- WhatsApp (#25) ----------
// O conector roda no computador da dona (Baileys, WhatsApp como "aparelho conectado") e fala com a plataforma por uma
// chave própria. Só as conversas com clientes cadastradas sobem; o resto nunca sai do computador.
// Mais tarde a API oficial entra como outro provider, com as mesmas tabelas e telas.

export type WaLinkStatus = 'offline' | 'qr' | 'connecting' | 'online' | 'logged_out';
export type WaMessageStatus = 'queued' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed' | 'received';
export type WaMessageKind = 'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker' | 'other';

export interface WaLink {
  configured: boolean;
  provider: 'bridge' | 'cloud';
  status: WaLinkStatus;
  /** O conector deu sinal nos últimos 2 minutos. */
  online: boolean;
  phone: string | null;
  lastSeenAt: string | null;
  historyDays: number;
}

export interface WaMessage {
  id: string;
  customerId: string | null;
  direction: 'in' | 'out';
  kind: WaMessageKind;
  body: string | null;
  status: WaMessageStatus;
  error: string | null;
  sentAt: string;
}

/** O que o conector conta à plataforma ao ligar e de tempos em tempos. */
export interface BridgeHello {
  status: WaLinkStatus;
  phone?: string | null;
}
/** O que a plataforma responde: quanto histórico trazer e de quais números (chaves de telefone das clientes). */
export interface BridgeConfig {
  historyDays: number;
  phones: string[];
}
export interface BridgeOutgoing {
  id: string;
  phone: string;
  body: string;
}
export interface BridgeInbound {
  waId: string;
  phone: string;
  fromMe: boolean;
  kind: WaMessageKind;
  body: string | null;
  sentAt: string;
}
export interface BridgeReceipt {
  waId: string;
  status: 'delivered' | 'read';
}

/** Número para o WhatsApp: só dígitos, com o 55 do Brasil quando faltar. Null se não parece telefone. */
export function waPhone(raw: string | null | undefined): string | null {
  const d = (raw ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if (d.length >= 12 && d.length <= 15) return d;
  return null;
}

/**
 * Chave para comparar números: igual ao waPhone, mas sem o nono dígito dos celulares brasileiros
 * (o WhatsApp guarda alguns números antigos sem ele: 55 11 9xxxx-xxxx e 55 11 xxxx-xxxx são a mesma pessoa).
 */
export function phoneKey(raw: string | null | undefined): string | null {
  const p = waPhone(raw);
  if (!p) return null;
  return p.startsWith('55') && p.length === 13 && p[4] === '9' ? p.slice(0, 4) + p.slice(5) : p;
}

/** Um item lido na conversa e os candidatos do nosso banco (produtos e revista em vigor), do mais provável ao menos. */
export interface ChatOrderSuggestion {
  description: string;
  code: string | null;
  brand: string | null;
  qty: number;
  unitPriceCents: number | null;
  candidates: ChatOrderCandidate[];
}
export interface ChatOrderCandidate {
  kind: 'product' | 'offer';
  /** Produto do cadastro (no caso da revista, o produto ligado ao item, se houver). */
  productId: string | null;
  offerId: string | null;
  name: string;
  brand: string | null;
  code: string | null;
  priceCents: number | null;
  stockQty: number | null;
  cycleName: string | null;
  score: number;
}
