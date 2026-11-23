import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Button,
  Card,
  Empty,
  Input,
  Loading,
  Notice,
  PageHeader,
  Pill,
  SortTh,
  StatTile,
  cx,
  errorMessage,
  formatDate,
  formatMonth,
  matchesSearch,
  tableClass,
  tdClass,
  thClass,
  useSort,
} from '@familia/ui';
import { PAYMENT_LABEL, type Sale, formatBRL } from '../../shared';

const STATUS_RANK = { open: 0, paid: 1, canceled: 2 } as const;
import { todayBR } from '../api';
import { useBiz } from '../context';

export function Sales() {
  const { api, key, canWrite, business } = useBiz();
  const qc = useQueryClient();
  const [month, setMonth] = useState(todayBR().slice(0, 7));
  const sales = useQuery({ queryKey: [...key, 'sales', month], queryFn: () => api.sales({ month }) });
  const cancel = useMutation({ mutationFn: api.cancelSale, onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  const valid = (sales.data ?? []).filter((s) => s.status !== 'canceled');
  const revenue = valid.reduce((a, s) => a + s.totalCents, 0);
  const [search, setSearch] = useState('');
  const filtered = (sales.data ?? []).filter((s) =>
    matchesSearch(search, s.customerName ?? 'Balcão', PAYMENT_LABEL[s.paymentMethod], ...s.items.map((i) => i.description)),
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
  return (
    <>
      <PageHeader
        eyebrow={business.name}
        title="Vendas"
        description="Tudo o que foi vendido no mês. Cancelar devolve os produtos ao estoque."
        actions={<Input type="month" className="w-auto" value={month} onChange={(e) => setMonth(e.target.value || todayBR().slice(0, 7))} aria-label="Mês" />}
      />
      {(sales.isError || cancel.isError) && <Notice tone="error">{errorMessage(sales.error ?? cancel.error)}</Notice>}
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-3">
        <StatTile label={`Faturamento em ${formatMonth(month)}`} value={formatBRL(revenue)} sub={`${valid.length} vendas`} />
        <StatTile label="Recebido" value={formatBRL(valid.reduce((a, s) => a + s.paidCents, 0))} />
        <StatTile label="Em aberto (fiado)" value={formatBRL(valid.reduce((a, s) => a + s.balanceCents, 0))} />
      </div>
      <Card
        actions={
          <Input type="search" className="w-full sm:w-64" placeholder="Buscar cliente ou produto…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar venda" />
        }
      >
        {sales.isLoading ? (
          <Loading />
        ) : sorted.length ? (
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
                  <th className={thClass} />
                </tr>
              </thead>
              <tbody>
                {sorted.map((s) => (
                  <tr key={s.id} className={cx(s.status === 'canceled' && 'opacity-50')}>
                    <td className={cx(tdClass, 'text-ink-2 tabular-nums')}>{formatDate(s.date)}</td>
                    <td className={cx(tdClass, 'text-ink')}>{s.customerName ?? 'Balcão'}</td>
                    <td className={cx(tdClass, 'max-w-[320px] truncate text-ink-2')} title={s.items.map((i) => `${i.qty}× ${i.description}`).join(', ')}>
                      {s.items.map((i) => `${i.qty}× ${i.description}`).join(', ')}
                    </td>
                    <td className={cx(tdClass, 'text-ink-2')}>{PAYMENT_LABEL[s.paymentMethod]}</td>
                    <td className={cx(tdClass, 'text-right font-medium tabular-nums')}>{formatBRL(s.totalCents)}</td>
                    <td className={tdClass}>
                      {s.status === 'canceled' ? <Pill>Cancelada</Pill> : s.status === 'open' ? <Pill tone="warn">Deve {formatBRL(s.balanceCents)}</Pill> : <Pill tone="accent">✓ Paga</Pill>}
                    </td>
                    <td className={cx(tdClass, 'text-right')}>
                      {canWrite && s.status !== 'canceled' && (
                        <Button size="sm" variant="ghost" onClick={() => window.confirm('Cancelar esta venda? Os produtos voltam ao estoque.') && cancel.mutate(s.id)}>
                          Cancelar
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{search && sales.data?.length ? 'Nenhuma venda com essa busca.' : `Nenhuma venda em ${formatMonth(month)}.`}</Empty>
        )}
      </Card>
    </>
  );
}
