// Início: números do período, o que fazer hoje (agrupado por tipo), vendas por marca, encomendas e caixa previsto.
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CHART_SERIES, Card, ChevronRight, Empty, Loading, Notice, PageHeader, Pill, Plus, StatTile, cx, errorMessage, formatDate, formatMonth, whatsappLink } from '@familia/ui';
import { FUNNEL_LABEL, PAYMENT_LABEL, type StoreOverview, changePct, formatBRL, replenishMessage } from '../../shared';
import { addDays, todayBR } from '../api';
import { BrandDot, NO_BRAND, brandColor, useBrands } from '../brands';
import { useBiz } from '../context';
import { Modal } from '../modal';
import { type PeriodChoice, PeriodPicker, thisMonth, useCycles } from '../period';
import { dueText } from '../replenish';

/** "+12%" / "−5%" comparado ao período anterior. */
function Change({ now, before }: { now: number; before: number }) {
  const pct = changePct(now, before);
  if (pct === null) return null;
  return (
    <span className={cx('font-semibold', pct >= 0 ? 'text-success-ink' : 'text-danger')}>
      {pct >= 0 ? '▲' : '▼'} {Math.abs(pct).toLocaleString('pt-BR')}%
    </span>
  );
}

/** Funil das encomendas das clientes: a pedir → na marca → chegou → entregue sem pagar. */
function Funnel({ rows }: { rows: StoreOverview['funnel'] }) {
  const to: Record<string, string> = { pending: '/loja/pedidos?aba=pedir', ordered: '/loja/pedidos?aba=marca', arrived: '/loja/pedidos?aba=entregar', unpaid: '/loja/receber' };
  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {rows.map((r, i) => (
        <li key={r.stage}>
          <Link to={to[r.stage]!} className="flex h-full flex-col gap-1 rounded-xl border border-line bg-page/60 p-3 hover:border-accent">
            <span className="text-xs text-muted">
              {i + 1}. {FUNNEL_LABEL[r.stage]}
            </span>
            <strong className="text-lg text-ink tabular-nums">{r.items}</strong>
            <span className="text-xs text-ink-2 tabular-nums">{r.cents ? formatBRL(r.cents) : '—'}</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

const longDateFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const longDate = (iso: string) => {
  const t = longDateFmt.format(new Date(`${iso}T12:00:00Z`));
  return t[0]!.toUpperCase() + t.slice(1);
};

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
  /** Pendências do mesmo tipo juntas numa linha só ("3 boletos para pagar"); clicar abre a lista. */
  items?: Todo[];
}

/** Junta as pendências de um tipo numa linha quando passam de uma. */
function group(list: Todo[], make: (list: Todo[]) => Omit<Todo, 'items'>): Todo[] {
  if (list.length <= 1) return list;
  return [{ ...make(list), items: list }];
}
const worst = (list: Todo[]): Todo['tone'] => (list.some((t) => t.tone === 'danger') ? 'danger' : list.some((t) => t.tone === 'warn') ? 'warn' : list[0]!.tone);

const toneDot: Record<Todo['tone'], string> = { danger: 'bg-danger', warn: 'bg-warn', accent: 'bg-accent', neutral: 'bg-muted' };

function TodoList({ items, onOpen }: { items: Todo[]; onOpen?: (t: Todo) => void }) {
  if (!items.length) return <Empty>Nada pendente por hoje. ✨</Empty>;
  return (
    <ul className="grid grid-cols-1 gap-2">
      {items.map((t) => (
        <li key={t.key} className="flex min-w-0 items-center gap-3 rounded-xl border border-line bg-page/60 px-3 py-2.5">
          <span aria-hidden className={cx('size-2.5 shrink-0 rounded-full', toneDot[t.tone])} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-ink">{t.title}</span>
            <span className="block truncate text-xs text-muted">{t.sub}</span>
          </span>
          {t.items && onOpen ? (
            <button type="button" onClick={() => onOpen(t)} className="flex shrink-0 items-center gap-0.5 text-sm font-semibold text-accent hover:underline">
              Ver {t.items.length}
              <ChevronRight aria-hidden className="size-4" />
            </button>
          ) : t.href ? (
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
  // Período do painel: mês (padrão) ou ciclo de uma marca. Fiado, boletos, estoque e aniversários seguem o mês do fim do período.
  const [period, setPeriod] = useState<PeriodChoice>(thisMonth);
  const month = period.to.slice(0, 7);
  const d = useQuery({ queryKey: [...key, 'dashboard', month], queryFn: () => api.dashboard(month) });
  const ov = useQuery({ queryKey: [...key, 'overview', period.from, period.to], queryFn: () => api.overview(period.from, period.to) });
  const replenish = useQuery({ queryKey: [...key, 'replenishment', 'all'], queryFn: () => api.replenishment() });
  const cycles = useCycles();
  const { all: brandList } = useBrands();
  const openSales = useQuery({ queryKey: [...key, 'sales', 'open'], queryFn: () => api.sales({ status: 'open' }) });
  const openBills = useQuery({ queryKey: [...key, 'payables', 'open'], queryFn: () => api.payables('open') });
  const orders = useQuery({ queryKey: [...key, 'orders'], queryFn: () => api.orders() });
  const data = d.data;
  const [openGroup, setOpenGroup] = useState<Todo | null>(null);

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
    const debts = [...byCustomer].sort((a, b) => a[1].due.localeCompare(b[1].due));
    const fiado: Todo[] = debts.map(([id, c]) => {
      const late = c.due < today;
      return {
        key: `fiado-${id}`,
        tone: late ? 'danger' : 'warn',
        title: `Cobrar ${c.name}`,
        sub: `${formatBRL(c.cents)} · ${late ? `venceu ${formatDate(c.due)}` : `vence ${formatDate(c.due)}`}`,
        to: `/loja/clientes/${id}?aba=fiado`,
        action: 'Ver fiado',
      };
    });
    out.push(
      ...group(fiado, (l) => {
        const late = debts.filter(([, c]) => c.due < today).length;
        return {
          key: 'fiado',
          tone: worst(l),
          title: `Cobrar ${l.length} clientes`,
          sub: `${formatBRL(debts.reduce((a, [, c]) => a + c.cents, 0))} · ${late ? `${late} com fiado vencido` : 'vencendo nos próximos 3 dias'}`,
          to: '/loja/receber',
        };
      }),
    );
    const week = addDays(today, 7);
    const bills = (openBills.data ?? []).filter((x) => x.dueDate <= week).sort((x, y) => x.dueDate.localeCompare(y.dueDate));
    const billTodos: Todo[] = bills.map((b) => ({
      key: `boleto-${b.id}`,
      tone: b.dueDate < today ? 'danger' : 'warn',
      title: `Boleto ${b.supplier}`,
      sub: `${formatBRL(b.amountCents)} · ${b.dueDate < today ? `venceu ${formatDate(b.dueDate)}` : b.dueDate === today ? 'vence hoje' : `vence ${formatDate(b.dueDate)}`}`,
      to: '/loja/boletos',
      action: 'Pagar',
    }));
    out.push(
      ...group(billTodos, (l) => {
        const late = bills.filter((b) => b.dueDate < today).length;
        const dueToday = bills.filter((b) => b.dueDate === today).length;
        const when = [late && `${late} vencido(s)`, dueToday && `${dueToday} vence(m) hoje`].filter(Boolean).join(' · ') || 'vencem nesta semana';
        return { key: 'boletos', tone: worst(l), title: `${l.length} boletos para pagar`, sub: `${formatBRL(bills.reduce((a, b) => a + b.amountCents, 0))} · ${when}`, to: '/loja/boletos' };
      }),
    );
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
    // Ciclo fechando: pedido à marca até a data limite.
    const closing = cycles.filter((x) => x.orderDeadline && x.orderDeadline >= today && x.orderDeadline <= addDays(today, 3));
    const cycleTodos: Todo[] = closing.map((c) => ({
      key: `ciclo-${c.id}`,
      tone: c.orderDeadline === today ? 'danger' : 'warn',
      title: `Fechar o pedido ${c.brand} · ${c.name}`,
      sub: c.orderDeadline === today ? 'o prazo é hoje' : `até ${formatDate(c.orderDeadline)}`,
      to: '/loja/pedidos?aba=pedir',
      action: 'Pedir',
    }));
    out.push(
      ...group(cycleTodos, (l) => ({
        key: 'ciclos',
        tone: worst(l),
        title: `Fechar ${l.length} pedidos de ciclo`,
        sub: closing.map((c) => c.brand).join(', '),
        to: '/loja/pedidos?aba=pedir',
      })),
    );
    // Reposição: quem deve estar precisando de novo (os 10 mais urgentes, juntos numa linha).
    const toOffer = (replenish.data ?? []).slice(0, 10);
    const repor: Todo[] = [];
    for (const r of toOffer) {
      repor.push({
        key: `repor-${r.customerId}-${r.productId}`,
        tone: 'accent',
        title: `Oferecer ${r.productName} a ${r.customerName}`,
        sub: dueText(r.daysLeft),
        href: whatsappLink(r.customerPhone, replenishMessage(r)),
        to: `/loja/clientes/${r.customerId}?aba=reposicao`,
        action: r.customerPhone ? 'WhatsApp' : 'Ver',
      });
    }
    out.push(
      ...group(repor, (l) => ({
        key: 'repor',
        tone: 'accent',
        title: `Oferecer reposição a ${new Set(toOffer.map((r) => r.customerId)).size} cliente(s)`,
        sub: `${l.length} produto(s) que devem estar acabando`,
      })),
    );
    if (data && month === today.slice(0, 7)) {
      const day = Number(today.slice(8));
      const niver: Todo[] = [];
      for (const c of data.birthdays) {
        const bd = Number(c.birthday.slice(3));
        if (bd < day || bd > day + 7) continue;
        niver.push({
          key: `niver-${c.id}`,
          tone: 'accent',
          title: `Aniversário de ${c.name}`,
          sub: bd === day ? 'é hoje!' : `dia ${c.birthday.slice(3)}/${c.birthday.slice(0, 2)}`,
          href: whatsappLink(c.phone, `Oi, ${c.name.split(' ')[0]}! Feliz aniversário! 🎉 Separei umas sugestões de presente especiais pra você.`),
          to: `/loja/clientes/${c.id}`,
          action: c.phone ? 'Parabéns' : 'Ver',
        });
      }
      out.push(...group(niver, (l) => ({ key: 'niver', tone: 'accent', title: `${l.length} aniversários nesta semana`, sub: l.map((t) => String(t.title).replace('Aniversário de ', '')).join(', ') })));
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
  }, [openSales.data, openBills.data, orders.data, data, month, today, cycles, replenish.data]);

  // Vendas por marca no período, com lucro e margem (a marca do produto vendido; avulso e sem marca juntos).
  const o = ov.data;
  const byBrand = useMemo(() => {
    const rows = o?.byBrand ?? [];
    const max = Math.max(1, ...rows.map((r) => r.revenueCents));
    return rows.map((r) => ({ ...r, pct: Math.round((r.revenueCents / max) * 100) }));
  }, [o]);

  return (
    <>
      <PageHeader
        title={business.name}
        description={longDate(today)}
        actions={
          <>
            <PeriodPicker value={period} onChange={(p) => setPeriod(p ?? thisMonth())} />
            {canWrite && (
              <span className="hidden gap-2 lg:flex">
                <Link to="/loja/vender" className="inline-flex h-9.5 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-110">
                  <Plus aria-hidden className="size-4" strokeWidth={2.4} />
                  Nova venda
                </Link>
                <Link to="/loja/clientes?novo=1" className="inline-flex h-9.5 items-center gap-1.5 rounded-lg border border-line-strong bg-card px-4 text-sm font-semibold text-ink hover:border-accent">
                  <Plus aria-hidden className="size-4" strokeWidth={2.4} />
                  Cliente
                </Link>
              </span>
            )}
          </>
        }
      />
      {d.isError && <Notice tone="error">{errorMessage(d.error)}</Notice>}
      {!data || !o ? (
        <Loading />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <StatTile
              label={`Vendas · ${period.label}`}
              value={formatBRL(o.sales.revenueCents)}
              sub={
                <>
                  {o.sales.count} vendas · ticket {formatBRL(o.sales.ticketCents)} <Change now={o.sales.revenueCents} before={o.previousSales.revenueCents} />
                </>
              }
            />
            <StatTile
              label="Lucro bruto"
              value={formatBRL(o.sales.profitCents)}
              sub={
                <>
                  {o.sales.costCoveragePct < 100 ? `Só ${o.sales.costCoveragePct}% das vendas têm custo` : 'Preço − custo dos produtos'}{' '}
                  <Change now={o.sales.profitCents} before={o.previousSales.profitCents} />
                </>
              }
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

          {/* Para hoje e Vendas por marca com altura fixa: a lista rola por dentro e o resto da tela continua à vista. */}
          <div className="mb-4 grid gap-4 xl:grid-cols-[1.2fr_1fr]">
            <Card title="Para hoje">
              <div className="-mr-2 max-h-80 overflow-y-auto pr-2">
                {openSales.isLoading || openBills.isLoading ? <Loading /> : <TodoList items={todos} onOpen={setOpenGroup} />}
              </div>
            </Card>
            <Card title={`Vendas por marca · ${period.label}`}>
              {byBrand.length ? (
                <ul className="-mr-2 grid max-h-80 grid-cols-1 gap-3 overflow-y-auto pr-2">
                  {byBrand.map((b) => (
                    <li key={b.brand} className="grid min-w-0 gap-1.5">
                      <span className="flex items-center justify-between gap-3 text-sm">
                        <span className="flex min-w-0 items-center gap-2 truncate text-ink">
                          <BrandDot brand={b.brand === NO_BRAND ? null : b.brand} />
                          {b.brand}
                        </span>
                        <span className="font-semibold text-ink tabular-nums">{formatBRL(b.revenueCents)}</span>
                      </span>
                      <span aria-hidden className="h-2 overflow-hidden rounded-full bg-card-2">
                        <span className="block h-full rounded-full" style={{ width: `${b.pct}%`, background: brandColor(b.brand === NO_BRAND ? null : b.brand, brandList) }} />
                      </span>
                      <span className="text-xs text-muted">
                        lucro {formatBRL(b.profitCents)}
                        {b.marginPct !== null && ` · margem ${b.marginPct.toLocaleString('pt-BR')}%`}
                        {b.costCoveragePct < 100 && ` · ${b.costCoveragePct}% com custo`}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>Sem vendas no período.</Empty>
              )}
              {data.byMethod.length > 0 && period.value === 'month' && (
                <p className="mt-4 text-xs text-muted">{data.byMethod.map((m) => `${PAYMENT_LABEL[m.method]} ${formatBRL(m.totalCents)}`).join(' · ')}</p>
              )}
            </Card>
          </div>

          <Card title="Encomendas das clientes" className="mb-4" actions={<Pill>agora</Pill>}>
            <Funnel rows={o.funnel} />
          </Card>

          <div className="mb-4 grid gap-4 xl:grid-cols-[1.4fr_1fr]">
            <Card title="Caixa previsto">
              <CashflowChart rows={data.cashflow} />
            </Card>
            <Card title={`Mais vendidos em ${formatMonth(month)}`}>
              {data.topProducts.length ? (
                // grid-cols-1 (= minmax(0, 1fr)) e min-w-0: sem isso o nome comprido alargava a coluna e passava da tela no celular.
                <ol className="grid grid-cols-1 gap-2 text-sm">
                  {data.topProducts.map((p, i) => (
                    <li key={p.name} className="flex min-w-0 items-center justify-between gap-3 border-b border-line/60 py-1.5">
                      <span className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-bold text-accent">{i + 1}</span>
                        <span className="min-w-0 truncate text-ink-2" title={p.name}>
                          {p.qty}× {p.name}
                        </span>
                      </span>
                      <span className="shrink-0 text-ink tabular-nums">{formatBRL(p.revenueCents)}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <Empty>Sem vendas no mês.</Empty>
              )}
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Estoque baixo">
              {data.lowStock.length ? (
                <ul className="grid grid-cols-1 gap-2 text-sm">
                  {data.lowStock.map((p) => (
                    <li key={p.id} className="flex min-w-0 justify-between gap-3">
                      <span className="min-w-0 break-words text-ink-2">{p.name}</span>
                      <span className={cx('shrink-0', p.stockQty <= 0 ? 'font-semibold text-danger' : 'font-semibold text-warn')}>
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
                <ul className="grid grid-cols-1 gap-2 text-sm">
                  {data.birthdays.map((c) => {
                    const link = whatsappLink(c.phone, `Oi, ${c.name.split(' ')[0]}! Feliz aniversário! 🎉 Separei umas sugestões de presente especiais pra você esse mês.`);
                    return (
                      <li key={c.id} className="flex min-w-0 justify-between gap-3">
                        <Link to={`/loja/clientes/${c.id}`} className="min-w-0 truncate text-ink-2 hover:text-ink hover:underline">
                          {c.name} · {c.birthday.slice(3)}/{c.birthday.slice(0, 2)}
                        </Link>
                        {link && (
                          <a href={link} target="_blank" rel="noreferrer" className="shrink-0 font-semibold text-accent hover:underline">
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
      {openGroup?.items && (
        <Modal
          title={openGroup.title}
          onClose={() => setOpenGroup(null)}
          footer={
            openGroup.to && (
              <Link to={openGroup.to} className="inline-flex items-center rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink hover:brightness-110">
                Abrir a lista
              </Link>
            )
          }
        >
          <TodoList items={openGroup.items} />
        </Modal>
      )}
    </>
  );
}
