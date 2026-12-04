// Escolher a cliente digitando o nome: a lista filtra enquanto digita, em vez de rolar um select comprido.
import { type KeyboardEvent, type ReactNode, useId, useMemo, useRef, useState } from 'react';
import { Search, X, cx, matchesSearch } from '@familia/ui';
import { type Customer, formatBRL } from '../shared';

type Option = { id: string; name: string; hint?: ReactNode };

/** Quantas clientes a lista mostra de uma vez (a busca afina o resto). */
const LIMIT = 60;

export function CustomerPicker({
  customers,
  value,
  onChange,
  emptyLabel,
  extra = [],
  showDebt = false,
  label = 'Cliente',
  invalid = false,
}: {
  customers: Customer[] | undefined;
  value: string;
  onChange: (id: string) => void;
  /** Texto de "nenhuma" (ex.: "Sem cliente (balcão)"); vira a primeira opção da lista. */
  emptyLabel: string;
  /** Opções fixas no topo (ex.: "Loja (repor o estoque)"). */
  extra?: Option[];
  /** Mostra quanto a cliente deve ao lado do nome. */
  showDebt?: boolean;
  label?: string;
  invalid?: boolean;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const open = query !== null;

  const selected = extra.find((o) => o.id === value) ?? customers?.find((c) => c.id === value) ?? null;
  const { options, matches } = useMemo(() => {
    const q = query ?? '';
    const list = (customers ?? [])
      .filter((c) => matchesSearch(q, c.name, c.phone))
      .slice(0, LIMIT)
      .map((c) => ({
        id: c.id,
        name: c.name,
        hint: showDebt && c.balanceCents > 0 ? <span className="text-xs text-warn">deve {formatBRL(c.balanceCents)}</span> : c.phone ? <span className="text-xs text-muted">{c.phone}</span> : null,
      }));
    const fixed = extra.filter((o) => matchesSearch(q, o.name));
    return { options: [{ id: '', name: emptyLabel }, ...fixed, ...list] as Option[], matches: fixed.length + list.length };
  }, [customers, query, emptyLabel, extra, showDebt]);

  const pick = (o: Option) => {
    onChange(o.id);
    setQuery(null);
    input.current?.blur();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return setQuery('');
      setActive((i) => (e.key === 'ArrowDown' ? Math.min(options.length - 1, i + 1) : Math.max(0, i - 1)));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      const o = options[active];
      if (o) pick(o);
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation();
      setQuery(null);
    }
  };

  return (
    <div className="relative">
      <div className={cx('flex h-10 items-center gap-2 rounded-lg border bg-page px-3 focus-within:border-accent', invalid ? 'border-danger' : 'border-line-strong')}>
        <Search aria-hidden className="size-4 shrink-0 text-muted" />
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
          autoComplete="off"
          value={open ? query : (selected?.name ?? '')}
          placeholder={open ? 'Digite o nome ou o telefone' : emptyLabel}
          onFocus={() => (setQuery(''), setActive(0))}
          onBlur={() => setQuery(null)}
          onChange={(e) => (setQuery(e.target.value), setActive(e.target.value ? 1 : 0))}
          onKeyDown={onKey}
          className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted/80"
        />
        {value && !open && (
          <button type="button" aria-label="Tirar a cliente" onClick={() => onChange('')} className="-mr-1 grid size-7 place-items-center rounded-md text-muted hover:bg-card-2 hover:text-ink">
            <X aria-hidden className="size-4" />
          </button>
        )}
      </div>
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          // Clicar na lista não pode tirar o foco do campo antes de escolher.
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-line bg-card p-1 shadow-xl"
        >
          {options.map((o, i) => (
            <li
              key={o.id || 'none'}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={o.id === value}
              onClick={() => pick(o)}
              onMouseEnter={() => setActive(i)}
              className={cx(
                'flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-lg px-3 text-sm',
                i === active && 'bg-card-2',
                o.id === '' ? 'text-muted' : 'text-ink',
                o.id === value && 'font-semibold text-accent',
              )}
            >
              <span className="truncate">{o.name}</span>
              {o.hint}
            </li>
          ))}
          {matches === 0 && query && <li className="px-3 py-2 text-sm text-muted">Ninguém com “{query}”.</li>}
        </ul>
      )}
    </div>
  );
}
