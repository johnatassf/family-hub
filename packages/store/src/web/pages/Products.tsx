import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, Fragment, useId, useState } from 'react';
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
  centsToInput,
  cx,
  errorMessage,
  matchesSearch,
  parseBRL,
  tableClass,
  tdClass,
  thClass,
  useSort,
} from '@familia/ui';
import { BRANDS, CATEGORIES, KIND_LABEL, type Product, type ProductKind, formatBRL, marginPct, suggestedPrice } from '../../shared';
import { BrandDot } from '../brands';
import { useBiz } from '../context';
import { RowMenu } from '../menu';
import { Modal } from '../modal';

type ProductSort = 'name' | 'brand' | 'category' | 'cost' | 'price' | 'margin' | 'stock' | 'sold';

const money = (s: string) => (s.trim() === '' ? null : parseBRL(s));
const intOrNull = (s: string) => (s.trim() === '' ? null : Number.parseInt(s, 10));

function ProductForm({ kind, product, onDone }: { kind: ProductKind; product?: Product; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const [name, setName] = useState(product?.name ?? '');
  const [brand, setBrand] = useState(product?.brand ?? (kind === 'product' ? 'Natura' : ''));
  const [category, setCategory] = useState(product?.category ?? (kind === 'kit' ? 'Kits e cestas' : kind === 'supply' ? 'Embalagens e insumos' : ''));
  const [cost, setCost] = useState(product?.costCents != null && kind !== 'kit' ? centsToInput(product.costCents) : '');
  const [price, setPrice] = useState(product?.priceCents != null ? centsToInput(product.priceCents) : '');
  const [stock, setStock] = useState(product?.stockQty != null ? String(product.stockQty) : '');
  const [min, setMin] = useState(product?.minStock != null ? String(product.minStock) : '');
  const [sku, setSku] = useState(product?.sku ?? '');
  const formId = useId();
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        sku: sku.trim() || null,
        brand: brand || null,
        category: category || null,
        priceCents: money(price),
        ...(kind !== 'kit' ? { costCents: money(cost), minStock: intOrNull(min) } : {}),
      };
      return product
        ? api.updateProduct(product.id, body)
        : api.createProduct({
            kind,
            ...body,
            ...(kind !== 'kit' ? { stockQty: intOrNull(stock) } : {}),
          });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...key, 'products'] });
      onDone();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) save.mutate();
  };
  const m = marginPct(money(cost), money(price));
  return (
    <Modal
      title={product ? `Editar ${product.name}` : `Novo ${KIND_LABEL[kind].toLowerCase()}`}
      onClose={onDone}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            {product ? 'Salvar' : 'Cadastrar'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Nome">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={120}
              placeholder={kind === 'kit' ? 'ex.: Cesta Dia das Mães' : kind === 'supply' ? 'ex.: Caixa presente M' : 'ex.: Kaiak Pulso 100ml'}
            />
          </Field>
        </div>
        {kind === 'product' && (
          <Field label="Código da marca" hint="Ajuda a conferir o pedido que chega.">
            <Input value={sku} onChange={(e) => setSku(e.target.value)} inputMode="numeric" maxLength={40} placeholder="ex.: 171117" />
          </Field>
        )}
        {kind === 'product' && (
          <Field label="Marca">
            <Select className="w-full" value={brand} onChange={(e) => setBrand(e.target.value)}>
              <option value="">—</option>
              {BRANDS.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Categoria">
          <Select className="w-full" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">—</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        {kind !== 'kit' && (
          <Field label="Custo unitário" hint={kind === 'product' ? 'Quanto você paga à marca.' : undefined}>
            <Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0,00" />
          </Field>
        )}
        {kind !== 'supply' && (
          <Field label="Preço de venda" hint={m !== null ? `Margem ${m.toLocaleString('pt-BR')}%` : undefined}>
            <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0,00" />
          </Field>
        )}
        {kind !== 'kit' && !product && (
          <Field label="Estoque atual" hint="Vazio = não controlar estoque.">
            <Input type="number" value={stock} onChange={(e) => setStock(e.target.value)} />
          </Field>
        )}
        {kind !== 'kit' && (
          <Field label="Avisar quando chegar a">
            <Input type="number" min={0} value={min} onChange={(e) => setMin(e.target.value)} placeholder="estoque mínimo" />
          </Field>
        )}
        {save.isError && <p className="text-sm text-danger sm:col-span-2">{errorMessage(save.error)}</p>}
      </form>
    </Modal>
  );
}

function StockForm({ product, onDone }: { product: Product; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [reason, setReason] = useState<'purchase' | 'adjust'>('purchase');
  const move = useMutation({
    mutationFn: () =>
      api.moveStock(product.id, {
        delta: Number.parseInt(qty, 10),
        reason,
        unitCostCents: reason === 'purchase' ? money(cost) : null,
      }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: [...key, 'products'] }), onDone()),
  });
  const formId = useId();
  return (
    <Modal
      title={`Estoque: ${product.name}`}
      onClose={onDone}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={move.isPending}>
            Lançar
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (Number.parseInt(qty, 10)) move.mutate();
        }}
      >
        <p className="text-sm text-muted">
          Hoje: {product.stockQty ?? 'não controla'} un.
          {product.costCents !== null && ` · custo médio ${formatBRL(product.costCents)}`}
        </p>
        <Segmented<'purchase' | 'adjust'>
          label="Tipo"
          value={reason}
          onChange={setReason}
          options={[
            { value: 'purchase', label: 'Entrada (compra)' },
            { value: 'adjust', label: 'Ajuste (+/−)' },
          ]}
        />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quantidade" hint={reason === 'adjust' ? 'Use − para tirar (ex.: -1).' : undefined}>
            <Input type="number" value={qty} onChange={(e) => setQty(e.target.value)} />
          </Field>
          {reason === 'purchase' && (
            <Field label="Custo unitário">
              <Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0,00" />
            </Field>
          )}
        </div>
        {move.isError && <p className="text-sm text-danger">{errorMessage(move.error)}</p>}
      </form>
    </Modal>
  );
}

function KitCard({ kit, catalog }: { kit: Product; catalog: Product[] }) {
  const { api, key, canWrite } = useBiz();
  const qc = useQueryClient();
  const [componentId, setComponentId] = useState('');
  const [qty, setQty] = useState('1');
  const [editing, setEditing] = useState(false);
  const comps = kit.components ?? [];
  const save = useMutation({
    mutationFn: (next: { componentId: string; qty: number }[]) => api.setComponents(kit.id, next),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...key, 'products'] }),
  });
  const options = catalog.filter((p) => p.kind !== 'kit' && p.active && !comps.some((c) => c.componentId === p.id));
  const m = marginPct(kit.costCents, kit.priceCents);
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-ink">{kit.name}</h3>
          <p className="mt-1 text-xs text-muted">
            Custo {kit.costCents !== null ? formatBRL(kit.costCents) : comps.length ? 'incompleto (falta custo de algum item)' : '—'} · Preço{' '}
            {kit.priceCents !== null ? formatBRL(kit.priceCents) : '—'}
            {m !== null && ` · margem ${m.toLocaleString('pt-BR')}%`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {kit.buildable != null && <Pill tone={kit.buildable > 0 ? 'accent' : 'danger'}>dá p/ montar {kit.buildable}</Pill>}
          {canWrite && (
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              Editar
            </Button>
          )}
        </div>
      </div>
      {kit.costCents !== null && (kit.priceCents === null || (m !== null && m < 30)) && (
        <p className="mt-2 text-xs text-warn">! Sugestão: para 40% de margem, venda por {formatBRL(suggestedPrice(kit.costCents, 40))}.</p>
      )}
      {editing && <ProductForm kind="kit" product={kit} onDone={() => setEditing(false)} />}
      <ul className="mt-3 grid gap-1.5 text-sm">
        {comps.map((c) => (
          <li key={c.componentId} className="flex items-center justify-between gap-2 border-b border-line/50 py-1">
            <span className="text-ink-2">
              {c.qty}× {c.name}
              {c.stockQty !== null && <span className="ml-1 text-xs text-muted">(estoque {c.stockQty})</span>}
            </span>
            <span className="flex items-center gap-2 tabular-nums">
              {c.costCents !== null ? formatBRL(c.costCents * c.qty) : <span className="text-xs text-warn">sem custo</span>}
              {canWrite && (
                <button
                  className="text-muted hover:text-danger"
                  aria-label={`Tirar ${c.name}`}
                  onClick={() =>
                    save.mutate(
                      comps
                        .filter((x) => x.componentId !== c.componentId)
                        .map((x) => ({
                          componentId: x.componentId,
                          qty: x.qty,
                        })),
                    )
                  }
                >
                  ×
                </button>
              )}
            </span>
          </li>
        ))}
        {!comps.length && <li className="text-xs text-muted">Monte o kit com produtos e embalagens: o custo e o estoque saem dos componentes.</li>}
      </ul>
      {canWrite && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!componentId) return;
            save.mutate([...comps.map((x) => ({ componentId: x.componentId, qty: x.qty })), { componentId, qty: Math.max(1, Number(qty) || 1) }]);
            setComponentId('');
            setQty('1');
          }}
        >
          <Select className="min-w-48 flex-1" value={componentId} onChange={(e) => setComponentId(e.target.value)} aria-label="Componente">
            <option value="">Adicionar item ao kit…</option>
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} {p.kind === 'supply' ? '(insumo)' : ''}
              </option>
            ))}
          </Select>
          <Input className="w-16" type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} aria-label="Quantidade" />
          <Button type="submit" size="sm" variant="outline" loading={save.isPending}>
            Adicionar
          </Button>
        </form>
      )}
      {save.isError && <p className="mt-2 text-xs text-danger">{errorMessage(save.error)}</p>}
    </Card>
  );
}

export function Products() {
  const { api, key, canWrite, business } = useBiz();
  const products = useQuery({
    queryKey: [...key, 'products'],
    queryFn: api.products,
  });
  const [tab, setTab] = useState<ProductKind>('product');
  // ➕ Novo produto (menu do celular) abre direto no cadastro: /loja/produtos?novo=1
  const [params, setParams] = useSearchParams();
  const creating = params.get('novo') === '1' && canWrite;
  const setCreating = (on: boolean) =>
    setParams((p) => (on ? p.set('novo', '1') : p.delete('novo'), p), {
      replace: true,
    });
  const [editing, setEditing] = useState<Product | null>(null);
  const [stocking, setStocking] = useState<Product | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const all = products.data ?? [];
  const ofTab = all.filter((p) => p.kind === tab);
  const categories = [...new Set(ofTab.map((p) => p.category).filter((c): c is string => Boolean(c)))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const filtered = ofTab.filter((p) => (!category || p.category === category) && matchesSearch(search, p.name, p.brand, p.category, p.sku));
  const {
    sorted: list,
    sort,
    setSort,
  } = useSort<Product, ProductSort>(
    filtered,
    {
      name: (p) => p.name,
      brand: (p) => p.brand,
      category: (p) => p.category,
      cost: (p) => p.costCents,
      price: (p) => p.priceCents,
      margin: (p) => marginPct(p.costCents, p.priceCents),
      stock: (p) => p.stockQty,
      sold: (p) => p.soldLast30 ?? 0,
    },
    { key: 'name', dir: 'asc' },
  );
  const th = { sort, onSort: setSort };
  const noCost = all.filter((p) => p.kind === 'product' && p.costCents === null).length;

  return (
    <>
      <PageHeader
        eyebrow={business.name}
        title="Produtos e kits"
        description="Produtos de revenda, kits e cestas montados por você, e insumos (caixas, laços, papel)."
        actions={canWrite && <Button onClick={() => setCreating(true)}>+ {KIND_LABEL[tab]}</Button>}
      />
      {products.isError && <Notice tone="error">{errorMessage(products.error)}</Notice>}
      {noCost > 0 && tab === 'product' && <Notice tone="warn">{noCost} produto(s) sem custo: o lucro e o custo dos kits ficam incompletos até você preencher.</Notice>}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented<ProductKind>
          label="Tipo"
          value={tab}
          onChange={(v) => (setTab(v), setCategory(''))}
          options={[
            {
              value: 'product',
              label: `Produtos (${all.filter((p) => p.kind === 'product').length})`,
            },
            {
              value: 'kit',
              label: `Kits e cestas (${all.filter((p) => p.kind === 'kit').length})`,
            },
            {
              value: 'supply',
              label: `Insumos (${all.filter((p) => p.kind === 'supply').length})`,
            },
          ]}
        />
        <Input type="search" className="w-full sm:w-64" placeholder="Buscar nome, marca…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar" />
        {categories.length > 0 && (
          <Select aria-label="Categoria" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Todas as categorias</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        )}
      </div>
      {creating && <ProductForm kind={tab} onDone={() => setCreating(false)} />}
      {editing && <ProductForm kind={editing.kind} product={editing} onDone={() => setEditing(null)} />}
      {stocking && <StockForm product={stocking} onDone={() => setStocking(null)} />}
      {products.isLoading ? (
        <Loading />
      ) : tab === 'kit' ? (
        list.length ? (
          <div className="grid gap-5 xl:grid-cols-2">
            {list.map((k) => (
              <KitCard key={k.id} kit={k} catalog={all} />
            ))}
          </div>
        ) : (
          <Card>
            <Empty>Nenhum kit ainda. Crie um (ex.: “Cesta Dia das Mães”) e adicione os produtos e a embalagem.</Empty>
          </Card>
        )
      ) : (
        <>
          {/* Celular: cartões; tocar abre a edição. */}
          <ul className="grid gap-2 lg:hidden">
            {list.map((p) => {
              const low = p.stockQty !== null && p.minStock !== null && p.stockQty <= p.minStock;
              return (
                <li key={p.id} className={cx('flex items-center gap-3 rounded-2xl border border-line bg-card p-3.5', !p.active && 'opacity-50')}>
                  <BrandDot brand={p.brand} />
                  <button type="button" disabled={!canWrite} onClick={() => setEditing(p)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-[15px] font-semibold text-ink">{p.name}</span>
                    <span className="text-xs text-muted">{[p.brand, p.sku, p.costCents !== null ? `custo ${formatBRL(p.costCents)}` : 'sem custo'].filter(Boolean).join(' · ')}</span>
                  </button>
                  <span className="text-right">
                    <span className="block font-semibold text-ink tabular-nums">{p.priceCents !== null ? formatBRL(p.priceCents) : '—'}</span>
                    <span className={cx('text-xs', low ? 'font-semibold text-danger' : 'text-muted')}>{p.stockQty !== null ? `${p.stockQty} em estoque` : 'sem controle'}</span>
                  </span>
                  {canWrite && (
                    <RowMenu
                      label={`Ações de ${p.name}`}
                      actions={[
                        {
                          label: 'Lançar estoque',
                          onSelect: () => setStocking(p),
                        },
                        { label: 'Editar', onSelect: () => setEditing(p) },
                      ]}
                    />
                  )}
                </li>
              );
            })}
            {!list.length && (
              <Card>
                <Empty>{ofTab.length ? 'Nenhum item com esse filtro.' : 'Nada cadastrado aqui ainda.'}</Empty>
              </Card>
            )}
          </ul>
          <Card className="hidden lg:block">
            {list.length ? (
              <div className="-mx-2 overflow-x-auto px-2">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <SortTh k="name" {...th}>
                        Nome
                      </SortTh>
                      {tab === 'product' && (
                        <SortTh k="brand" {...th}>
                          Marca
                        </SortTh>
                      )}
                      <SortTh k="category" {...th}>
                        Categoria
                      </SortTh>
                      <SortTh k="cost" {...th} first="desc" align="right">
                        Custo
                      </SortTh>
                      {tab === 'product' && (
                        <SortTh k="price" {...th} first="desc" align="right">
                          Preço
                        </SortTh>
                      )}
                      {tab === 'product' && (
                        <SortTh k="margin" {...th} first="desc" align="right">
                          Margem
                        </SortTh>
                      )}
                      <SortTh k="stock" {...th} align="right">
                        Estoque
                      </SortTh>
                      {tab === 'product' && (
                        <SortTh k="sold" {...th} first="desc" align="right">
                          Vendidos 30d
                        </SortTh>
                      )}
                      <th className={thClass} />
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((p) => {
                      const m = marginPct(p.costCents, p.priceCents);
                      const low = p.stockQty !== null && p.minStock !== null && p.stockQty <= p.minStock;
                      return (
                        <Fragment key={p.id}>
                          <tr className={cx(!p.active && 'opacity-50')}>
                            <td className={cx(tdClass, 'max-w-70 truncate text-ink')} title={p.notes ?? p.name}>
                              {p.name}
                            </td>
                            {tab === 'product' && <td className={cx(tdClass, 'text-ink-2')}>{p.brand ?? '—'}</td>}
                            <td className={cx(tdClass, 'text-ink-2')}>{p.category ?? '—'}</td>
                            <td className={cx(tdClass, 'text-right tabular-nums')}>{p.costCents !== null ? formatBRL(p.costCents) : <span className="text-warn">—</span>}</td>
                            {tab === 'product' && <td className={cx(tdClass, 'text-right tabular-nums')}>{p.priceCents !== null ? formatBRL(p.priceCents) : '—'}</td>}
                            {tab === 'product' && (
                              <td className={cx(tdClass, 'text-right tabular-nums', m !== null && m < 20 ? 'text-warn' : 'text-ink-2')}>{m !== null ? `${m.toLocaleString('pt-BR')}%` : '—'}</td>
                            )}
                            <td className={cx(tdClass, 'text-right tabular-nums', low ? 'text-danger' : 'text-ink-2')}>{p.stockQty ?? <span className="text-muted">não controla</span>}</td>
                            {tab === 'product' && <td className={cx(tdClass, 'text-right tabular-nums text-ink-2')}>{p.soldLast30 ?? 0}</td>}
                            <td className={cx(tdClass, 'text-right')}>
                              {canWrite && (
                                <RowMenu
                                  label={`Ações de ${p.name}`}
                                  actions={[
                                    {
                                      label: 'Lançar estoque',
                                      onSelect: () => setStocking(p),
                                    },
                                    {
                                      label: 'Editar',
                                      onSelect: () => setEditing(p),
                                    },
                                  ]}
                                />
                              )}
                            </td>
                          </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>{ofTab.length ? 'Nenhum item com esse filtro.' : 'Nada cadastrado aqui ainda.'}</Empty>
            )}
          </Card>
        </>
      )}
    </>
  );
}
