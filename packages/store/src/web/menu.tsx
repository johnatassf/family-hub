// Menu ⋯ de uma linha de tabela (computador): ações do item sem encher a linha de botões.
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { cx } from '@familia/ui';

export type MenuAction = { label: string; to?: string; href?: string; onSelect?: () => void; danger?: boolean; hidden?: boolean };

const itemClass = (danger?: boolean) =>
  cx('flex min-h-10 w-full items-center rounded-lg px-3 text-left text-sm hover:bg-card-2', danger ? 'text-danger' : 'text-ink');

export function RowMenu({ label, actions }: { label: string; actions: MenuAction[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const visible = actions.filter((a) => !a.hidden);
  if (!visible.length) return null;
  const close = () => setOpen(false);
  const render = (a: MenuAction): ReactNode => {
    if (a.to)
      return (
        <Link role="menuitem" to={a.to} onClick={close} className={itemClass(a.danger)}>
          {a.label}
        </Link>
      );
    if (a.href)
      return (
        <a role="menuitem" href={a.href} target="_blank" rel="noreferrer" onClick={close} className={itemClass(a.danger)}>
          {a.label}
        </a>
      );
    return (
      <button type="button" role="menuitem" onClick={() => (close(), a.onSelect?.())} className={itemClass(a.danger)}>
        {a.label}
      </button>
    );
  };
  return (
    <div ref={box} className="relative inline-block text-left">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        className={cx('flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-card-2 hover:text-ink', open && 'bg-card-2 text-ink')}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open && (
        <div id={id} role="menu" className="absolute right-0 z-20 mt-1 grid w-52 gap-0.5 rounded-xl border border-line bg-card p-1.5 shadow-xl">
          {visible.map((a) => (
            <div key={a.label}>{render(a)}</div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Abas de uma tela (ficha do cliente, produtos…). */
export function Tabs<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; count?: number }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-line">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            '-mb-px min-h-11 shrink-0 border-b-[3px] px-3 text-sm font-semibold whitespace-nowrap',
            value === o.value ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-ink',
          )}
        >
          {o.label}
          {o.count ? <span className="ml-1.5 rounded-md bg-card-2 px-1.5 text-xs text-ink-2">{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Chips de filtro (celular e computador). */
export function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex gap-2 overflow-x-auto pb-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold transition',
            value === o.value ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong bg-card text-ink hover:border-accent',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
