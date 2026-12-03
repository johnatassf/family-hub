// Marcas da loja (cadastradas em Configurações). A cor só identifica (bolinha ao lado do nome, barras do Início);
// o nome sempre aparece junto.
import { useQuery } from '@tanstack/react-query';
import type { Brand } from '../shared';
import { useBiz } from './context';

/** Cores padrão, para marca sem cor escolhida. */
const DEFAULT_COLOR: Record<string, string> = {
  Natura: '#d9822b',
  Avon: '#c2185b',
  Jequiti: '#1f6fb2',
  'O Boticário': '#2e7d5b',
  Eudora: '#7b3fa0',
  Própria: '#b4566c',
};
const GRAY = '#8c817e';

export const NO_BRAND = 'Sem marca';

/** Marcas da loja (ativas primeiro). Mesma chave em todas as telas: a lista vem uma vez só. */
export function useBrands() {
  const { api, key } = useBiz();
  const q = useQuery({ queryKey: [...key, 'brands'], queryFn: api.brands, staleTime: 5 * 60_000 });
  const all = q.data ?? [];
  return { all, active: all.filter((b) => b.active), isLoading: q.isLoading };
}

export const brandColor = (brand: string | null | undefined, brands: Pick<Brand, 'name' | 'color'>[] = []) =>
  (brand && (brands.find((b) => b.name === brand)?.color || DEFAULT_COLOR[brand])) || GRAY;

export function BrandDot({ brand }: { brand: string | null | undefined }) {
  const { all } = useBrands();
  return <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: brandColor(brand, all) }} />;
}

/** Opções de marca para um <Select>: as ativas, mais a atual se ela estiver desativada. */
export function brandOptions(brands: Brand[], current?: string | null) {
  const names = brands.filter((b) => b.active).map((b) => b.name);
  if (current && !names.includes(current)) names.push(current);
  return names;
}
