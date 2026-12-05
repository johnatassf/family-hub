// Modais da Fase 2: novo pedido, "fiz o pedido" à marca, chegou a mercadoria (com leitura por IA) e entrega.
// Ficam fora da página de Pedidos porque a ficha do cliente e o ➕ também abrem.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { ApiError, Button, Field, Input, Notice, Pill, Select, centsToInput, cx, errorMessage, formatDate, parseBRL, whatsappLink } from '@familia/ui';
import {
  type BrandOrder,
  type CatalogOffer,
  ORDER_STATUS_LABEL,
  type OrderItem,
  type OrderStatus,
  PAYMENT_LABEL,
  PAYMENT_METHODS,
  type PaymentMethod,
  type Product,
  type ReceiptReading,
  bestMatch,
  formatBRL,
  matchProduct,
  parseOrderText,
} from '../shared';
import { addDays, fileForAi, todayBR } from './api';
import { BrandDot, brandOptions, useBrands } from './brands';
import { useBiz } from './context';
import { Chips } from './menu';
import { CustomerPicker } from './customerPicker';
import { Modal } from './modal';
import { OfferBadge, OfferInfo, OfferPrice, searchOffers, useOffers } from './offers';

const fold = (s: string | null | undefined) =>
  (s ?? '')
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export const STORE = 'loja';
const STORE_OPTION = [{ id: STORE, name: 'Loja (repor o estoque)' }];

// ---------- Novo pedido e editar pedido ----------

interface Line {
  key: string;
  /** Item que já existe no pedido (editar); sem id é item novo. */
  id?: string;
  status?: OrderStatus;
  productId: string | null;
  description: string;
  brand: string;
  code: string;
  qty: number;
  price: string;
  cost: number | null;
  notes: string;
}

const lineFromProduct = (p: Product, qty = 1): Line => ({
  key: crypto.randomUUID(),
  productId: p.id,
  description: p.name,
  brand: p.brand ?? '',
  code: p.sku ?? '',
  qty,
  price: p.priceCents !== null ? centsToInput(p.priceCents) : '',
  cost: p.costCents,
  notes: '',
});

const lineFromItem = (i: OrderItem): Line => ({
  key: i.id,
  id: i.id,
  status: i.status,
  productId: i.productId,
  description: i.description,
  brand: i.brand ?? '',
  code: i.code ?? '',
  qty: i.qty,
  price: i.unitPriceCents !== null ? centsToInput(i.unitPriceCents) : '',
  cost: i.unitCostCents,
  notes: i.notes ?? '',
});

const freeLine = (description = ''): Line => ({
  key: crypto.randomUUID(),
  productId: null,
  description,
  brand: '',
  code: '',
  qty: 1,
  price: '',
  cost: null,
  notes: '',
});

/** Já pedido à marca (ou chegou): só preço e observação mudam; o resto ficou no pedido feito no site. */
const isLocked = (l: Line) => l.status === 'ordered' || l.status === 'arrived';

const ORDER_TONE: Record<OrderStatus, 'neutral' | 'accent' | 'warn' | 'danger'> = {
  pending: 'warn',
  ordered: 'accent',
  arrived: 'accent',
  delivered: 'neutral',
  unavailable: 'danger',
  canceled: 'neutral',
};

/** Quantidade com − e +: mais fácil no celular do que digitar num campo pequeno. */
function QtyInput({ value, onChange, disabled }: { value: number; onChange: (n: number) => void; disabled?: boolean }) {
  const btn = 'w-9 shrink-0 text-lg leading-none text-ink-2 hover:bg-card-2 disabled:opacity-40';
  return (
    <div className={cx('flex h-[2.4rem] items-stretch overflow-hidden rounded-lg border border-line-strong bg-page', disabled && 'opacity-60')}>
      <button type="button" aria-label="Diminuir quantidade" disabled={disabled || value <= 1} onClick={() => onChange(value - 1)} className={btn}>
        −
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        value={value}
        disabled={disabled}
        aria-label="Quantidade"
        onChange={(e) => onChange(Math.max(1, Number(e.target.value) || 1))}
        className="w-full min-w-0 [appearance:textfield] bg-transparent text-center text-sm text-ink tabular-nums outline-none [&::-webkit-inner-spin-button]:appearance-none"
      />
      <button type="button" aria-label="Aumentar quantidade" disabled={disabled} onClick={() => onChange(value + 1)} className={btn}>
        +
      </button>
    </div>
  );
}

/** Pedido que já existe: itens em andamento de uma cliente (ou da loja). */
export interface OrderToEdit {
  customerId: string | null;
  customerName: string;
  items: OrderItem[];
  /** Item clicado: a janela rola até ele. */
  focusId?: string;
  /** Veio de "+ Adicionar item": o cursor já vai para a busca. */
  add?: boolean;
}

/** Pedido de uma cliente (ou reposição da loja): busca no cadastro, texto livre ou lista colada. */
export function NewOrderModal({ customerId, onClose }: { customerId?: string; onClose: () => void }) {
  return <OrderModal initialCustomer={customerId} onClose={onClose} />;
}

/** Editar o pedido: mudar item, quantidade, preço e observação, tirar item e acrescentar produtos. */
export function EditOrderModal({ order, onClose }: { order: OrderToEdit; onClose: () => void }) {
  return <OrderModal edit={order} onClose={onClose} />;
}

/** Ciclo que mais aparece nos itens (o do pedido, quase sempre um só). */
const mainCycle = (items: OrderItem[]) => {
  const count = new Map<string, number>();
  for (const i of items) if (i.cycle) count.set(i.cycle, (count.get(i.cycle) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
};

function OrderModal({ initialCustomer, edit, onClose }: { initialCustomer?: string; edit?: OrderToEdit; onClose: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const customers = useQuery({
    queryKey: [...key, 'customers'],
    queryFn: api.customers,
    enabled: !edit,
  });
  const products = useQuery({
    queryKey: [...key, 'products'],
    queryFn: api.products,
  });
  const [customerId, setCustomerId] = useState(initialCustomer ?? '');
  const [newName, setNewName] = useState<string | null>(null);
  const firstCycle = edit ? mainCycle(edit.items) : '';
  const [cycle, setCycle] = useState(firstCycle);
  const [lines, setLines] = useState<Line[]>(() => (edit ? edit.items.map(lineFromItem) : []));
  // Itens que já existiam e foram tirados: viram "cancelado" ao salvar.
  const [removed, setRemoved] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [paste, setPaste] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Abriu clicando num item: rola até ele.
  useEffect(() => {
    if (edit?.focusId) document.getElementById(`order-line-${edit.focusId}`)?.scrollIntoView({ block: 'center' });
  }, [edit?.focusId]);

  const brands = useBrands();
  const catalog = (products.data ?? []).filter((p) => p.active && p.kind !== 'supply');
  const offers = useOffers();
  // O que tem no estoque vem primeiro; depois o resto do cadastro e os itens da revista em vigor.
  const found =
    search.trim().length >= 2
      ? catalog
          .filter((p) => fold(`${p.name} ${p.sku ?? ''} ${p.brand ?? ''} ${(p.aliases ?? []).join(' ')}`).includes(fold(search)))
          .sort((a, b) => Number((b.stockQty ?? 0) > 0) - Number((a.stockQty ?? 0) > 0))
          .slice(0, 6)
      : [];
  const foundOffers = search.trim().length >= 2 ? searchOffers(offers.all, search, { limit: 8 }) : [];
  const lineFromOffer = (o: CatalogOffer): Line => {
    const p = o.productId ? catalog.find((c) => c.id === o.productId) : undefined;
    return {
      ...freeLine(p?.name ?? o.name),
      productId: p?.id ?? null,
      brand: o.brand,
      code: o.code ?? p?.sku ?? '',
      price: o.priceCents !== null ? centsToInput(o.priceCents) : p?.priceCents != null ? centsToInput(p.priceCents) : '',
      cost: p?.costCents ?? null,
    };
  };

  const update = (k: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  const add = (l: Line) => (setLines((ls) => [...ls, l]), setSearch(''));
  const takeOut = (l: Line) => {
    if (l.id) setRemoved((r) => [...r, l.id!]);
    setLines((ls) => ls.filter((x) => x.key !== l.key));
  };
  const fromText = () => {
    const parsed = parseOrderText(paste ?? '');
    setLines((ls) => [
      ...ls,
      ...parsed.map((p): Line => {
        // Código, outro nome (apelido) ou nome igual/bem parecido.
        const m = bestMatch(p.description, catalog, { code: p.code });
        const match = m ? catalog.find((c) => c.id === m.productId) : undefined;
        const base = match ? lineFromProduct(match, p.qty) : { ...freeLine(p.description), code: p.code ?? '', qty: p.qty };
        return { ...base, ...(p.unitPriceCents !== null ? { price: centsToInput(p.unitPriceCents) } : {}) };
      }),
    ]);
    setPaste(null);
  };

  const toInput = (l: Line) => ({
    productId: l.productId,
    brand: l.brand || null,
    code: l.code.trim() || null,
    description: l.description.trim(),
    qty: l.qty,
    unitPriceCents: l.price.trim() ? parseBRL(l.price) : null,
    unitCostCents: l.cost,
    notes: l.notes.trim() || null,
  });

  /** O que mudou num item que já existia (só os campos alterados vão para o servidor). */
  const diffOf = (l: Line, o: OrderItem) => {
    const n = toInput(l);
    const d: Parameters<typeof api.updateOrderItem>[1] = {};
    if (n.unitPriceCents !== o.unitPriceCents) d.unitPriceCents = n.unitPriceCents;
    if (n.notes !== (o.notes ?? null)) d.notes = n.notes;
    if (!isLocked(l)) {
      if (n.description !== o.description) d.description = n.description;
      if (n.qty !== o.qty) d.qty = n.qty;
      if (n.brand !== (o.brand ?? null)) d.brand = n.brand;
      if (n.code !== (o.code ?? null)) d.code = n.code;
      if (n.productId !== o.productId) d.productId = n.productId;
      if (cycle.trim() !== firstCycle) d.cycle = cycle.trim() || null;
    }
    return d;
  };

  const save = useMutation({
    mutationFn: async () => {
      const cycleValue = cycle.trim() || null;
      if (edit) {
        const before = new Map(edit.items.map((i) => [i.id, i]));
        const fresh = lines.filter((l) => !l.id);
        const changes = lines.flatMap((l) => {
          const o = l.id ? before.get(l.id) : undefined;
          if (!o) return [];
          const d = diffOf(l, o);
          return Object.keys(d).length ? [{ id: l.id!, d }] : [];
        });
        await Promise.all([
          ...removed.map((id) => api.updateOrderItem(id, { status: 'canceled' })),
          ...changes.map((c) => api.updateOrderItem(c.id, c.d)),
          ...(fresh.length ? [api.createOrder({ customerId: edit.customerId, cycle: cycleValue, items: fresh.map(toInput) })] : []),
        ]);
        return;
      }
      let cid: string | null = customerId === STORE ? null : customerId || null;
      if (newName !== null) cid = (await api.createCustomer({ name: newName.trim() })).id;
      await api.createOrder({ customerId: cid, cycle: cycleValue, items: lines.map(toInput) });
    },
    // Mesmo com erro no meio (um item salvo e outro não), a lista é recarregada para mostrar o que ficou.
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
    onSuccess: onClose,
  });

  const submit = () => {
    if (!edit) {
      if (newName === null && !customerId) return setError('Escolha a cliente (ou “Loja”, para repor o estoque).');
      if (newName !== null && !newName.trim()) return setError('Digite o nome da cliente nova.');
      if (!lines.length) return setError('Adicione pelo menos um item.');
    }
    if (lines.some((l) => !l.description.trim())) return setError('Todo item precisa de um nome.');
    if (edit && !lines.length && !confirm('Tirar todos os itens? O pedido fica cancelado.')) return;
    setError(null);
    save.mutate();
  };
  const total = lines.reduce((a, l) => a + l.qty * (parseBRL(l.price) ?? 0), 0);

  return (
    <Modal
      title={edit ? (edit.customerId ? `Pedido de ${edit.customerName}` : 'Pedido da loja (reposição)') : 'Novo pedido'}
      wide
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto self-center text-sm text-muted">
            {lines.length} {lines.length === 1 ? 'item' : 'itens'} · {formatBRL(total)}
          </span>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={submit} loading={save.isPending}>
            {edit ? 'Salvar alterações' : 'Salvar pedido'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className={cx('grid gap-3', !edit && 'sm:grid-cols-[1fr_8rem]')}>
          {!edit && (
            <Field label="Para quem">
              {newName === null ? (
                <div className="flex gap-2">
                  <div className="min-w-0 flex-1">
                    <CustomerPicker customers={customers.data} value={customerId} onChange={setCustomerId} emptyLabel="Escolha a cliente…" extra={STORE_OPTION} />
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setNewName('')}>
                    Nova
                  </Button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nome da cliente nova" maxLength={120} />
                  <Button variant="ghost" size="sm" onClick={() => setNewName(null)}>
                    Voltar
                  </Button>
                </div>
              )}
            </Field>
          )}
          <div className={cx(edit && 'w-32')}>
            <Field label="Ciclo">
              <Input value={cycle} onChange={(e) => setCycle(e.target.value)} placeholder="ex.: 17" maxLength={20} />
            </Field>
          </div>
        </div>

        <div className="grid gap-2">
          <span className="text-sm font-medium text-ink-2">{edit ? 'Acrescentar produto' : 'Produtos'}</span>
          <div className="flex flex-wrap gap-2">
            <Input
              type="search"
              className="min-w-0 flex-1 basis-56"
              placeholder="Buscar no estoque, no cadastro ou na revista: nome ou código"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Buscar produto"
              autoFocus={edit?.add}
            />
            <Button variant="outline" onClick={() => setPaste(paste === null ? '' : null)}>
              Colar lista
            </Button>
            <Button variant="outline" onClick={() => add(freeLine(search.trim()))}>
              + Digitar item
            </Button>
          </div>
          {found.length > 0 && (
            <ul className="grid max-h-64 gap-1 overflow-y-auto rounded-xl border border-line p-1">
              {found.map((p) => (
                <li key={p.id} className="min-w-0">
                  <button type="button" onClick={() => add(lineFromProduct(p))} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-card-2">
                    <BrandDot brand={p.brand} />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    {(p.stockQty ?? 0) > 0 && <Pill>tem {p.stockQty}</Pill>}
                    <OfferBadge o={offers.byProduct.get(p.id)} />
                    {p.sku && <span className="hidden text-xs text-muted sm:inline">{p.sku}</span>}
                    <span className="shrink-0 font-semibold tabular-nums">{p.priceCents !== null ? formatBRL(p.priceCents) : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {foundOffers.length > 0 && (
            <div className="grid gap-1 rounded-xl border border-line p-1">
              <p className="px-3 pt-1 text-xs font-semibold text-muted">Na revista em vigor</p>
              <ul className="grid gap-1">
                {foundOffers.map((o) => {
                  const p = o.productId ? catalog.find((c) => c.id === o.productId) : undefined;
                  return (
                    <li key={o.id} className="min-w-0">
                      <button
                        type="button"
                        onClick={() => add(lineFromOffer(o))}
                        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-left text-sm hover:bg-card-2"
                      >
                        <OfferInfo o={o} stock={p?.stockQty ?? null} />
                        <OfferPrice o={o} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {search.trim().length >= 2 && !found.length && !foundOffers.length && (
            <p className="px-1 text-sm text-muted">
              Nada encontrado. Use <b>+ Digitar item</b> para pedir assim mesmo.
            </p>
          )}
          {paste !== null && (
            <div className="grid gap-2 rounded-xl bg-card-2 p-3">
              <textarea
                className="min-h-28 w-full rounded-lg border border-line-strong bg-card p-3 text-sm text-ink focus:border-accent focus:outline-none"
                placeholder={'Cole a lista da cliente, uma linha por item. Ex.:\n2 Cremes Ekos — R$ 115,80\n135470 Pó compacto'}
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                aria-label="Lista colada"
              />
              <div>
                <Button size="sm" onClick={fromText} disabled={!paste.trim()}>
                  Separar itens
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="grid gap-2">
          <span className="text-sm font-medium text-ink-2">Itens do pedido</span>
          {lines.length ? (
            <ul className="grid gap-2">
              {lines.map((l, n) => {
                const locked = isLocked(l);
                return (
                  <li
                    key={l.key}
                    id={`order-line-${l.key}`}
                    className={cx('grid min-w-0 gap-2 rounded-xl border p-3', l.key === edit?.focusId ? 'border-accent ring-1 ring-accent' : 'border-line')}
                  >
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-muted">{n + 1}.</span>
                      {l.status ? <Pill tone={ORDER_TONE[l.status]}>{ORDER_STATUS_LABEL[l.status]}</Pill> : edit && <Pill tone="accent">novo</Pill>}
                      {locked && <span className="min-w-0 truncate text-muted">já pedido à marca: muda só preço e observação</span>}
                      {!locked && (
                        <button
                          type="button"
                          onClick={() => takeOut(l)}
                          className="ml-auto min-h-8 rounded-lg px-2.5 text-sm text-muted hover:bg-card-2 hover:text-danger"
                          aria-label={`Tirar ${l.description || 'item'}`}
                        >
                          Tirar
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_7rem_5.5rem_7.5rem_6rem] sm:items-end">
                      <div className="col-span-2 sm:col-span-1">
                        <Field label="Item">
                          <Input value={l.description} disabled={locked} onChange={(e) => update(l.key, { description: e.target.value, productId: null })} />
                        </Field>
                      </div>
                      <Field label="Marca">
                        <Select className="w-full" value={l.brand} disabled={locked} onChange={(e) => update(l.key, { brand: e.target.value })}>
                          <option value="">—</option>
                          {brandOptions(brands.all, l.brand).map((b) => (
                            <option key={b}>{b}</option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Código">
                        <Input value={l.code} disabled={locked} onChange={(e) => update(l.key, { code: e.target.value })} inputMode="numeric" />
                      </Field>
                      <Field label="Qtd.">
                        <QtyInput value={l.qty} disabled={locked} onChange={(qty) => update(l.key, { qty })} />
                      </Field>
                      <Field label="Preço un.">
                        <Input inputMode="decimal" value={l.price} onChange={(e) => update(l.key, { price: e.target.value })} placeholder="a ver" />
                      </Field>
                    </div>
                    <Input value={l.notes} onChange={(e) => update(l.key, { notes: e.target.value })} placeholder="Observação (cor, tamanho, presente…)" maxLength={500} aria-label="Observação" />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
              {edit ? 'Todos os itens foram tirados. Salve para cancelar o pedido, ou acrescente um produto acima.' : 'Busque um produto acima, cole a lista da cliente ou digite o item.'}
            </p>
          )}
        </div>
        {(error || save.isError) && <p className="text-sm text-danger">{error ?? errorMessage(save.error)}</p>}
      </div>
    </Modal>
  );
}

// ---------- Fiz o pedido (à marca) ----------

/** Junta os itens "a pedir" de uma marca num pedido feito no site; pode lançar o boleto (em parcelas). */
export function PlaceOrderModal({ brand, items, onClose }: { brand: string; items: OrderItem[]; onClose: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const [picked, setPicked] = useState<Set<string>>(() => new Set(items.map((i) => i.id)));
  const cycles = [...new Set(items.map((i) => i.cycle).filter(Boolean))];
  const [cycle, setCycle] = useState(cycles[0] ?? '');
  const [date, setDate] = useState(todayBR());
  const chosen = items.filter((i) => picked.has(i.id));
  const estimate = chosen.reduce((a, i) => a + i.qty * (i.unitCostCents ?? i.unitPriceCents ?? 0), 0);
  const [parcelas, setParcelas] = useState(0);
  const [billTotal, setBillTotal] = useState('');
  const [firstDue, setFirstDue] = useState(addDays(todayBR(), 30));
  const [copied, setCopied] = useState(false);
  const list = chosen.map((i) => `${i.code ? `${i.code} - ` : ''}${i.description} x${i.qty}`).join('\n');

  const place = useMutation({
    mutationFn: () => {
      const amount = parseBRL(billTotal) ?? estimate;
      const bills =
        parcelas > 0 && amount > 0
          ? Array.from({ length: parcelas }, (_, k) => {
              const base = Math.floor(amount / parcelas);
              const due = new Date(`${firstDue}T12:00:00Z`);
              due.setUTCMonth(due.getUTCMonth() + k);
              return {
                dueDate: due.toISOString().slice(0, 10),
                amountCents: k === parcelas - 1 ? amount - base * (parcelas - 1) : base,
              };
            })
          : undefined;
      return api.placeBrandOrder({
        brand,
        cycle: cycle.trim() || null,
        date,
        itemIds: [...picked],
        bills,
      });
    },
    onSuccess: () => (qc.invalidateQueries({ queryKey: key }), onClose()),
  });

  return (
    <Modal
      title={
        <span className="flex items-center gap-2">
          <BrandDot brand={brand} /> Pedido {brand}
        </span>
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => place.mutate()} loading={place.isPending} disabled={!picked.size}>
            Fiz o pedido ({chosen.length})
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <p className="text-sm text-muted">Faça o pedido no site da {brand} com a lista abaixo e confirme aqui. Os itens passam para “Na marca”.</p>
        <ul className="grid gap-1.5">
          {items.map((i) => (
            <li key={i.id}>
              <label className="flex min-h-11 items-center gap-3 rounded-xl border border-line px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={picked.has(i.id)}
                  onChange={(e) =>
                    setPicked((s) => {
                      const n = new Set(s);
                      if (e.target.checked) n.add(i.id);
                      else n.delete(i.id);
                      return n;
                    })
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {i.qty}× {i.description}
                  </span>
                  <span className="text-xs text-muted">
                    {i.code ?? 'sem código'} · {i.customerName ?? 'Loja'}
                    {i.status === 'unavailable' ? ' · estava em falta' : ''}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => navigator.clipboard?.writeText(list).then(() => setCopied(true))}>
            {copied ? 'Lista copiada ✓' : 'Copiar lista para o site'}
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Data do pedido">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value || todayBR())} />
          </Field>
          <Field label="Ciclo">
            <Input value={cycle} onChange={(e) => setCycle(e.target.value)} maxLength={20} />
          </Field>
        </div>
        <div className="grid gap-3 rounded-xl bg-card-2 p-3">
          <Field label="Boleto da marca" hint={parcelas ? undefined : 'Pode lançar depois em Boletos.'}>
            <Select className="w-full" value={parcelas} onChange={(e) => setParcelas(Number(e.target.value))}>
              <option value={0}>Não lançar agora</option>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? 'À vista (1 boleto)' : `${n} parcelas`}
                </option>
              ))}
            </Select>
          </Field>
          {parcelas > 0 && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Valor total" hint={`Estimado pelos custos: ${formatBRL(estimate)}`}>
                <Input inputMode="decimal" value={billTotal} onChange={(e) => setBillTotal(e.target.value)} placeholder={centsToInput(estimate)} />
              </Field>
              <Field label="1º vencimento">
                <Input type="date" value={firstDue} onChange={(e) => setFirstDue(e.target.value)} />
              </Field>
            </div>
          )}
        </div>
        {place.isError && <p className="text-sm text-danger">{errorMessage(place.error)}</p>}
      </div>
    </Modal>
  );
}

// ---------- Chegou a mercadoria ----------

interface Extra {
  key: string;
  on: boolean;
  description: string;
  code: string | null;
  qty: number;
  cost: number | null;
}

/** Confere a caixa: marca o que veio (à mão ou lendo a nota com IA). O que veio entra no estoque. */
export function ReceiveModal({ order, onClose }: { order: BrandOrder; onClose: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const [arrived, setArrived] = useState<Record<string, boolean>>(() => Object.fromEntries(order.items.map((i) => [i.id, true])));
  const [costs, setCosts] = useState<Record<string, string>>(() => Object.fromEntries(order.items.map((i) => [i.id, i.unitCostCents !== null ? centsToInput(i.unitCostCents) : ''])));
  const [extras, setExtras] = useState<Extra[]>([]);
  // Como a nota escreveu cada item: vira outro nome do produto, e a próxima leitura acerta sozinha.
  const [readAs, setReadAs] = useState<Record<string, string>>({});
  const products = useQuery({ queryKey: [...key, 'products'], queryFn: api.products });
  const [aiNote, setAiNote] = useState<{
    tone: 'info' | 'error' | 'success';
    text: string;
  } | null>(null);

  const read = useMutation({
    mutationFn: async (file: File) => api.readReceipt(await fileForAi(file)),
    onSuccess: (r: ReceiptReading) => {
      // Casa cada item lido com o pedido: código, outro nome do produto, nome parecido; por último, um nome contido no outro.
      const left = [...order.items];
      const aliasesOf = new Map((products.data ?? []).map((p) => [p.id, [p.name, ...(p.aliases ?? [])]]));
      const nextReadAs: Record<string, string> = {};
      const nextArrived: Record<string, boolean> = Object.fromEntries(order.items.map((i) => [i.id, false]));
      const nextCosts = { ...costs };
      const unmatched: Extra[] = [];
      for (const it of r.items) {
        const [best] = matchProduct(
          it.description,
          left.map((o) => ({ id: o.id, name: o.description, brand: null, sku: o.code, aliases: o.productId ? aliasesOf.get(o.productId) : [] })),
          { code: it.code, limit: 1 },
        );
        let idx = best && best.score >= 40 ? left.findIndex((o) => o.id === best.productId) : -1;
        if (idx < 0)
          idx = left.findIndex((o) => fold(o.description) && (fold(it.description).includes(fold(o.description)) || fold(o.description).includes(fold(it.description))));
        if (idx >= 0) {
          const o = left.splice(idx, 1)[0]!;
          nextArrived[o.id] = true;
          if (fold(it.description) !== fold(o.description)) nextReadAs[o.id] = it.description;
          if (it.unitCostCents !== null) nextCosts[o.id] = centsToInput(it.unitCostCents);
        } else {
          unmatched.push({
            key: crypto.randomUUID(),
            on: true,
            description: it.description,
            code: it.code,
            qty: it.qty,
            cost: it.unitCostCents,
          });
        }
      }
      setArrived(nextArrived);
      setCosts(nextCosts);
      setReadAs(nextReadAs);
      setExtras(unmatched);
      const missing = Object.values(nextArrived).filter((v) => !v).length;
      setAiNote({
        tone: 'success',
        text: `Li ${r.items.length} item(ns). ${missing ? `${missing} do pedido não apareceram na nota (desmarcados).` : 'Tudo do pedido apareceu.'} ${unmatched.length ? `${unmatched.length} veio a mais (embaixo).` : ''} Confira antes de confirmar.`,
      });
    },
    onError: (e) =>
      setAiNote({
        tone: e instanceof ApiError && e.code === 'AI_NOT_CONFIGURED' ? 'info' : 'error',
        text: errorMessage(e),
      }),
  });

  const confirm = useMutation({
    mutationFn: () =>
      api.receiveBrandOrder(order.id, {
        date: todayBR(),
        arrived: order.items
          .filter((i) => arrived[i.id])
          .map((i) => ({
            itemId: i.id,
            unitCostCents: costs[i.id]?.trim() ? parseBRL(costs[i.id]!) : null,
            readAs: readAs[i.id] ?? null,
          })),
        extras: extras
          .filter((e) => e.on)
          .map((e) => ({
            description: e.description,
            code: e.code,
            qty: e.qty,
            unitCostCents: e.cost,
          })),
      }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: key }), onClose()),
  });
  const count = Object.values(arrived).filter(Boolean).length;

  return (
    <Modal
      title={`Chegou o pedido ${order.brand}${order.cycle ? ` · ciclo ${order.cycle}` : ''}`}
      wide
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto self-center text-sm text-muted">
            {count} de {order.items.length} vieram
          </span>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => confirm.mutate()} loading={confirm.isPending}>
            Confirmar chegada
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-accent/50 bg-accent-soft/40 px-4 text-sm font-semibold text-accent hover:bg-accent-soft">
          <input
            type="file"
            accept="image/*,application/pdf"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) read.mutate(f);
              e.target.value = '';
            }}
          />
          {read.isPending ? 'Lendo a nota…' : '📷 Foto ou PDF da nota: a IA confere para você'}
        </label>
        {aiNote && <Notice tone={aiNote.tone}>{aiNote.text}</Notice>}
        <ul className="grid gap-1.5">
          {order.items.map((i) => (
            <li key={i.id} className={cx('flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2 text-sm', arrived[i.id] ? 'border-line' : 'border-warn/50 bg-warn/5')}>
              <label className="flex min-h-10 min-w-0 flex-1 items-center gap-3">
                <input type="checkbox" className="size-4" checked={Boolean(arrived[i.id])} onChange={(e) => setArrived((a) => ({ ...a, [i.id]: e.target.checked }))} />
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {i.qty}× {i.description}
                  </span>
                  <span className="text-xs text-muted">
                    {i.code ?? 'sem código'} · {i.customerName ?? 'Loja'}
                    {!arrived[i.id] && ' · não veio: volta para “a pedir”'}
                  </span>
                </span>
              </label>
              <Input
                className="w-28"
                inputMode="decimal"
                value={costs[i.id] ?? ''}
                onChange={(e) => setCosts((c) => ({ ...c, [i.id]: e.target.value }))}
                placeholder="custo un."
                aria-label={`Custo de ${i.description}`}
              />
            </li>
          ))}
        </ul>
        {extras.length > 0 && (
          <div className="grid gap-1.5">
            <h3 className="text-sm font-semibold text-ink-2">Veio a mais (entra no estoque da loja)</h3>
            {extras.map((e) => (
              <label key={e.key} className="flex min-h-11 items-center gap-3 rounded-xl border border-line px-3 py-2 text-sm">
                <input type="checkbox" className="size-4" checked={e.on} onChange={(ev) => setExtras((xs) => xs.map((x) => (x.key === e.key ? { ...x, on: ev.target.checked } : x)))} />
                <span className="flex-1">
                  {e.qty}× {e.description}
                  {e.code && <span className="ml-1 text-xs text-muted">{e.code}</span>}
                </span>
                {e.cost !== null && <span className="text-xs text-muted">{formatBRL(e.cost)} un.</span>}
              </label>
            ))}
          </div>
        )}
        {confirm.isError && <p className="text-sm text-danger">{errorMessage(confirm.error)}</p>}
      </div>
    </Modal>
  );
}

// ---------- Entrega ----------

/** Entrega o que chegou para uma cliente: vira venda (pago na hora ou fiado com data). */
export function DeliverModal({ customerId, customerName, phone, items, onClose }: { customerId: string; customerName: string; phone: string | null; items: OrderItem[]; onClose: () => void }) {
  const { api, key, business } = useBiz();
  const qc = useQueryClient();
  const [picked, setPicked] = useState<Set<string>>(() => new Set(items.map((i) => i.id)));
  const [prices, setPrices] = useState<Record<string, string>>(() => Object.fromEntries(items.map((i) => [i.id, i.unitPriceCents !== null ? centsToInput(i.unitPriceCents) : ''])));
  const [method, setMethod] = useState<PaymentMethod>('pix');
  const [due, setDue] = useState(addDays(todayBR(), 30));
  const [done, setDone] = useState<{
    totalCents: number;
    receipt: string;
  } | null>(null);
  const chosen = items.filter((i) => picked.has(i.id));
  const total = chosen.reduce((a, i) => a + i.qty * (parseBRL(prices[i.id] ?? '') ?? 0), 0);
  const missingPrice = chosen.some((i) => !parseBRL(prices[i.id] ?? ''));

  const deliver = useMutation({
    mutationFn: async () => {
      // Preço digitado agora fica gravado no item antes da entrega.
      for (const i of chosen) {
        const p = parseBRL(prices[i.id] ?? '');
        if (p !== null && p !== i.unitPriceCents) await api.updateOrderItem(i.id, { unitPriceCents: p });
      }
      return api.deliver({
        customerId,
        itemIds: chosen.map((i) => i.id),
        paymentMethod: method,
        dueDate: method === 'fiado' ? due : null,
      });
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: key });
      const receipt = [
        `*${business.name}*`,
        `Entrega de ${formatDate(todayBR())}`,
        ...chosen.map((i) => `${i.qty}x ${i.description} — ${formatBRL(i.qty * (parseBRL(prices[i.id] ?? '') ?? 0))}`),
        `*Total: ${formatBRL(r.totalCents)}*`,
        `Pagamento: ${PAYMENT_LABEL[method]}${method === 'fiado' ? ` — combinado para ${formatDate(due)}` : ''}`,
        'Obrigada pela preferência! 🎁',
      ].join('\n');
      setDone({ totalCents: r.totalCents, receipt });
    },
  });

  if (done) {
    const wa = whatsappLink(phone, done.receipt);
    return (
      <Modal title="Entregue ✓" fit onClose={onClose} footer={<Button onClick={onClose}>Fechar</Button>}>
        <p className="text-sm text-ink-2">
          Venda de <b className="text-ink">{formatBRL(done.totalCents)}</b> para {customerName} registrada. O estoque já foi baixado.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {wa && (
            <a href={wa} target="_blank" rel="noreferrer" className="rounded-lg bg-positive px-4 py-2.5 text-sm font-semibold text-page">
              Mandar recibo no WhatsApp
            </a>
          )}
          <Button variant="outline" onClick={() => navigator.clipboard?.writeText(done.receipt)}>
            Copiar recibo
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={`Entregar para ${customerName}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => deliver.mutate()} loading={deliver.isPending} disabled={!chosen.length || missingPrice}>
            Entregar {formatBRL(total)}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <ul className="grid gap-1.5">
          {items.map((i) => (
            <li key={i.id} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-sm">
              <label className="flex min-h-10 min-w-0 flex-1 items-center gap-3">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={picked.has(i.id)}
                  onChange={(e) =>
                    setPicked((s) => {
                      const n = new Set(s);
                      if (e.target.checked) n.add(i.id);
                      else n.delete(i.id);
                      return n;
                    })
                  }
                />
                <span className="truncate font-medium">
                  {i.qty}× {i.description}
                </span>
              </label>
              <Input
                className="w-28"
                inputMode="decimal"
                value={prices[i.id] ?? ''}
                onChange={(e) => setPrices((p) => ({ ...p, [i.id]: e.target.value }))}
                placeholder="preço un."
                aria-label={`Preço de ${i.description}`}
              />
            </li>
          ))}
        </ul>
        {missingPrice && <p className="text-xs text-warn">Informe o preço dos itens marcados.</p>}
        <div className="grid gap-2">
          <span className="text-sm font-medium text-ink-2">Pagamento</span>
          <Chips<PaymentMethod>
            label="Forma de pagamento"
            value={method}
            onChange={setMethod}
            options={PAYMENT_METHODS.map((m) => ({
              value: m,
              label: PAYMENT_LABEL[m],
            }))}
          />
        </div>
        {method === 'fiado' && (
          <Field label="Vai pagar quando?">
            <Input type="date" value={due} min={todayBR()} onChange={(e) => setDue(e.target.value)} />
          </Field>
        )}
        {deliver.isError && <p className="text-sm text-danger">{errorMessage(deliver.error)}</p>}
      </div>
    </Modal>
  );
}

/** Mensagem de "chegou sua encomenda" para o WhatsApp. */
export function arrivedMessage(name: string, items: OrderItem[]) {
  const list = items.map((i) => `• ${i.qty}x ${i.description}`).join('\n');
  return `Oi, ${name.split(' ')[0]}! Chegaram seus produtos 🎁\n${list}\nQuando posso te entregar?`;
}

/** Itens agrupados por cliente (null = loja), na ordem de quem pediu primeiro. */
export function useByCustomer(items: OrderItem[]) {
  return useMemo(() => {
    const map = new Map<
      string,
      {
        customerId: string | null;
        name: string;
        phone: string | null;
        items: OrderItem[];
      }
    >();
    for (const i of [...items].reverse()) {
      const k = i.customerId ?? STORE;
      const g = map.get(k) ?? {
        customerId: i.customerId,
        name: i.customerName ?? 'Loja (estoque)',
        phone: i.customerPhone,
        items: [],
      };
      g.items.push(i);
      map.set(k, g);
    }
    return [...map.values()];
  }, [items]);
}
