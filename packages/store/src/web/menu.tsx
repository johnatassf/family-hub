// Menu ⋯ de uma linha de tabela (computador): ações do item sem encher a linha de botões.
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ChevronDown, cx } from '@familia/ui';

export type MenuAction = { label: string; to?: string; href?: string; onSelect?: () => void; danger?: boolean; hidden?: boolean };

const itemClass = (danger?: boolean) =>
  cx('flex min-h-10 w-full items-center rounded-lg px-3 text-left text-sm hover:bg-card-2', danger ? 'text-danger' : 'text-ink');

/** Posição do menu aberto, fixa na tela: assim lista com borda arredondada (overflow-hidden) ou janela que rola não corta o menu. */
type MenuPos = { right: number; top?: number; bottom?: number };

export function RowMenu({ label, actions }: { label: string; actions: MenuAction[] }) {
  const [pos, setPos] = useState<MenuPos | null>(null);
  const open = pos !== null;
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const toggle = () => {
    if (open || !trigger.current) return setPos(null);
    const r = trigger.current.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - r.right);
    // Perto do fim da tela, abre para cima.
    setPos(window.innerHeight - r.bottom < 240 ? { right, bottom: window.innerHeight - r.top + 4 } : { right, top: r.bottom + 4 });
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setPos(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Esc fecha só o menu, não a janela que está por baixo.
      e.stopImmediatePropagation();
      setPos(null);
    };
    // Rolou ou mudou o tamanho da tela: o menu sairia do lugar, então fecha.
    const onMove = () => setPos(null);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open]);
  const visible = actions.filter((a) => !a.hidden);
  if (!visible.length) return null;
  const close = () => setPos(null);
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
        ref={trigger}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
        className={cx('flex size-9 items-center justify-center rounded-lg text-ink-2 hover:bg-card-2 hover:text-ink', open && 'bg-card-2 text-ink')}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open && (
        <div id={id} role="menu" style={pos} className="fixed z-70 grid w-52 gap-0.5 rounded-xl border border-line bg-card p-1.5 shadow-xl">
          {visible.map((a) => (
            <div key={a.label}>{render(a)}</div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Abas de uma tela (ficha do cliente, produtos…). A linha de baixo é uma sombra interna, e não uma borda com
 * margem negativa: assim nada passa da altura da faixa e não aparece a barrinha de rolagem. No celular rola de lado.
 */
export function Tabs<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; count?: number }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="scrollbar-none flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-line)]">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'flex min-h-11 shrink-0 items-center border-b-[3px] px-3 text-sm font-semibold whitespace-nowrap',
            value === o.value ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-ink',
          )}
        >
          {o.label}
          {o.count ? <span className={cx('ml-1.5 rounded-md px-1.5 text-xs', value === o.value ? 'bg-accent-soft text-accent' : 'bg-card-2 text-ink-2')}>{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Chips de filtro (celular e computador). No celular rolam de lado, sem barrinha; no computador quebram linha. */
export function Chips<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode; count?: number }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="scrollbar-none -mx-0.5 flex gap-1.5 overflow-x-auto px-0.5 lg:flex-wrap">
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            className={cx(
              'flex min-h-8.5 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold whitespace-nowrap transition',
              on ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong bg-card text-ink hover:border-accent',
            )}
          >
            {o.label}
            {o.count !== undefined && <span className={cx('rounded-full px-1.5 text-xs tabular-nums', on ? 'bg-white/25' : 'bg-card-2 text-ink-2')}>{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Botão que abre um painel (período, mais filtros). Computador: painel solto embaixo do botão.
 * Celular: folha que sobe de baixo, para caber os campos de data.
 */
export function Popover({
  label,
  button,
  active = false,
  align = 'left',
  children,
}: {
  /** Nome do painel (leitor de tela). */
  label: string;
  button: ReactNode;
  /** Destaca o botão quando o filtro está ligado. */
  active?: boolean;
  align?: 'left' | 'right';
  children: (close: () => void) => ReactNode;
}) {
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
  const close = () => setOpen(false);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        className={cx(
          'flex h-9.5 items-center gap-2 rounded-lg border px-3 text-sm whitespace-nowrap',
          active ? 'border-accent bg-accent-soft font-semibold text-accent' : 'border-line-strong bg-card text-ink hover:border-muted',
        )}
      >
        {button}
        <ChevronDown aria-hidden className={cx('size-4 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <>
          <button type="button" aria-label="Fechar" tabIndex={-1} onClick={close} className="fixed inset-0 z-70 bg-black/30 sm:hidden" />
          <div
            id={id}
            role="dialog"
            aria-label={label}
            className={cx(
              'fixed inset-x-0 bottom-0 z-71 max-h-[85vh] overflow-y-auto rounded-t-3xl border border-line bg-card p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl',
              'sm:absolute sm:inset-x-auto sm:bottom-auto sm:top-full sm:mt-1.5 sm:w-88 sm:rounded-2xl sm:p-3 sm:shadow-xl',
              align === 'right' ? 'sm:right-0' : 'sm:left-0',
            )}
          >
            {children(close)}
          </div>
        </>
      )}
    </div>
  );
}
