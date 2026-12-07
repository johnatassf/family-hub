import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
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
  ScanText,
  SearchField,
  Segmented,
  Select,
  SortTh,
  centsToInput,
  cx,
  errorMessage,
  inputClass,
  matchesSearch,
  parseBRL,
  tableClass,
  tdClass,
  thClass,
  useSort,
} from '@familia/ui';
import { CATEGORIES, KIND_LABEL, type Product, type ProductKind, formatBRL, marginPct, suggestedPrice } from '../../shared';
import { shrinkImage } from '../api';
import { BrandDot, brandOptions, useBrands } from '../brands';
import { useBiz } from '../context';
import { Chips, RowMenu, Tabs } from '../menu';
import { ImportNoteModal } from '../importNote';
import { Modal } from '../modal';

type ProductSort = 'name' | 'brand' | 'category' | 'cost' | 'price' | 'margin' | 'stock' | 'sold';

const money = (s: string) => (s.trim() === '' ? null : parseBRL(s));
const intOrNull = (s: string) => (s.trim() === '' ? null : Number.parseInt(s, 10));

function useSettings() {
  const { api, key } = useBiz();
  return useQuery({ queryKey: [...key, 'settings'], queryFn: api.settings, staleTime: 5 * 60_000 }).data;
}

/** Foto do produto: mostra, troca (reduzida no aparelho) ou tira. */
function ProductPhoto({ product }: { product: Product }) {
  const { api, key, canWrite } = useBiz();
  const qc = useQueryClient();
  const photo = useQuery({
    queryKey: [...key, 'photo', product.id],
    queryFn: async () => URL.createObjectURL(await api.photo(product.id)),
    enabled: Boolean(product.hasPhoto),
    staleTime: Infinity,
  });
  const done = () => {
    qc.invalidateQueries({ queryKey: [...key, 'products'] });
    qc.removeQueries({ queryKey: [...key, 'photo', product.id] });
  };
  const upload = useMutation({ mutationFn: async (file: File) => api.setPhoto(product.id, await shrinkImage(file)), onSuccess: done });
  const remove = useMutation({ mutationFn: () => api.removePhoto(product.id), onSuccess: done });
  const busy = upload.isPending || remove.isPending;
  return (
    <div className="flex items-center gap-3 sm:col-span-2">
      <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-card-2 text-xs text-muted">
        {product.hasPhoto && photo.data ? <img src={photo.data} alt={product.name} className="size-full object-cover" /> : 'sem foto'}
      </div>
      {canWrite && (
        <div className="grid gap-1.5">
          <label className={cx('inline-flex min-h-9 cursor-pointer items-center rounded-lg border border-line-strong px-3 text-sm font-semibold text-ink hover:border-accent', busy && 'opacity-60')}>
            {upload.isPending ? 'Enviando…' : product.hasPhoto ? 'Trocar foto' : 'Pôr foto'}
            <input type="file" accept="image/*" className="sr-only" disabled={busy} onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
          </label>
          {product.hasPhoto && (
            <button type="button" className="text-left text-xs text-muted hover:text-danger" disabled={busy} onClick={() => remove.mutate()}>
              Tirar foto
            </button>
          )}
          {(upload.isError || remove.isError) && <span className="text-xs text-danger">{errorMessage(upload.error ?? remove.error)}</span>}
        </div>
      )}
    </div>
  );
}

const splitAliases = (s: string) =>
  s
    .split(/\n|;/)
    .map((a) => a.trim())
    .filter(Boolean);

function ProductForm({ kind, product, onDone }: { kind: ProductKind; product?: Product; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const brands = useBrands();
  const settings = useSettings();
  const [name, setName] = useState(product?.name ?? '');
  const [brand, setBrand] = useState(product?.brand ?? '');
  const [category, setCategory] = useState(product?.category ?? (kind === 'kit' ? 'Kits e cestas' : kind === 'supply' ? 'Embalagens e insumos' : ''));
  const [cost, setCost] = useState(product?.costCents != null && kind !== 'kit' ? centsToInput(product.costCents) : '');
  const [price, setPrice] = useState(product?.priceCents != null ? centsToInput(product.priceCents) : '');
  const [stock, setStock] = useState(product?.stockQty != null ? String(product.stockQty) : '');
  const [min, setMin] = useState(product?.minStock != null ? String(product.minStock) : '');
  const [sku, setSku] = useState(product?.sku ?? '');
  const [size, setSize] = useState(product?.size ?? '');
  const [duration, setDuration] = useState(product?.durationDays != null ? String(product.durationDays) : '');
  const [aliases, setAliases] = useState((product?.aliases ?? []).join('\n'));
  const formId = useId();
  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name: name.trim(),
        sku: sku.trim() || null,
        brand: brand || null,
        category: category || null,
        priceCents: money(price),
        ...(kind !== 'kit' ? { costCents: money(cost), minStock: intOrNull(min) } : {}),
        ...(kind === 'product' ? { size: size.trim() || null, durationDays: intOrNull(duration) } : {}),
      };
      if (!product) return api.createProduct({ kind, ...body, ...(kind !== 'kit' ? { stockQty: intOrNull(stock) } : {}) });
      await api.updateProduct(product.id, body);
      const next = splitAliases(aliases);
      if (kind === 'product' && next.join('\n') !== (product.aliases ?? []).join('\n')) await api.setAliases(product.id, next);
      return { id: product.id };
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
  const categoryDays = category ? settings?.categoryDays[category] : undefined;
  const durationHint = [
    product?.learnedDays ? `As clientes recompram a cada ~${product.learnedDays} dias.` : null,
    categoryDays ? `Vazio = ${categoryDays} dias (padrão de ${category}).` : 'Para avisar a recompra.',
  ]
    .filter(Boolean)
    .join(' ');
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
            {product ? (product.needsReview ? 'Salvar e marcar conferido' : 'Salvar') : 'Cadastrar'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {product?.needsReview && (
          <div className="sm:col-span-2">
            <Notice tone="warn">Cadastrado sozinho (nota, revista ou planilha). Confira nome, marca, código e preço e salve.</Notice>
          </div>
        )}
        {product && kind === 'product' && <ProductPhoto product={product} />}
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
          <Field label="Marca">
            <Select className="w-full" value={brand} onChange={(e) => setBrand(e.target.value)}>
              <option value="">—</option>
              {brandOptions(brands.all, product?.brand).map((b) => (
                <option key={b}>{b}</option>
              ))}
            </Select>
          </Field>
        )}
        {kind === 'product' && (
          <Field label="Código da marca" hint="O da revista. Ajuda a conferir o pedido que chega.">
            <Input value={sku} onChange={(e) => setSku(e.target.value)} inputMode="numeric" maxLength={40} placeholder="ex.: 171117" />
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
        {kind === 'product' && (
          <Field label="Tamanho">
            <Input value={size} onChange={(e) => setSize(e.target.value)} maxLength={40} placeholder="ex.: 100 ml" />
          </Field>
        )}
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
        {kind === 'product' && (
          <Field label="Dura quantos dias" hint={durationHint}>
            <Input type="number" min={1} max={730} value={duration} onChange={(e) => setDuration(e.target.value)} placeholder={product?.learnedDays ? String(product.learnedDays) : 'ex.: 30'} />
          </Field>
        )}
        {product && kind === 'product' && (
          <div className="sm:col-span-2">
            <Field label="Outros nomes (um por linha)" hint="Como aparece na nota ou na revista. A próxima leitura acha o produto sozinha.">
              <textarea className={cx(inputClass, 'min-h-20')} value={aliases} onChange={(e) => setAliases(e.target.value)} maxLength={3000} />
            </Field>
          </div>
        )}
        {product?.promo && (
          <p className="text-sm text-ink-2 sm:col-span-2">
            Na revista ({product.promo.catalogTitle}
            {product.promo.page ? `, pág. ${product.promo.page}` : ''}): {product.promo.priceCents !== null ? formatBRL(product.promo.priceCents) : 'promoção'}
            {product.promo.regularPriceCents !== null && <> (de {formatBRL(product.promo.regularPriceCents)})</>}
            {product.promo.promoText && ` · ${product.promo.promoText}`}
          </p>
        )}
        {save.isError && <p className="text-sm text-danger sm:col-span-2">{errorMessage(save.error)}</p>}
      </form>
    </Modal>
  );
}

/** Junta um produto duplicado em outro: vendas, pedidos e estoque passam para o escolhido. */
function MergeModal({ product, all, onDone }: { product: Product; all: Product[]; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [into, setInto] = useState('');
  const options = all.filter((p) => p.id !== product.id && p.kind === product.kind && p.kind !== 'kit' && matchesSearch(search, p.name, p.brand, p.sku, ...(p.aliases ?? []))).slice(0, 50);
  const target = all.find((p) => p.id === into);
  const merge = useMutation({
    mutationFn: () => api.mergeProduct(product.id, into),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key });
      onDone();
    },
  });
  return (
    <Modal
      title={`Juntar “${product.name}”`}
      onClose={onDone}
      tall
      footer={
        <>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancelar
          </Button>
          <Button type="button" disabled={!into} loading={merge.isPending} onClick={() => merge.mutate()}>
            Juntar
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-sm text-ink-2">
          Use quando o mesmo produto foi cadastrado duas vezes. Vendas, pedidos, estoque (somado) e revista passam para o escolhido; “{product.name}” vira um outro nome dele e some
          da lista.
        </p>
        <Input type="search" placeholder="Buscar o produto certo…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar produto" />
        <ul className="grid max-h-72 gap-1 overflow-y-auto">
          {options.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => setInto(p.id)}
                aria-pressed={into === p.id}
                className={cx('flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm', into === p.id ? 'border-accent bg-card-2' : 'border-line hover:border-accent')}
              >
                <BrandDot brand={p.brand} />
                <span className="min-w-0 flex-1 truncate text-ink">{p.name}</span>
                <span className="text-xs text-muted">{[p.sku, p.stockQty !== null ? `${p.stockQty} un.` : null].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
          {!options.length && <li className="text-sm text-muted">Nenhum produto encontrado.</li>}
        </ul>
        {target && (
          <Notice tone="warn">
            “{product.name}” será juntado em “{target.name}”. Não dá para desfazer.
          </Notice>
        )}
        {merge.isError && <p className="text-sm text-danger">{errorMessage(merge.error)}</p>}
      </div>
    </Modal>
  );
}

/** Selo de oferta da revista. */
function PromoPill({ p }: { p: Product }) {
  if (!p.promo) return null;
  return (
    <span title={`${p.promo.catalogTitle}${p.promo.promoText ? ` · ${p.promo.promoText}` : ''}`}>
      <Pill tone="accent">{p.promo.discountPct ? `revista −${p.promo.discountPct}%` : 'na revista'}</Pill>
    </span>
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

/** Kit em linha compacta: tocar abre a composição, com o botão de editar e o campo de adicionar item. */
function KitRow({ kit, catalog, open, onToggle }: { kit: Product; catalog: Product[]; open: boolean; onToggle: () => void }) {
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
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={cx('flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-card-2 lg:px-4', open && 'bg-card-2')}
      >
        <ChevronDown aria-hidden className={cx('size-4 shrink-0 text-muted transition-transform', open ? 'rotate-0' : '-rotate-90')} />
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-sm font-semibold text-ink">{kit.name}</strong>
          <span className="block truncate text-xs text-muted">
            {comps.length ? `${comps.length} item(ns)` : 'sem itens'} · custo {kit.costCents !== null ? formatBRL(kit.costCents) : comps.length ? 'incompleto' : '—'}
            {m !== null && ` · margem ${m.toLocaleString('pt-BR')}%`}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <strong className="text-sm text-ink tabular-nums">{kit.priceCents !== null ? formatBRL(kit.priceCents) : '—'}</strong>
          {kit.buildable != null && <Pill tone={kit.buildable > 0 ? 'accent' : 'danger'}>dá p/ montar {kit.buildable}</Pill>}
        </span>
      </button>
      {open && (
        <div className="border-t border-line bg-card-2/50 px-3.5 py-3 lg:px-4 lg:pl-11">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="text-xs text-muted">
              Custo {kit.costCents !== null ? formatBRL(kit.costCents) : comps.length ? 'incompleto (falta custo de algum item)' : '—'} · Preço{' '}
              {kit.priceCents !== null ? formatBRL(kit.priceCents) : '—'}
              {m !== null && ` · margem ${m.toLocaleString('pt-BR')}%`}
            </p>
            {canWrite && (
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                Editar kit
              </Button>
            )}
          </div>
          {kit.costCents !== null && (kit.priceCents === null || (m !== null && m < 30)) && (
            <p className="mt-2 text-xs text-warn">! Sugestão: para 40% de margem, venda por {formatBRL(suggestedPrice(kit.costCents, 40))}.</p>
          )}
          <ul className="mt-2 divide-y divide-line/70 rounded-xl border border-line bg-card px-3 text-sm">
            {comps.map((c) => (
              <li key={c.componentId} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0 text-ink-2">
                  {c.qty}× {c.name}
                  {c.stockQty !== null && <span className="ml-1 text-xs text-muted">(estoque {c.stockQty})</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2 tabular-nums">
                  {c.costCents !== null ? formatBRL(c.costCents * c.qty) : <span className="text-xs text-warn">sem custo</span>}
                  {canWrite && (
                    <button
                      type="button"
                      className="px-1 text-muted hover:text-danger"
                      aria-label={`Tirar ${c.name}`}
                      onClick={() => save.mutate(comps.filter((x) => x.componentId !== c.componentId).map((x) => ({ componentId: x.componentId, qty: x.qty })))}
                    >
                      ×
                    </button>
                  )}
                </span>
              </li>
            ))}
            {!comps.length && <li className="py-2 text-xs text-muted">Monte o kit com produtos e embalagens: o custo e o estoque saem dos componentes.</li>}
          </ul>
          {canWrite && (
            <form
              className="mt-2.5 flex flex-wrap items-end gap-2"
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
        </div>
      )}
      {editing && <ProductForm kind="kit" product={kit} onDone={() => setEditing(false)} />}
    </li>
  );
}

type Show = 'todos' | 'conferir' | 'revista' | 'acabando';

const KIND_PLURAL: Record<ProductKind, [string, string]> = { product: ['produto', 'produtos'], kit: ['kit', 'kits'], supply: ['insumo', 'insumos'] };
/** Acabando: no mínimo ou abaixo, ou com estoque negativo (venda lançada sem dar entrada antes, #31). */
const isLow = (p: Product) => p.stockQty !== null && (p.stockQty < 0 || (p.minStock !== null && p.stockQty <= p.minStock));

export function Products() {
  const { api, key, canWrite } = useBiz();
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
  // Cadastrar pela nota da compra (PDF ou foto): /loja/produtos?nota=1
  const importing = params.get('nota') === '1' && canWrite;
  const setImporting = (on: boolean) => setParams((p) => (on ? p.set('nota', '1') : p.delete('nota'), p), { replace: true });
  const [imported, setImported] = useState<string | null>(null);
  const [editing, setEditing] = useState<Product | null>(null);
  const [stocking, setStocking] = useState<Product | null>(null);
  const [merging, setMerging] = useState<Product | null>(null);
  const [openKit, setOpenKit] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [show, setShow] = useState<Show>('todos');
  const all = products.data ?? [];
  const ofTab = all.filter((p) => p.kind === tab);
  const categories = [...new Set(ofTab.map((p) => p.category).filter((c): c is string => Boolean(c)))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const brandsInTab = [...new Set(ofTab.map((p) => p.brand).filter((b): b is string => Boolean(b)))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const filtered = ofTab.filter(
    (p) =>
      (!category || p.category === category) &&
      (!brand || p.brand === brand) &&
      (show !== 'conferir' || p.needsReview) &&
      (show !== 'revista' || p.promo) &&
      (show !== 'acabando' || isLow(p)) &&
      matchesSearch(search, p.name, p.brand, p.category, p.sku, ...(p.aliases ?? [])),
  );
  const toReview = ofTab.filter((p) => p.needsReview).length;
  const promos = ofTab.filter((p) => p.promo).length;
  const low = ofTab.filter(isLow).length;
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
  const count = (k: ProductKind) => all.filter((p) => p.kind === k).length;
  const [one, many] = KIND_PLURAL[tab];
  const summary = [`${ofTab.length} ${ofTab.length === 1 ? one : many}`, low ? `${low} acabando` : null, toReview ? `${toReview} a conferir` : null].filter(Boolean).join(' · ');
  const showBrand = tab === 'product' && brandsInTab.length > 1;
  // Chip com zero some, menos o que está ligado (para dar para voltar).
  const chipOptions = (
    [
      { value: 'todos', label: 'Todos' },
      { value: 'acabando', label: 'Acabando', count: low },
      { value: 'conferir', label: 'A conferir', count: toReview },
      { value: 'revista', label: 'Na revista', count: promos },
    ] as { value: Show; label: string; count?: number }[]
  ).filter((o) => o.value === 'todos' || o.count || show === o.value);
  const changeTab = (v: ProductKind) => {
    setTab(v);
    setCategory('');
    setBrand('');
    setShow('todos');
    setOpenKit(null);
  };
  const rowActions = (p: Product) => [
    { label: 'Lançar estoque', onSelect: () => setStocking(p) },
    { label: 'Editar', onSelect: () => setEditing(p) },
    { label: 'Juntar com outro…', onSelect: () => setMerging(p), hidden: p.kind === 'kit' },
  ];

  return (
    <>
      <PageHeader
        title="Produtos e kits"
        description={products.data ? summary : undefined}
        actions={
          canWrite && (
            <>
              {/* No celular "Cadastrar pela nota" e "Novo produto" já estão no ➕; kit e insumo continuam aqui. */}
              {tab === 'product' && (
                <button
                  type="button"
                  onClick={() => setImporting(true)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-card px-4 text-sm font-semibold text-ink hover:border-accent max-lg:hidden"
                >
                  <ScanText aria-hidden className="size-4" />
                  Cadastrar pela nota
                </button>
              )}
              <button
                type="button"
                onClick={() => setCreating(true)}
                className={cx(
                  'inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-110',
                  tab === 'product' && 'max-lg:hidden',
                )}
              >
                <Plus aria-hidden className="size-4" strokeWidth={2.4} />
                {tab === 'product' ? 'Novo produto' : tab === 'kit' ? 'Novo kit' : 'Novo insumo'}
              </button>
            </>
          )
        }
      />
      {imported && <Notice tone="success">{imported}</Notice>}
      {products.isError && <Notice tone="error">{errorMessage(products.error)}</Notice>}
      {noCost > 0 && tab === 'product' && <Notice tone="warn">{noCost} produto(s) sem custo: o lucro e o custo dos kits ficam incompletos até você preencher.</Notice>}
      <div className="mb-4">
        <Tabs<ProductKind>
          label="Tipo"
          value={tab}
          onChange={changeTab}
          options={[
            { value: 'product', label: 'Produtos', count: count('product') },
            { value: 'kit', label: 'Kits e cestas', count: count('kit') },
            { value: 'supply', label: 'Insumos', count: count('supply') },
          ]}
        />
      </div>
      <FilterBar
        search={<SearchField value={search} onChange={setSearch} placeholder={tab === 'product' ? 'Nome, marca ou código' : 'Buscar pelo nome'} label="Buscar" />}
        active={(brand ? 1 : 0) + (category ? 1 : 0)}
        filters={
          showBrand || categories.length > 0 ? (
            <>
              {showBrand && (
                <Select aria-label="Marca" value={brand} onChange={(e) => setBrand(e.target.value)}>
                  <option value="">Todas as marcas</option>
                  {brandsInTab.map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </Select>
              )}
              {categories.length > 0 && (
                <Select aria-label="Categoria" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="">Todas as categorias</option>
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </Select>
              )}
            </>
          ) : undefined
        }
        chips={chipOptions.length > 1 ? <Chips<Show> label="Mostrar" value={show} onChange={setShow} options={chipOptions} /> : undefined}
      />
      {creating && <ProductForm kind={tab} onDone={() => setCreating(false)} />}
      {editing && <ProductForm kind={editing.kind} product={editing} onDone={() => setEditing(null)} />}
      {stocking && <StockForm product={stocking} onDone={() => setStocking(null)} />}
      {importing && (
        <ImportNoteModal
          products={all}
          onDone={(msg) => {
            setImporting(false);
            if (msg) setImported(msg);
          }}
        />
      )}
      {merging && <MergeModal product={merging} all={all} onDone={() => setMerging(null)} />}
      {products.isLoading ? (
        <Loading />
      ) : !list.length ? (
        <Card>
          <Empty>
            {ofTab.length
              ? 'Nenhum item com esse filtro.'
              : tab === 'kit'
                ? 'Nenhum kit ainda. Crie um (ex.: “Cesta Dia das Mães”) e adicione os produtos e a embalagem.'
                : 'Nada cadastrado aqui ainda.'}
          </Empty>
        </Card>
      ) : tab === 'kit' ? (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
          {list.map((k) => (
            <KitRow key={k.id} kit={k} catalog={all} open={openKit === k.id} onToggle={() => setOpenKit(openKit === k.id ? null : k.id)} />
          ))}
        </ul>
      ) : (
        <>
          {/* Celular: linhas compactas; tocar abre a edição. */}
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card lg:hidden">
            {list.map((p) => {
              const lowStock = isLow(p);
              return (
                <li key={p.id} className={cx('flex items-center gap-1 pr-1.5', !p.active && 'opacity-50')}>
                  <button type="button" disabled={!canWrite} onClick={() => setEditing(p)} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3.5 text-left">
                    <BrandDot brand={p.brand} />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <strong className="min-w-0 truncate text-sm font-semibold text-ink">{p.name}</strong>
                        {p.needsReview && (
                          <span className="shrink-0">
                            <Pill tone="warn">conferir</Pill>
                          </span>
                        )}
                        {p.promo && (
                          <span className="shrink-0">
                            <PromoPill p={p} />
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-xs text-muted">
                        {[p.brand, p.sku, p.size, p.costCents !== null ? `custo ${formatBRL(p.costCents)}` : 'sem custo'].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end">
                      <strong className="text-sm text-ink tabular-nums">{p.priceCents !== null ? formatBRL(p.priceCents) : '—'}</strong>
                      <span className={cx('text-[11px]', lowStock ? 'font-semibold text-danger' : 'text-muted')}>{p.stockQty !== null ? `${p.stockQty} em estoque` : 'sem controle'}</span>
                    </span>
                  </button>
                  {canWrite && <RowMenu label={`Ações de ${p.name}`} actions={rowActions(p)} />}
                </li>
              );
            })}
          </ul>
          {/* Computador: tabela ordenável com menu ⋯. */}
          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-card px-2 lg:block">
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
                  <th className={thClass}>
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((p) => {
                  const m = marginPct(p.costCents, p.priceCents);
                  const lowStock = isLow(p);
                  return (
                    <tr key={p.id} className={cx(!p.active && 'opacity-50')}>
                      <td className={cx(tdClass, 'max-w-70 truncate text-ink')} title={p.notes ?? p.name}>
                        <span className="inline-flex items-center gap-1.5">
                          {canWrite ? (
                            <button type="button" className="font-semibold hover:underline" onClick={() => setEditing(p)}>
                              {p.name}
                            </button>
                          ) : (
                            p.name
                          )}
                          {p.size && <span className="text-xs text-muted">{p.size}</span>}
                          {p.needsReview && <Pill tone="warn">conferir</Pill>}
                          <PromoPill p={p} />
                        </span>
                      </td>
                      {tab === 'product' && <td className={cx(tdClass, 'text-ink-2')}>{p.brand ?? '—'}</td>}
                      <td className={cx(tdClass, 'text-ink-2')}>{p.category ?? '—'}</td>
                      <td className={cx(tdClass, 'text-right tabular-nums')}>{p.costCents !== null ? formatBRL(p.costCents) : <span className="text-warn">—</span>}</td>
                      {tab === 'product' && <td className={cx(tdClass, 'text-right tabular-nums')}>{p.priceCents !== null ? formatBRL(p.priceCents) : '—'}</td>}
                      {tab === 'product' && (
                        <td className={cx(tdClass, 'text-right tabular-nums', m !== null && m < 20 ? 'text-warn' : 'text-ink-2')}>{m !== null ? `${m.toLocaleString('pt-BR')}%` : '—'}</td>
                      )}
                      <td className={cx(tdClass, 'text-right tabular-nums', lowStock ? 'text-danger' : 'text-ink-2')}>{p.stockQty ?? <span className="text-muted">não controla</span>}</td>
                      {tab === 'product' && <td className={cx(tdClass, 'text-right tabular-nums text-ink-2')}>{p.soldLast30 ?? 0}</td>}
                      <td className={cx(tdClass, 'text-right')}>{canWrite && <RowMenu label={`Ações de ${p.name}`} actions={rowActions(p)} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="px-3 pt-1 pb-3 text-xs text-muted">{list.length} item(ns)</p>
          </div>
        </>
      )}
    </>
  );
}
