// Vendas do mês: resumo, filtros, lista por dia (celular) e tabela com menu ⋯ (computador). O recibo abre numa janela.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Button, Card, Empty, Input, Loading, Notice, PageHeader, Pill, Select, SortTh, StatTile, cx, errorMessage, formatDate, formatMonth, matchesSearch, tableClass, tdClass, thClass, useSort, whatsappLink } from '@familia/ui';
import { PAYMENT_LABEL, PAYMENT_METHODS, type PaymentMethod, type Sale, formatBRL } from '../../shared';
import { addDays, todayBR } from '../api';
import { useBiz } from '../context';
import { EditSaleModal, editedLabel } from '../editSale';
import { Chips, type MenuAction, RowMenu } from '../menu';
import { Modal } from '../modal';
import { useCycles } from '../period';

const STATUS_RANK = { open: 0, paid: 1, canceled: 2 } as const;
type StatusFilter = 'todas' | 'paid' | 'open' | 'canceled';

const shiftMonth = (ym: string, delta: number) => {
  const d = new Date(`${ym}-15T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 7);
};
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
  const [month, setMonth] = useState(today.slice(0, 7));
  const [status, setStatus] = useState<StatusFilter>('todas');
  const [method, setMethod] = useState<PaymentMethod | ''>('');
  const [search, setSearch] = useState('');
  const [viewing, setViewing] = useState<Sale | null>(null);
  const [editing, setEditing] = useState<Sale | null>(null);
  // Ciclo de uma marca no lugar do mês (de começo a fim do ciclo).
  const cycles = useCycles();
  const [cycleId, setCycleId] = useState('');
  const cycle = cycles.find((c) => c.id === cycleId);
  const goMonth = (m: string) => (setCycleId(''), setMonth(m));
  const sales = useQuery({
    queryKey: [...key, 'sales', cycle ? `cycle-${cycle.id}` : month],
    queryFn: () => (cycle ? api.sales({ from: cycle.startDate, to: cycle.endDate }) : api.sales({ month })),
  });
  const periodLabel = cycle ? `${cycle.brand} · ${cycle.name}` : formatMonth(month);
  const cancel = useMutation({ mutationFn: api.cancelSale, onSuccess: () => (setViewing(null), qc.invalidateQueries({ queryKey: key })) });
  const askCancel = (s: Sale) => window.confirm('Cancelar esta venda? Os produtos voltam ao estoque e o fiado dela some.') && cancel.mutate(s.id);

  const all = sales.data ?? [];
  const valid = all.filter((s) => s.status !== 'canceled');
  const revenue = valid.reduce((a, s) => a + s.totalCents, 0);
  const withCost = valid.filter((s) => s.items.every((i) => i.unitCostCents !== null));
  const profit = withCost.reduce((a, s) => a + s.totalCents - s.items.reduce((b, i) => b + i.qty * (i.unitCostCents ?? 0), 0), 0);

  const filtered = all.filter(
    (s) =>
      (status === 'todas' ? true : s.status === status) &&
      (!method || s.paymentMethod === method) &&
      matchesSearch(search, s.customerName ?? 'Balcão', PAYMENT_LABEL[s.paymentMethod], s.notes, ...s.items.map((i) => i.description)),
  );
  const { sorted, sort, setSort } = useSort<Sale, 'date' | 'customer' | 'items' | 'payment' | 'total' | 'status'>(
    filtered,
    {
      date: (s) => s.date,
      customer: (s) => s.customerName ?? 'Balcão',
      items: (s) => s.items.reduce((a, i) => a + i.qty, 0),
      payment: (s) => PAYMENT_LABEL[s.paymentMethod],
      total: (s) => s.totalCents,
      status: (s) => STATUS_RANK[s.status],
    },
    { key: 'date', dir: 'desc' },
  );
  const th = { sort, onSort: setSort };
  const days = useMemo(() => {
    const map = new Map<string, Sale[]>();
    for (const s of [...filtered].sort((a, b) => b.date.localeCompare(a.date))) map.set(s.date, [...(map.get(s.date) ?? []), s]);
    return [...map.entries()];
  }, [filtered]);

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

  return (
    <>
      <PageHeader
        eyebrow={business.name}
        title="Vendas"
        actions={
          canWrite && (
            <Link to="/loja/vender" className="inline-flex items-center rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink hover:brightness-110">
              + Nova venda
            </Link>
          )
        }
      />
      {(sales.isError || cancel.isError) && <Notice tone="error">{errorMessage(sales.error ?? cancel.error)}</Notice>}

      <div className="mb-4 flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => goMonth(shiftMonth(month, -1))} aria-label="Mês anterior">
          ‹
        </Button>
        <label className="relative">
          <span className="sr-only">Mês</span>
          <Input type="month" className="w-auto" value={month} max={today.slice(0, 7)} onChange={(e) => goMonth(e.target.value || today.slice(0, 7))} />
        </label>
        <Button variant="outline" size="sm" onClick={() => goMonth(shiftMonth(month, 1))} disabled={month >= today.slice(0, 7)} aria-label="Próximo mês">
          ›
        </Button>
        {cycles.length > 0 && (
          <Select aria-label="Ciclo" value={cycleId} onChange={(e) => setCycleId(e.target.value)}>
            <option value="">Por mês</option>
            {cycles.slice(0, 30).map((c) => (
              <option key={c.id} value={c.id}>
                {c.brand} · {c.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={`Vendido em ${periodLabel}`} value={formatBRL(revenue)} sub={`${valid.length} venda(s)`} />
        <StatTile label="Recebido" value={formatBRL(valid.reduce((a, s) => a + s.paidCents, 0))} />
        <StatTile label="Fiado em aberto" value={formatBRL(valid.reduce((a, s) => a + s.balanceCents, 0))} sub={`${valid.filter((s) => s.balanceCents > 0).length} venda(s)`} />
        <StatTile
          label="Lucro estimado"
          value={formatBRL(profit)}
          sub={withCost.length < valid.length ? `${valid.length - withCost.length} venda(s) sem custo ficam de fora` : `ticket médio ${formatBRL(valid.length ? Math.round(revenue / valid.length) : 0)}`}
        />
      </div>

      <div className="mb-4 grid gap-3 lg:flex lg:items-center">
        <Chips<StatusFilter>
          label="Situação"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'todas', label: 'Todas' },
            { value: 'paid', label: 'Pagas' },
            { value: 'open', label: 'Fiado' },
            { value: 'canceled', label: 'Canceladas' },
          ]}
        />
        <div className="flex gap-2 lg:ml-auto">
          <Select aria-label="Forma de pagamento" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod | '')}>
            <option value="">Todas as formas</option>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_LABEL[m]}
              </option>
            ))}
          </Select>
          <Input type="search" className="min-w-0 flex-1 lg:w-64" placeholder="Cliente ou produto" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar venda" />
        </div>
      </div>

      {sales.isLoading ? (
        <Loading />
      ) : !filtered.length ? (
        <Card>
          <Empty>{all.length ? 'Nenhuma venda com esse filtro.' : `Nenhuma venda em ${periodLabel}.`}</Empty>
        </Card>
      ) : (
        <>
          {/* Celular: por dia, com o total do dia. Tocar abre o recibo. */}
          <div className="grid gap-4 lg:hidden">
            {days.map(([day, list]) => (
              <section key={day} aria-label={dayLabel(day, today)}>
                <h2 className="mb-2 flex justify-between px-1 text-xs font-semibold tracking-wide text-muted uppercase">
                  <span>{dayLabel(day, today)}</span>
                  <span className="tabular-nums">{formatBRL(list.filter((s) => s.status !== 'canceled').reduce((a, s) => a + s.totalCents, 0))}</span>
                </h2>
                <ul className="grid gap-2">
                  {list.map((s) => (
                    <li key={s.id}>
                      <button type="button" onClick={() => setViewing(s)} className={cx('grid w-full gap-1 rounded-2xl border border-line bg-card p-3.5 text-left hover:border-accent', s.status === 'canceled' && 'opacity-55')}>
                        <span className="flex justify-between gap-2">
                          <strong className="truncate text-[15px] text-ink">{s.customerName ?? 'Balcão'}</strong>
                          <strong className={cx('text-[15px] text-ink tabular-nums', s.status === 'canceled' && 'line-through')}>{formatBRL(s.totalCents)}</strong>
                        </span>
                        <span className="truncate text-xs text-muted">{itemsText(s)}</span>
                        <span className="flex items-center justify-between gap-2 text-xs text-ink-2">
                          {PAYMENT_LABEL[s.paymentMethod]}
                          <StatusPill s={s} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          {/* Computador: tabela ordenável com menu ⋯. */}
          <Card className="hidden lg:block">
            <div className="-mx-2 overflow-x-auto px-2">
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
                    <SortTh k="payment" {...th}>
                      Pagamento
                    </SortTh>
                    <SortTh k="total" {...th} first="desc" align="right">
                      Total
                    </SortTh>
                    <SortTh k="status" {...th}>
                      Situação
                    </SortTh>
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
                      <td className={cx(tdClass, 'text-ink-2')}>{PAYMENT_LABEL[s.paymentMethod]}</td>
                      <td className={cx(tdClass, 'text-right font-medium tabular-nums')}>{formatBRL(s.totalCents)}</td>
                      <td className={tdClass}>
                        <StatusPill s={s} />
                      </td>
                      <td className={cx(tdClass, 'text-right')}>
                        <RowMenu label={`Ações da venda de ${formatDate(s.date)}`} actions={actions(s)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-muted">{sorted.length} venda(s) · lançou errado? Use Editar venda no ⋯ · cancelar devolve os produtos ao estoque.</p>
          </Card>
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
