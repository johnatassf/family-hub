import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Button,
  Card,
  ChevronDown,
  Empty,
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
  StatTile,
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
} from '@familia/ui';
import { type Payable, formatBRL, scheduleDates } from '../../shared';
import { useBrands } from '../brands';
import { addDays, todayBR } from '../api';
import { BrandDot } from '../brands';
import { useBiz } from '../context';
import { DueTag } from '../due';
import { Chips, type MenuAction, RowMenu } from '../menu';
import { InstallmentsField, autoPlan, installmentsError, installmentsInput, useBillEvery } from '../installments';
import { Modal } from '../modal';

function NewPayable({ onDone }: { onDone: () => void }) {
  const { api, key, business } = useBiz();
  const qc = useQueryClient();
  const formId = useId();
  const brands = useBrands();
  const [supplier, setSupplier] = useState(brands.active[0]?.name ?? 'Outra');
  const [other, setOther] = useState('');
  const [amount, setAmount] = useState('');
  const [shared, setShared] = useState(false);
  const [notes, setNotes] = useState('');
  const name = supplier === 'Outra' ? other.trim() || 'Outro fornecedor' : supplier;
  // Parcelas (#42): o intervalo é lembrado por fornecedor (Natura: a cada 27 dias).
  const [every, setEvery] = useBillEvery(business.id, name);
  const [plan, setPlan] = useState(() => autoPlan([todayBR()]));
  // Outro fornecedor, outro intervalo: as datas seguem o intervalo dele (os valores ficam).
  useEffect(() => {
    setPlan((p) => (p[0]?.dueDate ? scheduleDates(p[0].dueDate, p.length, every).map((dueDate, k) => ({ ...p[k]!, dueDate })) : p));
  }, [every]);
  const total = parseBRL(amount) ?? 0;
  const planError = total > 0 ? installmentsError(plan, total) : null;
  const save = useMutation({
    mutationFn: () => {
      const n = plan.length;
      return api.createPayables(
        installmentsInput(plan, total).map((p, i) => ({
          supplier: name,
          dueDate: p.dueDate,
          amountCents: p.amountCents,
          shared,
          notes: [notes.trim(), n > 1 ? `parcela ${i + 1}/${n}` : ''].filter(Boolean).join(' · ') || null,
        })),
      );
    },
    onSuccess: () => (qc.invalidateQueries({ queryKey: key }), onDone()),
  });
  return (
    <Modal
      title="Novo boleto"
      onClose={onDone}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={save.isPending} disabled={!total || Boolean(planError)}>
            {plan.length > 1 ? `Salvar ${plan.length} boletos` : 'Salvar'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (total && !planError) save.mutate();
        }}
      >
        <Field label="Fornecedor">
          <Select
            className="w-full"
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
          >
            {[...brands.active.map((b) => b.name).filter((b) => b !== 'Própria'), 'Outra'].map((b) => (
              <option key={b}>{b}</option>
            ))}
          </Select>
        </Field>
        {supplier === 'Outra' ? (
          <Field label="Qual">
            <Input value={other} onChange={(e) => setOther(e.target.value)} maxLength={80} />
          </Field>
        ) : (
          <span className="hidden sm:block" />
        )}
        <Field label="Valor total">
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" required />
        </Field>
        <Field label="Observações">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="ex.: pedido ciclo 15" maxLength={200} />
        </Field>
        <div className="sm:col-span-2">
          <InstallmentsField
            totalCents={total}
            plan={plan}
            onChange={setPlan}
            every={every}
            onEveryChange={setEvery}
            countLabel="Em quantos boletos"
            firstLabel="1º vencimento"
          />
          {plan.length > 1 && <p className="mt-1.5 text-xs text-muted">Confira as datas com o boleto da marca antes de salvar.</p>}
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm text-ink-2 sm:col-span-2">
          <input type="checkbox" className="size-4" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Boleto compartilhado (dividido com outra pessoa)
        </label>
        {save.isError && <p className="text-sm text-danger sm:col-span-2">{errorMessage(save.error)}</p>}
      </form>
    </Modal>
  );
}

function PayModal({ payable, onDone }: { payable: Payable; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const formId = useId();
  const [value, setValue] = useState(centsToInput(payable.amountCents));
  const pay = useMutation({
    mutationFn: () => api.updatePayable(payable.id, { status: 'paid', paidCents: parseBRL(value) ?? payable.amountCents }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: key }), onDone()),
  });
  return (
    <Modal
      title={`Pagar boleto ${payable.supplier}`}
      onClose={onDone}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={pay.isPending}>
            Marcar como pago
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          pay.mutate();
        }}
      >
        <p className="text-sm text-muted">
          Vence {formatDate(payable.dueDate)} · {formatBRL(payable.amountCents)}
          {payable.notes && ` · ${payable.notes}`}
        </p>
        <Field label="Valor pago" hint="Mude se pagou com juros ou desconto.">
          <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        {pay.isError && <p className="text-sm text-danger">{errorMessage(pay.error)}</p>}
      </form>
    </Modal>
  );
}

type Filter = 'open' | 'late' | 'paid' | 'shared';

function StatusPill({ p, today }: { p: Payable; today: string }) {
  if (p.status === 'paid') return <Pill tone="accent">✓ Pago{p.paidCents !== null && p.paidCents !== p.amountCents ? ` ${formatBRL(p.paidCents)}` : ''}</Pill>;
  if (p.dueDate < today) return <Pill tone="danger">✕ Vencido</Pill>;
  return <Pill>Em aberto</Pill>;
}

export function Payables() {
  const { api, key, canWrite } = useBiz();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>('open');
  const [expanded, setExpanded] = useState<string | null>(null);
  const creating = params.get('novo') === '1' && canWrite;
  const setCreating = (on: boolean) => setParams((p) => (on ? p.set('novo', '1') : p.delete('novo'), p), { replace: true });
  const [paying, setPaying] = useState<Payable | null>(null);
  const all = useQuery({ queryKey: [...key, 'payables'], queryFn: () => api.payables() });
  const reopen = useMutation({ mutationFn: (id: string) => api.updatePayable(id, { status: 'open' }), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  const del = useMutation({ mutationFn: api.deletePayable, onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  const today = todayBR();
  const in30 = addDays(today, 30);
  const rows = all.data ?? [];
  const open = rows.filter((p) => p.status === 'open');
  const late = open.filter((p) => p.dueDate < today);
  const openTotal = open.reduce((a, p) => a + p.amountCents, 0);
  const [search, setSearch] = useState('');
  const inTab = (f: Filter) => (f === 'shared' ? rows.filter((p) => p.shared) : f === 'late' ? late : rows.filter((p) => p.status === f));
  const byTab = inTab(filter);
  const { sorted: list, sort, setSort } = useSort<Payable, 'due' | 'supplier' | 'amount' | 'status' | 'notes'>(
    byTab.filter((p) => matchesSearch(search, p.supplier, p.notes)),
    {
      due: (p) => p.dueDate,
      supplier: (p) => p.supplier,
      amount: (p) => p.amountCents,
      // Vencidos primeiro, depois em aberto, depois pagos.
      status: (p) => (p.status === 'paid' ? 2 : p.dueDate < today ? 0 : 1),
      notes: (p) => p.notes,
    },
    // Em aberto: o que vence primeiro no topo. Pagos: os mais recentes no topo.
    { key: 'due', dir: filter === 'paid' ? 'desc' : 'asc' },
  );
  const th = { sort, onSort: setSort };
  const actions = (p: Payable): MenuAction[] =>
    p.status === 'open'
      ? [
          { label: 'Marcar como pago', onSelect: () => setPaying(p) },
          { label: 'Apagar', danger: true, onSelect: () => window.confirm('Apagar este boleto?') && del.mutate(p.id) },
        ]
      : [{ label: 'Reabrir', onSelect: () => reopen.mutate(p.id) }];

  return (
    <>
      <PageHeader
        title="Boletos e contas"
        description={all.data ? (open.length ? `${open.length} em aberto · ${formatBRL(openTotal)}${late.length ? ` · ${late.length} vencido(s)` : ''}` : 'Nenhum boleto em aberto') : undefined}
        actions={
          canWrite && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-110"
            >
              <Plus aria-hidden className="size-4" strokeWidth={2.4} />
              Novo boleto
            </button>
          )
        }
      />
      {(all.isError || reopen.isError || del.isError) && <Notice tone="error">{errorMessage(all.error ?? reopen.error ?? del.error)}</Notice>}
      <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatTile label="Em aberto" value={formatBRL(openTotal)} sub={`${open.length} boleto(s)`} />
        <StatTile label="Próximos 30 dias" value={formatBRL(open.filter((p) => p.dueDate >= today && p.dueDate <= in30).reduce((a, p) => a + p.amountCents, 0))} />
        <StatTile label="Vencidos" tone={late.length ? 'danger' : undefined} value={formatBRL(late.reduce((a, p) => a + p.amountCents, 0))} sub={`${late.length} boleto(s)`} />
        <StatTile label="Compartilhados em aberto" value={formatBRL(open.filter((p) => p.shared).reduce((a, p) => a + p.amountCents, 0))} />
      </div>
      {creating && <NewPayable onDone={() => setCreating(false)} />}
      {paying && <PayModal payable={paying} onDone={() => setPaying(null)} />}

      <FilterBar
        search={<SearchField value={search} onChange={setSearch} placeholder="Fornecedor ou observação" label="Buscar boleto" />}
        chips={
          <Chips<Filter>
            label="Situação"
            value={filter}
            onChange={(v) => {
              setFilter(v);
              setSort({ key: 'due', dir: v === 'paid' ? 'desc' : 'asc' });
            }}
            options={[
              { value: 'open', label: 'Em aberto', count: open.length },
              { value: 'late', label: 'Vencidos', count: late.length },
              { value: 'paid', label: 'Pagos', count: inTab('paid').length },
              { value: 'shared', label: 'Compartilhados', count: inTab('shared').length },
            ]}
          />
        }
      />

      {all.isLoading ? (
        <Loading />
      ) : !list.length ? (
        <Card>
          <Empty>{search && byTab.length ? 'Nenhum boleto com essa busca.' : 'Nada aqui.'}</Empty>
        </Card>
      ) : (
        <>
          {/* Celular: linhas compactas; tocar abre os detalhes e as ações. */}
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card lg:hidden">
            {list.map((p) => {
              const isOpen = expanded === p.id;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setExpanded(isOpen ? null : p.id)}
                    className={cx('flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-card-2', isOpen && 'bg-card-2')}
                  >
                    <BrandDot brand={p.supplier} />
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate text-sm font-semibold text-ink">{p.supplier}</strong>
                      <span className="block truncate text-xs text-muted">
                        {[p.shared ? 'compartilhado' : null, p.notes].filter(Boolean).join(' · ') || `vence ${formatDate(p.dueDate)}`}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <strong className="text-sm text-ink tabular-nums">{formatBRL(p.amountCents)}</strong>
                      {p.status === 'open' ? <DueTag due={p.dueDate} today={today} /> : <StatusPill p={p} today={today} />}
                    </span>
                    <ChevronDown aria-hidden className={cx('size-4 shrink-0 text-muted transition-transform', isOpen && 'rotate-180')} />
                  </button>
                  {isOpen && (
                    <div className="border-t border-line bg-card-2/50 px-3.5 py-3 text-sm">
                      <p className="text-xs text-muted">
                        Vence {formatDate(p.dueDate)}
                        {p.status === 'paid' && p.paidCents !== null && ` · pago ${formatBRL(p.paidCents)}`}
                        {p.shared && ' · compartilhado'}
                      </p>
                      {p.notes && <p className="mt-1 text-ink-2">{p.notes}</p>}
                      {canWrite && (
                        <div className="mt-2.5 flex flex-wrap gap-2">
                          {actions(p).map((a) => (
                            <Button key={a.label} size="sm" variant={a.danger ? 'danger' : 'primary'} onClick={a.onSelect}>
                              {a.label}
                            </Button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {/* Computador: tabela com menu ⋯. */}
          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-card px-2 lg:block">
            <table className={tableClass}>
              <thead>
                <tr>
                  <SortTh k="due" {...th}>
                    Vencimento
                  </SortTh>
                  <SortTh k="supplier" {...th}>
                    Fornecedor
                  </SortTh>
                  <SortTh k="amount" {...th} first="desc" align="right">
                    Valor
                  </SortTh>
                  <SortTh k="status" {...th}>
                    Situação
                  </SortTh>
                  <SortTh k="notes" {...th}>
                    Observações
                  </SortTh>
                  <th className={thClass}>
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((p) => {
                  const late = p.status === 'open' && p.dueDate < today;
                  return (
                    <tr key={p.id}>
                      <td className={cx(tdClass, 'tabular-nums', late ? 'text-danger' : 'text-ink-2')}>{formatDate(p.dueDate)}</td>
                      <td className={cx(tdClass, 'text-ink')}>
                        <span className="flex items-center gap-2">
                          <BrandDot brand={p.supplier} /> {p.supplier} {p.shared && <Pill tone="accent">compartilhado</Pill>}
                        </span>
                      </td>
                      <td className={cx(tdClass, 'text-right font-medium tabular-nums')}>{formatBRL(p.amountCents)}</td>
                      <td className={tdClass}>
                        <StatusPill p={p} today={today} />
                      </td>
                      <td className={cx(tdClass, 'max-w-55 truncate text-ink-2')} title={p.notes ?? ''}>
                        {p.notes ?? ''}
                      </td>
                      <td className={cx(tdClass, 'text-right')}>{canWrite && <RowMenu label={`Ações do boleto ${p.supplier}`} actions={actions(p)} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
