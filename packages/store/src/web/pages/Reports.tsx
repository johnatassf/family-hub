// Relatórios (#13): o que vendeu (produto, marca, categoria), quem comprou o quê e o estoque parado. Tudo exporta em CSV.
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { Card, Empty, FileText, FilterBar, Loading, Notice, PageHeader, SearchField, Select, SortTh, StatTile, cx, errorMessage, formatDate, matchesSearch, tableClass, tdClass, thClass, useSort } from '@familia/ui';
import { type ReportRow, type StoreReports, formatBRL, reportMargin, toCsv } from '../../shared';
import { BrandDot, NO_BRAND, useBrands } from '../brands';
import { useBiz } from '../context';
import { Tabs } from '../menu';
import { type PeriodChoice, PeriodPicker, thisMonth } from '../period';

type Aba = 'produtos' | 'marcas' | 'categorias' | 'clientes' | 'parado';

const reais = (cents: number) => Math.round(cents) / 100;
const pct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('pt-BR')}%`);

function download(name: string, csv: string) {
  // BOM para o Excel abrir com acentos.
  const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvFor(aba: Aba, r: StoreReports) {
  if (aba === 'produtos')
    return toCsv(
      ['Produto', 'Marca', 'Categoria', 'Quantidade', 'Vendido (R$)', 'Lucro (R$)', 'Margem (%)'],
      r.products.map((p) => [p.name, p.brand, p.category, p.qty, reais(p.revenueCents), reais(p.profitCents), reportMargin(p)]),
    );
  if (aba === 'marcas')
    return toCsv(['Marca', 'Quantidade', 'Vendido (R$)', 'Lucro (R$)', 'Margem (%)'], r.byBrand.map((b) => [b.brand, b.qty, reais(b.revenueCents), reais(b.profitCents), reportMargin(b)]));
  if (aba === 'categorias')
    return toCsv(['Categoria', 'Quantidade', 'Vendido (R$)', 'Lucro (R$)', 'Margem (%)'], r.byCategory.map((b) => [b.category, b.qty, reais(b.revenueCents), reais(b.profitCents), reportMargin(b)]));
  if (aba === 'clientes')
    return toCsv(['Cliente', 'Produto', 'Marca', 'Quantidade', 'Vezes', 'Valor (R$)'], r.customerProducts.map((c) => [c.customerName, c.name, c.brand, c.qty, c.times, reais(c.revenueCents)]));
  return toCsv(
    ['Produto', 'Marca', 'Estoque', 'Custo unitário (R$)', 'Parado (R$)', 'Última venda', 'Dias sem vender'],
    r.staleStock.map((s) => [s.name, s.brand, s.stockQty, s.costCents === null ? null : reais(s.costCents), reais(s.valueCents), s.lastSale, s.days]),
  );
}

type GroupRow = { name: string; qty: number; revenueCents: number; profitCents: number; costedRevenueCents: number; brand?: string | null };

const listClass = 'divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card';
const tableBox = 'overflow-x-auto rounded-2xl border border-line bg-card px-2';

function EmptyCard({ children }: { children: ReactNode }) {
  return (
    <Card>
      <Empty>{children}</Empty>
    </Card>
  );
}

/** Tabela de grupo (produto, marca ou categoria). Celular: linhas compactas. */
function GroupTable({ rows, label, withBrand }: { rows: GroupRow[]; label: string; withBrand?: boolean }) {
  const { sorted, sort, setSort } = useSort<GroupRow, 'name' | 'qty' | 'revenue' | 'profit' | 'margin'>(
    rows,
    { name: (r) => r.name, qty: (r) => r.qty, revenue: (r) => r.revenueCents, profit: (r) => r.profitCents, margin: (r) => reportMargin(r) },
    { key: 'revenue', dir: 'desc' },
  );
  const th = { sort, onSort: setSort };
  if (!rows.length) return <EmptyCard>Sem vendas no período.</EmptyCard>;
  return (
    <>
      <ul className={cx(listClass, 'lg:hidden')}>
        {sorted.map((r) => (
          <li key={`${r.name}-${r.brand ?? ''}`} className="flex items-center gap-3 px-3.5 py-2.5">
            {withBrand && <BrandDot brand={r.brand} />}
            <span className="min-w-0 flex-1">
              <strong className="block truncate text-sm font-semibold text-ink">{r.name}</strong>
              <span className="block truncate text-xs text-muted">
                {r.qty} un. · lucro {formatBRL(r.profitCents)} · margem {pct(reportMargin(r))}
              </span>
            </span>
            <strong className="shrink-0 text-sm text-ink tabular-nums">{formatBRL(r.revenueCents)}</strong>
          </li>
        ))}
      </ul>
      <div className={cx(tableBox, 'hidden lg:block')}>
        <table className={tableClass}>
          <thead>
            <tr>
              <SortTh k="name" {...th}>
                {label}
              </SortTh>
              {withBrand && <th className={thClass}>Marca</th>}
              <SortTh k="qty" {...th} first="desc" align="right">
                Qtd.
              </SortTh>
              <SortTh k="revenue" {...th} first="desc" align="right">
                Vendido
              </SortTh>
              <SortTh k="profit" {...th} first="desc" align="right">
                Lucro
              </SortTh>
              <SortTh k="margin" {...th} first="desc" align="right">
                Margem
              </SortTh>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const m = reportMargin(r);
              return (
                <tr key={`${r.name}-${r.brand ?? ''}`}>
                  <td className={cx(tdClass, 'max-w-80 truncate text-ink')}>{r.name}</td>
                  {withBrand && (
                    <td className={tdClass}>
                      <span className="flex items-center gap-1.5 text-ink-2">
                        <BrandDot brand={r.brand} />
                        {r.brand ?? '—'}
                      </span>
                    </td>
                  )}
                  <td className={cx(tdClass, 'text-right tabular-nums')}>{r.qty}</td>
                  <td className={cx(tdClass, 'text-right tabular-nums')}>{formatBRL(r.revenueCents)}</td>
                  <td className={cx(tdClass, 'text-right tabular-nums')}>{formatBRL(r.profitCents)}</td>
                  <td className={cx(tdClass, 'text-right tabular-nums', m !== null && m < 20 ? 'text-warn' : 'text-ink-2')}>
                    {pct(m)}
                    {r.costedRevenueCents < r.revenueCents && <span className="ml-1 text-xs text-muted" title="Parte das vendas sem custo cadastrado">*</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="px-3 pt-1 pb-3 text-xs text-muted">* margem só sobre o que tem custo cadastrado.</p>
      </div>
    </>
  );
}

function CustomerTable({ rows }: { rows: StoreReports['customerProducts'] }) {
  const [search, setSearch] = useState('');
  const list = rows.filter((r) => matchesSearch(search, r.customerName, r.name, r.brand));
  return (
    <>
      <FilterBar search={<SearchField value={search} onChange={setSearch} placeholder="Cliente ou produto" label="Buscar cliente ou produto" />} />
      {!list.length ? (
        <EmptyCard>Nada no período.</EmptyCard>
      ) : (
        <>
          <ul className={cx(listClass, 'lg:hidden')}>
            {list.slice(0, 300).map((r) => (
              <li key={`${r.customerId}-${r.productId ?? r.name}`}>
                <Link to={`/loja/clientes/${r.customerId}`} className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-card-2">
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-sm font-semibold text-ink">{r.customerName}</strong>
                    <span className="block truncate text-xs text-muted">
                      {r.qty}× {r.name} · {r.times} compra(s)
                    </span>
                  </span>
                  <strong className="shrink-0 text-sm text-ink tabular-nums">{formatBRL(r.revenueCents)}</strong>
                </Link>
              </li>
            ))}
          </ul>
          <div className={cx(tableBox, 'hidden lg:block')}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Cliente</th>
                  <th className={thClass}>Produto</th>
                  <th className={thClass}>Marca</th>
                  <th className={cx(thClass, 'text-right')}>Qtd.</th>
                  <th className={cx(thClass, 'text-right')}>Vezes</th>
                  <th className={cx(thClass, 'text-right')}>Valor</th>
                </tr>
              </thead>
              <tbody>
                {list.slice(0, 1000).map((r) => (
                  <tr key={`${r.customerId}-${r.productId ?? r.name}`}>
                    <td className={tdClass}>
                      <Link to={`/loja/clientes/${r.customerId}`} className="text-ink hover:underline">
                        {r.customerName}
                      </Link>
                    </td>
                    <td className={cx(tdClass, 'max-w-80 truncate text-ink-2')}>{r.name}</td>
                    <td className={cx(tdClass, 'text-ink-2')}>{r.brand ?? '—'}</td>
                    <td className={cx(tdClass, 'text-right tabular-nums')}>{r.qty}</td>
                    <td className={cx(tdClass, 'text-right tabular-nums')}>{r.times}</td>
                    <td className={cx(tdClass, 'text-right tabular-nums')}>{formatBRL(r.revenueCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function StaleTable({ rows, days }: { rows: StoreReports['staleStock']; days: number }) {
  if (!rows.length) return <EmptyCard>Nenhum produto com estoque parado há mais de {days} dias.</EmptyCard>;
  return (
    <>
      <ul className={cx(listClass, 'lg:hidden')}>
        {rows.map((r) => (
          <li key={r.productId} className="flex items-center gap-3 px-3.5 py-2.5">
            <BrandDot brand={r.brand} />
            <span className="min-w-0 flex-1">
              <strong className="block truncate text-sm font-semibold text-ink">{r.name}</strong>
              <span className="block truncate text-xs text-muted">
                {r.stockQty} un. · {r.lastSale ? `última venda ${formatDate(r.lastSale)} (${r.days} dias)` : 'nunca vendeu'}
              </span>
            </span>
            <strong className="shrink-0 text-sm text-ink tabular-nums">{r.costCents === null ? <span className="text-xs text-warn">sem custo</span> : formatBRL(r.valueCents)}</strong>
          </li>
        ))}
      </ul>
      <div className={cx(tableBox, 'hidden lg:block')}>
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Produto</th>
              <th className={thClass}>Marca</th>
              <th className={cx(thClass, 'text-right')}>Estoque</th>
              <th className={cx(thClass, 'text-right')}>Parado (custo)</th>
              <th className={thClass}>Última venda</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.productId}>
                <td className={cx(tdClass, 'max-w-80 truncate text-ink')}>{r.name}</td>
                <td className={cx(tdClass, 'text-ink-2')}>{r.brand ?? '—'}</td>
                <td className={cx(tdClass, 'text-right tabular-nums')}>{r.stockQty}</td>
                <td className={cx(tdClass, 'text-right tabular-nums')}>{r.costCents === null ? <span className="text-warn">sem custo</span> : formatBRL(r.valueCents)}</td>
                <td className={cx(tdClass, 'text-ink-2')}>{r.lastSale ? `${formatDate(r.lastSale)} · ${r.days} dias` : 'nunca vendeu'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Reports() {
  const { api, key } = useBiz();
  const brands = useBrands();
  const [period, setPeriod] = useState<PeriodChoice>(thisMonth);
  const [brand, setBrand] = useState('');
  const [aba, setAba] = useState<Aba>('produtos');
  const [staleDays, setStaleDays] = useState(60);
  const q = useQuery({
    queryKey: [...key, 'reports', period.from, period.to, brand, staleDays],
    queryFn: () => api.reports({ from: period.from, to: period.to, brand: brand || undefined, staleDays }),
  });
  const r = q.data;
  const total = r?.products.reduce((a, p) => a + p.revenueCents, 0) ?? 0;
  const profit = r?.products.reduce((a, p) => a + p.profitCents, 0) ?? 0;
  const costed = r?.products.reduce((a, p) => a + p.costedRevenueCents, 0) ?? 0;
  const stale = r?.staleStock.reduce((a, s) => a + s.valueCents, 0) ?? 0;
  const brandRows: GroupRow[] = (r?.byBrand ?? []).map((b) => ({ ...b, name: b.brand, brand: b.brand === NO_BRAND ? null : b.brand }));
  const categoryRows: GroupRow[] = (r?.byCategory ?? []).map((c) => ({ ...c, name: c.category }));
  const productRows: (GroupRow & ReportRow)[] = r?.products ?? [];

  return (
    <>
      <PageHeader
        title="Relatórios"
        actions={
          <>
            <PeriodPicker value={period} onChange={(p) => setPeriod(p ?? thisMonth())} />
            <Select aria-label="Marca" value={brand} onChange={(e) => setBrand(e.target.value)}>
              <option value="">Todas as marcas</option>
              {brands.all.map((b) => (
                <option key={b.id}>{b.name}</option>
              ))}
              <option>{NO_BRAND}</option>
            </Select>
            {r && (
              <button
                type="button"
                onClick={() => download(`${aba}-${period.from}-a-${period.to}.csv`, csvFor(aba, r))}
                className="inline-flex h-9.5 items-center gap-1.5 rounded-lg border border-line-strong bg-card px-3 text-sm font-semibold text-ink hover:border-accent"
              >
                <FileText aria-hidden className="size-4" />
                Baixar CSV
              </button>
            )}
          </>
        }
      />
      {q.isError && <Notice tone="error">{errorMessage(q.error)}</Notice>}
      {!r ? (
        <Loading />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <StatTile label={`Vendido · ${period.label}`} value={formatBRL(total)} sub={`${r.products.reduce((a, p) => a + p.qty, 0)} unidades`} />
            <StatTile label="Lucro bruto" value={formatBRL(profit)} sub={`margem ${pct(reportMargin({ profitCents: profit, costedRevenueCents: costed }))}`} />
            <StatTile label="Clientes que compraram" value={new Set(r.customerProducts.map((c) => c.customerId)).size} />
            <StatTile
              label="Estoque parado (custo)"
              tone={r.staleStock.length ? 'warn' : undefined}
              value={formatBRL(stale)}
              sub={`${r.staleStock.length} produto(s) há ${staleDays}+ dias`}
            />
          </div>
          <div className="mb-4">
            <Tabs<Aba>
              label="Relatório"
              value={aba}
              onChange={setAba}
              options={[
                { value: 'produtos', label: 'Produtos', count: r.products.length },
                { value: 'marcas', label: 'Marcas' },
                { value: 'categorias', label: 'Categorias' },
                { value: 'clientes', label: 'Clientes × produtos' },
                { value: 'parado', label: 'Estoque parado', count: r.staleStock.length },
              ]}
            />
          </div>
          {aba === 'produtos' ? (
            <GroupTable rows={productRows} label="Produto" withBrand />
          ) : aba === 'marcas' ? (
            <GroupTable rows={brandRows} label="Marca" />
          ) : aba === 'categorias' ? (
            <GroupTable rows={categoryRows} label="Categoria" />
          ) : aba === 'clientes' ? (
            <CustomerTable rows={r.customerProducts} />
          ) : (
            <>
              <FilterBar>
                <label className="flex items-center gap-2 text-sm text-ink-2">
                  Sem vender há mais de
                  <Select aria-label="Dias sem vender" value={String(staleDays)} onChange={(e) => setStaleDays(Number(e.target.value))}>
                    {[30, 60, 90, 180].map((d) => (
                      <option key={d} value={d}>
                        {d} dias
                      </option>
                    ))}
                  </Select>
                </label>
              </FilterBar>
              <StaleTable rows={r.staleStock} days={staleDays} />
            </>
          )}
        </>
      )}
    </>
  );
}
