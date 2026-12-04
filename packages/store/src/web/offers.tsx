// Itens das revistas em vigor (ciclo ativo): aparecem na busca da venda e do pedido, depois do que tem no estoque.
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Pill, formatDate } from '@familia/ui';
import { type CatalogOffer, formatBRL } from '../shared';
import { BrandDot } from './brands';
import { useBiz } from './context';

const fold = (s: string | null | undefined) =>
  (s ?? '')
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase();

export function useOffers() {
  const { api, key } = useBiz();
  const all = useQuery({ queryKey: [...key, 'offers'], queryFn: api.catalogOffers, staleTime: 10 * 60_000 }).data ?? [];
  // Oferta de cada produto ligado: a promoção vem antes (a lista já chega com as promoções primeiro).
  const byProduct = useMemo(() => {
    const m = new Map<string, CatalogOffer>();
    for (const o of all) if (o.productId && !m.has(o.productId)) m.set(o.productId, o);
    return m;
  }, [all]);
  return { all, byProduct };
}

/** Busca nas revistas em vigor por nome, código ou texto da promoção; sem busca, as promoções. */
export function searchOffers(offers: CatalogOffer[], search: string, opts: { brand?: string; limit?: number } = {}) {
  const q = fold(search.trim());
  const list = offers.filter((o) => (!opts.brand || o.brand === opts.brand) && (q ? fold(`${o.name} ${o.code ?? ''} ${o.promoText ?? ''} ${o.brand}`).includes(q) : o.isPromo));
  return list.slice(0, opts.limit ?? 20);
}

const short = (iso: string) => formatDate(iso).slice(0, 5);

/** Linha de um item da revista na busca. */
export function OfferInfo({ o, stock }: { o: CatalogOffer; stock?: number | null }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <BrandDot brand={o.brand} />
      <span className="min-w-0">
        <span className="block truncate font-medium text-ink">{o.name}</span>
        <span className="flex flex-wrap items-center gap-1 text-xs text-muted">
          {[o.code, o.size, `${o.cycleName} até ${short(o.cycleEnd)}`].filter(Boolean).join(' · ')}
          {o.isPromo && <Pill tone="accent">{o.discountPct ? `−${o.discountPct}%` : (o.promoText ?? 'promoção')}</Pill>}
          {stock !== undefined && stock !== null && stock > 0 && <Pill>tem {stock} no estoque</Pill>}
        </span>
      </span>
    </span>
  );
}

export function OfferPrice({ o }: { o: CatalogOffer }) {
  return (
    <span className="grid text-right whitespace-nowrap">
      <span className="font-semibold text-ink tabular-nums">{o.priceCents !== null ? formatBRL(o.priceCents) : '—'}</span>
      {o.regularPriceCents !== null && <span className="text-xs text-muted line-through tabular-nums">{formatBRL(o.regularPriceCents)}</span>}
    </span>
  );
}

/** Selo curto: o produto está na revista em vigor (com o preço dela). */
export function OfferBadge({ o }: { o: CatalogOffer | undefined }) {
  if (!o) return null;
  return (
    <Pill tone="accent">
      revista {o.priceCents !== null ? formatBRL(o.priceCents) : ''}
      {o.discountPct ? ` −${o.discountPct}%` : ''}
    </Pill>
  );
}
