// Fiado parcelado (#28): em quantas vezes, a data de cada parcela (seguem o mesmo dia de cada mês; dá para
// trocar qualquer uma à mão) e o valor de cada uma (o total dividido igual).
import { Field, Input, Select, cx, formatDate } from '@familia/ui';
import { MAX_INSTALLMENTS, type Sale, type SaleInstallment, allocateInstallments, formatBRL, monthlyDates, pendingParts, sameDayMonthsLater, splitInstallments } from '../shared';

/** O que vai para a API: data e valor de cada parcela. */
export const installmentsInput = (dates: string[], totalCents: number) => {
  const amounts = splitInstallments(totalCents, dates.length);
  return dates.map((dueDate, k) => ({ dueDate, amountCents: amounts[k]! }));
};

/** Problema nas datas (vazia ou fora de ordem), ou null. */
export function installmentsError(dates: string[]) {
  if (dates.some((d) => !d)) return 'Preencha a data de cada parcela.';
  const k = dates.findIndex((d, i) => i > 0 && d < dates[i - 1]!);
  return k > 0 ? `A ${k + 1}ª parcela está antes da ${k}ª. Coloque as datas em ordem.` : null;
}

/** Para o recibo: "combinado para 20/12" ou "em 2x de R$ 50,00: 20/12 e 15/01". */
export function installmentsText(dates: string[], totalCents: number) {
  if (dates.length <= 1) return `combinado para ${formatDate(dates[0] ?? '')}`;
  const amounts = splitInstallments(totalCents, dates.length);
  const same = amounts.every((a) => a === amounts[0]);
  const days = dates.map((d) => formatDate(d).slice(0, 5));
  return `em ${dates.length}x${same ? ` de ${formatBRL(amounts[0]!)}` : ''}: ${days.slice(0, -1).join(', ')} e ${days.at(-1)}`;
}

/** Datas que a tela começa mostrando: as da venda parcelada, ou a data única de antes. */
export const initialDates = (installments: SaleInstallment[] | undefined, dueDate: string | null, fallback: string) =>
  installments?.length ? installments.map((i) => i.dueDate) : [dueDate ?? fallback];

export function InstallmentsField({
  totalCents,
  dates,
  onChange,
  minDate,
  hint,
  paidCents,
}: {
  totalCents: number;
  dates: string[];
  onChange: (dates: string[]) => void;
  minDate?: string;
  hint?: string;
  /** Ao editar: o que a cliente já pagou, para marcar as parcelas quitadas (os pagamentos quitam em ordem). */
  paidCents?: number;
}) {
  const count = dates.length;
  const amounts = splitInstallments(totalCents, count);
  const paid = allocateInstallments(dates.map((dueDate, k) => ({ number: k + 1, dueDate, amountCents: amounts[k]! })), paidCents ?? 0);
  const first = dates[0] ?? '';
  // Mais parcelas: as novas caem no mesmo dia da 1ª, nos meses seguintes. Menos: tira as últimas.
  const setCount = (n: number) => onChange(n > count ? [...dates, ...Array.from({ length: n - count }, (_, k) => sameDayMonthsLater(first, count + k))] : dates.slice(0, n));
  const error = installmentsError(dates);
  return (
    <div className="grid gap-3 rounded-xl bg-card-2 p-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Parcelas">
          <Select className="w-full" value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {Array.from({ length: MAX_INSTALLMENTS }, (_, k) => k + 1).map((n) => (
              <option key={n} value={n}>
                {n === 1 ? '1 vez' : `${n}x de ${formatBRL(splitInstallments(totalCents, n)[n - 1]!)}`}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={count > 1 ? '1º pagamento' : 'Combinado para'} hint={hint}>
          {/* Trocar a 1ª data refaz as outras no mesmo dia de cada mês. */}
          <Input type="date" value={first} min={minDate} onChange={(e) => e.target.value && onChange(monthlyDates(e.target.value, count))} />
        </Field>
      </div>
      {count > 1 && (
        <>
          <ol className="grid gap-1.5" aria-label="Datas das parcelas">
            {dates.map((d, k) => (
              <li key={k} className="grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-2 text-sm">
                <span className="text-muted">{k + 1}ª</span>
                {k === 0 ? (
                  <span className="px-1 text-ink-2">{formatDate(d)}</span>
                ) : (
                  <Input
                    type="date"
                    aria-label={`Data da ${k + 1}ª parcela`}
                    value={d}
                    min={minDate}
                    className={cx(d < dates[k - 1]! && 'border-danger')}
                    onChange={(e) => onChange(dates.map((x, i) => (i === k ? e.target.value : x)))}
                  />
                )}
                <span className="text-right font-medium tabular-nums">
                  {formatBRL(amounts[k]!)}
                  {paid[k]!.status === 'paid' && <span className="block text-xs font-normal text-success-ink">paga</span>}
                  {paid[k]!.status === 'partial' && <span className="block text-xs font-normal text-warn-ink">pagou {formatBRL(paid[k]!.paidCents)}</span>}
                </span>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted">As parcelas caem no mesmo dia de cada mês. Se a cliente combinar outro dia, troque a data da parcela.</p>
        </>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}

/** As parcelas da venda, com o que já foi pago (só aparece quando a venda foi parcelada). */
export function InstallmentList({ installments, today, className }: { installments: SaleInstallment[]; today: string; className?: string }) {
  if (installments.length < 2) return null;
  return (
    <ol className={cx('flex flex-wrap gap-1.5', className)} aria-label="Parcelas">
      {installments.map((i) => (
        <li
          key={i.number}
          className={cx(
            'rounded-md border px-2 py-0.5 text-xs tabular-nums',
            i.status === 'paid' ? 'border-line text-muted' : i.dueDate < today ? 'border-danger/40 bg-danger/5 text-danger-ink' : 'border-line-strong text-ink-2',
          )}
        >
          {i.number}ª · {formatDate(i.dueDate).slice(0, 5)} · {formatBRL(i.amountCents)}
          {i.status === 'paid' ? ' · paga' : i.status === 'partial' ? ` · pagou ${formatBRL(i.paidCents)}` : ''}
        </li>
      ))}
    </ol>
  );
}

/** Quanto entra em cada mês, pelas parcelas e datas combinadas (o que já venceu conta no mês atual). */
export function forecastByMonth(sales: Pick<Sale, 'installments' | 'dueDate' | 'balanceCents'>[], today: string, months = 4) {
  const current = today.slice(0, 7);
  const buckets = Array.from({ length: months }, (_, k) => ({ month: sameDayMonthsLater(`${current}-01`, k).slice(0, 7), cents: 0 }));
  let later = 0;
  let noDate = 0;
  for (const s of sales) {
    for (const p of pendingParts(s)) {
      if (!p.dueDate) {
        noDate += p.amountCents;
        continue;
      }
      const m = p.dueDate.slice(0, 7) < current ? current : p.dueDate.slice(0, 7);
      const b = buckets.find((x) => x.month === m);
      if (b) b.cents += p.amountCents;
      else later += p.amountCents;
    }
  }
  return { buckets, later, noDate };
}

const monthLabel = (ym: string, current: string) => {
  const m = new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' }).format(new Date(`${ym}-15T12:00:00Z`)).replace('.', '');
  return ym.slice(0, 4) === current.slice(0, 4) ? m : `${m}/${ym.slice(2, 4)}`;
};

/** Previsão de recebimento do fiado, mês a mês. */
export function Forecast({ sales, today }: { sales: Pick<Sale, 'installments' | 'dueDate' | 'balanceCents'>[]; today: string }) {
  const f = forecastByMonth(sales, today);
  const current = today.slice(0, 7);
  const cell = (label: string, cents: number, key: string) => (
    <li key={key} className="shrink-0">
      <span className="block text-xs text-muted">{label}</span>
      <strong className="text-sm text-ink tabular-nums">{formatBRL(cents)}</strong>
    </li>
  );
  return (
    <section className="mb-4 rounded-2xl border border-line bg-card px-3.5 py-2.5 lg:px-4" aria-label="Previsão de recebimento">
      <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">Previsão de recebimento</h2>
      <ul className="scrollbar-none mt-1.5 flex gap-5 overflow-x-auto">
        {f.buckets.map((b, k) => cell(k === 0 ? `${monthLabel(b.month, current)} (com vencidos)` : monthLabel(b.month, current), b.cents, b.month))}
        {f.later > 0 && cell('Depois', f.later, 'later')}
        {f.noDate > 0 && cell('Sem data', f.noDate, 'nodate')}
      </ul>
    </section>
  );
}
