// A receber (fiado): uma linha por cliente com quanto falta e a data combinada mais antiga.
// Clicar na linha abre as vendas dela, com Receber em cada uma e a cobrança no WhatsApp.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  Button,
  Card,
  ChevronDown,
  Empty,
  FilterBar,
  Input,
  Loading,
  Notice,
  PageHeader,
  SearchField,
  Select,
  StatTile,
  centsToInput,
  cx,
  errorMessage,
  formatDate,
  matchesSearch,
  parseBRL,
  sortRows,
  whatsappLink,
} from '@familia/ui';
import { PAYMENT_LABEL, type PaymentMethod, type Sale, formatBRL, pendingParts } from '../../shared';
import { addDays, todayBR } from '../api';
import { useBiz } from '../context';
import { DueTag, shortDate } from '../due';
import { Forecast, InstallmentList } from '../installments';
import { Chips } from '../menu';

function ReceiveForm({ sale, onDone }: { sale: Sale; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  // Parcelado: sugere a próxima parcela (ou o que falta dela); dá para mudar o valor.
  const [amount, setAmount] = useState(centsToInput(pendingParts(sale)[0]?.amountCents ?? sale.balanceCents));
  const [method, setMethod] = useState<Exclude<PaymentMethod, 'fiado'>>('pix');
  const pay = useMutation({
    mutationFn: () => api.addPayment(sale.id, { amountCents: parseBRL(amount) ?? 0, method }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key });
      onDone();
    },
  });
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-line bg-card p-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        pay.mutate();
      }}
    >
      <Input className="w-32" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Valor recebido" />
      <Select value={method} onChange={(e) => setMethod(e.target.value as typeof method)} aria-label="Forma">
        {(['pix', 'dinheiro', 'debito', 'credito', 'outro'] as const).map((m) => (
          <option key={m} value={m}>
            {PAYMENT_LABEL[m]}
          </option>
        ))}
      </Select>
      <Button type="submit" size="sm" loading={pay.isPending}>
        Confirmar
      </Button>
      <Button size="sm" variant="ghost" onClick={onDone}>
        Cancelar
      </Button>
      {pay.isError && <p className="basis-full text-xs text-danger">{errorMessage(pay.error)}</p>}
    </form>
  );
}

type Debt = {
  id: string;
  customerId: string | null;
  name: string;
  phone: string | null;
  sales: Sale[];
  balance: number;
  paid: number;
  /** Data combinada mais antiga (ou a data da venda, quando não combinou). */
  due: string | null;
  since: string;
};
type Show = 'todas' | 'late' | 'week' | 'nodate';

/** Agrupa as vendas em aberto por cliente. */
function byCustomer(sales: Sale[]): Debt[] {
  const map = new Map<string, Debt>();
  for (const s of sales) {
    const id = s.customerId ?? `sale-${s.id}`;
    const d = map.get(id) ?? { id, customerId: s.customerId, name: s.customerName ?? 'Sem cliente', phone: s.customerPhone, sales: [], balance: 0, paid: 0, due: null, since: s.date };
    d.sales.push(s);
    d.balance += s.balanceCents;
    d.paid += s.paidCents;
    if (s.dueDate && (!d.due || s.dueDate < d.due)) d.due = s.dueDate;
    if (s.date < d.since) d.since = s.date;
    map.set(id, d);
  }
  for (const d of map.values()) d.sales.sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date));
  return [...map.values()];
}

export function Receivables() {
  const { api, key, canWrite, business } = useBiz();
  const sales = useQuery({ queryKey: [...key, 'sales', 'open'], queryFn: () => api.sales({ status: 'open' }) });
  const [receiving, setReceiving] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [order, setOrder] = useState<'due' | 'amount' | 'customer'>('due');
  const [show, setShow] = useState<Show>('todas');
  const [search, setSearch] = useState('');
  const today = todayBR();
  const week = addDays(today, 7);
  const open = sales.data ?? [];
  const debts = byCustomer(open);
  const total = open.reduce((a, s) => a + s.balanceCents, 0);
  // Parcelado conta só as parcelas de cada período, não a venda toda.
  const parts = open.flatMap((s) => pendingParts(s));
  const overdue = open.filter((s) => s.dueDate !== null && s.dueDate < today);
  const soon = open.filter((s) => s.dueDate !== null && s.dueDate >= today && s.dueDate <= week);
  const sumParts = (f: (due: string) => boolean) => parts.reduce((a, p) => a + (p.dueDate && f(p.dueDate) ? p.amountCents : 0), 0);
  const daysOpen = (d: string) => Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${d}T12:00:00Z`)) / 86400_000));

  const matchShow = (d: Debt) =>
    show === 'late'
      ? d.sales.some((s) => s.dueDate && s.dueDate < today)
      : show === 'week'
        ? d.sales.some((s) => s.dueDate && s.dueDate >= today && s.dueDate <= week)
        : show === 'nodate'
          ? d.sales.some((s) => !s.dueDate)
          : true;
  const list = sortRows(
    debts.filter((d) => matchShow(d) && matchesSearch(search, d.name, d.phone, ...d.sales.flatMap((s) => s.items.map((i) => i.description)))),
    order === 'amount' ? { key: 'amount', dir: 'desc' } : { key: order, dir: 'asc' },
    {
      // Sem data combinada conta pela data da venda: quem está em aberto há mais tempo aparece antes.
      due: (d: Debt) => d.due ?? d.since,
      amount: (d: Debt) => d.balance,
      customer: (d: Debt) => d.name,
    },
  );
  const count = (f: (d: Debt) => boolean) => debts.filter(f).length;

  const remind = (d: Debt) => {
    const first = d.name.split(' ')[0] ?? '';
    const msg = `Oi, ${first}! Tudo bem? Passando para lembrar do valor de ${formatBRL(d.balance)} das suas compras na ${business.name}${d.due ? `, combinado para ${formatDate(d.due)}` : ''}. Pode ser por Pix 😊`;
    return whatsappLink(d.phone, msg);
  };

  return (
    <>
      <PageHeader title="A receber (fiado)" description={open.length ? `${debts.length} cliente(s) devendo · ${formatBRL(total)}` : undefined} />
      {sales.isError && <Notice tone="error">{errorMessage(sales.error)}</Notice>}

      {open.length > 0 && (
        <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4 max-sm:[&>*:nth-child(n+3)]:hidden">
          <StatTile label="Total a receber" value={formatBRL(total)} sub={`${open.length} venda(s)`} />
          <StatTile label="Vencido" tone={overdue.length ? 'danger' : undefined} value={formatBRL(sumParts((d) => d < today))} sub={`${overdue.length} venda(s)`} />
          <StatTile label="Vence em 7 dias" value={formatBRL(sumParts((d) => d >= today && d <= week))} sub={`${soon.length} venda(s)`} />
          <StatTile label="Sem data combinada" value={open.filter((s) => !s.dueDate).length} sub="combine uma data ao vender" />
        </div>
      )}
      {open.length > 0 && <Forecast sales={open} today={today} />}

      {open.length > 0 && (
        <FilterBar
          search={<SearchField value={search} onChange={setSearch} placeholder="Cliente ou produto" label="Buscar cliente" />}
          active={order !== 'due' ? 1 : 0}
          filters={
            <Select aria-label="Ordenar" value={order} onChange={(e) => setOrder(e.target.value as typeof order)}>
              <option value="due">Ordem: vencimento</option>
              <option value="amount">Ordem: maior valor</option>
              <option value="customer">Ordem: cliente</option>
            </Select>
          }
          chips={
            <Chips<Show>
              label="Mostrar"
              value={show}
              onChange={setShow}
              options={[
                { value: 'todas', label: 'Todas', count: debts.length },
                { value: 'late', label: 'Vencidas', count: count((d) => d.sales.some((s) => !!s.dueDate && s.dueDate < today)) },
                { value: 'week', label: 'Vence em 7 dias', count: count((d) => d.sales.some((s) => !!s.dueDate && s.dueDate >= today && s.dueDate <= week)) },
                { value: 'nodate', label: 'Sem data', count: count((d) => d.sales.some((s) => !s.dueDate)) },
              ]}
            />
          }
        />
      )}

      {sales.isLoading ? (
        <Loading />
      ) : !open.length ? (
        <Card>
          <Empty>Ninguém devendo. 🎉</Empty>
        </Card>
      ) : !list.length ? (
        <Card>
          <Empty>Ninguém com esse filtro.</Empty>
        </Card>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
          {list.map((d) => {
            const isOpen = expanded === d.id;
            const wa = remind(d);
            return (
              <li key={d.id}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setExpanded(isOpen ? null : d.id)}
                  className={cx('flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-card-2 lg:px-4', isOpen && 'bg-card-2')}
                >
                  <ChevronDown aria-hidden className={cx('size-4 shrink-0 text-muted transition-transform', isOpen ? 'rotate-0' : '-rotate-90')} />
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-sm font-semibold text-ink">{d.name}</strong>
                    <span className="block truncate text-xs text-muted">
                      {d.sales.length} venda(s) · desde {shortDate(d.since, today)}
                      {!d.due && ` · em aberto há ${daysOpen(d.since)} dias`}
                    </span>
                  </span>
                  <span className="hidden text-xs text-muted tabular-nums sm:block">{d.paid > 0 && `já pagou ${formatBRL(d.paid)}`}</span>
                  <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row-reverse sm:items-center sm:gap-3">
                    <strong className="text-sm text-ink tabular-nums">{formatBRL(d.balance)}</strong>
                    <DueTag due={d.due} today={today} />
                  </span>
                </button>
                {isOpen && (
                  <div className="border-t border-line bg-card-2/50 px-3.5 py-3 lg:px-4 lg:pl-11">
                    <ul className="grid gap-2">
                      {d.sales.map((s) => (
                        <li key={s.id} className="rounded-xl border border-line bg-card px-3 py-2.5 text-sm">
                          <div className="flex items-start gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-ink">Venda de {formatDate(s.date)}</span>
                                <DueTag due={s.dueDate} today={today} />
                              </div>
                              <p className="mt-0.5 text-xs text-muted">{s.items.map((i) => `${i.qty}× ${i.description}`).join(', ')}</p>
                            </div>
                            <div className="text-right">
                              <div className="font-semibold text-ink tabular-nums">{formatBRL(s.balanceCents)}</div>
                              <div className="text-xs text-muted tabular-nums">
                                <span className="block">de {formatBRL(s.totalCents)}</span>
                                {s.paidCents > 0 && <span className="block">pagou {formatBRL(s.paidCents)}</span>}
                              </div>
                            </div>
                            {canWrite && receiving !== s.id && (
                              <Button size="sm" onClick={() => setReceiving(s.id)}>
                                Receber
                              </Button>
                            )}
                          </div>
                          <InstallmentList installments={s.installments} today={today} className="mt-2" />
                          {receiving === s.id && <ReceiveForm sale={s} onDone={() => setReceiving(null)} />}
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {wa ? (
                        <a href={wa} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-lg border border-line-strong bg-card px-3 py-1.5 text-xs font-semibold text-ink hover:border-muted">
                          Cobrar no WhatsApp
                        </a>
                      ) : (
                        d.customerId && <span className="text-xs text-muted">Cadastre o WhatsApp da cliente para cobrar com um toque.</span>
                      )}
                      {d.customerId && (
                        <Link to={`/loja/clientes/${d.customerId}?aba=fiado`} className="text-xs font-semibold text-accent hover:underline">
                          Abrir ficha
                        </Link>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
