// Janela de cadastro/ação (modal). Celular: folha que sobe de baixo, em tela quase cheia. Computador: janela no centro.
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { cx } from '@familia/ui';

const stack: symbol[] = [];

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide = false,
  xl = false,
  fit = false,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Botões fixos no rodapé (salvar, cancelar). */
  footer?: ReactNode;
  wide?: boolean;
  /** Bem larga no computador (ficha da cliente). */
  xl?: boolean;
  /** Mantido por compatibilidade: toda janela já tem altura fixa. */
  tall?: boolean;
  /** Só para avisos curtos (ex.: "Entregue ✓"): a janela fica do tamanho do texto. */
  fit?: boolean;
}) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // Janela aberta por cima de outra: só a de cima responde ao Esc.
    const me = Symbol('modal');
    stack.push(me);
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Foca o primeiro campo; sem campo, a própria janela. Se um campo já pediu o foco (autoFocus), respeita.
    // No celular foca só a janela: abrir o teclado sozinho cobria metade da tela antes de a pessoa ler.
    if (!box.current?.contains(document.activeElement)) {
      const touch = window.matchMedia('(pointer: coarse)').matches;
      const first = touch ? null : box.current?.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea');
      (first ?? box.current)?.focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (stack.at(-1) !== me) return;
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab' || !box.current) return;
      const focusable = [...box.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex="0"]')];
      if (!focusable.length) return;
      const firstEl = focusable[0]!;
      const lastEl = focusable.at(-1)!;
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      stack.splice(stack.indexOf(me), 1);
      if (!stack.length) document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-6">
      <button type="button" aria-label="Fechar" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-black/45" />
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          // Tamanho fixo por tela: a janela não cresce nem encolhe quando a aba, a busca ou a lista mudam; só o miolo rola.
          // dvh acompanha a barra do Safari no iPhone (vh deixava o rodapé escondido atrás dela).
          'relative flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-card text-ink shadow-2xl outline-none sm:rounded-3xl',
          !fit && 'h-[92dvh]',
          !fit && (xl ? 'sm:h-[min(90dvh,52rem)]' : wide ? 'sm:h-[min(86dvh,44rem)]' : 'sm:h-[min(80dvh,36rem)]'),
          xl ? 'sm:max-w-5xl' : wide ? 'sm:max-w-3xl' : 'sm:max-w-lg',
        )}
      >
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <h2 id={titleId} className="text-lg font-bold">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="-mr-2 rounded-lg px-2.5 py-1.5 text-lg leading-none text-muted hover:bg-card-2 hover:text-ink">
            ✕
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer>}
      </div>
    </div>
  );
}
