import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  Button,
  Card,
  Empty,
  ChevronRight,
  Field,
  FilterBar,
  Input,
  Loading,
  Notice,
  PageHeader,
  Pill,
  Plus,
  SearchField,
  Select,
  SortTh,
  centsToInput,
  cx,
  errorMessage,
  formatDate,
  matchesSearch,
  parseBRL,
  tableClass,
  tdClass,
  thClass,
  useSort,
  whatsappLink,
} from '@familia/ui';
import { type Customer, ORDER_STATUS_LABEL, type OrderStatus, PAYMENT_LABEL, type PaymentMethod, type Sale, customerAccount, formatBRL, pendingParts } from '../../shared';
import { AccountPanel, AccountSummaryModal } from '../account';
import { todayBR } from '../api';
import { useBiz } from '../context';
import { DueTag } from '../due';
import { Forecast, InstallmentList } from '../installments';
import { Chips, RowMenu, Tabs } from '../menu';
import { Modal } from '../modal';
import { DeliverModal, EditOrderModal, NewOrderModal } from '../orders';
import { BrandDot, NO_BRAND, useBrands } from '../brands';
import { type PeriodChoice, PeriodPicker, useCycles } from '../period';
import { ReplenishList, dueText } from '../replenish';
import { EditSaleModal } from '../editSale';
import { CustomerChat } from '../chat';
import { CustomerHistory } from '../history';

/** "25/12" ou "12-25" → "12-25" (MM-DD). */
const toBirthday = (s: string) => {
  const m = /^(\d{1,2})[/-](\d{1,2})$/.exec(s.trim());
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  const [day, month] = s.includes('/') ? [a, b] : [b, a];
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : null;
};
const showBirthday = (b: string | null) => (b ? `${b.slice(3)}/${b.slice(0, 2)}` : '');
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
const daysSince = (iso: string | null) => (iso ? Math.floor((Date.parse(`${todayBR()}T12:00:00Z`) - Date.parse(`${iso.slice(0, 10)}T12:00:00Z`)) / 86400_000) : null);
const ago = (iso: string | null) => {
  const d = daysSince(iso);
  if (d === null) return 'nunca comprou';
  if (d <= 0) return 'hoje';
  if (d === 1) return 'ontem';
  return `há ${d} dias`;
};
/** Sem comprar há mais que isso: aparece em "Sumidos" e a ficha sugere oferecer de novo. */
const REPEAT_DAYS = 45;

/** Cadastro e edição do cliente, numa janela (modal). */
function CustomerForm({ customer, onDone }: { customer?: Customer; onDone: (id?: string) => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const formId = useId();
  const [name, setName] = useState(customer?.name ?? '');
  const [phone, setPhone] = useState(customer?.phone ?? '');
  const [birthday, setBirthday] = useState(showBirthday(customer?.birthday ?? null));
  const [notes, setNotes] = useState(customer?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name: name.trim(),
        phone: phone.trim() || null,
        birthday: birthday.trim() ? toBirthday(birthday) : null,
        notes: notes.trim() || null,
      };
      if (customer) {
        await api.updateCustomer(customer.id, body);
        return customer.id;
      }
      return (await api.createCustomer(body)).id;
    },
    onSuccess: (id) => (qc.invalidateQueries({ queryKey: key }), onDone(id)),
  });
  return (
    <Modal
      title={customer ? `Editar ${customer.name}` : 'Novo cliente'}
      onClose={() => onDone()}
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => onDone()}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            Salvar
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return setError('Digite o nome.');
          if (birthday.trim() && !toBirthday(birthday)) return setError('Aniversário no formato dia/mês, ex.: 25/12.');
          setError(null);
          save.mutate();
        }}
      >
        <Field label="Nome">
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </Field>
        <Field label="WhatsApp">
          <Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(11) 98888-7777" />
        </Field>
        <Field label="Aniversário (dia/mês)">
          <Input value={birthday} onChange={(e) => setBirthday(e.target.value)} placeholder="25/12" />
        </Field>
        <Field label="Observações">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="ex.: gosta de Egeo" maxLength={500} />
        </Field>
        {(error || save.isError) && <p className="text-sm text-danger sm:col-span-2">{error ?? errorMessage(save.error)}</p>}
      </form>
    </Modal>
  );
}


/** Junta duas fichas da mesma pessoa: vendas, fiado e pedidos passam para a escolhida. */
function MergeCustomerModal({ customer, all, onDone }: { customer: Customer; all: Customer[]; onDone: (intoId?: string) => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [into, setInto] = useState('');
  const options = all.filter((c) => c.id !== customer.id && matchesSearch(search, c.name, c.phone)).slice(0, 50);
  const target = all.find((c) => c.id === into);
  const merge = useMutation({
    mutationFn: () => api.mergeCustomer(customer.id, into),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key });
      onDone(into);
    },
  });
  return (
    <Modal
      tall
      title={`Juntar “${customer.name}”`}
      onClose={() => onDone()}
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => onDone()}>
            Cancelar
          </Button>
          <Button type="button" disabled={!into} loading={merge.isPending} onClick={() => merge.mutate()}>
            Juntar
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-sm text-ink-2">Use quando a mesma cliente tem duas fichas. Compras, fiado e pedidos passam para a escolhida; esta ficha some.</p>
        <SearchField value={search} onChange={setSearch} placeholder="Buscar a ficha certa…" label="Buscar cliente" className="flex-none" />
        <ul className="grid h-72 content-start gap-1 overflow-y-auto">
          {options.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => setInto(c.id)}
                aria-pressed={into === c.id}
                className={cx('flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm', into === c.id ? 'border-accent bg-card-2' : 'border-line hover:border-accent')}
              >
                <span className="truncate text-ink">{c.name}</span>
                <span className="text-xs text-muted">{c.phone ?? 'sem WhatsApp'}</span>
              </button>
            </li>
          ))}
          {!options.length && <li className="text-sm text-muted">Nenhuma cliente encontrada.</li>}
        </ul>
        {target && <Notice tone="warn">“{customer.name}” será juntada em “{target.name}”. Não dá para desfazer.</Notice>}
        {merge.isError && <p className="text-sm text-danger">{errorMessage(merge.error)}</p>}
      </div>
    </Modal>
  );
}

/** Quanto do que a cliente comprou é de cada marca (pelas vendas carregadas na ficha). */
function BrandShare({ sales }: { sales: Sale[] }) {
  const { api, key } = useBiz();
  const products = useQuery({ queryKey: [...key, 'products'], queryFn: api.products }).data ?? [];
  const brandOf = new Map(products.map((p) => [p.id, p.brand]));
  const totals = new Map<string, number>();
  for (const s of sales) for (const i of s.items) totals.set((i.productId && brandOf.get(i.productId)) || NO_BRAND, (totals.get((i.productId && brandOf.get(i.productId)) || NO_BRAND) ?? 0) + i.totalCents);
  const sum = [...totals.values()].reduce((a, v) => a + v, 0);
  if (!sum || totals.size < 1) return null;
  const rows = [...totals].sort((a, b) => b[1] - a[1]);
  return (
    <div className="mt-4">
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">Por marca</h3>
      <ul className="grid gap-1.5">
        {rows.map(([brand, cents]) => (
          <li key={brand} className="grid grid-cols-[8rem_1fr_auto] items-center gap-2 text-sm">
            <span className="flex items-center gap-1.5 truncate text-ink-2">
              <BrandDot brand={brand === NO_BRAND ? null : brand} />
              {brand}
            </span>
            <span className="h-2 rounded-full bg-card-2">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round((cents / sum) * 100)}%` }} />
            </span>
            <span className="text-xs text-ink-2 tabular-nums">{Math.round((cents / sum) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- Ficha do cliente ----------

type FichaTab = 'resumo' | 'whatsapp' | 'compras' | 'pedidos' | 'fiado' | 'reposicao' | 'favoritos';
const TABS: FichaTab[] = ['resumo', 'pedidos', 'fiado', 'compras', 'whatsapp', 'reposicao', 'favoritos'];
/** Ordem das encomendas na aba Pedidos: primeiro o que dá para entregar. */
const ORDER_RANK: Record<OrderStatus, number> = { arrived: 0, ordered: 1, pending: 2, unavailable: 3, delivered: 4, canceled: 5 };

/** Lista compacta da ficha (pedidos, fiado, favoritos): linhas separadas por traço num só cartão. */
const listClass = 'divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card';

function Row({ k, v, tone }: { k: string; v: ReactNode; tone?: 'danger' | 'positive' }) {
  return (
    <div className="flex justify-between gap-4 border-b border-line/70 py-2 text-sm">
      <span className="text-ink-2">{k}</span>
      <strong className={cx('text-right font-semibold', tone === 'danger' ? 'text-danger' : tone === 'positive' ? 'text-positive' : 'text-ink')}>{v}</strong>
    </div>
  );
}

function ReceiveInline({ sale, onDone }: { sale: Sale; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  // Parcelado: sugere a próxima parcela (ou o que falta dela).
  const [amount, setAmount] = useState(centsToInput(pendingParts(sale)[0]?.amountCents ?? sale.balanceCents));
  const [method, setMethod] = useState<Exclude<PaymentMethod, 'fiado'>>('pix');
  const cents = parseBRL(amount) ?? 0;
  const pay = useMutation({
    mutationFn: () => api.addPayment(sale.id, { amountCents: cents, method }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: key }), onDone()),
  });
  return (
    <form
      className="mt-3 grid gap-3 rounded-xl bg-card-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (cents > 0) pay.mutate();
      }}
    >
      <Field label="Quanto recebeu" hint={cents > 0 && cents < sale.balanceCents ? `Fica faltando ${formatBRL(sale.balanceCents - cents)}` : undefined}>
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
      </Field>
      <Chips<Exclude<PaymentMethod, 'fiado'>>
        label="Forma de pagamento"
        value={method}
        onChange={setMethod}
        options={(['pix', 'dinheiro', 'debito', 'credito', 'outro'] as const).map((m) => ({ value: m, label: PAYMENT_LABEL[m] }))}
      />
      {pay.isError && <p className="text-sm text-danger">{errorMessage(pay.error)}</p>}
      <div className="flex gap-2">
        <Button type="submit" loading={pay.isPending} disabled={cents <= 0}>
          Confirmar recebimento
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function Ficha({ customer, all, onClose }: { customer: Customer; all: Customer[]; onClose: () => void }) {
  const { api, key, canWrite } = useBiz();
  const [merging, setMerging] = useState(false);
  const cycles = useCycles();
  const products = useQuery({ queryKey: [...key, 'products'], queryFn: api.products }).data ?? [];
  const replenish = useQuery({ queryKey: [...key, 'replenishment', customer.id], queryFn: () => api.replenishment(customer.id) });
  const soon = (replenish.data ?? []).filter((r) => r.daysLeft <= 7);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab: FichaTab = TABS.includes(params.get('aba') as FichaTab) ? (params.get('aba') as FichaTab) : 'resumo';
  const setTab = (t: FichaTab) => setParams((p) => (t === 'resumo' ? p.delete('aba') : p.set('aba', t), p.delete('editar'), p), { replace: true });
  const editing = params.get('editar') === '1' && canWrite;
  const setEditing = (on: boolean) =>
    setParams((p) => (on ? p.set('editar', '1') : p.delete('editar'), p), {
      replace: true,
    });
  const [receiving, setReceiving] = useState<string | null>(null);
  const [ordering, setOrdering] = useState(false);
  // Editar o pedido em andamento (ou acrescentar item nele).
  const [editingOrder, setEditingOrder] = useState<{ focusId?: string; add?: boolean } | null>(null);
  const [editingSale, setEditingSale] = useState<Sale | null>(null);
  const [delivering, setDelivering] = useState(false);
  const [summary, setSummary] = useState(false);
  const orders = useQuery({
    queryKey: [...key, 'orders', 'customer', customer.id],
    queryFn: () => api.orders({ customerId: customer.id }),
  });
  const activeOrders = (orders.data ?? []).filter((i) => i.status !== 'delivered' && i.status !== 'canceled');

  const sales = useQuery({
    queryKey: [...key, 'sales', 'customer', customer.id],
    queryFn: () => api.sales({ customerId: customer.id }),
  });
  const valid = useMemo(() => (sales.data ?? []).filter((s) => s.status !== 'canceled'), [sales.data]);
  const open = valid.filter((s) => s.balanceCents > 0);
  const month = todayBR().slice(0, 7);
  const monthTotal = valid.filter((s) => s.date.startsWith(month)).reduce((a, s) => a + s.totalCents, 0);
  // Ciclo atual de cada marca: quanto ela comprou daquela marca dentro do ciclo.
  const brandOf = new Map(products.map((p) => [p.id, p.brand]));
  const todayIso = todayBR();
  const cycleTotals = cycles
    .filter((c) => c.startDate <= todayIso && todayIso <= c.endDate)
    .map((c) => ({
      c,
      cents: valid
        .filter((s) => s.date >= c.startDate && s.date <= c.endDate)
        .flatMap((s) => s.items)
        .filter((i) => i.productId && brandOf.get(i.productId) === c.brand)
        .reduce((a, i) => a + i.totalCents, 0),
    }))
    .filter((x) => x.cents > 0);
  const favorites = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; times: number; last: string }>();
    for (const s of valid)
      for (const i of s.items) {
        const k = i.productId ?? i.description.toLowerCase();
        const f = map.get(k) ?? {
          name: i.description,
          qty: 0,
          times: 0,
          last: s.date,
        };
        f.qty += i.qty;
        f.times += 1;
        if (s.date > f.last) f.last = s.date;
        map.set(k, f);
      }
    return [...map.values()].sort((a, b) => b.times - a.times || b.qty - a.qty).slice(0, 10);
  }, [valid]);

  const today = todayBR();
  const wa = whatsappLink(customer.phone, `Oi, ${customer.name.split(' ')[0]}! `);
  // A conta da cliente (#43): encomendas por situação + fiado das compras entregues.
  const account = useMemo(() => customerAccount(orders.data ?? [], sales.data ?? [], today), [orders.data, sales.data, today]);
  const sortedOrders = useMemo(() => [...(orders.data ?? [])].sort((a, b) => ORDER_RANK[a.status] - ORDER_RANK[b.status]), [orders.data]);

  return (
    <Modal
      xl
      onClose={onClose}
      title={
        <span className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-accent">
            {initials(customer.name)}
          </span>
          <span className="min-w-0">
            <span className="block truncate">{customer.name}</span>
            <span className="block truncate text-xs font-normal text-muted">
              {customer.phone ?? 'sem WhatsApp'}
              {customer.birthday && ` · aniversário ${showBirthday(customer.birthday)}`}
              {customer.balanceCents > 0 && <span className="font-semibold text-danger"> · deve {formatBRL(customer.balanceCents)}</span>}
              {account.arrived.items.length > 0 && <span className="font-semibold text-accent"> · {account.arrived.items.length} para entregar</span>}
            </span>
          </span>
        </span>
      }
    >
      {/* Ações da ficha: uma faixa só, que cabe no celular (5 colunas) e fica compacta no computador. */}
      <div className={cx('grid gap-2 pb-3 sm:flex sm:flex-wrap', canWrite ? 'grid-cols-5' : 'grid-cols-1')}>
        {wa ? (
          <a href={wa} target="_blank" rel="noreferrer" className="flex min-h-10 items-center justify-center rounded-lg bg-positive/15 text-xs font-semibold text-success-ink sm:px-4">
            WhatsApp
          </a>
        ) : (
          <span className="flex min-h-10 items-center justify-center rounded-lg bg-card-2 text-xs text-muted sm:px-4">WhatsApp</span>
        )}
        {canWrite ? (
          <>
            <Link to={`/loja/vender?cliente=${customer.id}`} className="flex min-h-10 items-center justify-center rounded-lg bg-accent-soft text-xs font-semibold text-accent sm:px-4">
              Venda
            </Link>
            <button
              type="button"
              onClick={() => (activeOrders.length ? setEditingOrder({ add: true }) : setOrdering(true))}
              className="min-h-10 rounded-lg bg-info/15 text-xs font-semibold text-info-ink sm:px-4"
            >
              Pedido
            </button>
            <button type="button" onClick={() => setTab('fiado')} className="min-h-10 rounded-lg bg-warn/15 text-xs font-semibold text-warn-ink sm:px-4">
              Receber
            </button>
            <button type="button" onClick={() => setEditing(!editing)} className="min-h-10 rounded-lg bg-card-2 text-xs font-semibold text-ink sm:px-4">
              Editar
            </button>
          </>
        ) : null}
      </div>

      {editing && <CustomerForm customer={customer} onDone={() => setEditing(false)} />}
      {ordering && <NewOrderModal customerId={customer.id} onClose={() => setOrdering(false)} />}
      {editingOrder && (
        <EditOrderModal
          order={{ customerId: customer.id, customerName: customer.name, items: activeOrders, ...editingOrder }}
          onClose={() => setEditingOrder(null)}
        />
      )}
      {editingSale && <EditSaleModal sale={editingSale} onClose={() => setEditingSale(null)} />}
      {delivering && (
        <DeliverModal customerId={customer.id} customerName={customer.name} phone={customer.phone} items={account.arrived.items} onClose={() => setDelivering(false)} />
      )}
      {summary && <AccountSummaryModal customer={customer} onClose={() => setSummary(false)} />}
      {merging && <MergeCustomerModal customer={customer} all={all} onDone={(into) => (setMerging(false), into && navigate(`/loja/clientes/${into}`, { replace: true }))} />}

      {/* As abas ficam presas no alto da janela enquanto o conteúdo rola. */}
      <div className="sticky -top-4 z-10 -mx-2 bg-card pt-1">
        <Tabs<FichaTab>
          label="Seções do cliente"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'resumo', label: 'Resumo' },
            { value: 'pedidos', label: 'Pedidos', count: activeOrders.length },
            { value: 'fiado', label: 'Deve', count: open.length },
            { value: 'compras', label: 'Histórico', count: valid.length },
            { value: 'whatsapp', label: 'WhatsApp' },
            { value: 'reposicao', label: 'Reposição', count: soon.length },
            { value: 'favoritos', label: 'Favoritos' },
          ]}
        />
      </div>

      <div role="tabpanel" className="py-3">
        {sales.isError && <Notice tone="error">{errorMessage(sales.error)}</Notice>}
        {sales.isLoading || orders.isLoading ? (
          <Loading />
        ) : tab === 'resumo' ? (
          <div>
            <AccountPanel account={account} canWrite={canWrite} onDeliver={() => setDelivering(true)} onReceive={() => setTab('fiado')} onSummary={() => setSummary(true)} />
            <h3 className="mt-5 mb-1 text-xs font-semibold tracking-wide text-muted uppercase">Compras</h3>
            <Row k="Comprou este mês" v={formatBRL(monthTotal)} />
            {cycleTotals.map(({ c, cents }) => (
              <Row key={c.id} k={`${c.brand} · ${c.name}`} v={formatBRL(cents)} />
            ))}
            <Row k="Já comprou no total" v={formatBRL(customer.totalSpentCents)} />
            <Row k="Última compra" v={customer.lastPurchase ? `${formatDate(customer.lastPurchase)} (${ago(customer.lastPurchase)})` : '—'} />
            <Row k="Compras" v={valid.length ? `${valid.length} · ticket médio ${formatBRL(Math.round(valid.reduce((a, s) => a + s.totalCents, 0) / valid.length))}` : '—'} />
            {favorites[0] && <Row k="Mais compra" v={favorites[0].name} />}
            {soon[0] && <Row k="Reposição" v={`${soon[0].productName} · ${dueText(soon[0].daysLeft)}`} tone="danger" />}
            <BrandShare sales={valid} />
            {customer.notes && <p className="mt-3 rounded-xl bg-card-2 p-3 text-sm text-ink-2">{customer.notes}</p>}
          </div>
        ) : tab === 'whatsapp' ? (
          <CustomerChat customer={customer} />
        ) : tab === 'compras' ? (
          <CustomerHistory sales={sales.data ?? []} orders={orders.data ?? []} onEdit={canWrite ? setEditingSale : undefined} />
        ) : tab === 'pedidos' ? (
          orders.data?.length ? (
            <>
              {canWrite && (
                <div className="mb-3 flex flex-wrap gap-2">
                  {activeOrders.length > 0 && (
                    <Button size="sm" variant="outline" onClick={() => setEditingOrder({})}>
                      Editar pedido
                    </Button>
                  )}
                  <Button size="sm" onClick={() => (activeOrders.length ? setEditingOrder({ add: true }) : setOrdering(true))}>
                    + Adicionar item
                  </Button>
                </div>
              )}
              {/* Totais por situação, na ordem em que aparecem: o que chegou primeiro. */}
              <p className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                {(
                  [
                    ['Chegou', account.arrived],
                    ['Na marca', account.ordered],
                    ['A pedir', account.toOrder],
                    ['Em falta', account.missing],
                  ] as const
                )
                  .filter(([, g]) => g.items.length)
                  .map(([label, g]) => (
                    <span key={label}>
                      {label} <b className="text-ink">{g.items.length}</b>
                      {g.cents > 0 && <> · {formatBRL(g.cents)}</>}
                    </span>
                  ))}
                {account.onDeliveryCents > 0 && (
                  <span>
                    Cobrar na entrega <b className="text-ink">{formatBRL(account.onDeliveryCents)}</b>
                  </span>
                )}
              </p>
              <ul className={listClass}>
                {sortedOrders.map((i) => {
                  const done = i.status === 'delivered' || i.status === 'canceled';
                  const body = (
                    <>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-ink">
                          {i.qty}× {i.description}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {[i.brand, i.cycle ? `ciclo ${i.cycle}` : null, i.unitPriceCents !== null ? formatBRL(i.qty * i.unitPriceCents) : null, i.notes, formatDate(i.createdAt.slice(0, 10))]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      <Pill tone={i.status === 'arrived' ? 'accent' : i.status === 'pending' ? 'warn' : i.status === 'unavailable' ? 'danger' : 'neutral'}>{ORDER_STATUS_LABEL[i.status]}</Pill>
                    </>
                  );
                  return (
                    <li key={i.id} className={cx(done && 'opacity-60')}>
                      {canWrite && !done ? (
                        // Tocar no item abre o pedido para editar, já nele.
                        <button
                          type="button"
                          onClick={() => setEditingOrder({ focusId: i.id })}
                          aria-label={`Editar ${i.description}`}
                          className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-sm hover:bg-card-2"
                        >
                          {body}
                          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
                        </button>
                      ) : (
                        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">{body}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <Empty>
              Nenhuma encomenda. Use <b>Pedido</b> quando ela pedir algo que você não tem.
            </Empty>
          )
        ) : tab === 'fiado' ? (
          open.length ? (
            <>
            <Forecast sales={open} today={today} />
            <ul className={listClass}>
              {open.map((s) => {
                return (
                  <li key={s.id} className="px-3.5 py-2.5 text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block font-semibold text-ink">Compra de {formatDate(s.date)}</span>
                        <span className="block truncate text-xs text-muted">
                          {formatBRL(s.totalCents)} · já pagou {formatBRL(s.paidCents)}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <span className="font-bold text-danger tabular-nums">{formatBRL(s.balanceCents)}</span>
                        {s.dueDate && <DueTag due={s.dueDate} today={today} />}
                      </span>
                    </div>
                    <InstallmentList installments={s.installments} today={today} className="mt-2" />
                    {s.payments.length > 0 && <p className="mt-1 text-xs text-muted">Pagamentos: {s.payments.map((p) => `${formatDate(p.date)} ${formatBRL(p.amountCents)}`).join(' · ')}</p>}
                    {canWrite &&
                      (receiving === s.id ? (
                        <ReceiveInline sale={s} onDone={() => setReceiving(null)} />
                      ) : (
                        <div className="mt-2 flex gap-2">
                          <Button size="sm" onClick={() => setReceiving(s.id)}>
                            Receber
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setEditingSale(s)}>
                            Editar compra
                          </Button>
                        </div>
                      ))}
                  </li>
                );
              })}
            </ul>
            </>
          ) : (
            <Empty>Nada em aberto. 🎉</Empty>
          )
        ) : tab === 'reposicao' ? (
          replenish.isLoading ? (
            <Loading />
          ) : replenish.data?.length ? (
            <>
              <p className="mb-3 text-xs text-muted">Quando cada produto deve acabar: pelo intervalo das compras dela, pela duração do produto ou da categoria (Configurações).</p>
              <ReplenishList items={replenish.data} showCustomer={false} />
            </>
          ) : (
            <Empty>Sem previsão ainda. Aparece depois das compras de produtos cadastrados (com duração ou categoria).</Empty>
          )
        ) : favorites.length ? (
          <ul className={listClass}>
            {favorites.map((f) => {
              const late = (daysSince(f.last) ?? 0) >= REPEAT_DAYS;
              return (
                <li key={f.name} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-ink">{f.name}</span>
                    <span className="text-xs text-muted">
                      {f.qty} un. em {f.times} compra(s) · última {ago(f.last)}
                    </span>
                  </span>
                  {late && <Pill tone="accent">Oferecer de novo</Pill>}
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty>Aparece aqui o que ela mais compra, depois das primeiras vendas.</Empty>
        )}
      </div>
      {canWrite && (
        <div className="border-t border-line pt-3 text-xs text-muted">
          Para uma nova venda já com a cliente escolhida, use <b>Venda</b>.{' '}
          <button type="button" className="font-semibold text-accent hover:underline" onClick={() => navigate(`/loja/vender?cliente=${customer.id}`)}>
            Abrir venda
          </button>
          {' · '}
          <button type="button" className="font-semibold text-accent hover:underline" onClick={() => setMerging(true)}>
            Ficha repetida? Juntar com outra
          </button>
        </div>
      )}
    </Modal>
  );
}

// ---------- Lista ----------

type Filter = 'todos' | 'compram' | 'devem' | 'entregar' | 'encomendas' | 'aniversario' | 'sumidos';

function tagsOf(c: Customer, month: string, goneDays: number) {
  const tags: {
    label: string;
    tone: 'danger' | 'warn' | 'accent' | 'neutral';
  }[] = [];
  if (c.balanceCents > 0) tags.push({ label: `Deve ${formatBRL(c.balanceCents)}`, tone: 'warn' });
  // Encomendas (#43): o que chegou e espera a entrega aparece primeiro.
  if (c.arrivedOrders) tags.push({ label: `${c.arrivedOrders} para entregar`, tone: 'accent' });
  else if (c.openOrders) tags.push({ label: `${c.openOrders} encomenda(s)`, tone: 'neutral' });
  if (c.birthday?.startsWith(month.slice(5)))
    tags.push({
      label: `Aniversário ${showBirthday(c.birthday)}`,
      tone: 'accent',
    });
  const d = daysSince(c.lastPurchase);
  if (d !== null && d > goneDays) tags.push({ label: `Sumida há ${d} dias`, tone: 'neutral' });
  return tags;
}

export function Customers() {
  const { api, key, canWrite } = useBiz();
  const { cid } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const customers = useQuery({
    queryKey: [...key, 'customers'],
    queryFn: api.customers,
  });
  const settings = useQuery({ queryKey: [...key, 'settings'], queryFn: api.settings, staleTime: 5 * 60_000 }).data;
  const goneDays = settings?.goneDays ?? 60;
  const brands = useBrands();
  // Período (mês/ciclo) e marca: mostra quanto cada cliente comprou nele.
  const [period, setPeriod] = useState<PeriodChoice | null>(null);
  const [brand, setBrand] = useState('');
  const scoped = Boolean(period || brand);
  const inPeriod = useQuery({
    queryKey: [...key, 'customers', 'period', period?.from, period?.to, brand],
    queryFn: () => api.customersIn({ from: period?.from, to: period?.to, brand: brand || undefined }),
    enabled: scoped,
  });
  const periodOf = new Map((inPeriod.data ?? []).map((c) => [c.id, c]));
  const [mergingFrom, setMergingFrom] = useState<Customer | null>(null);
  const creating = params.get('novo') === '1' && canWrite;
  const setCreating = (on: boolean) =>
    setParams((p) => (on ? p.set('novo', '1') : p.delete('novo'), p), {
      replace: true,
    });
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('todos');
  const month = todayBR().slice(0, 7);

  const all = customers.data ?? [];
  const selected = cid ? all.find((c) => c.id === cid) : undefined;
  useEffect(() => {
    if (cid && customers.data && !selected) navigate('/loja/clientes', { replace: true });
  }, [cid, customers.data, selected, navigate]);

  const filtered = all.filter((c) => {
    if (!matchesSearch(search, c.name, c.phone, c.notes)) return false;
    if (filter === 'devem') return c.balanceCents > 0;
    if (filter === 'entregar') return (c.arrivedOrders ?? 0) > 0;
    if (filter === 'encomendas') return (c.openOrders ?? 0) > 0;
    if (filter === 'aniversario') return c.birthday?.startsWith(month.slice(5)) ?? false;
    if (filter === 'sumidos') return (daysSince(c.lastPurchase) ?? 0) > goneDays;
    if (scoped && !(periodOf.get(c.id)?.periodItems ?? 0)) return false;
    return true;
  });
  const {
    sorted: list,
    sort,
    setSort,
  } = useSort<Customer, 'name' | 'spent' | 'balance' | 'last' | 'period'>(
    filtered,
    {
      period: (c) => periodOf.get(c.id)?.periodSpentCents ?? 0,
      name: (c) => c.name,
      spent: (c) => c.totalSpentCents,
      balance: (c) => c.balanceCents,
      last: (c) => c.lastPurchase,
    },
    { key: 'name', dir: 'asc' },
  );
  const pickFilter = (f: Filter) => {
    setFilter(f);
    const k = f === 'devem' ? 'balance' : f === 'compram' ? 'spent' : f === 'sumidos' ? 'last' : 'name';
    setSort({ key: k, dir: k === 'name' || k === 'last' ? 'asc' : 'desc' });
  };
  const th = { sort, onSort: setSort };
  const open = (id: string, extra = '') => navigate(`/loja/clientes/${id}${extra}`);

  const owing = all.filter((c) => c.balanceCents > 0);
  const count = (f: (c: Customer) => boolean) => all.filter(f).length;

  return (
    <>
      <PageHeader
        title="Clientes"
        description={
          customers.data
            ? `${all.length} cliente(s)${owing.length ? ` · ${owing.length} devendo ${formatBRL(owing.reduce((a, c) => a + c.balanceCents, 0))}` : ''}`
            : undefined
        }
        phoneActions={false}
        actions={
          canWrite && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-110"
            >
              <Plus aria-hidden className="size-4" strokeWidth={2.4} />
              Novo cliente
            </button>
          )
        }
      />
      {customers.isError && <Notice tone="error">{errorMessage(customers.error)}</Notice>}
      {creating && <CustomerForm onDone={(id) => (setCreating(false), id && open(id))} />}
      {mergingFrom && <MergeCustomerModal customer={mergingFrom} all={all} onDone={() => setMergingFrom(null)} />}

      <FilterBar
        search={<SearchField value={search} onChange={setSearch} placeholder="Nome, telefone ou observação" label="Buscar cliente" />}
        active={(period ? 1 : 0) + (brand ? 1 : 0)}
        filters={
          <>
            <PeriodPicker allowAll value={period} onChange={(p) => (setPeriod(p), p && setSort({ key: 'period', dir: 'desc' }))} />
            <Select aria-label="Marca" value={brand} onChange={(e) => (setBrand(e.target.value), e.target.value && setSort({ key: 'period', dir: 'desc' }))}>
              <option value="">Todas as marcas</option>
              {brands.active.map((b) => (
                <option key={b.id}>{b.name}</option>
              ))}
            </Select>
          </>
        }
        chips={
          <Chips<Filter>
            label="Filtrar clientes"
            value={filter}
            onChange={pickFilter}
            options={[
              { value: 'todos', label: 'Todos', count: customers.data ? all.length : undefined },
              { value: 'compram', label: 'Mais compram' },
              { value: 'devem', label: 'Devem', count: customers.data ? owing.length : undefined },
              { value: 'entregar', label: 'Para entregar', count: customers.data ? count((c) => (c.arrivedOrders ?? 0) > 0) : undefined },
              { value: 'encomendas', label: 'Com encomenda', count: customers.data ? count((c) => (c.openOrders ?? 0) > 0) : undefined },
              { value: 'aniversario', label: 'Aniversário no mês', count: customers.data ? count((c) => c.birthday?.startsWith(month.slice(5)) ?? false) : undefined },
              { value: 'sumidos', label: 'Sumidos', count: customers.data ? count((c) => (daysSince(c.lastPurchase) ?? 0) > goneDays) : undefined },
            ]}
          />
        }
      >
        {scoped && inPeriod.data && (
          <p className="px-0.5 text-xs text-muted">
            Só quem comprou{period ? ` em ${period.label}` : ''}
            {brand ? ` de ${brand}` : ''}.
          </p>
        )}
      </FilterBar>

      {customers.isLoading ? (
        <Loading />
      ) : !list.length ? (
        <Card>
          <Empty>{search || filter !== 'todos' || scoped ? 'Nenhum cliente com esse filtro.' : 'Nenhum cliente ainda.'}</Empty>
        </Card>
      ) : (
        <>
          {/* Celular: linhas compactas; tocar abre a ficha. */}
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card lg:hidden">
            {list.map((c) => {
              const notes = tagsOf(c, month, goneDays).filter((t) => t.tone !== 'warn');
              return (
                <li key={c.id}>
                  <Link to={`/loja/clientes/${c.id}`} className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-card-2">
                    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-bold text-accent">
                      {initials(c.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate text-sm font-semibold text-ink">{c.name}</strong>
                      <span className="block truncate text-xs text-muted">{[`Última compra ${ago(c.lastPurchase)}`, ...notes.map((t) => t.label)].join(' · ')}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <strong className="text-sm text-ink tabular-nums">{formatBRL(scoped ? (periodOf.get(c.id)?.periodSpentCents ?? 0) : c.totalSpentCents)}</strong>
                      {c.balanceCents > 0 && <Pill tone="warn">Deve {formatBRL(c.balanceCents)}</Pill>}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>

          {/* Computador: tabela com menu ⋯; a ficha abre numa janela. */}
          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-card px-2 lg:block">
            <table className={tableClass}>
              <thead>
                <tr>
                  <SortTh k="name" {...th}>
                    Cliente
                  </SortTh>
                  {scoped && (
                    <SortTh k="period" {...th} first="desc" align="right">
                      No período
                    </SortTh>
                  )}
                  <SortTh k="spent" {...th} first="desc" align="right">
                    Já comprou
                  </SortTh>
                  <SortTh k="balance" {...th} first="desc" align="right">
                    Deve
                  </SortTh>
                  <SortTh k="last" {...th} first="desc">
                    Última compra
                  </SortTh>
                  <th className={thClass}>Situação</th>
                  <th className={thClass}>
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((c) => {
                  const wa = whatsappLink(c.phone, `Oi, ${c.name.split(' ')[0]}! `);
                  return (
                    <tr key={c.id} className={cx(c.id === cid && 'bg-accent-soft/50')}>
                      <td className={tdClass}>
                        <button type="button" onClick={() => open(c.id)} className="flex items-center gap-2.5 text-left">
                          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-bold text-accent">
                            {initials(c.name)}
                          </span>
                          <span>
                            <span className="block font-semibold text-ink hover:underline">{c.name}</span>
                            <span className="text-xs text-muted">{c.phone ?? '—'}</span>
                          </span>
                        </button>
                      </td>
                      {scoped && (
                        <td className={cx(tdClass, 'text-right font-semibold tabular-nums')}>
                          {formatBRL(periodOf.get(c.id)?.periodSpentCents ?? 0)}
                          <span className="block text-xs font-normal text-muted">{periodOf.get(c.id)?.periodItems ?? 0} un.</span>
                        </td>
                      )}
                      <td className={cx(tdClass, 'text-right tabular-nums')}>{formatBRL(c.totalSpentCents)}</td>
                      <td className={cx(tdClass, 'text-right tabular-nums', c.balanceCents > 0 ? 'font-semibold text-danger' : 'text-muted')}>
                        {c.balanceCents > 0 ? formatBRL(c.balanceCents) : '—'}
                      </td>
                      <td className={cx(tdClass, 'text-ink-2')}>{c.lastPurchase ? `${formatDate(c.lastPurchase)} · ${ago(c.lastPurchase)}` : '—'}</td>
                      <td className={tdClass}>
                        <span className="flex flex-wrap gap-1">
                          {tagsOf(c, month, goneDays).map((t) => (
                            <Pill key={t.label} tone={t.tone}>
                              {t.label}
                            </Pill>
                          ))}
                        </span>
                      </td>
                      <td className={cx(tdClass, 'text-right')}>
                        <RowMenu
                          label={`Ações de ${c.name}`}
                          actions={[
                            {
                              label: 'Ver ficha',
                              onSelect: () => open(c.id),
                            },
                            {
                              label: 'Mandar WhatsApp',
                              href: wa ?? undefined,
                              hidden: !wa,
                            },
                            {
                              label: 'Nova venda',
                              to: `/loja/vender?cliente=${c.id}`,
                              hidden: !canWrite,
                            },
                            {
                              label: 'Receber fiado',
                              onSelect: () => open(c.id, '?aba=fiado'),
                              hidden: !canWrite || c.balanceCents <= 0,
                            },
                            {
                              label: 'Editar',
                              onSelect: () => open(c.id, '?editar=1'),
                              hidden: !canWrite,
                            },
                            {
                              label: 'Juntar com outra…',
                              onSelect: () => setMergingFrom(c),
                              hidden: !canWrite,
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="px-3 pt-1 pb-3 text-xs text-muted">{list.length} cliente(s) · clique no nome para abrir a ficha.</p>
          </div>
        </>
      )}

      {selected && <Ficha key={selected.id} customer={selected} all={all} onClose={() => navigate('/loja/clientes')} />}
    </>
  );
}
