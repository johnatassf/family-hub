import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CHART_SERIES, Card, Empty, Input, Loading, Notice, PageHeader, StatTile, cx, errorMessage, formatDate, formatMonth, whatsappLink } from '@familia/ui';
import { PAYMENT_LABEL, formatBRL } from '../../shared';
import { addDays, todayBR } from '../api';
import { BrandDot, NO_BRAND, brandColor } from '../brands';
import { useBiz } from '../context';

const compactBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 });

/** Entradas previstas (fiado a receber) × saídas previstas (boletos) nos próximos 3 meses. */
function CashflowChart({ rows }: { rows: { month: string; inCents: number; outCents: number }[] }) {
  const data = rows.map((r) => ({ label: formatMonth(r.month), in: r.inCents / 100, out: r.outCents / 100 }));
  const series = [
    { key: 'in', label: 'A receber (fiado)', color: CHART_SERIES[0] },
    { key: 'out', label: 'A pagar (boletos)', color: CHART_SERIES[1] },
  ];
  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 text-xs text-ink-2">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className="inline-block size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
            {s.label}
          </li>
        ))}
      </ul>
      {/* As cores de eixo e grade vêm do tema (currentColor), para funcionar no claro e no escuro. */}
      <div className="h-56 text-muted" role="img" aria-label="Entradas e saídas previstas por mês">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barGap={2} barCategoryGap="30%">
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.2} />
            <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: 'currentColor', strokeOpacity: 0.4 }} tick={{ fill: 'currentColor', fontSize: 11 }} />
            <YAxis tickFormatter={(v: number) => compactBRL.format(v)} tickLine={false} axisLine={false} tick={{ fill: 'currentColor', fontSize: 11 }} width={60} />
            <Tooltip
              cursor={{ fill: 'currentColor', fillOpacity: 0.06 }}
              content={({ active, payload }) => {
                const p = active ? payload?.[0]?.payload : null;
                if (!p) return null;
                return (
                  <div className="rounded-lg border border-line-strong bg-card px-3 py-2 text-xs shadow-lg">
                    <div className="mb-1 text-muted">{p.label}</div>
                    {series.map((s) => (
                      <div key={s.key} className="flex justify-between gap-4">
                        <span className="text-ink-2">{s.label}</span>
                        <span className="text-ink tabular-nums">{formatBRL(Math.round(p[s.key] * 100))}</span>
                      </div>
                    ))}
                    <div className="mt-1 flex justify-between gap-4 border-t border-line pt-1">
                      <span className="text-ink-2">Saldo</span>
                      <span className="font-semibold text-ink tabular-nums">{formatBRL(Math.round((p.in - p.out) * 100))}</span>
                    </div>
                  </div>
                );
              }}
            />
            {series.map((s) => (
              <Bar key={s.key} dataKey={s.key} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs text-muted">Atrasados entram no mês atual. Fiado sem data combinada também.</p>
    </div>
  );
}

interface Todo {
  key: string;
  tone: 'danger' | 'warn' | 'accent' | 'neutral';
  title: ReactNode;
  sub: ReactNode;
  to?: string;
  href?: string | null;
  action?: string;
}

const toneDot: Record<Todo['tone'], string> = { danger: 'bg-danger', warn: 'bg-warn', accent: 'bg-accent', neutral: 'bg-muted' };

function TodoList({ items }: { items: Todo[] }) {
  if (!items.length) return <Empty>Nada pendente por hoje. ✨</Empty>;
  return (
    <ul className="grid gap-2">
      {items.map((t) => (
        <li key={t.key} className="flex items-center gap-3 rounded-xl border border-line bg-page/60 px-3 py-2.5">
          <span aria-hidden className={cx('size-2.5 shrink-0 rounded-full', toneDot[t.tone])} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-ink">{t.title}</span>
            <span className="block truncate text-xs text-muted">{t.sub}</span>
          </span>
          {t.href ? (
            <a href={t.href} target="_blank" rel="noreferrer" className="shrink-0 text-sm font-semibold text-accent hover:underline">
              {t.action}
            </a>
          ) : t.to ? (
            <Link to={t.to} className="shrink-0 text-sm font-semibold text-accent hover:underline">
              {t.action ?? 'Ver'}
            </Link>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function Dashboard() {
  const { api, key, business, canWrite } = useBiz();
  const today = todayBR();
  const [month, setMonth] = useState(today.slice(0, 7));
  const d = useQuery({ queryKey: [...key, 'dashboard', month], queryFn: () => api.dashboard(month) });
  const openSales = useQuery({ queryKey: [...key, 'sales', 'open'], queryFn: () => api.sales({ status: 'open' }) });
  const openBills = useQuery({ queryKey: [...key, 'payables', 'open'], queryFn: () => api.payables('open') });
  const monthSales = useQuery({ queryKey: [...key, 'sales', 'month', month], queryFn: () => api.sales({ month }) });
  const products = useQuery({ queryKey: [...key, 'products'], queryFn: api.products });
  const orders = useQuery({ queryKey: [...key, 'orders'], queryFn: () => api.orders() });
  const data = d.data;

  // Pendências: fiado vencido ou vencendo, boletos da semana, aniversários próximos, estoque acabando.
  const todos = useMemo<Todo[]>(() => {
    const out: Todo[] = [];
    const soon = addDays(today, 3);
    const byCustomer = new Map<string, { name: string; phone: string | null; cents: number; due: string }>();
    for (const s of openSales.data ?? []) {
      if (!s.customerId || !s.dueDate || s.dueDate > soon) continue;
      const c = byCustomer.get(s.customerId) ?? { name: s.customerName ?? 'Cliente', phone: s.customerPhone, cents: 0, due: s.dueDate };
      c.cents += s.balanceCents;
      if (s.dueDate < c.due) c.due = s.dueDate;
      byCustomer.set(s.customerId, c);
    }
    for (const [id, c] of [...byCustomer].sort((a, b) => a[1].due.localeCompare(b[1].due))) {
      const late = c.due < today;
      out.push({
        key: `fiado-${id}`,
        tone: late ? 'danger' : 'warn',
        title: `Cobrar ${c.name}`,
        sub: `${formatBRL(c.cents)} · ${late ? `venceu ${formatDate(c.due)}` : `vence ${formatDate(c.due)}`}`,
        to: `/loja/clientes/${id}?aba=fiado`,
        action: 'Ver fiado',
      });
    }
    const week = addDays(today, 7);
    for (const b of (openBills.data ?? []).filter((x) => x.dueDate <= week).sort((x, y) => x.dueDate.localeCompare(y.dueDate))) {
      out.push({
        key: `boleto-${b.id}`,
        tone: b.dueDate < today ? 'danger' : 'warn',
        title: `Boleto ${b.supplier}`,
        sub: `${formatBRL(b.amountCents)} · ${b.dueDate < today ? `venceu ${formatDate(b.dueDate)}` : `vence ${formatDate(b.dueDate)}`}`,
        to: '/loja/boletos',
        action: 'Pagar',
      });
    }
    // Encomendas: o que chegou e falta entregar; o que as clientes pediram e ainda não foi pedido à marca.
    const items = orders.data ?? [];
    const arrived = items.filter((i) => i.status === 'arrived' && i.customerId);
    if (arrived.length) {
      const names = [...new Set(arrived.map((i) => i.customerName ?? 'Cliente'))];
      out.push({
        key: 'entregar',
        tone: 'accent',
        title: `Entregar para ${names.length} cliente(s)`,
        sub: names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : ''),
        to: '/loja/pedidos?aba=entregar',
        action: 'Entregar',
      });
    }
    const pending = items.filter((i) => i.status === 'pending');
    if (pending.length) {
      const brands = [...new Set(pending.map((i) => i.brand ?? 'Outra'))];
      out.push({
        key: 'pedir',
        tone: 'warn',
        title: `${pending.length} item(ns) para pedir à marca`,
        sub: brands.join(', '),
        to: '/loja/pedidos?aba=pedir',
        action: 'Pedir',
      });
    }
    if (data && month === today.slice(0, 7)) {
      const day = Number(today.slice(8));
      for (const c of data.birthdays) {
        const bd = Number(c.birthday.slice(3));
        if (bd < day || bd > day + 7) continue;
        out.push({
          key: `niver-${c.id}`,
          tone: 'accent',
          title: `Aniversário de ${c.name}`,
          sub: bd === day ? 'é hoje!' : `dia ${c.birthday.slice(3)}/${c.birthday.slice(0, 2)}`,
          href: whatsappLink(c.phone, `Oi, ${c.name.split(' ')[0]}! Feliz aniversário! 🎉 Separei umas sugestões de presente especiais pra você.`),
          to: `/loja/clientes/${c.id}`,
          action: c.phone ? 'Parabéns' : 'Ver',
        });
      }
      if (data.lowStock.length)
        out.push({
          key: 'estoque',
          tone: 'neutral',
          title: `${data.lowStock.length} produto(s) acabando`,
          sub: data.lowStock
            .slice(0, 3)
            .map((p) => p.name)
            .join(', '),
          to: '/loja/produtos',
          action: 'Ver',
        });
    }
    return out;
  }, [openSales.data, openBills.data, orders.data, data, month, today]);

  // Vendas do mês por marca (a marca do produto vendido; avulso e sem marca juntos).
  const byBrand = useMemo(() => {
    const brandOf = new Map((products.data ?? []).map((p) => [p.id, p.brand]));
    const map = new Map<string, number>();
    for (const s of monthSales.data ?? []) {
      if (s.status === 'canceled' || !s.subtotalCents) continue;
      // O desconto da venda é repartido entre os itens na proporção do valor.
      const factor = s.totalCents / s.subtotalCents;
      for (const i of s.items) {
        const brand = (i.productId && brandOf.get(i.productId)) || NO_BRAND;
        map.set(brand, (map.get(brand) ?? 0) + Math.round(i.totalCents * factor));
      }
    }
    const rows = [...map].map(([brand, cents]) => ({ brand, cents })).sort((a, b) => b.cents - a.cents);
    const max = Math.max(1, ...rows.map((r) => r.cents));
    return rows.map((r) => ({ ...r, pct: Math.round((r.cents / max) * 100) }));
  }, [products.data, monthSales.data]);

  return (
    <>
      <PageHeader
        eyebrow="Início"
        title={business.name}
        actions={
          <>
            <Input type="month" className="w-auto" value={month} onChange={(e) => setMonth(e.target.value || today.slice(0, 7))} aria-label="Mês" />
            {canWrite && (
              <span className="hidden gap-2 lg:flex">
                <Link to="/loja/vender" className="inline-flex items-center rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink hover:brightness-110">
                  + Nova venda
                </Link>
                <Link to="/loja/clientes?novo=1" className="inline-flex items-center rounded-lg border border-line-strong bg-card px-4 py-2.5 text-sm font-semibold text-ink hover:border-accent">
                  + Cliente
                </Link>
              </span>
            )}
          </>
        }
      />
      {d.isError && <Notice tone="error">{errorMessage(d.error)}</Notice>}
      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatTile label={`Vendas em ${formatMonth(month)}`} value={formatBRL(data.sales.revenueCents)} sub={`${data.sales.count} vendas · ticket ${formatBRL(data.sales.ticketCents)}`} />
            <StatTile
              label="Lucro bruto"
              value={formatBRL(data.sales.profitCents)}
              sub={data.sales.costCoveragePct < 100 ? `Só ${data.sales.costCoveragePct}% das vendas têm custo` : 'Preço − custo dos produtos'}
            />
            <StatTile
              label="A receber (fiado)"
              value={formatBRL(data.receivable.totalCents)}
              sub={
                <Link to="/loja/receber" className={data.receivable.overdueCents ? 'font-semibold text-danger hover:underline' : 'text-accent hover:underline'}>
                  {data.receivable.overdueCents ? `${formatBRL(data.receivable.overdueCents)} vencido →` : `${data.receivable.customers} cliente(s) →`}
                </Link>
              }
            />
            <StatTile
              label="Boletos em 30 dias"
              value={formatBRL(data.payable.next30Cents)}
              sub={
                <Link to="/loja/boletos" className={data.payable.overdueCents ? 'font-semibold text-danger hover:underline' : 'text-accent hover:underline'}>
                  {data.payable.overdueCents ? `${formatBRL(data.payable.overdueCents)} vencido →` : `${formatBRL(data.payable.openCents)} em aberto →`}
                </Link>
              }
            />
          </div>

          <div className="mb-5 grid gap-5 xl:grid-cols-[1.2fr_1fr]">
            <Card title="Para hoje">
              {openSales.isLoading || openBills.isLoading ? <Loading /> : <TodoList items={todos} />}
            </Card>
            <Card title={`Vendas por marca · ${formatMonth(month)}`}>
              {monthSales.isLoading || products.isLoading ? (
                <Loading />
              ) : byBrand.length ? (
                <ul className="grid gap-3">
                  {byBrand.map((b) => (
                    <li key={b.brand} className="grid gap-1.5">
                      <span className="flex items-center justify-between gap-3 text-sm">
                        <span className="flex items-center gap-2 text-ink">
                          <BrandDot brand={b.brand === NO_BRAND ? null : b.brand} />
                          {b.brand}
                        </span>
                        <span className="font-semibold text-ink tabular-nums">{formatBRL(b.cents)}</span>
                      </span>
                      <span aria-hidden className="h-2 overflow-hidden rounded-full bg-card-2">
                        <span className="block h-full rounded-full" style={{ width: `${b.pct}%`, background: brandColor(b.brand === NO_BRAND ? null : b.brand) }} />
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>Sem vendas no mês.</Empty>
              )}
              {data.byMethod.length > 0 && (
                <p className="mt-4 text-xs text-muted">{data.byMethod.map((m) => `${PAYMENT_LABEL[m.method]} ${formatBRL(m.totalCents)}`).join(' · ')}</p>
              )}
            </Card>
          </div>

          <div className="mb-5 grid gap-5 xl:grid-cols-[1.4fr_1fr]">
            <Card title="Caixa previsto">
              <CashflowChart rows={data.cashflow} />
            </Card>
            <Card title="Mais vendidos no mês">
              {data.topProducts.length ? (
                <ol className="grid gap-2 text-sm">
                  {data.topProducts.map((p, i) => (
                    <li key={p.name} className="flex items-center justify-between gap-3 border-b border-line/60 py-1.5">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-bold text-accent">{i + 1}</span>
                        <span className="truncate text-ink-2">
                          {p.qty}× {p.name}
                        </span>
                      </span>
                      <span className="text-ink tabular-nums">{formatBRL(p.revenueCents)}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <Empty>Sem vendas no mês.</Empty>
              )}
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Estoque baixo">
              {data.lowStock.length ? (
                <ul className="grid gap-2 text-sm">
                  {data.lowStock.map((p) => (
                    <li key={p.id} className="flex justify-between gap-3">
                      <span className="text-ink-2">{p.name}</span>
                      <span className={p.stockQty <= 0 ? 'font-semibold text-danger' : 'font-semibold text-warn'}>
                        {p.stockQty} (mín. {p.minStock})
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>Nada abaixo do mínimo. Defina o estoque mínimo nos produtos para ser avisada.</Empty>
              )}
            </Card>
            <Card title={`Aniversariantes de ${formatMonth(month)}`}>
              {data.birthdays.length ? (
                <ul className="grid gap-2 text-sm">
                  {data.birthdays.map((c) => {
                    const link = whatsappLink(c.phone, `Oi, ${c.name.split(' ')[0]}! Feliz aniversário! 🎉 Separei umas sugestões de presente especiais pra você esse mês.`);
                    return (
                      <li key={c.id} className="flex justify-between gap-3">
                        <Link to={`/loja/clientes/${c.id}`} className="text-ink-2 hover:text-ink hover:underline">
                          {c.name} · {c.birthday.slice(3)}/{c.birthday.slice(0, 2)}
                        </Link>
                        {link && (
                          <a href={link} target="_blank" rel="noreferrer" className="font-semibold text-accent hover:underline">
                            Mandar parabéns
                          </a>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <Empty>Cadastre o aniversário dos clientes para lembrar de mandar um presente.</Empty>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
