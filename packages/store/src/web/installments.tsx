// Fiado parcelado (#28): em quantas vezes, a data e o valor de cada parcela. As datas seguem o mesmo dia de
// cada mês e o total sai dividido igual; dá para trocar à mão a data e o valor de qualquer parcela. Ao sair do
// campo de valor, o que falta é dividido entre as parcelas que não foram mexidas.
import { useState } from 'react';
import { Field, Input, Select, centsToInput, cx, formatDate, parseBRL } from '@familia/ui';
import {
  type InstallmentDraft,
  MAX_INSTALLMENTS,
  type Sale,
  type SaleInstallment,
  allocateInstallments,
  formatBRL,
  installmentAmounts,
  installmentAmountsError,
  monthlyDates,
  pendingParts,
  sameDayMonthsLater,
  splitInstallments,
} from '../shared';

/** Parcelas automáticas (divididas igual) nestas datas. */
export const autoPlan = (dates: string[]): InstallmentDraft[] => dates.map((dueDate) => ({ dueDate, manualCents: null }));

/** O que vai para a API: data e valor de cada parcela. */
export const installmentsInput = (plan: InstallmentDraft[], totalCents: number) => {
  const amounts = installmentAmounts(plan, totalCents);
  return plan.map((p, k) => ({ dueDate: p.dueDate, amountCents: amounts[k]! }));
};

/** Problema nas datas (vazia ou fora de ordem) ou nos valores, ou null. */
export function installmentsError(plan: InstallmentDraft[], totalCents: number) {
  const dates = plan.map((p) => p.dueDate);
  if (dates.some((d) => !d)) return 'Preencha a data de cada parcela.';
  const k = dates.findIndex((d, i) => i > 0 && d < dates[i - 1]!);
  if (k > 0) return `A ${k + 1}ª parcela está antes da ${k}ª. Coloque as datas em ordem.`;
  return installmentAmountsError(plan, totalCents);
}

/** Para o recibo: "combinado para 20/12", "em 2x de R$ 50,00: 20/12 e 15/01" ou, com valores diferentes, "em 3x: 20/12 R$ 100,00, …". */
export function installmentsText(plan: InstallmentDraft[], totalCents: number) {
  if (plan.length <= 1) return `combinado para ${formatDate(plan[0]?.dueDate ?? '')}`;
  const amounts = installmentAmounts(plan, totalCents);
  const same = amounts.every((a) => a === amounts[0]);
  const days = plan.map((p, k) => `${formatDate(p.dueDate).slice(0, 5)}${same ? '' : ` ${formatBRL(amounts[k]!)}`}`);
  return `em ${plan.length}x${same ? ` de ${formatBRL(amounts[0]!)}` : ''}: ${days.slice(0, -1).join(', ')} e ${days.at(-1)}`;
}

/**
 * Parcelas que a tela começa mostrando: as da venda parcelada, ou a data única de antes. Se os valores
 * tinham sido mudados à mão, ficam como estavam e a última acerta a diferença quando o total muda.
 */
export function initialPlan(installments: SaleInstallment[] | undefined, dueDate: string | null, fallback: string): InstallmentDraft[] {
  if (!installments?.length) return autoPlan([dueDate ?? fallback]);
  const total = installments.reduce((a, i) => a + i.amountCents, 0);
  const even = splitInstallments(total, installments.length);
  const custom = installments.some((i, k) => i.amountCents !== even[k]);
  return installments.map((i, k) => ({ dueDate: i.dueDate, manualCents: custom && k < installments.length - 1 ? i.amountCents : null }));
}

/** Valor da parcela: mostra o calculado; ao sair do campo, grava o que foi digitado (vazio volta a ser automático). */
function AmountInput({ cents, manual, label, invalid, onCommit }: { cents: number; manual: boolean; label: string; invalid?: boolean; onCommit: (cents: number | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = centsToInput(cents);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft === shown) return; // entrou e saiu sem mudar: continua como estava
    if (!draft.trim()) return onCommit(null);
    const v = parseBRL(draft);
    if (v !== null) onCommit(v);
  };
  return (
    <Input
      inputMode="decimal"
      aria-label={label}
      className={cx('py-1.5 text-right tabular-nums', manual && 'font-semibold', invalid && 'border-danger')}
      value={draft ?? shown}
      onFocus={(e) => (setDraft(shown), e.currentTarget.select())}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), e.currentTarget.blur())}
    />
  );
}

export function InstallmentsField({
  totalCents,
  plan,
  onChange,
  minDate,
  hint,
  paidCents,
}: {
  totalCents: number;
  plan: InstallmentDraft[];
  onChange: (plan: InstallmentDraft[]) => void;
  minDate?: string;
  hint?: string;
  /** Ao editar: o que a cliente já pagou, para marcar as parcelas quitadas (os pagamentos quitam em ordem). */
  paidCents?: number;
}) {
  const count = plan.length;
  const amounts = installmentAmounts(plan, totalCents);
  const paid = allocateInstallments(plan.map((p, k) => ({ number: k + 1, dueDate: p.dueDate, amountCents: amounts[k]! })), paidCents ?? 0);
  const first = plan[0]?.dueDate ?? '';
  const anyManual = plan.some((p) => p.manualCents !== null);
  // Mudar o número de parcelas divide igual de novo. As novas caem no mesmo dia da 1ª, nos meses seguintes; menos tira as últimas.
  const setCount = (n: number) => {
    const dates = plan.map((p) => p.dueDate);
    onChange(autoPlan(n > count ? [...dates, ...Array.from({ length: n - count }, (_, k) => sameDayMonthsLater(first, count + k))] : dates.slice(0, n)));
  };
  const patch = (k: number, p: Partial<InstallmentDraft>) => onChange(plan.map((x, i) => (i === k ? { ...x, ...p } : x)));
  const error = installmentsError(plan, totalCents);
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
          {/* Trocar a 1ª data refaz as outras no mesmo dia de cada mês; os valores ficam. */}
          <Input
            type="date"
            value={first}
            min={minDate}
            onChange={(e) => e.target.value && onChange(monthlyDates(e.target.value, count).map((dueDate, k) => ({ ...plan[k]!, dueDate })))}
          />
        </Field>
      </div>
      {count > 1 && (
        <>
          <ol className="grid gap-1.5" aria-label="Parcelas: data e valor">
            {plan.map((p, k) => (
              <li key={k} className="grid grid-cols-[2rem_minmax(0,1fr)_7.5rem] items-start gap-2 text-sm">
                <span className="pt-2 text-muted">{k + 1}ª</span>
                {k === 0 ? (
                  <span className="px-1 pt-2 text-ink-2">{formatDate(p.dueDate)}</span>
                ) : (
                  <Input
                    type="date"
                    aria-label={`Data da ${k + 1}ª parcela`}
                    value={p.dueDate}
                    min={minDate}
                    className={cx('py-1.5', p.dueDate < plan[k - 1]!.dueDate && 'border-danger')}
                    onChange={(e) => patch(k, { dueDate: e.target.value })}
                  />
                )}
                <div>
                  <AmountInput
                    cents={amounts[k]!}
                    manual={p.manualCents !== null}
                    invalid={amounts[k]! <= 0}
                    label={`Valor da ${k + 1}ª parcela`}
                    onCommit={(c) => patch(k, { manualCents: c })}
                  />
                  {paid[k]!.status === 'paid' && <span className="block text-right text-xs text-success-ink">paga</span>}
                  {paid[k]!.status === 'partial' && <span className="block text-right text-xs text-warn-ink">pagou {formatBRL(paid[k]!.paidCents)}</span>}
                </div>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted">
            Dá para trocar a data e o valor de qualquer parcela. Mudou um valor, o que falta é dividido entre as outras.
            {anyManual && (
              <>
                {' '}
                <button type="button" className="font-semibold text-accent hover:underline" onClick={() => onChange(autoPlan(plan.map((p) => p.dueDate)))}>
                  Dividir igual de novo
                </button>
              </>
            )}
          </p>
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
