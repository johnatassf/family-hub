// Cor de cada marca: só identifica (bolinha ao lado do nome, barras do Início); o nome sempre aparece junto.
const BRAND_COLOR: Record<string, string> = {
  Natura: '#d9822b',
  Avon: '#c2185b',
  Jequiti: '#1f6fb2',
  'O Boticário': '#2e7d5b',
  Eudora: '#7b3fa0',
  Própria: '#b4566c',
};

export const NO_BRAND = 'Sem marca';
export const brandColor = (brand: string | null | undefined) => (brand && BRAND_COLOR[brand]) || '#8c817e';

export function BrandDot({ brand }: { brand: string | null | undefined }) {
  return <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: brandColor(brand) }} />;
}
