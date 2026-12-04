import { type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, useState } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');
export { cx };

type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'danger';
const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-ink hover:brightness-110',
  outline: 'border border-line-strong bg-card-2 text-ink hover:border-muted',
  ghost: 'bg-transparent text-accent hover:bg-accent-soft',
  danger: 'border border-danger/40 bg-transparent text-danger hover:bg-danger/10',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  className,
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md'; loading?: boolean }) {
  return (
    <button
      {...props}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition disabled:cursor-not-allowed disabled:opacity-60',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2.5 text-sm',
        buttonVariants[variant],
        className,
      )}
    >
      {loading && <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('min-w-0 rounded-2xl border border-line bg-card p-5 sm:p-6', className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && <h2 className="text-base font-semibold text-ink">{title}</h2>}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * Topo compacto da tela: título com o resumo ao lado e a ação principal na mesma linha.
 * No celular a barra de cima já mostra o nome da tela, então o título some (fica para leitor de tela);
 * passe `phoneTitle` quando o título não é o nome da tela (ex.: o nome da cliente na ficha).
 * `phoneActions={false}` esconde os botões no celular, quando a ação já está no ➕.
 * `eyebrow` ficou por compatibilidade e não aparece mais.
 */
export function PageHeader({
  title,
  description,
  actions,
  phoneTitle = false,
  phoneActions = true,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  phoneTitle?: boolean;
  phoneActions?: boolean;
}) {
  const phoneEmpty = !phoneTitle && !description && (!actions || !phoneActions);
  return (
    <header className={cx('mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2', phoneEmpty && 'max-lg:mb-0')}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h1 className={cx('text-xl font-bold tracking-tight text-ink lg:text-2xl', !phoneTitle && 'max-lg:sr-only')}>{title}</h1>
        {description && <p className="max-w-3xl text-[13px] text-muted">{description}</p>}
      </div>
      {actions && <div className={cx('flex flex-wrap items-center gap-2', !phoneActions && 'max-lg:hidden')}>{actions}</div>}
    </header>
  );
}

const inputBase =
  'rounded-lg border border-line-strong bg-page px-3 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none disabled:opacity-60';
/** Campo de formulário em largura total. */
export const inputClass = `w-full ${inputBase}`;
/** Campo compacto dentro de uma célula de tabela. */
export const cellInputClass = `${inputBase} w-auto min-w-28 max-w-48 py-1 text-xs`;

/** Largura total por padrão; passe uma classe `w-*` para mudar. */
export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  const hasWidth = /(^|\s)w-/.test(props.className ?? '');
  return <input {...props} className={cx(hasWidth ? inputBase : inputClass, props.className)} />;
}

/** Ajusta-se ao conteúdo por padrão; passe `w-full` quando quiser largura total. */
export function Select({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...props} className={cx(inputBase, 'max-w-full pr-8', props.className)}>
      {children}
    </select>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

type Tone = 'info' | 'error' | 'success' | 'warn';
const toneClass: Record<Tone, string> = {
  info: 'border-info/30 bg-info/10 text-info-ink',
  error: 'border-danger/40 bg-danger/10 text-danger-ink',
  success: 'border-positive/40 bg-positive/10 text-success-ink',
  warn: 'border-warn/40 bg-warn/10 text-warn-ink',
};
const toneIcon: Record<Tone, string> = { info: 'ℹ', error: '⚠', success: '✓', warn: '!' };

export function Notice({ tone = 'info', children, onClose }: { tone?: Tone; children: ReactNode; onClose?: () => void }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('mb-5 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm', toneClass[tone])}>
      <span aria-hidden className="font-bold">{toneIcon[tone]}</span>
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {onClose && (
        <button onClick={onClose} className="text-current/70 hover:text-current" aria-label="Fechar aviso">
          ×
        </button>
      )}
    </div>
  );
}

export function Pill({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'warn' | 'danger' }) {
  const cls = {
    neutral: 'bg-line text-ink-2',
    accent: 'bg-accent-soft text-accent',
    warn: 'bg-warn/15 text-warn-ink',
    danger: 'bg-danger/15 text-danger-ink',
  }[tone];
  return <span className={cx('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap', cls)}>{children}</span>;
}

export function StatTile({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'danger' | 'warn' }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-card px-4 py-3">
      <div className="truncate text-xs text-ink-2">{label}</div>
      <div className={cx('mt-1 truncate text-lg font-semibold tabular-nums sm:text-xl', tone === 'danger' ? 'text-danger' : tone === 'warn' ? 'text-warn' : 'text-ink')}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-xs text-muted">{sub}</div>}
    </div>
  );
}

/** Campo de busca com lupa, para a barra de filtros. */
export function SearchField({ value, onChange, placeholder, label, className }: { value: string; onChange: (v: string) => void; placeholder: string; label?: string; className?: string }) {
  return (
    <label className={cx('flex h-9.5 min-w-0 flex-1 basis-56 items-center gap-2 rounded-lg border border-line-strong bg-page px-3 text-muted focus-within:border-accent', className)}>
      <Search aria-hidden className="size-4 shrink-0" />
      <input
        type="search"
        aria-label={label ?? placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-full min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted/70"
      />
    </label>
  );
}

/**
 * Bloco único de filtros abaixo do topo: busca e filtros numa linha, chips de situação embaixo.
 * No celular os filtros secundários (`filters`) ficam atrás do botão "Filtros", com o número dos que estão ligados.
 */
export function FilterBar({
  search,
  filters,
  active = 0,
  chips,
  children,
  className,
}: {
  search?: ReactNode;
  filters?: ReactNode;
  /** Quantos filtros secundários estão diferentes do padrão (aparece no botão do celular). */
  active?: number;
  chips?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="Filtros" className={cx('mb-4 grid gap-2.5 rounded-2xl border border-line bg-card p-2.5 sm:p-3', className)}>
      {(search || filters) && (
        <div className="flex flex-wrap items-center gap-2">
          {search}
          {filters && (
            <>
              <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                className={cx(
                  'flex h-9.5 items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold lg:hidden',
                  active ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong bg-card text-ink',
                )}
              >
                <SlidersHorizontal aria-hidden className="size-4" />
                Filtros
                {active > 0 && <span className="rounded-full bg-accent px-1.5 text-[11px] text-accent-ink">{active}</span>}
              </button>
              <div className={cx('w-full flex-wrap items-center gap-2 lg:flex lg:w-auto', open ? 'flex' : 'hidden')}>{filters}</div>
            </>
          )}
        </div>
      )}
      {chips}
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted">{children}</p>;
}

export function Loading({ label = 'Carregando…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 py-8 text-sm text-muted" role="status">
      <span className="size-4 animate-spin rounded-full border-2 border-accent border-t-transparent" aria-hidden />
      {label}
    </div>
  );
}

/** Abas simples (segmented control). */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg border border-line-strong bg-page p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'rounded-md px-3 py-1.5 text-xs font-medium transition',
            value === o.value ? 'bg-accent-soft text-accent' : 'text-ink-2 hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const tableClass = 'w-full border-collapse text-[13px] whitespace-nowrap';
export const thClass = 'border-b border-line px-3 py-2.5 text-left font-medium text-muted';
export const tdClass = 'border-b border-line/70 px-3 py-2.5 align-middle';
