// Indicadores da loja: reposição das clientes (#12, #18), painel por período com funil e marcas (#11) e relatórios (#13).
import { fail } from '@familia/core';
import {
  type Period,
  type Replenishment,
  type ReportRow,
  type StoreOverview,
  type StoreReports,
  daysBetween,
  plusDays,
  previousPeriod,
  repurchaseEstimate,
} from '../shared';
import { type BizCtx, todayBR } from './access';
import { getSettings } from './brands';
import { learnedDurations } from './service';

const NO_BRAND = 'Sem marca';
const NO_CATEGORY = 'Sem categoria';
const isDate = (s: string | undefined): s is string => Boolean(s && /^\d{4}-\d{2}-\d{2}$/.test(s));

function period(from?: string, to?: string): Period {
  if (!isDate(from) || !isDate(to)) fail(400, 'VALIDATION', 'Informe o período (de/até).');
  if (from! > to!) fail(400, 'VALIDATION', 'O início do período vem depois do fim.');
  if (daysBetween(from!, to!) > 800) fail(400, 'VALIDATION', 'Escolha um período de até 2 anos.');
  return { from: from!, to: to! };
}

// ---------- Reposição ----------

interface BuyRow {
  customer_id: string;
  customer_name: string;
  customer_phone: string | null;
  product_id: string;
  product_name: string;
  brand: string | null;
  category: string | null;
  duration_days: number | null;
  date: string;
  qty: number;
}

/**
 * Quem deve precisar comprar de novo: por cliente e produto, a previsão pelo intervalo dela, pela duração do produto
 * (informada ou aprendida) ou pela da categoria. Sem cliente: só o que vence nos próximos dias (ou venceu há pouco)
 * e ainda não está encomendado. Com cliente: tudo dela, para a ficha.
 */
export async function replenishment(db: D1Database, biz: BizCtx, customerId?: string): Promise<Replenishment[]> {
  const today = todayBR();
  const settings = await getSettings(db, biz.businessId);
  const since = plusDays(today, -400);
  const b = biz.businessId;
  const [buys, open] = await db.batch([
    db
      .prepare(
        `SELECT s.customer_id, c.name AS customer_name, c.phone AS customer_phone, i.product_id, p.name AS product_name, p.brand, p.category, p.duration_days, s.date, i.qty
           FROM biz_sale_items i
           JOIN biz_sales s ON s.id = i.sale_id
           JOIN biz_customers c ON c.id = s.customer_id
           JOIN biz_products p ON p.id = i.product_id
          WHERE s.business_id = ? AND s.status <> 'canceled' AND s.customer_id IS NOT NULL AND p.kind = 'product' AND p.active = 1 AND s.date >= ?`,
      )
      .bind(b, since),
    db
      .prepare(`SELECT DISTINCT customer_id, product_id FROM biz_order_items WHERE business_id = ? AND status IN ('pending', 'ordered', 'arrived') AND customer_id IS NOT NULL AND product_id IS NOT NULL`)
      .bind(b),
  ]);
  const rows = buys!.results as BuyRow[];
  const learned = learnedDurations(rows);
  const ordered = new Set((open!.results as { customer_id: string; product_id: string }[]).map((o) => `${o.customer_id}|${o.product_id}`));
  const groups = new Map<string, BuyRow[]>();
  for (const r of rows) {
    if (customerId && r.customer_id !== customerId) continue;
    const k = `${r.customer_id}|${r.product_id}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out: Replenishment[] = [];
  for (const [k, list] of groups) {
    const first = list[0]!;
    const est = repurchaseEstimate(
      list.map((r) => ({ date: r.date, qty: r.qty })),
      { product: first.duration_days ?? learned.get(first.product_id) ?? null, category: first.category ? (settings.categoryDays[first.category] ?? null) : null },
    );
    if (!est) continue;
    const daysLeft = daysBetween(today, est.dueDate);
    if (!customerId && (ordered.has(k) || daysLeft > settings.leadDays || daysLeft < -Math.max(30, est.intervalDays))) continue;
    out.push({
      customerId: first.customer_id,
      customerName: first.customer_name,
      customerPhone: first.customer_phone,
      productId: first.product_id,
      productName: first.product_name,
      brand: first.brand,
      lastDate: est.lastDate,
      intervalDays: est.intervalDays,
      source: est.source,
      dueDate: est.dueDate,
      daysLeft,
      purchases: est.purchases,
    });
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft || a.customerName.localeCompare(b.customerName, 'pt-BR'));
}

// ---------- Painel por período ----------

function salesStatements(db: D1Database, businessId: string, p: Period) {
  return [
    db
      .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total_cents), 0) AS revenue, COALESCE(SUM(discount_cents), 0) AS discount FROM biz_sales WHERE business_id = ? AND status <> 'canceled' AND date BETWEEN ? AND ?`)
      .bind(businessId, p.from, p.to),
    db
      .prepare(
        `SELECT COALESCE(SUM(i.total_cents), 0) AS gross,
                COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.total_cents END), 0) AS gross_with_cost,
                COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.total_cents - i.unit_cost_cents * i.qty END), 0) AS margin
           FROM biz_sale_items i JOIN biz_sales s ON s.id = i.sale_id WHERE s.business_id = ? AND s.status <> 'canceled' AND s.date BETWEEN ? AND ?`,
      )
      .bind(businessId, p.from, p.to),
  ];
}

function salesSummary(sales: D1Result, items: D1Result) {
  const s = sales.results[0] as { n: number; revenue: number; discount: number };
  const it = items.results[0] as { gross: number; gross_with_cost: number; margin: number };
  // Mesmo critério do painel do mês: margem dos itens com custo, menos o desconto proporcional a eles.
  const discountShare = it.gross ? Math.round(s.discount * (it.gross_with_cost / it.gross)) : 0;
  return {
    count: s.n,
    revenueCents: s.revenue,
    profitCents: it.margin - discountShare,
    costCoveragePct: it.gross ? Math.round((it.gross_with_cost / it.gross) * 100) : 0,
    ticketCents: s.n ? Math.round(s.revenue / s.n) : 0,
  };
}

export async function overview(db: D1Database, biz: BizCtx, from?: string, to?: string): Promise<StoreOverview> {
  const p = period(from, to);
  const prev = previousPeriod(p);
  const b = biz.businessId;
  const [s1, i1, s0, i0, brands, funnel, unpaid] = await db.batch([
    ...salesStatements(db, b, p),
    ...salesStatements(db, b, prev),
    db
      .prepare(
        `SELECT COALESCE(p.brand, ?) AS brand, SUM(i.total_cents) AS revenue,
                COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.total_cents - i.unit_cost_cents * i.qty END), 0) AS profit,
                COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.total_cents END), 0) AS costed
           FROM biz_sale_items i JOIN biz_sales s ON s.id = i.sale_id LEFT JOIN biz_products p ON p.id = i.product_id
          WHERE s.business_id = ? AND s.status <> 'canceled' AND s.date BETWEEN ? AND ?
          GROUP BY COALESCE(p.brand, ?) ORDER BY revenue DESC`,
      )
      .bind(NO_BRAND, b, p.from, p.to, NO_BRAND),
    db
      .prepare(
        `SELECT status, COALESCE(SUM(qty), 0) AS items, COALESCE(SUM(qty * COALESCE(unit_price_cents, 0)), 0) AS cents
           FROM biz_order_items WHERE business_id = ? AND customer_id IS NOT NULL AND status IN ('pending', 'ordered', 'arrived') GROUP BY status`,
      )
      .bind(b),
    db
      .prepare(
        `SELECT COUNT(*) AS items,
                COALESCE((SELECT SUM(s.total_cents - COALESCE((SELECT SUM(amount_cents) FROM biz_payments x WHERE x.sale_id = s.id), 0))
                            FROM biz_sales s WHERE s.business_id = ?1 AND s.status = 'open'
                             AND EXISTS (SELECT 1 FROM biz_order_items o WHERE o.sale_id = s.id)), 0) AS cents
           FROM biz_order_items o JOIN biz_sales s ON s.id = o.sale_id
          WHERE o.business_id = ?1 AND o.status = 'delivered' AND s.status = 'open'`,
      )
      .bind(b),
  ]);
  const now = salesSummary(s1!, i1!);
  const before = salesSummary(s0!, i0!);
  const byStatus = new Map((funnel!.results as { status: string; items: number; cents: number }[]).map((r) => [r.status, r]));
  const u = unpaid!.results[0] as { items: number; cents: number };
  return {
    period: p,
    previous: prev,
    sales: now,
    previousSales: { count: before.count, revenueCents: before.revenueCents, profitCents: before.profitCents, ticketCents: before.ticketCents },
    byBrand: (brands!.results as { brand: string; revenue: number; profit: number; costed: number }[]).map((r) => ({
      brand: r.brand,
      revenueCents: r.revenue,
      profitCents: r.profit,
      marginPct: r.costed ? Math.round((r.profit / r.costed) * 1000) / 10 : null,
      costCoveragePct: r.revenue ? Math.round((r.costed / r.revenue) * 100) : 0,
    })),
    funnel: [
      ...(['pending', 'ordered', 'arrived'] as const).map((stage) => ({ stage, items: byStatus.get(stage)?.items ?? 0, cents: byStatus.get(stage)?.cents ?? 0 })),
      { stage: 'unpaid' as const, items: u.items, cents: Math.max(0, u.cents) },
    ],
  };
}

// ---------- Relatórios ----------

export async function reports(db: D1Database, biz: BizCtx, f: { from?: string; to?: string; brand?: string; staleDays?: number }): Promise<StoreReports> {
  const p = period(f.from, f.to);
  const brand = f.brand?.trim() || null;
  const staleDays = f.staleDays && f.staleDays > 0 ? Math.min(f.staleDays, 730) : 60;
  const today = todayBR();
  const b = biz.businessId;
  // Filtro de marca: "Sem marca" pega os itens sem produto ou de produto sem marca.
  const brandSql = brand ? (brand === NO_BRAND ? ` AND p.brand IS NULL` : ` AND p.brand = ?`) : '';
  const brandArg = brand && brand !== NO_BRAND ? [brand] : [];
  const [products, customers, stale] = await db.batch([
    db
      .prepare(
        `SELECT i.product_id, COALESCE(p.name, MIN(i.description)) AS name, p.brand, p.category, SUM(i.qty) AS qty, SUM(i.total_cents) AS revenue,
                COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.total_cents - i.unit_cost_cents * i.qty END), 0) AS profit,
                COALESCE(SUM(CASE WHEN i.unit_cost_cents IS NOT NULL THEN i.total_cents END), 0) AS costed
           FROM biz_sale_items i JOIN biz_sales s ON s.id = i.sale_id LEFT JOIN biz_products p ON p.id = i.product_id
          WHERE s.business_id = ? AND s.status <> 'canceled' AND s.date BETWEEN ? AND ?${brandSql}
          GROUP BY COALESCE(i.product_id, lower(i.description)) ORDER BY revenue DESC LIMIT 2000`,
      )
      .bind(b, p.from, p.to, ...brandArg),
    db
      .prepare(
        `SELECT s.customer_id, c.name AS customer_name, i.product_id, COALESCE(p.name, MIN(i.description)) AS name, p.brand,
                SUM(i.qty) AS qty, SUM(i.total_cents) AS revenue, COUNT(DISTINCT s.date) AS times
           FROM biz_sale_items i JOIN biz_sales s ON s.id = i.sale_id JOIN biz_customers c ON c.id = s.customer_id LEFT JOIN biz_products p ON p.id = i.product_id
          WHERE s.business_id = ? AND s.status <> 'canceled' AND s.date BETWEEN ? AND ?${brandSql}
          GROUP BY s.customer_id, COALESCE(i.product_id, lower(i.description)) ORDER BY c.name, revenue DESC LIMIT 3000`,
      )
      .bind(b, p.from, p.to, ...brandArg),
    db
      .prepare(
        `SELECT p.id, p.name, p.brand, p.stock_qty, p.cost_cents,
                (SELECT MAX(s.date) FROM biz_sale_items i JOIN biz_sales s ON s.id = i.sale_id WHERE i.product_id = p.id AND s.status <> 'canceled') AS last_sale
           FROM biz_products p WHERE p.business_id = ? AND p.active = 1 AND p.kind = 'product' AND p.stock_qty > 0${brandSql}`,
      )
      .bind(b, ...brandArg),
  ]);

  const rows: ReportRow[] = (products!.results as { product_id: string | null; name: string; brand: string | null; category: string | null; qty: number; revenue: number; profit: number; costed: number }[]).map((r) => ({
    productId: r.product_id,
    name: r.name,
    brand: r.brand,
    category: r.category,
    qty: r.qty,
    revenueCents: r.revenue,
    profitCents: r.profit,
    costedRevenueCents: r.costed,
  }));
  const group = (key: (r: ReportRow) => string) => {
    const m = new Map<string, { qty: number; revenueCents: number; profitCents: number; costedRevenueCents: number }>();
    for (const r of rows) {
      const g = m.get(key(r)) ?? { qty: 0, revenueCents: 0, profitCents: 0, costedRevenueCents: 0 };
      g.qty += r.qty;
      g.revenueCents += r.revenueCents;
      g.profitCents += r.profitCents;
      g.costedRevenueCents += r.costedRevenueCents;
      m.set(key(r), g);
    }
    return [...m].map(([k, v]) => ({ k, ...v })).sort((a, b) => b.revenueCents - a.revenueCents);
  };

  return {
    period: p,
    products: rows,
    byBrand: group((r) => r.brand ?? NO_BRAND).map(({ k, ...v }) => ({ brand: k, ...v })),
    byCategory: group((r) => r.category ?? NO_CATEGORY).map(({ k, ...v }) => ({ category: k, ...v })),
    customerProducts: (customers!.results as { customer_id: string; customer_name: string; product_id: string | null; name: string; brand: string | null; qty: number; revenue: number; times: number }[]).map((r) => ({
      customerId: r.customer_id,
      customerName: r.customer_name,
      productId: r.product_id,
      name: r.name,
      brand: r.brand,
      qty: r.qty,
      revenueCents: r.revenue,
      times: r.times,
    })),
    staleStock: (stale!.results as { id: string; name: string; brand: string | null; stock_qty: number; cost_cents: number | null; last_sale: string | null }[])
      .map((r) => {
        const days = r.last_sale ? daysBetween(r.last_sale, today) : null;
        return { productId: r.id, name: r.name, brand: r.brand, stockQty: r.stock_qty, costCents: r.cost_cents, valueCents: (r.cost_cents ?? 0) * r.stock_qty, lastSale: r.last_sale, days };
      })
      .filter((r) => r.days === null || r.days >= staleDays)
      .sort((a, b) => b.valueCents - a.valueCents),
  };
}
