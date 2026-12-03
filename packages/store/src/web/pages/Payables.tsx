import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useSearchParams } from 'react-router';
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
  Segmented,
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
import { type Payable, formatBRL } from '../../shared';
import { useBrands } from '../brands';
import { addDays, todayBR } from '../api';
import { BrandDot } from '../brands';
import { useBiz } from '../context';
import { type MenuAction, RowMenu } from '../menu';
import { Modal } from '../modal';

function NewPayable({ onDone }: { onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const formId = useId();
  const brands = useBrands();
  const [supplier, setSupplier] = useState(brands.active[0]?.name ?? 'Outra');
  const [other, setOther] = useState('');
  const [dueDate, setDueDate] = useState(todayBR());
  const [amount, setAmount] = useState('');
  const [installments, setInstallments] = useState('1');
  const [shared, setShared] = useState(false);
  const [notes, setNotes] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      const total = parseBRL(amount) ?? 0;
      const n = Math.max(1, Math.min(12, Number(installments) || 1));
      // Pedido parcelado em boletos: um boleto por mês, mesmo dia.
      const each = Math.floor(total / n);
      for (let i = 0; i < n; i++) {
        const due = new Date(`${dueDate}T12:00:00Z`);
        due.setUTCMonth(due.getUTCMonth() + i);
        await api.createPayable({
          supplier: supplier === 'Outra' ? other.trim() || 'Outro fornecedor' : supplier,
          dueDate: due.toISOString().slice(0, 10),
          amountCents: i === 0 ? total - each * (n - 1) : each,
          shared,
          notes: [notes.trim(), n > 1 ? `parcela ${i + 1}/${n}` : ''].filter(Boolean).join(' · ') || null,
        });
      }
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
          if (parseBRL(amount)) save.mutate();
        }}
      >
        <Field label="Fornecedor">
          <Select className="w-full" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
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
        <Field label="1º vencimento">
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
        </Field>
        <Field label="Em quantos boletos" hint="Um por mês.">
          <Input type="number" min={1} max={12} value={installments} onChange={(e) => setInstallments(e.target.value)} />
        </Field>
        <Field label="Observações">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="ex.: pedido ciclo 15" maxLength={200} />
        </Field>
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

function StatusPill({ p, today }: { p: Payable; today: string }) {
  if (p.status === 'paid') return <Pill tone="accent">✓ Pago{p.paidCents !== null && p.paidCents !== p.amountCents ? ` ${formatBRL(p.paidCents)}` : ''}</Pill>;
  if (p.dueDate < today) return <Pill tone="danger">✕ Vencido</Pill>;
  return <Pill>Em aberto</Pill>;
}

export function Payables() {
  const { api, key, canWrite, business } = useBiz();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<'open' | 'paid' | 'shared'>('open');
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
  const [search, setSearch] = useState('');
  const byTab = filter === 'shared' ? rows.filter((p) => p.shared) : rows.filter((p) => p.status === filter);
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
        eyebrow={business.name}
        title="Boletos e contas"
        description="Boletos dos pedidos às marcas e outras contas da loja. Marque os que são compartilhados."
        actions={canWrite && <Button onClick={() => setCreating(true)}>+ Boleto</Button>}
      />
      {(all.isError || reopen.isError || del.isError) && <Notice tone="error">{errorMessage(all.error ?? reopen.error ?? del.error)}</Notice>}
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Em aberto" value={formatBRL(open.reduce((a, p) => a + p.amountCents, 0))} sub={`${open.length} boleto(s)`} />
        <StatTile label="Próximos 30 dias" value={formatBRL(open.filter((p) => p.dueDate >= today && p.dueDate <= in30).reduce((a, p) => a + p.amountCents, 0))} />
        <StatTile
          label="Vencidos"
          value={formatBRL(open.filter((p) => p.dueDate < today).reduce((a, p) => a + p.amountCents, 0))}
          sub={<span className={open.some((p) => p.dueDate < today) ? 'text-danger' : ''}>{open.filter((p) => p.dueDate < today).length} boleto(s)</span>}
        />
        <StatTile label="Compartilhados em aberto" value={formatBRL(open.filter((p) => p.shared).reduce((a, p) => a + p.amountCents, 0))} />
      </div>
      {creating && <NewPayable onDone={() => setCreating(false)} />}
      {paying && <PayModal payable={paying} onDone={() => setPaying(null)} />}

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented
          label="Filtro"
          value={filter}
          onChange={(v) => {
            setFilter(v);
            setSort({ key: 'due', dir: v === 'paid' ? 'desc' : 'asc' });
          }}
          options={[
            { value: 'open', label: 'Em aberto' },
            { value: 'paid', label: 'Pagos' },
            { value: 'shared', label: 'Compartilhados' },
          ]}
        />
        <Input type="search" className="w-full sm:w-64" placeholder="Buscar fornecedor…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar boleto" />
      </div>

      {all.isLoading ? (
        <Loading />
      ) : !list.length ? (
        <Card>
          <Empty>{search && byTab.length ? 'Nenhum boleto com essa busca.' : 'Nada aqui.'}</Empty>
        </Card>
      ) : (
        <>
          {/* Celular: cartões. */}
          <ul className="grid gap-2 lg:hidden">
            {list.map((p) => {
              const late = p.status === 'open' && p.dueDate < today;
              return (
                <li key={p.id} className="flex items-center gap-3 rounded-2xl border border-line bg-card p-3.5">
                  <BrandDot brand={p.supplier} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-ink">
                      {p.supplier} {p.shared && <Pill tone="accent">compartilhado</Pill>}
                    </span>
                    <span className={cx('text-xs', late ? 'font-semibold text-danger' : 'text-muted')}>
                      vence {formatDate(p.dueDate)}
                      {p.notes && <span className="text-muted"> · {p.notes}</span>}
                    </span>
                  </span>
                  <span className="grid justify-items-end gap-1">
                    <strong className="text-ink tabular-nums">{formatBRL(p.amountCents)}</strong>
                    <StatusPill p={p} today={today} />
                  </span>
                  {canWrite && <RowMenu label={`Ações do boleto ${p.supplier}`} actions={actions(p)} />}
                </li>
              );
            })}
          </ul>

          {/* Computador: tabela com menu ⋯. */}
          <Card className="hidden lg:block">
            <div className="-mx-2 overflow-x-auto px-2">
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
          </Card>
        </>
      )}
    </>
  );
}
