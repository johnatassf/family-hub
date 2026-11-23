import { type ReactNode, useState } from 'react';
import { cx, thClass } from './components';

// Ordenação e busca das listas. Todas as tabelas usam o mesmo cabeçalho clicável, então o
// comportamento é igual em qualquer tela: 1º clique na direção natural da coluna, 2º inverte.

export type SortDir = 'asc' | 'desc';
export interface SortState<K extends string = string> {
  key: K;
  dir: SortDir;
}

type SortValue = string | number | boolean | null | undefined;
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

const isEmpty = (v: SortValue) => v === null || v === undefined || v === '';

/** Ordena uma cópia das linhas. Vazios ficam sempre no fim; textos sem diferenciar maiúsculas e acentos. */
export function sortRows<T, K extends string>(rows: readonly T[], sort: SortState<K>, get: Record<K, (row: T) => SortValue>): T[] {
  const value = get[sort.key];
  if (!value) return [...rows];
  const m = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (isEmpty(x)) return isEmpty(y) ? 0 : 1;
    if (isEmpty(y)) return -1;
    if (typeof x === 'number' && typeof y === 'number') return m * (x - y);
    if (typeof x === 'boolean' && typeof y === 'boolean') return m * (Number(x) - Number(y));
    return m * collator.compare(String(x), String(y));
  });
}

/** Ordenação de uma lista que já está toda na tela. `get` diz o valor de cada coluna. */
export function useSort<T, K extends string>(rows: readonly T[], get: Record<K, (row: T) => SortValue>, initial: SortState<K>) {
  const [sort, setSort] = useState<SortState<K>>(initial);
  return { sorted: sortRows(rows, sort, get), sort, setSort };
}

/** Cabeçalho de coluna que ordena. `first` é a direção do 1º clique (valores e datas costumam começar do maior). */
export function SortTh<K extends string>({
  k,
  sort,
  onSort,
  first = 'asc',
  align,
  className,
  children,
}: {
  k: K;
  sort: SortState<K>;
  onSort: (next: SortState<K>) => void;
  first?: SortDir;
  align?: 'right';
  className?: string;
  children: ReactNode;
}) {
  const active = sort.key === k;
  const next: SortState<K> = { key: k, dir: active ? (sort.dir === 'asc' ? 'desc' : 'asc') : first };
  return (
    <th
      className={cx(thClass, align === 'right' && 'text-right', className)}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => onSort(next)}
        className={cx(
          'group inline-flex items-center gap-1 rounded font-medium hover:text-ink focus-visible:outline-2 focus-visible:outline-accent',
          active && 'text-ink',
          align === 'right' && 'flex-row-reverse',
        )}
      >
        {children}
        <span aria-hidden className={cx('w-2.5 text-[10px]', active ? 'text-accent' : 'opacity-0 group-hover:opacity-60')}>
          {active && sort.dir === 'desc' ? '▼' : '▲'}
        </span>
      </button>
    </th>
  );
}

/** Texto sem acento e em minúsculas, para comparar buscas. */
export const foldText = (s: string | null | undefined) =>
  (s ?? '')
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase();

/** Busca da tela: cada palavra digitada precisa aparecer em algum dos textos (sem diferenciar acentos). */
export function matchesSearch(term: string, ...texts: (string | null | undefined)[]) {
  const words = foldText(term).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = texts.map(foldText).join(' ');
  return words.every((w) => haystack.includes(w));
}
