import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Button, Card, Empty, Field, Input, Notice, PageHeader, Pill, Select, centsToInput, cx, errorMessage, formatDate, parseBRL, whatsappLink } from '@familia/ui';
import { type CatalogOffer, KIND_LABEL, PAYMENT_LABEL, PAYMENT_METHODS, type PaymentMethod, type Product, formatBRL } from '../../shared';
import { addDays, todayBR } from '../api';
import { BrandDot } from '../brands';
import { useBiz } from '../context';
import { CustomerPicker } from '../customerPicker';
import { InstallmentsField, autoPlan, installmentsError, installmentsInput, installmentsText } from '../installments';
import { Chips } from '../menu';
import { OfferBadge, OfferInfo, OfferPrice, searchOffers, useOffers } from '../offers';

interface CartLine {
  key: string;
  productId: string | null;
  description: string;
  qty: number;
  unitPriceCents: number;
  /** Estoque disponível (produto) ou quantos kits dá para montar; null = não controla. */
  available: number | null;
  /** De onde sai: do estoque (vende agora) ou pedido à marca (vira encomenda e é cobrado na entrega). */
  source: 'stock' | 'order';
  brand: string | null;
  code: string | null;
  /** Sem estoque para tudo (#31): só esta venda (baixa o que tem, sem ficar negativo) ou dar entrada antes de vender. */
  stockMode?: 'cap' | 'in';
  /** Quantas unidades entram no estoque (modo "in"). */
  stockInQty?: number;
  /** Custo unitário digitado na hora (texto do campo). */
  costInput?: string;
}

/** Produto que controla estoque e não tem para a quantidade, ou que nunca teve estoque lançado. */
function stockGap(l: CartLine, kind: Product['kind'] | undefined) {
  if (l.source !== 'stock' || !l.productId || kind !== 'product') return null;
  const missing = l.available === null ? l.qty : l.qty - Math.max(l.available, 0);
  const short = l.available !== null && missing > 0;
  // Sem estoque lançado: por padrão vende como sempre; dar entrada é opcional. Faltando: por padrão, só esta venda.
  const mode = l.stockMode ?? (short ? 'cap' : undefined);
  return { short, untracked: l.available === null, missing: Math.max(missing, 0), mode, inQty: l.stockInQty ?? Math.max(missing, 1) };
}

const SECTION = 'mt-4 mb-2 text-xs font-semibold tracking-wide text-muted uppercase first:mt-0';

const fold = (s: string) => s.normalize('NFKD').replace(/\p{Mn}/gu, '').toLowerCase();

export function Pos() {
  const { api, key, canWrite, business } = useBiz();
  const qc = useQueryClient();
  const products = useQuery({ queryKey: [...key, 'products'], queryFn: api.products });
  const customers = useQuery({ queryKey: [...key, 'customers'], queryFn: api.customers });

  const [params] = useSearchParams();
  const [search, setSearch] = useState('');
  const [brand, setBrand] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState('');
  // Vindo da ficha do cliente (/loja/vender?cliente=…), a venda já abre com a cliente escolhida.
  const [customerId, setCustomerId] = useState(params.get('cliente') ?? '');
  // Celular: o carrinho fica numa folha que sobe da barra "Cobrar". No computador fica sempre ao lado.
  const [sheet, setSheet] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>('pix');
  const [date, setDate] = useState(todayBR());
  // Fiado: a data de cada parcela (uma só = pagamento numa vez).
  const [plan, setPlan] = useState(() => autoPlan([addDays(todayBR(), 30)]));
  const [newCustomer, setNewCustomer] = useState<{ name: string; phone: string } | null>(null);
  const [loose, setLoose] = useState<{ description: string; price: string } | null>(null);
  const [done, setDone] = useState<{ id: string; totalCents: number; receipt: string; phone: string | null; ordered: number; orderError: string | null } | null>(null);

  const sellable = (products.data ?? []).filter((p) => p.active && p.kind !== 'supply');
  const offers = useOffers();
  const byId = useMemo(() => new Map((products.data ?? []).map((p) => [p.id, p])), [products.data]);
  const stockOf = (p: Product) => (p.kind === 'kit' ? (p.buildable ?? null) : p.stockQty);
  const brands = useMemo(() => [...new Set(sellable.map((p) => p.brand).filter((b): b is string => Boolean(b)))].sort(), [sellable]);
  const results = useMemo(() => {
    const q = fold(search.trim());
    let list = brand ? sellable.filter((p) => p.brand === brand) : sellable;
    if (q) list = list.filter((p) => fold(`${p.name} ${p.brand ?? ''} ${p.sku ?? ''}`).includes(q));
    // Sem busca, os mais vendidos dos últimos 30 dias aparecem primeiro.
    else list = [...list].sort((a, b) => (b.soldLast30 ?? 0) - (a.soldLast30 ?? 0));
    // Primeiro o que tem no estoque; depois a revista em vigor; por fim o resto do cadastro.
    const inStock = list.filter((p) => (stockOf(p) ?? 0) > 0).slice(0, 30);
    const others = list.filter((p) => (stockOf(p) ?? 0) <= 0).slice(0, q ? 30 : 12);
    return { inStock, others };
  }, [search, sellable, brand]);
  const offerResults = useMemo(() => searchOffers(offers.all, search, { brand, limit: search.trim() ? 30 : 12 }), [offers.all, search, brand]);

  const add = (p: Product) =>
    setCart((c) => {
      const existing = c.find((l) => l.productId === p.id);
      if (existing) return c.map((l) => (l === existing ? { ...l, qty: l.qty + 1 } : l));
      // Sem estoque e com marca: já entra como "pedir à marca" (dá para trocar no carrinho).
      const avail = stockOf(p);
      const source = avail !== null && avail <= 0 && p.kind === 'product' && p.brand ? 'order' : 'stock';
      const offer = source === 'order' ? offers.byProduct.get(p.id) : undefined;
      return [
        ...c,
        { key: p.id, productId: p.id, description: p.name, qty: 1, unitPriceCents: offer?.priceCents ?? p.priceCents ?? 0, available: avail, source, brand: p.brand, code: p.sku },
      ];
    });
  const addOffer = (o: CatalogOffer) =>
    setCart((c) => {
      const k = `o:${o.id}`;
      const existing = c.find((l) => l.key === k);
      if (existing) return c.map((l) => (l === existing ? { ...l, qty: l.qty + 1 } : l));
      const p = o.productId ? byId.get(o.productId) : undefined;
      return [
        ...c,
        {
          key: k,
          productId: o.productId,
          description: p?.name ?? o.name,
          qty: 1,
          unitPriceCents: o.priceCents ?? p?.priceCents ?? 0,
          available: p ? stockOf(p) : null,
          source: 'order',
          brand: o.brand,
          code: o.code ?? p?.sku ?? null,
        },
      ];
    });
  /** Troca de onde sai o item: pedido usa o preço da revista em vigor; estoque, o preço do cadastro. */
  const setSource = (l: CartLine, source: CartLine['source']) => {
    const p = l.productId ? byId.get(l.productId) : undefined;
    const offer = l.productId ? offers.byProduct.get(l.productId) : undefined;
    const price = source === 'order' ? (offer?.priceCents ?? l.unitPriceCents) : (p?.priceCents ?? l.unitPriceCents);
    update(l.key, { source, unitPriceCents: price });
  };
  const removeOne = (productId: string) =>
    setCart((c) => c.flatMap((l) => (l.productId !== productId ? [l] : l.qty > 1 ? [{ ...l, qty: l.qty - 1 }] : [])));
  const inCart = (productId: string) => cart.find((l) => l.productId === productId)?.qty ?? 0;
  const offerInCart = (o: CatalogOffer) => cart.find((l) => l.key === `o:${o.id}`)?.qty ?? 0;
  const count = cart.reduce((a, l) => a + l.qty, 0);
  const update = (k: string, patch: Partial<CartLine>) => setCart((c) => c.map((l) => (l.key === k ? { ...l, ...patch } : l)));

  const stockLines = cart.filter((l) => l.source === 'stock');
  const orderLines = cart.filter((l) => l.source === 'order');
  const orderTotal = orderLines.reduce((a, l) => a + l.qty * l.unitPriceCents, 0);
  const subtotal = stockLines.reduce((a, l) => a + l.qty * l.unitPriceCents, 0);
  const discountCents = Math.min(parseBRL(discount) ?? 0, subtotal);
  const total = subtotal - discountCents;
  const customer = customers.data?.find((c) => c.id === customerId) ?? null;

  const createCustomer = useMutation({
    mutationFn: () => api.createCustomer({ name: newCustomer!.name.trim(), phone: newCustomer!.phone.trim() || null }),
    onSuccess: ({ id }) => {
      setCustomerId(id);
      setNewCustomer(null);
      qc.invalidateQueries({ queryKey: [...key, 'customers'] });
    },
  });

  // Do estoque: venda (paga ou fiado). Pedir à marca: encomenda da cliente em Pedidos, cobrada na entrega.
  const finish = useMutation({
    mutationFn: async () => {
      const sale = stockLines.length
        ? await api.createSale({
            date,
            customerId: customerId || null,
            items: stockLines.map((l) => {
              const gap = stockGap(l, l.productId ? byId.get(l.productId)?.kind : undefined);
              const cost = l.costInput ? parseBRL(l.costInput) : null;
              return {
                productId: l.productId,
                description: l.productId ? null : l.description,
                qty: l.qty,
                unitPriceCents: l.unitPriceCents,
                // Faltando estoque, a venda nunca deixa o estoque negativo; com entrada, as unidades entram antes.
                stockIn: gap?.mode === 'in' ? gap.inQty : null,
                capStock: gap?.mode === 'in' || gap?.mode === 'cap',
                unitCostCents: gap && cost !== null ? cost : null,
              };
            }),
            discountCents,
            paymentMethod: method,
            dueDate: method === 'fiado' ? plan[0]!.dueDate : null,
            installments: method === 'fiado' ? installmentsInput(plan, total) : null,
          })
        : null;
      let orderError: unknown = null;
      if (orderLines.length) {
        try {
          await api.createOrder({
            customerId: customerId || null,
            items: orderLines.map((l) => ({ productId: l.productId, brand: l.brand, code: l.code, description: l.description, qty: l.qty, unitPriceCents: l.unitPriceCents })),
          });
        } catch (e) {
          // Sem venda, o erro aparece direto; com venda já gravada, a encomenda fica no carrinho para tentar de novo.
          if (!sale) throw e;
          orderError = e;
        }
      }
      return { sale, orderError };
    },
    onSuccess: ({ sale, orderError }) => {
      const line = (l: CartLine) => `${l.qty}x ${l.description} — ${formatBRL(l.qty * l.unitPriceCents)}`;
      const ordered = orderError ? [] : orderLines;
      const receipt = [
        `*${business.name}*`,
        `Data: ${formatDate(date)}`,
        ...stockLines.map(line),
        discountCents ? `Desconto: −${formatBRL(discountCents)}` : null,
        sale ? `*Total: ${formatBRL(sale.totalCents)}*` : null,
        sale ? `Pagamento: ${PAYMENT_LABEL[method]}${method === 'fiado' ? ` — ${installmentsText(plan, sale.totalCents)}` : ''}` : null,
        ordered.length ? `${sale ? '\n' : ''}*Encomenda (chega depois):*` : null,
        ...ordered.map(line),
        ordered.length ? `Total da encomenda: ${formatBRL(ordered.reduce((a, l) => a + l.qty * l.unitPriceCents, 0))} (paga na entrega)` : null,
        'Obrigada pela preferência! 🎁',
      ]
        .filter(Boolean)
        .join('\n');
      setDone({ id: sale?.id ?? '', totalCents: sale?.totalCents ?? 0, receipt, phone: customer?.phone ?? null, ordered: ordered.length, orderError: orderError ? errorMessage(orderError) : null });
      if (orderError) {
        setCart(orderLines);
        setDiscount('');
        setSheet(false);
        qc.invalidateQueries({ queryKey: key });
        return;
      }
      setCart([]);
      setDiscount('');
      setCustomerId('');
      setMethod('pix');
      setSheet(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      qc.invalidateQueries({ queryKey: key });
    },
  });

  const productCard = (p: Product) => {
      const avail = p.kind === 'kit' ? (p.buildable ?? null) : p.stockQty;
      const qty = inCart(p.id);
      return (
        <li key={p.id} className={cx('flex items-stretch overflow-hidden rounded-xl border transition', qty ? 'border-accent bg-accent-soft/40' : 'border-line bg-card hover:border-accent')}>
          <button onClick={() => add(p)} className="flex min-h-14 min-w-0 flex-1 items-center justify-between gap-3 px-3 py-2.5 text-left text-sm" aria-label={`Adicionar ${p.name}`}>
            <span className="flex min-w-0 items-center gap-2.5">
              <BrandDot brand={p.brand} />
              <span className="min-w-0">
                <span className="block truncate font-medium text-ink">{p.name}</span>
                <span className={cx('text-xs', avail !== null && avail <= 0 ? 'text-warn' : 'text-muted')}>
                  {p.kind === 'kit' ? KIND_LABEL.kit : (p.brand ?? 'Sem marca')}
                  {avail !== null && <> · {p.kind === 'kit' ? `dá p/ montar ${avail}` : `estoque ${avail}`}</>}
                </span>
                <OfferBadge o={offers.byProduct.get(p.id)} />
              </span>
            </span>
            <span className="font-semibold whitespace-nowrap text-ink tabular-nums">{p.priceCents !== null ? formatBRL(p.priceCents) : '—'}</span>
          </button>
          {qty > 0 ? (
            <span className="flex items-center bg-accent text-accent-ink">
              <button type="button" onClick={() => removeOne(p.id)} aria-label={`Tirar um ${p.name}`} className="h-full w-9 text-lg">
                −
              </button>
              <span className="min-w-5 text-center text-sm font-bold tabular-nums" aria-label={`${qty} na venda`}>
                {qty}
              </span>
              <button type="button" onClick={() => add(p)} aria-label={`Pôr mais um ${p.name}`} className="h-full w-9 text-lg">
                +
              </button>
            </span>
          ) : (
            <span aria-hidden className="flex w-11 items-center justify-center text-xl font-semibold text-accent">
              +
            </span>
          )}
        </li>
      );
  };

  if (!canWrite) return <Notice tone="info">Você só tem acesso de visualização nesta loja.</Notice>;

  return (
    <>
      <PageHeader title="Nova venda" description="Toque nos produtos, depois em “Cobrar”. Fiado fica em “A receber”." />
      {done && (
        <Notice tone="success" onClose={() => setDone(null)}>
          {done.id && (
            <>
              <b>Venda de {formatBRL(done.totalCents)} registrada.</b> O estoque já foi baixado.{' '}
            </>
          )}
          {done.ordered > 0 && <b>{done.ordered} item(ns) encomendado(s): estão em Pedidos, a pedir, e são cobrados na entrega.</b>}
          {done.orderError && <span className="block text-danger">A encomenda não foi salva ({done.orderError}). Ela ficou no carrinho: tente de novo.</span>}
          <span className="mt-2 flex flex-wrap gap-2">
            {whatsappLink(done.phone, done.receipt) && (
              <a className="rounded-lg bg-positive px-3 py-1.5 text-xs font-semibold text-page" href={whatsappLink(done.phone, done.receipt)!} target="_blank" rel="noreferrer">
                Mandar recibo no WhatsApp
              </a>
            )}
            <button type="button" className="rounded-lg border border-current/30 px-3 py-1.5 text-xs font-semibold" onClick={() => navigator.clipboard?.writeText(done.receipt)}>
              Copiar recibo
            </button>
          </span>
        </Notice>
      )}
      {finish.isError && <Notice tone="error">{errorMessage(finish.error)}</Notice>}

      <div className="grid gap-4 xl:grid-cols-[1fr_28rem] xl:items-start">
        <Card title="Estoque e revista" actions={<Button size="sm" variant="outline" onClick={() => setLoose({ description: '', price: '' })}>+ Item avulso</Button>}>
          <Input type="search" className="min-h-11 w-full" placeholder="Buscar por nome, marca ou código…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar produto" />
          {brands.length > 1 && (
            <div className="mt-3">
              <Chips<string>
                label="Marca"
                value={brand}
                onChange={setBrand}
                options={[
                  { value: '', label: 'Todas' },
                  ...brands.map((b) => ({
                    value: b,
                    label: (
                      <>
                        <BrandDot brand={b} />
                        {b}
                      </>
                    ),
                  })),
                ]}
              />
            </div>
          )}
          {!search && <p className="mt-2 text-xs text-muted">Primeiro o que tem no estoque (os mais vendidos antes), depois as promoções da revista em vigor.</p>}
          {loose && (
            <form
              className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-line p-3"
              onSubmit={(e) => {
                e.preventDefault();
                const price = parseBRL(loose.price);
                if (!loose.description.trim() || price === null) return;
                setCart((c) => [...c, { key: crypto.randomUUID(), productId: null, description: loose.description.trim(), qty: 1, unitPriceCents: price, available: null, source: 'stock', brand: null, code: null }]);
                setLoose(null);
              }}
            >
              <div className="min-w-48 flex-1">
                <Field label="Descrição">
                  <Input value={loose.description} onChange={(e) => setLoose({ ...loose, description: e.target.value })} placeholder="ex.: Cesta personalizada" autoFocus />
                </Field>
              </div>
              <Field label="Preço">
                <Input className="w-32" inputMode="decimal" value={loose.price} onChange={(e) => setLoose({ ...loose, price: e.target.value })} placeholder="0,00" />
              </Field>
              <Button type="submit" size="sm">
                Adicionar
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setLoose(null)}>
                Cancelar
              </Button>
            </form>
          )}
          <div className="-mx-1 mt-3 h-[55vh] min-h-72 overflow-y-auto px-1 pb-1 xl:h-[calc(100dvh-19rem)] xl:min-h-96">
          {results.inStock.length > 0 && <p className={SECTION}>No estoque</p>}
          <ul className="grid gap-2 sm:grid-cols-2">
            {results.inStock.map((p) => productCard(p))}
          </ul>
          {offerResults.length > 0 && <p className={SECTION}>{search.trim() ? 'Na revista em vigor' : 'Promoções da revista em vigor'} · pedir à marca</p>}
          <ul className="grid gap-2 sm:grid-cols-2">
            {offerResults.map((o) => {
              const qty = offerInCart(o);
              const p = o.productId ? byId.get(o.productId) : undefined;
              return (
                <li key={o.id} className={cx('flex items-stretch overflow-hidden rounded-xl border transition', qty ? 'border-accent bg-accent-soft/40' : 'border-line bg-card hover:border-accent')}>
                  <button onClick={() => addOffer(o)} className="flex min-h-14 min-w-0 flex-1 items-center justify-between gap-3 px-3 py-2.5 text-left text-sm" aria-label={`Pedir ${o.name}`}>
                    <OfferInfo o={o} stock={p ? stockOf(p) : null} />
                    <OfferPrice o={o} />
                  </button>
                  <span aria-hidden className="flex w-11 items-center justify-center text-sm font-bold text-accent">
                    {qty > 0 ? qty : '+'}
                  </span>
                </li>
              );
            })}
          </ul>
          {results.others.length > 0 && <p className={SECTION}>{search.trim() ? 'Sem estoque no momento' : 'Outros do cadastro'}</p>}
          <ul className="grid gap-2 sm:grid-cols-2">
            {results.others.map((p) => productCard(p))}
          </ul>
          {!results.inStock.length && !results.others.length && !offerResults.length && (
            <Empty>{sellable.length || offers.all.length ? 'Nada encontrado.' : 'Cadastre produtos em “Produtos e kits”, ou use “Item avulso”.'}</Empty>
          )}
          </div>
        </Card>


        {/* Celular: folha que sobe da barra "Cobrar". Computador (xl): coluna fixa ao lado dos produtos. */}
        <div className={cx(sheet ? 'fixed inset-0 z-50 flex flex-col justify-end xl:static xl:z-auto xl:block' : 'hidden xl:sticky xl:top-6 xl:block')}>
          {sheet && <button type="button" aria-label="Fechar carrinho" onClick={() => setSheet(false)} className="absolute inset-0 bg-black/40 xl:hidden" />}
          <div
            role={sheet ? 'dialog' : undefined}
            aria-label={sheet ? 'Cobrar' : undefined}
            className={cx(sheet && 'relative max-h-[92vh] overflow-y-auto rounded-t-3xl shadow-2xl xl:max-h-none xl:overflow-visible xl:rounded-none xl:shadow-none')}
          >
        <Card
          title="Venda"
          className={cx(sheet && 'rounded-b-none xl:rounded-b-2xl')}
          actions={
            sheet ? (
              <button type="button" onClick={() => setSheet(false)} className="rounded-lg px-2 py-1 text-sm font-semibold text-muted hover:text-ink xl:hidden">
                Continuar escolhendo
              </button>
            ) : undefined
          }
        >
          {cart.length ? (
            <ul className="mb-4 grid gap-2">
              {cart.map((l) => {
                const kind = l.productId ? byId.get(l.productId)?.kind : undefined;
                const gap = stockGap(l, kind);
                // Kit sem componentes para montar: só o aviso (o kit usa o estoque dos componentes).
                const short = kind === 'kit' && l.source === 'stock' && l.available !== null && l.qty > l.available;
                const productCost = l.productId ? byId.get(l.productId)?.costCents : null;
                return (
                  <li key={l.key} className="rounded-lg border border-line px-3 py-2">
                    <div className="flex items-start justify-between gap-2 text-sm">
                      <span className="text-ink">{l.description}</span>
                      <button className="text-muted hover:text-danger" aria-label={`Remover ${l.description}`} onClick={() => setCart((c) => c.filter((x) => x.key !== l.key))}>
                        ×
                      </button>
                    </div>
                    <div className="mt-2 flex items-center gap-2 text-sm">
                      <Input className="w-16 py-1 text-center" type="number" min={1} value={l.qty} onChange={(e) => update(l.key, { qty: Math.max(1, Number(e.target.value) || 1) })} aria-label="Quantidade" />
                      <span className="text-muted">×</span>
                      <Input
                        className="w-28 py-1"
                        inputMode="decimal"
                        defaultValue={centsToInput(l.unitPriceCents)}
                        onBlur={(e) => update(l.key, { unitPriceCents: parseBRL(e.target.value) ?? l.unitPriceCents })}
                        aria-label="Preço unitário"
                      />
                      <span className="ml-auto font-semibold text-ink tabular-nums">{formatBRL(l.qty * l.unitPriceCents)}</span>
                    </div>
                    {(l.productId || l.source === 'order') && (
                      <div className="mt-2 flex gap-1" role="radiogroup" aria-label={`De onde sai ${l.description}`}>
                        {(['stock', 'order'] as const).map((src) => (
                          <button
                            key={src}
                            type="button"
                            role="radio"
                            aria-checked={l.source === src}
                            disabled={src === 'stock' && !l.productId}
                            onClick={() => setSource(l, src)}
                            className={cx(
                              'rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-40',
                              l.source === src ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong text-ink-2 hover:text-ink',
                            )}
                          >
                            {src === 'stock' ? `Do estoque${l.available !== null ? ` (${l.available})` : ''}` : 'Pedir à marca'}
                          </button>
                        ))}
                      </div>
                    )}
                    {l.source === 'order' && <p className="mt-1 text-xs text-muted">Vira encomenda em Pedidos; cobra na entrega.</p>}
                    {short && <p className="mt-1 text-xs text-warn">! Dá para montar {l.available} kit(s) com o estoque. A venda baixa os componentes mesmo assim — confira o estoque.</p>}
                    {l.source === 'stock' && l.unitPriceCents === 0 && <p className="mt-1 text-xs text-warn">! Item sem preço: confira o valor.</p>}
                    {gap && gap.untracked && !gap.mode && (
                      <button type="button" className="mt-1 text-xs font-semibold text-accent hover:underline" onClick={() => update(l.key, { stockMode: 'in' })}>
                        Esse produto não tem estoque lançado · dar entrada agora
                      </button>
                    )}
                    {gap?.mode && (
                      <div className="mt-2 grid gap-2 rounded-lg bg-card-2 p-2 text-xs">
                        <p className="text-ink-2">
                          {gap.untracked ? 'Esse produto não tem estoque lançado.' : `Estoque registrado: ${l.available}. Faltam ${gap.missing}.`} Como lançar?
                        </p>
                        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={`Estoque de ${l.description}`}>
                          {(
                            [
                              ['cap', 'Só esta venda'],
                              ['in', 'Dar entrada no estoque'],
                            ] as const
                          ).map(([m, label]) => (
                            <button
                              key={m}
                              type="button"
                              role="radio"
                              aria-checked={gap.mode === m}
                              onClick={() => update(l.key, { stockMode: m })}
                              className={cx(
                                'rounded-md border px-2.5 py-1 font-medium',
                                gap.mode === m ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong text-ink-2 hover:text-ink',
                              )}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <p className="text-muted">
                          {gap.mode === 'cap'
                            ? gap.untracked
                              ? 'A venda conta normalmente e o estoque continua sem controle.'
                              : `Baixa o que tem (${Math.max(l.available ?? 0, 0)}) e o resto sai só nesta venda: o estoque não fica negativo.`
                            : 'Registra a mercadoria que chegou (como uma compra) e a venda baixa dela. O que sobrar fica no estoque.'}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          {gap.mode === 'in' && (
                            <label className="flex items-center gap-1.5 text-ink-2">
                              Chegaram
                              <Input
                                className="w-16 py-1 text-center"
                                type="number"
                                min={1}
                                value={gap.inQty}
                                onChange={(e) => update(l.key, { stockInQty: Math.max(1, Number(e.target.value) || 1) })}
                                aria-label="Unidades que entram no estoque"
                              />
                              un.
                            </label>
                          )}
                          <label className="flex items-center gap-1.5 text-ink-2">
                            Custo un.
                            <Input
                              className="w-24 py-1"
                              inputMode="decimal"
                              placeholder={productCost != null ? centsToInput(productCost) : 'opcional'}
                              value={l.costInput ?? ''}
                              onChange={(e) => update(l.key, { costInput: e.target.value })}
                              aria-label="Custo unitário"
                            />
                          </label>
                        </div>
                        {productCost == null && !l.costInput && <p className="text-muted">Sem custo, o lucro dessa venda não entra no relatório. Informe se souber.</p>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty>Toque nos produtos para adicionar.</Empty>
          )}

          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Desconto">
                <Input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0,00" />
              </Field>
              <Field label="Data">
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value || todayBR())} />
              </Field>
            </div>

            <Field label="Cliente">
              {newCustomer ? (
                <div className="grid gap-2 rounded-lg border border-line p-2">
                  <Input placeholder="Nome" value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} autoFocus />
                  <Input placeholder="WhatsApp (opcional)" inputMode="tel" value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} />
                  {createCustomer.isError && <p className="text-xs text-danger">{errorMessage(createCustomer.error)}</p>}
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => newCustomer.name.trim() && createCustomer.mutate()} loading={createCustomer.isPending}>
                      Salvar cliente
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setNewCustomer(null)}>
                      Cancelar
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2">
                  <div className="min-w-0 flex-1">
                    <CustomerPicker customers={customers.data} value={customerId} onChange={setCustomerId} emptyLabel="Sem cliente (balcão)" showDebt />
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setNewCustomer({ name: '', phone: '' })}>
                    Novo
                  </Button>
                </div>
              )}
            </Field>

            {stockLines.length > 0 && (
            <div>
              <span className="mb-1.5 block text-sm font-medium text-ink-2">Pagamento</span>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Forma de pagamento">
                {PAYMENT_METHODS.map((m) => (
                  <button
                    key={m}
                    role="radio"
                    aria-checked={method === m}
                    onClick={() => setMethod(m)}
                    className={cx('rounded-md border px-2.5 py-1.5 text-xs font-medium', method === m ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong text-ink-2 hover:text-ink')}
                  >
                    {PAYMENT_LABEL[m]}
                  </button>
                ))}
              </div>
            </div>
            )}
            {stockLines.length > 0 && method === 'fiado' && (
              <InstallmentsField totalCents={total} plan={plan} onChange={setPlan} minDate={date} hint={!customerId ? 'Escolha o cliente: fiado precisa de cliente.' : undefined} />
            )}

            <div className="mt-2 grid gap-1 border-t border-line pt-3 text-sm">
              <div className="flex justify-between text-ink-2">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatBRL(subtotal)}</span>
              </div>
              {discountCents > 0 && (
                <div className="flex justify-between text-ink-2">
                  <span>Desconto</span>
                  <span className="tabular-nums">−{formatBRL(discountCents)}</span>
                </div>
              )}
              <div className="flex items-baseline justify-between">
                <span className="text-ink">{orderLines.length ? 'Agora (do estoque)' : 'Total'}</span>
                <span className="text-2xl font-bold text-ink tabular-nums">{formatBRL(total)}</span>
              </div>
              {orderLines.length > 0 && (
                <div className="flex justify-between text-ink-2">
                  <span>Encomenda (cobra na entrega)</span>
                  <span className="tabular-nums">{formatBRL(orderTotal)}</span>
                </div>
              )}
            </div>
            {orderLines.length > 0 && !customerId && <p className="text-xs text-warn">Escolha a cliente: a encomenda é para ela.</p>}
            <Button
              onClick={() => finish.mutate()}
              loading={finish.isPending}
              disabled={
                !cart.length ||
                (stockLines.length > 0 && method === 'fiado' && (!customerId || Boolean(installmentsError(plan, total)))) ||
                (orderLines.length > 0 && !customerId)
              }
            >
              {stockLines.length ? `Finalizar venda${method === 'fiado' ? ' (fiado)' : ''}${orderLines.length ? ' e encomenda' : ''}` : 'Salvar encomenda'}
            </Button>
            {method === 'fiado' && customer && <Pill tone="warn">{customer.name} ficará devendo {formatBRL(total + customer.balanceCents)} no total</Pill>}
          </div>
        </Card>
          </div>
        </div>
      </div>

      {/* Celular: barra fixa com o total; abre o carrinho para escolher cliente, desconto e pagamento. */}
      {!sheet && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-side px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] xl:hidden">
          {count > 0 ? (
            <button
              type="button"
              onClick={() => setSheet(true)}
              className="flex min-h-14 w-full items-center justify-between rounded-2xl bg-accent px-5 text-accent-ink shadow-lg shadow-accent/25"
            >
              <span className="text-sm font-medium">
                {count} {count === 1 ? 'item' : 'itens'}
              </span>
              <span className="text-base font-bold">{stockLines.length ? `Cobrar ${formatBRL(total)}` : 'Ver encomenda'}</span>
            </button>
          ) : (
            <p className="flex min-h-14 items-center justify-center text-sm text-muted">Toque num produto para pôr na venda</p>
          )}
        </div>
      )}
    </>
  );
}
