// Vendas: abre no que está em aberto (de qualquer época). Chips de situação, período livre, linhas compactas no
// celular e tabela com menu ⋯ no computador. O recibo abre numa janela.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Button, Card, Empty, FilterBar, Loading, Notice, PageHeader, Pill, Plus, SearchField, Select, SortTh, StatTile, cx, errorMessage, formatDate, matchesSearch, tableClass, tdClass, thClass, useSort, whatsappLink } from '@familia/ui';
import { PAYMENT_LABEL, PAYMENT_METHODS, type PaymentMethod, type Sale, formatBRL } from '../../shared';
import { addDays, todayBR } from '../api';
import { useBiz } from '../context';
import { DueTag, shortDate } from '../due';
import { EditSaleModal, editedLabel } from '../editSale';
import { Chips, type MenuAction, RowMenu } from '../menu';
import { Modal } from '../modal';
import { type PeriodChoice, PeriodPicker } from '../period';

const STATUS_RANK = { open: 0, paid: 1, canceled: 2 } as const;
type StatusFilter = 'todas' | 'paid' | 'open' | 'canceled';
const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', timeZone: 'UTC' });
const dayLabel = (iso: string, today: string) => {
  if (iso === today) return 'Hoje';
  if (iso === addDays(today, -1)) return 'Ontem';
  const w = weekday.format(new Date(`${iso}T12:00:00Z`));
  return `${w[0]!.toUpperCase()}${w.slice(1)}, ${formatDate(iso)}`;
};
const itemsText = (s: Sale) => s.items.map((i) => `${i.qty}× ${i.description}`).join(', ');

function receiptText(s: Sale, businessName: string) {
  return [
    `*${businessName}*`,
    `Data: ${formatDate(s.date)}`,
    ...s.items.map((i) => `${i.qty}x ${i.description} — ${formatBRL(i.totalCents)}`),
    s.discountCents ? `Desconto: −${formatBRL(s.discountCents)}` : null,
    `*Total: ${formatBRL(s.totalCents)}*`,
    `Pagamento: ${PAYMENT_LABEL[s.paymentMethod]}${s.paymentMethod === 'fiado' && s.dueDate ? ` — combinado para ${formatDate(s.dueDate)}` : ''}`,
    s.balanceCents > 0 && s.paidCents > 0 ? `Já pago: ${formatBRL(s.paidCents)} · falta ${formatBRL(s.balanceCents)}` : null,
    'Obrigada pela preferência! 🎁',
  ]
    .filter(Boolean)
    .join('\n');
}

function StatusPill({ s }: { s: Sale }) {
  if (s.status === 'canceled') return <Pill>Cancelada</Pill>;
  if (s.status === 'open') return <Pill tone="warn">Deve {formatBRL(s.balanceCents)}</Pill>;
  return <Pill tone="accent">✓ Paga</Pill>;
}

function ReceiptModal({ sale, onClose, onCancel, onEdit }: { sale: Sale; onClose: () => void; onCancel?: () => void; onEdit?: () => void }) {
  const { business } = useBiz();
  const text = receiptText(sale, business.name);
  const wa = whatsappLink(sale.customerPhone, text);
  const [copied, setCopied] = useState(false);
  const profit = sale.items.every((i) => i.unitCostCents !== null) ? sale.totalCents - sale.items.reduce((a, i) => a + i.qty * (i.unitCostCents ?? 0), 0) : null;
  return (
    <Modal
      title={`Venda de ${formatDate(sale.date)}`}
      onClose={onClose}
      footer={
        <>
          {onCancel && (
            <Button variant="danger" className="mr-auto" onClick={onCancel}>
              Cancelar venda
            </Button>
          )}
          {onEdit && (
            <Button variant="outline" onClick={onEdit}>
              Editar
            </Button>
          )}
          <Button variant="outline" onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true))}>
            {copied ? 'Copiado ✓' : 'Copiar recibo'}
          </Button>
          {wa && (
            <a href={wa} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-lg bg-positive px-4 py-2.5 text-sm font-semibold text-page">
              WhatsApp
            </a>
          )}
        </>
      }
    >
      <div className="grid gap-4 text-sm">
        <div className="flex items-center justify-between gap-3">
          <span>
            <span className="block font-semibold text-ink">{sale.customerId ? <Link to={`/loja/clientes/${sale.customerId}`}>{sale.customerName}</Link> : 'Balcão'}</span>
            <span className="text-xs text-muted">{PAYMENT_LABEL[sale.paymentMethod]}{sale.dueDate && sale.status === 'open' ? ` · combinado para ${formatDate(sale.dueDate)}` : ''}</span>
          </span>
          <StatusPill s={sale} />
        </div>
        <ul className="divide-y divide-line/70 rounded-xl border border-line px-3">
          {sale.items.map((i) => (
            <li key={i.id} className="flex justify-between gap-3 py-2">
              <span className="text-ink-2">
                {i.qty}× {i.description}
              </span>
              <span className="tabular-nums">{formatBRL(i.totalCents)}</span>
            </li>
          ))}
          {sale.discountCents > 0 && (
            <li className="flex justify-between gap-3 py-2 text-muted">
              <span>Desconto</span>
              <span className="tabular-nums">−{formatBRL(sale.discountCents)}</span>
            </li>
          )}
          <li className="flex justify-between gap-3 py-2 font-bold text-ink">
            <span>Total</span>
            <span className="tabular-nums">{formatBRL(sale.totalCents)}</span>
          </li>
        </ul>
        {profit !== null && sale.status !== 'canceled' && <p className="text-xs text-muted">Lucro estimado: {formatBRL(profit)}</p>}
        {sale.payments.length > 0 && <p className="text-xs text-muted">Pagamentos: {sale.payments.map((p) => `${formatDate(p.date)} ${formatBRL(p.amountCents)}`).join(' · ')}</p>}
        {sale.notes && <p className="rounded-xl bg-card-2 p-3 text-ink-2">{sale.notes}</p>}
        {sale.editedAt && <p className="text-xs text-muted">Venda {editedLabel(sale)}.</p>}
      </div>
    </Modal>
  );
}

export function Sales() {
  const { api, key, canWrite, business } = useBiz();
  const qc = useQueryClient();
  const today = todayBR();
  // Abre no que interessa no dia a dia: o que está em aberto, de qualquer época.
  const [status, setStatus] = useState<StatusFilter>('open');
  const [period, setPeriod] = useState<PeriodChoice | null>(null);
  const [method, setMethod] = useState<PaymentMethod | ''>('');
  const [search, setSearch] = useState('');
  const [viewing, setViewing] = useState<Sale | null>(null);
  const [editing, setEditing] = useState<Sale | null>(null);

  const sales = useQuery({
    queryKey: [...key, 'sales', 'list', status, period?.from ?? '', period?.to ?? ''],
    queryFn: () => api.sales({ ...(period ? { from: period.from, to: period.to } : {}), status: status === 'todas' ? undefined : status }),
  });
  // Tudo o que está em aberto (de qualquer data): resumo do topo e número no chip.
  const openAll = useQuery({ queryKey: [...key, 'sales', 'list', 'open', '', ''], queryFn: () => api.sales({ status: 'open' }) });
  const openList = openAll.data ?? [];
  const openTotal = openList.reduce((a, s) => a + s.balanceCents, 0);

  const cancel = useMutation({ mutationFn: api.cancelSale, onSuccess: () => (setViewing(null), qc.invalidateQueries({ queryKey: key })) });
  const askCancel = (s: Sale) => window.confirm('Cancelar esta venda? Os produtos voltam ao estoque e o fiado dela some.') && cancel.mutate(s.id);

  const all = sales.data ?? [];
  const filtered = all.filter(
    (s) => (!method || s.paymentMethod === method) && matchesSearch(search, s.customerName ?? 'Balcão', PAYMENT_LABEL[s.paymentMethod], s.notes, ...s.items.map((i) => i.description)),
  );
  const isOpen = status === 'open';
  const { sorted, sort, setSort } = useSort<Sale, 'date' | 'customer' | 'items' | 'payment' | 'total' | 'status' | 'due' | 'balance'>(
    filtered,
    {
      date: (s) => s.date,
      customer: (s) => s.customerName ?? 'Balcão',
      items: (s) => s.items.reduce((a, i) => a + i.qty, 0),
      payment: (s) => PAYMENT_LABEL[s.paymentMethod],
      total: (s) => s.totalCents,
      status: (s) => STATUS_RANK[s.status],
      due: (s) => s.dueDate ?? s.date,
      balance: (s) => s.balanceCents,
    },
    { key: 'due', dir: 'asc' },
  );
  const changeStatus = (v: StatusFilter) => {
    setStatus(v);
    setSort(v === 'open' ? { key: 'due', dir: 'asc' } : { key: 'date', dir: 'desc' });
  };
  const th = { sort, onSort: setSort };
  const days = useMemo(() => {
    const map = new Map<string, Sale[]>();
    for (const s of [...filtered].sort((a, b) => b.date.localeCompare(a.date))) map.set(s.date, [...(map.get(s.date) ?? []), s]);
    return [...map.entries()];
  }, [filtered]);

  const valid = filtered.filter((s) => s.status !== 'canceled');
  const sum = (list: Sale[], f: (s: Sale) => number) => list.reduce((a, s) => a + f(s), 0);
  const week = addDays(today, 7);
  const late = valid.filter((s) => s.dueDate && s.dueDate < today);
  const soon = valid.filter((s) => s.dueDate && s.dueDate >= today && s.dueDate <= week);
  const withCost = valid.filter((s) => s.items.every((i) => i.unitCostCents !== null));
  const revenue = sum(valid, (s) => s.totalCents);
  const profit = withCost.reduce((a, s) => a + s.totalCents - s.items.reduce((b, i) => b + i.qty * (i.unitCostCents ?? 0), 0), 0);

  const actions = (s: Sale): MenuAction[] => {
    const wa = whatsappLink(s.customerPhone, receiptText(s, business.name));
    return [
      { label: 'Ver recibo', onSelect: () => setViewing(s) },
      { label: 'Editar venda', onSelect: () => setEditing(s), hidden: !canWrite || s.status === 'canceled' },
      { label: 'Reenviar no WhatsApp', href: wa ?? undefined, hidden: !wa || s.status === 'canceled' },
      { label: 'Receber fiado', to: `/loja/clientes/${s.customerId}?aba=fiado`, hidden: !canWrite || s.status !== 'open' || !s.customerId },
      { label: 'Cancelar venda', danger: true, onSelect: () => askCancel(s), hidden: !canWrite || s.status === 'canceled' },
    ];
  };

  /** Linha compacta do celular: nome e itens à esquerda, valor e situação à direita. Tocar abre o recibo. */
  const phoneRow = (s: Sale, withDate: boolean) => (
    <li key={s.id}>
      <button type="button" onClick={() => setViewing(s)} className={cx('flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-card-2', s.status === 'canceled' && 'opacity-55')}>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-sm font-semibold text-ink">{s.customerName ?? 'Balcão'}</strong>
          <span className="block truncate text-xs text-muted">
            {withDate && `${shortDate(s.date, today)} · `}
            {itemsText(s)}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <strong className={cx('text-sm text-ink tabular-nums', s.status === 'canceled' && 'line-through')}>{formatBRL(isOpen ? s.balanceCents : s.totalCents)}</strong>
          {s.status === 'open' ? (
            <DueTag due={s.dueDate} today={today} />
          ) : (
            <span className="text-[11px] text-muted">{s.status === 'canceled' ? 'Cancelada' : PAYMENT_LABEL[s.paymentMethod]}</span>
          )}
        </span>
      </button>
    </li>
  );

  return (
    <>
      <PageHeader
        title="Vendas"
        description={openAll.data ? (openList.length ? `${openList.length} em aberto · ${formatBRL(openTotal)}` : 'Nenhum fiado em aberto') : undefined}
        phoneActions={false}
        actions={
          canWrite && (
            <Link to="/loja/vender" className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-110">
              <Plus aria-hidden className="size-4" strokeWidth={2.4} />
              Nova venda
            </Link>
          )
        }
      />
      {(sales.isError || cancel.isError) && <Notice tone="error">{errorMessage(sales.error ?? cancel.error)}</Notice>}

      <FilterBar
        search={<SearchField value={search} onChange={setSearch} placeholder="Cliente ou produto" label="Buscar venda" />}
        active={(period ? 1 : 0) + (method ? 1 : 0)}
        filters={
          <>
            <PeriodPicker allowAll value={period} onChange={setPeriod} />
            <Select aria-label="Forma de pagamento" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod | '')}>
              <option value="">Forma: todas</option>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_LABEL[m]}
                </option>
              ))}
            </Select>
          </>
        }
        chips={
          <Chips<StatusFilter>
            label="Situação"
            value={status}
            onChange={changeStatus}
            options={[
              { value: 'open', label: 'Em aberto', count: openAll.data ? openList.length : undefined },
              { value: 'todas', label: 'Todas' },
              { value: 'paid', label: 'Pagas' },
              { value: 'canceled', label: 'Canceladas' },
            ]}
          />
        }
      />

      {status !== 'canceled' && valid.length > 0 && (
        <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4 max-sm:[&>*:nth-child(n+3)]:hidden">
          {isOpen ? (
            <>
              <StatTile label="Em aberto" value={formatBRL(sum(valid, (s) => s.balanceCents))} sub={`${valid.length} venda(s)`} />
              <StatTile label="Vencido" tone={late.length ? 'danger' : undefined} value={formatBRL(sum(late, (s) => s.balanceCents))} sub={`${late.length} venda(s)`} />
              <StatTile label="Vence em 7 dias" value={formatBRL(sum(soon, (s) => s.balanceCents))} sub={`${soon.length} venda(s)`} />
              <StatTile label="Clientes devendo" value={new Set(valid.map((s) => s.customerId ?? s.id)).size} sub={`já pagaram ${formatBRL(sum(valid, (s) => s.paidCents))}`} />
            </>
          ) : (
            <>
              <StatTile label={`Vendido${period ? ` · ${period.label}` : ''}`} value={formatBRL(revenue)} sub={`${valid.length} venda(s)`} />
              <StatTile label="Recebido" value={formatBRL(sum(valid, (s) => s.paidCents))} />
              <StatTile label="Fiado em aberto" value={formatBRL(sum(valid, (s) => s.balanceCents))} sub={`${valid.filter((s) => s.balanceCents > 0).length} venda(s)`} />
              <StatTile
                label="Lucro estimado"
                value={formatBRL(profit)}
                sub={withCost.length < valid.length ? `${valid.length - withCost.length} sem custo ficam de fora` : `ticket médio ${formatBRL(valid.length ? Math.round(revenue / valid.length) : 0)}`}
              />
            </>
          )}
        </div>
      )}

      {sales.isLoading ? (
        <Loading />
      ) : !filtered.length ? (
        <Card>
          <Empty>{all.length ? 'Nenhuma venda com esse filtro.' : isOpen ? 'Nenhum fiado em aberto. 🎉' : `Nenhuma venda${period ? ` em ${period.label}` : ''}.`}</Empty>
        </Card>
      ) : (
        <>
          {/* Celular: linhas compactas. Em aberto vem pela data combinada; o resto, por dia. */}
          <div className="lg:hidden">
            {isOpen ? (
              <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">{sorted.map((s) => phoneRow(s, true))}</ul>
            ) : (
              <div className="grid gap-3">
                {days.map(([day, list]) => (
                  <section key={day} aria-label={dayLabel(day, today)}>
                    <h2 className="mb-1.5 flex justify-between px-1 text-xs font-semibold tracking-wide text-muted uppercase">
                      <span>{dayLabel(day, today)}</span>
                      <span className="tabular-nums">{formatBRL(list.filter((s) => s.status !== 'canceled').reduce((a, s) => a + s.totalCents, 0))}</span>
                    </h2>
                    <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">{list.map((s) => phoneRow(s, false))}</ul>
                  </section>
                ))}
              </div>
            )}
          </div>

          {/* Computador: tabela ordenável com menu ⋯. */}
          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-card px-2 lg:block">
            <table className={tableClass}>
              <thead>
                <tr>
                  <SortTh k="date" {...th} first="desc">
                    Data
                  </SortTh>
                  <SortTh k="customer" {...th}>
                    Cliente
                  </SortTh>
                  <SortTh k="items" {...th} first="desc">
                    Itens
                  </SortTh>
                  {isOpen ? (
                    <SortTh k="due" {...th}>
                      Combinado
                    </SortTh>
                  ) : (
                    <SortTh k="payment" {...th}>
                      Pagamento
                    </SortTh>
                  )}
                  <SortTh k="total" {...th} first="desc" align="right">
                    Total
                  </SortTh>
                  {isOpen ? (
                    <SortTh k="balance" {...th} first="desc" align="right">
                      Falta
                    </SortTh>
                  ) : (
                    <SortTh k="status" {...th}>
                      Situação
                    </SortTh>
                  )}
                  <th className={thClass}>
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((s) => (
                  <tr key={s.id} className={cx(s.status === 'canceled' && 'opacity-50')}>
                    <td className={cx(tdClass, 'text-ink-2 tabular-nums')}>{formatDate(s.date)}</td>
                    <td className={cx(tdClass, 'text-ink')}>
                      <button type="button" className="font-semibold hover:underline" onClick={() => setViewing(s)}>
                        {s.customerName ?? 'Balcão'}
                      </button>
                    </td>
                    <td className={cx(tdClass, 'max-w-80 truncate text-ink-2')} title={itemsText(s)}>
                      {itemsText(s)}
                    </td>
                    <td className={cx(tdClass, 'text-ink-2')}>{isOpen ? <DueTag due={s.dueDate} today={today} /> : PAYMENT_LABEL[s.paymentMethod]}</td>
                    <td className={cx(tdClass, 'text-right tabular-nums', isOpen ? 'text-ink-2' : 'font-medium')}>{formatBRL(s.totalCents)}</td>
                    <td className={cx(tdClass, isOpen && 'text-right font-semibold tabular-nums')}>{isOpen ? formatBRL(s.balanceCents) : <StatusPill s={s} />}</td>
                    <td className={cx(tdClass, 'text-right')}>
                      <RowMenu label={`Ações da venda de ${formatDate(s.date)}`} actions={actions(s)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-3 pt-1 pb-3 text-xs text-muted">
              {sorted.length} venda(s)
              {all.length >= 500 ? ' · mostrando as 500 mais recentes: escolha um período para ver as outras' : ''} · lançou errado? Use Editar venda no ⋯ · cancelar devolve os produtos ao
              estoque.
            </p>
          </div>
        </>
      )}

      {viewing && (
        <ReceiptModal
          sale={viewing}
          onClose={() => setViewing(null)}
          onCancel={canWrite && viewing.status !== 'canceled' ? () => askCancel(viewing) : undefined}
          onEdit={canWrite && viewing.status !== 'canceled' ? () => (setEditing(viewing), setViewing(null)) : undefined}
        />
      )}
      {editing && <EditSaleModal sale={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
