// Etiqueta do pagamento combinado do fiado: venceu, hoje ou a data. Usada em Vendas, A receber e na ficha da cliente.
import { cx, formatDate } from '@familia/ui';

export type DueTone = 'late' | 'today' | 'later' | 'none';

export function dueTone(due: string | null, today: string): DueTone {
  if (!due) return 'none';
  if (due < today) return 'late';
  if (due === today) return 'today';
  return 'later';
}

const TONE: Record<DueTone, string> = {
  late: 'bg-danger/12 text-danger-ink',
  today: 'bg-warn/15 text-warn-ink',
  later: 'bg-card-2 text-ink-2',
  none: 'bg-card-2 text-muted',
};

/** dd/mm sem o ano, quando é o ano corrente. */
export const shortDate = (iso: string, today: string) => (iso.slice(0, 4) === today.slice(0, 4) ? formatDate(iso).slice(0, 5) : formatDate(iso));

export function DueTag({ due, today, className }: { due: string | null; today: string; className?: string }) {
  const tone = dueTone(due, today);
  const label = !due ? 'sem data' : tone === 'late' ? `venceu ${shortDate(due, today)}` : tone === 'today' ? 'vence hoje' : shortDate(due, today);
  return <span className={cx('inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap', TONE[tone], className)}>{label}</span>;
}
