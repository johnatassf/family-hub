import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  Button,
  Card,
  Empty,
  Field,
  Input,
  Loading,
  Notice,
  PageHeader,
  Pill,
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
import { type Customer, ORDER_STATUS_LABEL, PAYMENT_LABEL, type PaymentMethod, type Sale, formatBRL } from '../../shared';
import { todayBR } from '../api';
import { useBiz } from '../context';
import { Chips, RowMenu, Tabs } from '../menu';
import { Modal } from '../modal';
import { NewOrderModal } from '../orders';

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
const GONE_DAYS = 60;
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

// ---------- Ficha do cliente ----------

type FichaTab = 'resumo' | 'compras' | 'pedidos' | 'fiado' | 'favoritos';
const TABS: FichaTab[] = ['resumo', 'compras', 'pedidos', 'fiado', 'favoritos'];

function Row({ k, v, tone }: { k: string; v: ReactNode; tone?: 'danger' | 'positive' }) {
  return (
    <div className="flex justify-between gap-4 border-b border-line/70 py-2.5 text-sm">
      <span className="text-ink-2">{k}</span>
      <strong className={cx('text-right font-semibold', tone === 'danger' ? 'text-danger' : tone === 'positive' ? 'text-positive' : 'text-ink')}>{v}</strong>
    </div>
  );
}

function ReceiveInline({ sale, onDone }: { sale: Sale; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const [amount, setAmount] = useState(centsToInput(sale.balanceCents));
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

function Ficha({ customer }: { customer: Customer }) {
  const { api, key, canWrite } = useBiz();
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
  const charge =
    customer.balanceCents > 0
      ? whatsappLink(customer.phone, `Oi, ${customer.name.split(' ')[0]}! Passando para lembrar do valor em aberto de ${formatBRL(customer.balanceCents)}. Qualquer coisa me chama! 💕`)
      : null;

  return (
    <section aria-label={`Ficha de ${customer.name}`} className="min-w-0 rounded-2xl border border-line bg-card">
      <div className="flex items-center gap-3 p-4 sm:p-5">
        <Link to="/loja/clientes" className="-ml-1 rounded-lg px-2 py-1 text-xl text-ink-2 hover:bg-card-2 lg:hidden" aria-label="Voltar para a lista">
          ‹
        </Link>
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-full bg-accent-soft font-bold text-accent">
          {initials(customer.name)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-bold text-ink">{customer.name}</h2>
          <p className="truncate text-xs text-muted">
            {customer.phone ?? 'sem WhatsApp'}
            {customer.birthday && ` · aniversário ${showBirthday(customer.birthday)}`}
          </p>
        </div>
        <Link to="/loja/clientes" className="hidden rounded-lg px-2 py-1 text-muted hover:bg-card-2 hover:text-ink lg:block" aria-label="Fechar ficha">
          ✕
        </Link>
      </div>

      <div className="grid grid-cols-5 gap-2 px-4 pb-4 sm:px-5">
        {wa ? (
          <a href={wa} target="_blank" rel="noreferrer" className="flex min-h-11 items-center justify-center rounded-xl bg-positive/15 text-xs font-semibold text-success-ink">
            WhatsApp
          </a>
        ) : (
          <span className="flex min-h-11 items-center justify-center rounded-xl bg-card-2 text-xs text-muted">WhatsApp</span>
        )}
        {canWrite ? (
          <>
            <Link to={`/loja/vender?cliente=${customer.id}`} className="flex min-h-11 items-center justify-center rounded-xl bg-accent-soft text-xs font-semibold text-accent">
              Venda
            </Link>
            <button type="button" onClick={() => setOrdering(true)} className="min-h-11 rounded-xl bg-info/15 text-xs font-semibold text-info-ink">
              Pedido
            </button>
            <button type="button" onClick={() => setTab('fiado')} className="min-h-11 rounded-xl bg-warn/15 text-xs font-semibold text-warn-ink">
              Receber
            </button>
            <button type="button" onClick={() => setEditing(!editing)} className="min-h-11 rounded-xl bg-card-2 text-xs font-semibold text-ink">
              Editar
            </button>
          </>
        ) : null}
      </div>

      {editing && <CustomerForm customer={customer} onDone={() => setEditing(false)} />}
      {ordering && <NewOrderModal customerId={customer.id} onClose={() => setOrdering(false)} />}

      <div className="px-2 sm:px-3">
        <Tabs<FichaTab>
          label="Seções do cliente"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'resumo', label: 'Resumo' },
            { value: 'compras', label: 'Compras', count: valid.length },
            { value: 'pedidos', label: 'Pedidos', count: activeOrders.length },
            { value: 'fiado', label: 'Fiado', count: open.length },
            { value: 'favoritos', label: 'Favoritos' },
          ]}
        />
      </div>

      <div role="tabpanel" className="p-4 sm:p-5">
        {sales.isError && <Notice tone="error">{errorMessage(sales.error)}</Notice>}
        {sales.isLoading ? (
          <Loading />
        ) : tab === 'resumo' ? (
          <div>
            <Row k="Comprou este mês" v={formatBRL(monthTotal)} />
            <Row k="Já comprou no total" v={formatBRL(customer.totalSpentCents)} />
            <Row k="Deve" v={customer.balanceCents > 0 ? formatBRL(customer.balanceCents) : 'nada'} tone={customer.balanceCents > 0 ? 'danger' : 'positive'} />
            <Row k="Última compra" v={customer.lastPurchase ? `${formatDate(customer.lastPurchase)} (${ago(customer.lastPurchase)})` : '—'} />
            <Row k="Compras" v={valid.length ? `${valid.length} · ticket médio ${formatBRL(Math.round(valid.reduce((a, s) => a + s.totalCents, 0) / valid.length))}` : '—'} />
            {favorites[0] && <Row k="Mais compra" v={favorites[0].name} />}
            {customer.notes && <p className="mt-3 rounded-xl bg-card-2 p-3 text-sm text-ink-2">{customer.notes}</p>}
            {charge && (
              <a href={charge} target="_blank" rel="noreferrer" className="mt-4 inline-block text-sm font-semibold text-accent hover:underline">
                Lembrar do fiado no WhatsApp →
              </a>
            )}
          </div>
        ) : tab === 'compras' ? (
          sales.data?.length ? (
            <ul className="grid gap-2">
              {sales.data.map((s) => (
                <li key={s.id} className={cx('rounded-xl border border-line p-3 text-sm', s.status === 'canceled' && 'opacity-50')}>
                  <div className="flex justify-between gap-3">
                    <span className="font-semibold text-ink">{formatDate(s.date)}</span>
                    <span className={cx('font-semibold tabular-nums', s.status === 'canceled' && 'line-through')}>{formatBRL(s.totalCents)}</span>
                  </div>
                  <p className="mt-1 text-xs text-ink-2">{s.items.map((i) => `${i.qty}× ${i.description}`).join(', ')}</p>
                  <p className="mt-1 text-xs text-muted">
                    {s.status === 'canceled' ? 'Cancelada' : PAYMENT_LABEL[s.paymentMethod]}
                    {s.balanceCents > 0 && s.status !== 'canceled' && <span className="ml-2 font-semibold text-warn">deve {formatBRL(s.balanceCents)}</span>}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>Nenhuma compra registrada.</Empty>
          )
        ) : tab === 'pedidos' ? (
          orders.data?.length ? (
            <ul className="grid gap-2">
              {orders.data.map((i) => (
                <li
                  key={i.id}
                  className={cx('flex items-center justify-between gap-3 rounded-xl border border-line p-3 text-sm', (i.status === 'delivered' || i.status === 'canceled') && 'opacity-60')}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-ink">
                      {i.qty}× {i.description}
                    </span>
                    <span className="text-xs text-muted">{[i.brand, i.cycle ? `ciclo ${i.cycle}` : null, formatDate(i.createdAt.slice(0, 10))].filter(Boolean).join(' · ')}</span>
                  </span>
                  <Pill tone={i.status === 'arrived' ? 'accent' : i.status === 'pending' ? 'warn' : i.status === 'unavailable' ? 'danger' : 'neutral'}>{ORDER_STATUS_LABEL[i.status]}</Pill>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>
              Nenhuma encomenda. Use <b>Pedido</b> quando ela pedir algo que você não tem.
            </Empty>
          )
        ) : tab === 'fiado' ? (
          open.length ? (
            <ul className="grid gap-2">
              {open.map((s) => {
                const late = s.dueDate !== null && s.dueDate < today;
                return (
                  <li key={s.id} className="rounded-xl border border-line p-3 text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <span>
                        <span className="block font-semibold text-ink">Compra de {formatDate(s.date)}</span>
                        <span className="text-xs text-muted">
                          {formatBRL(s.totalCents)} · já pagou {formatBRL(s.paidCents)}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block font-bold text-danger tabular-nums">{formatBRL(s.balanceCents)}</span>
                        {s.dueDate && <Pill tone={late ? 'danger' : 'warn'}>{late ? `venceu ${formatDate(s.dueDate)}` : `vence ${formatDate(s.dueDate)}`}</Pill>}
                      </span>
                    </div>
                    {s.payments.length > 0 && <p className="mt-2 text-xs text-muted">Pagamentos: {s.payments.map((p) => `${formatDate(p.date)} ${formatBRL(p.amountCents)}`).join(' · ')}</p>}
                    {canWrite &&
                      (receiving === s.id ? (
                        <ReceiveInline sale={s} onDone={() => setReceiving(null)} />
                      ) : (
                        <Button size="sm" className="mt-3" onClick={() => setReceiving(s.id)}>
                          Receber
                        </Button>
                      ))}
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty>Nada em aberto. 🎉</Empty>
          )
        ) : favorites.length ? (
          <ul className="grid gap-2">
            {favorites.map((f) => {
              const late = (daysSince(f.last) ?? 0) >= REPEAT_DAYS;
              return (
                <li key={f.name} className="flex items-center justify-between gap-3 rounded-xl border border-line p-3 text-sm">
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
        <div className="border-t border-line p-4 text-xs text-muted sm:px-5">
          Para uma nova venda já com a cliente escolhida, use <b>Venda</b>.{' '}
          <button type="button" className="font-semibold text-accent hover:underline" onClick={() => navigate(`/loja/vender?cliente=${customer.id}`)}>
            Abrir venda
          </button>
        </div>
      )}
    </section>
  );
}

// ---------- Lista ----------

type Filter = 'todos' | 'compram' | 'devem' | 'aniversario' | 'sumidos';

function tagsOf(c: Customer, month: string) {
  const tags: {
    label: string;
    tone: 'danger' | 'warn' | 'accent' | 'neutral';
  }[] = [];
  if (c.balanceCents > 0) tags.push({ label: `Deve ${formatBRL(c.balanceCents)}`, tone: 'warn' });
  if (c.birthday?.startsWith(month.slice(5)))
    tags.push({
      label: `Aniversário ${showBirthday(c.birthday)}`,
      tone: 'accent',
    });
  const d = daysSince(c.lastPurchase);
  if (d !== null && d > GONE_DAYS) tags.push({ label: `Sumida há ${d} dias`, tone: 'neutral' });
  return tags;
}

export function Customers() {
  const { api, key, canWrite, business } = useBiz();
  const { cid } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const customers = useQuery({
    queryKey: [...key, 'customers'],
    queryFn: api.customers,
  });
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
    if (filter === 'aniversario') return c.birthday?.startsWith(month.slice(5)) ?? false;
    if (filter === 'sumidos') return (daysSince(c.lastPurchase) ?? 0) > GONE_DAYS;
    return true;
  });
  const {
    sorted: list,
    sort,
    setSort,
  } = useSort<Customer, 'name' | 'spent' | 'balance' | 'last'>(
    filtered,
    {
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

  return (
    <>
      <div className={cx(selected && 'hidden lg:block')}>
        <PageHeader eyebrow={business.name} title="Clientes" actions={canWrite && <Button onClick={() => setCreating(true)}>+ Novo cliente</Button>} />
      </div>
      {customers.isError && <Notice tone="error">{errorMessage(customers.error)}</Notice>}
      {creating && <CustomerForm onDone={(id) => (setCreating(false), id && open(id))} />}

      <div className={cx('grid items-start gap-5', selected && 'lg:grid-cols-[minmax(0,1fr)_minmax(340px,400px)]')}>
        <div className={cx('min-w-0', selected && 'hidden lg:block')}>
          <div className="mb-3 grid gap-3">
            <Input
              type="search"
              placeholder="Buscar por nome ou telefone"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Buscar cliente"
              className="w-full min-h-11 sm:max-w-md"
            />
            <Chips<Filter>
              label="Filtrar clientes"
              value={filter}
              onChange={pickFilter}
              options={[
                { value: 'todos', label: 'Todos' },
                { value: 'compram', label: 'Mais compram' },
                { value: 'devem', label: 'Devem' },
                { value: 'aniversario', label: 'Aniversário no mês' },
                { value: 'sumidos', label: 'Sumidos' },
              ]}
            />
          </div>

          {customers.isLoading ? (
            <Loading />
          ) : !list.length ? (
            <Card>
              <Empty>{search || filter !== 'todos' ? 'Nenhum cliente com esse filtro.' : 'Nenhum cliente ainda.'}</Empty>
            </Card>
          ) : (
            <>
              {/* Celular: cartões. */}
              <ul className="grid gap-2 lg:hidden">
                {list.map((c) => (
                  <li key={c.id}>
                    <Link to={`/loja/clientes/${c.id}`} className="flex items-start gap-3 rounded-2xl border border-line bg-card p-3.5 hover:border-accent">
                      <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-accent">
                        {initials(c.name)}
                      </span>
                      <span className="grid min-w-0 flex-1 gap-1">
                        <span className="flex justify-between gap-2">
                          <strong className="truncate text-[15px] text-ink">{c.name}</strong>
                          <strong className="text-[15px] text-ink tabular-nums">{formatBRL(c.totalSpentCents)}</strong>
                        </span>
                        <span className="text-xs text-muted">Última compra {ago(c.lastPurchase)}</span>
                        {tagsOf(c, month).length > 0 && (
                          <span className="flex flex-wrap gap-1.5">
                            {tagsOf(c, month).map((t) => (
                              <Pill key={t.label} tone={t.tone}>
                                {t.label}
                              </Pill>
                            ))}
                          </span>
                        )}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>

              {/* Computador: tabela com menu ⋯; a ficha abre ao lado. */}
              <Card className="hidden lg:block">
                <div className="-mx-2 overflow-x-auto px-2">
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <SortTh k="name" {...th}>
                          Cliente
                        </SortTh>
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
                            <td className={cx(tdClass, 'text-right tabular-nums')}>{formatBRL(c.totalSpentCents)}</td>
                            <td className={cx(tdClass, 'text-right tabular-nums', c.balanceCents > 0 ? 'font-semibold text-danger' : 'text-muted')}>
                              {c.balanceCents > 0 ? formatBRL(c.balanceCents) : '—'}
                            </td>
                            <td className={cx(tdClass, 'text-ink-2')}>{c.lastPurchase ? `${formatDate(c.lastPurchase)} · ${ago(c.lastPurchase)}` : '—'}</td>
                            <td className={tdClass}>
                              <span className="flex flex-wrap gap-1">
                                {tagsOf(c, month).map((t) => (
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
                                ]}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-xs text-muted">{list.length} cliente(s) · clique no nome para abrir a ficha ao lado.</p>
              </Card>
            </>
          )}
        </div>

        {selected && <Ficha key={selected.id} customer={selected} />}
      </div>
    </>
  );
}
