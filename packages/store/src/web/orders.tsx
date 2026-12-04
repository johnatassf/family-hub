// Modais da Fase 2: novo pedido, "fiz o pedido" à marca, chegou a mercadoria (com leitura por IA) e entrega.
// Ficam fora da página de Pedidos porque a ficha do cliente e o ➕ também abrem.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ApiError, Button, Field, Input, Notice, Pill, Select, centsToInput, cx, errorMessage, formatDate, parseBRL, whatsappLink } from '@familia/ui';
import {
  type BrandOrder,
  type CatalogOffer,
  type OrderItem,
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

// ---------- Novo pedido ----------

interface Line {
  key: string;
  productId: string | null;
  description: string;
  brand: string;
  code: string;
  qty: number;
  price: string;
  cost: number | null;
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
});

/** Pedido de uma cliente (ou reposição da loja): busca no cadastro, texto livre ou lista colada. */
export function NewOrderModal({ customerId: initial, onClose }: { customerId?: string; onClose: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const customers = useQuery({
    queryKey: [...key, 'customers'],
    queryFn: api.customers,
  });
  const products = useQuery({
    queryKey: [...key, 'products'],
    queryFn: api.products,
  });
  const [customerId, setCustomerId] = useState(initial ?? '');
  const [newName, setNewName] = useState<string | null>(null);
  const [cycle, setCycle] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [search, setSearch] = useState('');
  const [paste, setPaste] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      key: crypto.randomUUID(),
      productId: p?.id ?? null,
      description: p?.name ?? o.name,
      brand: o.brand,
      code: o.code ?? p?.sku ?? '',
      qty: 1,
      price: o.priceCents !== null ? centsToInput(o.priceCents) : p?.priceCents != null ? centsToInput(p.priceCents) : '',
      cost: p?.costCents ?? null,
    };
  };

  const update = (k: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  const fromText = () => {
    const parsed = parseOrderText(paste ?? '');
    setLines((ls) => [
      ...ls,
      ...parsed.map((p): Line => {
        // Código, outro nome (apelido) ou nome igual/bem parecido.
        const m = bestMatch(p.description, catalog, { code: p.code });
        const match = m ? catalog.find((c) => c.id === m.productId) : undefined;
        const base = match ? lineFromProduct(match, p.qty) : null;
        return {
          ...(base ?? {
            key: crypto.randomUUID(),
            productId: null,
            description: p.description,
            brand: '',
            code: p.code ?? '',
            qty: p.qty,
            price: '',
            cost: null,
          }),
          ...(p.unitPriceCents !== null ? { price: centsToInput(p.unitPriceCents) } : {}),
        };
      }),
    ]);
    setPaste(null);
  };

  const save = useMutation({
    mutationFn: async () => {
      let cid: string | null = customerId === STORE ? null : customerId || null;
      if (newName !== null) cid = (await api.createCustomer({ name: newName.trim() })).id;
      return api.createOrder({
        customerId: cid,
        cycle: cycle.trim() || null,
        items: lines.map((l) => ({
          productId: l.productId,
          brand: l.brand || null,
          code: l.code.trim() || null,
          description: l.description.trim(),
          qty: l.qty,
          unitPriceCents: l.price.trim() ? parseBRL(l.price) : null,
          unitCostCents: l.cost,
        })),
      });
    },
    onSuccess: () => (qc.invalidateQueries({ queryKey: key }), onClose()),
  });

  const submit = () => {
    if (newName === null && !customerId) return setError('Escolha a cliente (ou “Loja”, para repor o estoque).');
    if (newName !== null && !newName.trim()) return setError('Digite o nome da cliente nova.');
    if (!lines.length) return setError('Adicione pelo menos um item.');
    if (lines.some((l) => !l.description.trim())) return setError('Todo item precisa de um nome.');
    setError(null);
    save.mutate();
  };
  const total = lines.reduce((a, l) => a + l.qty * (parseBRL(l.price) ?? 0), 0);

  return (
    <Modal
      title="Novo pedido"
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
            Salvar pedido
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
          <Field label="Para quem">
            {newName === null ? (
              <div className="flex gap-2">
                <Select className="w-full" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">Escolha…</option>
                  <option value={STORE}>Loja (repor o estoque)</option>
                  {customers.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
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
          <Field label="Ciclo">
            <Input value={cycle} onChange={(e) => setCycle(e.target.value)} placeholder="ex.: 17" maxLength={20} />
          </Field>
        </div>

        <div className="grid gap-2">
          <div className="flex flex-wrap gap-2">
            <Input type="search" className="min-w-0 flex-1" placeholder="Buscar no estoque, no cadastro ou na revista: nome ou código" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar produto" />
            <Button variant="outline" onClick={() => setPaste(paste === null ? '' : null)}>
              Colar lista
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                setLines((ls) => [
                  ...ls,
                  {
                    key: crypto.randomUUID(),
                    productId: null,
                    description: search.trim(),
                    brand: '',
                    code: '',
                    qty: 1,
                    price: '',
                    cost: null,
                  },
                ])
              }
            >
              + Item livre
            </Button>
          </div>
          {found.length > 0 && (
            <ul className="grid gap-1 rounded-xl border border-line p-1">
              {found.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => (setLines((ls) => [...ls, lineFromProduct(p)]), setSearch(''))}
                    className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-card-2"
                  >
                    <BrandDot brand={p.brand} />
                    <span className="flex-1 truncate">{p.name}</span>
                    {(p.stockQty ?? 0) > 0 && <Pill>tem {p.stockQty} no estoque</Pill>}
                    <OfferBadge o={offers.byProduct.get(p.id)} />
                    {p.sku && <span className="text-xs text-muted">{p.sku}</span>}
                    <span className="font-semibold tabular-nums">{p.priceCents !== null ? formatBRL(p.priceCents) : ''}</span>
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
                    <li key={o.id}>
                      <button
                        type="button"
                        onClick={() => (setLines((ls) => [...ls, lineFromOffer(o)]), setSearch(''))}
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

        {lines.length > 0 && (
          <ul className="grid gap-2">
            {lines.map((l) => (
              <li key={l.key} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1fr_7rem_5rem_4rem_6rem_auto] sm:items-end">
                <Field label="Item">
                  <Input
                    value={l.description}
                    onChange={(e) =>
                      update(l.key, {
                        description: e.target.value,
                        productId: null,
                      })
                    }
                  />
                </Field>
                <Field label="Marca">
                  <Select className="w-full" value={l.brand} onChange={(e) => update(l.key, { brand: e.target.value })}>
                    <option value="">—</option>
                    {brandOptions(brands.all, l.brand).map((b) => (
                      <option key={b}>{b}</option>
                    ))}
                  </Select>
                </Field>
                <Field label="Código">
                  <Input value={l.code} onChange={(e) => update(l.key, { code: e.target.value })} inputMode="numeric" />
                </Field>
                <Field label="Qtd.">
                  <Input
                    type="number"
                    min={1}
                    value={l.qty}
                    onChange={(e) =>
                      update(l.key, {
                        qty: Math.max(1, Number(e.target.value) || 1),
                      })
                    }
                  />
                </Field>
                <Field label="Preço un.">
                  <Input inputMode="decimal" value={l.price} onChange={(e) => update(l.key, { price: e.target.value })} placeholder="a ver" />
                </Field>
                <button
                  type="button"
                  onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                  className="min-h-10 rounded-lg px-3 text-sm text-muted hover:bg-card-2 hover:text-danger"
                  aria-label={`Tirar ${l.description}`}
                >
                  Tirar
                </button>
              </li>
            ))}
          </ul>
        )}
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
      <Modal title="Entregue ✓" onClose={onClose} footer={<Button onClick={onClose}>Fechar</Button>}>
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
