// Parcelas do fiado (#28, #41) e dos boletos (#42): em quantas vezes, a data e o valor de cada parcela. As datas
// seguem o mesmo dia de cada mês (ou a cada N dias, nos boletos) e o total sai dividido igual; dá para trocar à mão
// a data e o valor de qualquer parcela. Ao sair do campo de valor, o que falta é dividido entre as que não foram mexidas.
import { useState } from 'react';
import { Field, Input, Select, centsToInput, cx, formatDate, parseBRL } from '@familia/ui';
import {
  type Every,
  type InstallmentDraft,
  MAX_INSTALLMENTS,
  type Sale,
  type SaleInstallment,
  allocateInstallments,
  defaultBillEvery,
  formatBRL,
  installmentAmounts,
  installmentAmountsError,
  pendingParts,
  sameDayMonthsLater,
  scheduleDates,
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

const EVERY_PRESETS = [27, 28, 30] as const;

/** "A cada": 27, 28 ou 30 dias, 1 mês (mesmo dia) ou outro número de dias. */
function EveryField({ every, onChange, disabled }: { every: Every; onChange: (e: Every) => void; disabled?: boolean }) {
  const preset = every === 'month' ? 'month' : (EVERY_PRESETS as readonly number[]).includes(every) ? String(every) : 'custom';
  const [custom, setCustom] = useState(preset === 'custom');
  const value = custom ? 'custom' : preset;
  return (
    <div className="col-span-2 sm:col-span-1">
      <Field label="A cada">
      <div className="flex gap-2">
        <Select
          className="w-full"
          value={value}
          disabled={disabled}
          onChange={(e) => {
            const v = e.target.value;
            setCustom(v === 'custom');
            if (v === 'month') onChange('month');
            else if (v !== 'custom') onChange(Number(v));
          }}
        >
          {EVERY_PRESETS.map((d) => (
            <option key={d} value={d}>
              {d} dias
            </option>
          ))}
          <option value="month">1 mês (mesmo dia)</option>
          <option value="custom">Outro…</option>
        </Select>
        {value === 'custom' && (
          <Input
            className="w-20"
            type="number"
            min={1}
            max={120}
            aria-label="A cada quantos dias"
            value={every === 'month' ? '' : every}
            onChange={(e) => {
              const n = Math.round(Number(e.target.value));
              if (n >= 1 && n <= 120) onChange(n);
            }}
          />
        )}
      </div>
      </Field>
    </div>
  );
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
  every = 'month',
  onEveryChange,
  countLabel = 'Parcelas',
  firstLabel = '1º pagamento',
}: {
  totalCents: number;
  plan: InstallmentDraft[];
  onChange: (plan: InstallmentDraft[]) => void;
  minDate?: string;
  hint?: string;
  /** Ao editar: o que a cliente já pagou, para marcar as parcelas quitadas (os pagamentos quitam em ordem). */
  paidCents?: number;
  /** Intervalo entre as parcelas. Com `onEveryChange`, a tela mostra o campo "A cada" (boletos, #42). */
  every?: Every;
  onEveryChange?: (every: Every) => void;
  countLabel?: string;
  firstLabel?: string;
}) {
  const count = plan.length;
  const amounts = installmentAmounts(plan, totalCents);
  const paid = allocateInstallments(plan.map((p, k) => ({ number: k + 1, dueDate: p.dueDate, amountCents: amounts[k]! })), paidCents ?? 0);
  const first = plan[0]?.dueDate ?? '';
  const anyManual = plan.some((p) => p.manualCents !== null);
  // Mudar o número de parcelas divide igual de novo. As novas seguem o intervalo a partir da 1ª; menos tira as últimas.
  const setCount = (n: number) => {
    const dates = plan.map((p) => p.dueDate);
    onChange(autoPlan(n > count ? [...dates, ...scheduleDates(first, n, every).slice(count)] : dates.slice(0, n)));
  };
  // Trocar o intervalo refaz as datas a partir da 1ª; os valores ficam.
  const setEvery = (e: Every) => {
    onEveryChange?.(e);
    if (first) onChange(scheduleDates(first, count, e).map((dueDate, k) => ({ ...plan[k]!, dueDate })));
  };
  const patch = (k: number, p: Partial<InstallmentDraft>) => onChange(plan.map((x, i) => (i === k ? { ...x, ...p } : x)));
  const error = installmentsError(plan, totalCents);
  return (
    <div className="grid gap-3 rounded-xl bg-card-2 p-3">
      <div className={cx('grid grid-cols-2 gap-3', onEveryChange && 'sm:grid-cols-3')}>
        <Field label={countLabel}>
          <Select className="w-full" value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {Array.from({ length: MAX_INSTALLMENTS }, (_, k) => k + 1).map((n) => (
              <option key={n} value={n}>
                {n === 1 ? '1 vez' : `${n}x de ${formatBRL(splitInstallments(totalCents, n)[n - 1]!)}`}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={count > 1 || onEveryChange ? firstLabel : 'Combinado para'} hint={hint}>
          {/* Trocar a 1ª data refaz as outras pelo intervalo; os valores ficam. */}
          <Input
            type="date"
            value={first}
            min={minDate}
            onChange={(e) => e.target.value && onChange(scheduleDates(e.target.value, count, every).map((dueDate, k) => ({ ...plan[k]!, dueDate })))}
          />
        </Field>
        {onEveryChange && <EveryField every={every} onChange={setEvery} disabled={count < 2} />}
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
            {every === 'month' ? 'As parcelas caem no mesmo dia de cada mês.' : `As parcelas vencem a cada ${every} dias.`} Dá para trocar a data e o valor de
            qualquer uma; mudou um valor, o que falta é dividido entre as outras.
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

/** Intervalo do boleto de cada fornecedor, lembrado no aparelho (#42): a próxima Natura já vem com o que ela usou. */
export function useBillEvery(businessId: string, supplier: string): [Every, (e: Every) => void] {
  const storageKey = `familia:boleto-a-cada:${businessId}:${supplier.trim().toLowerCase()}`;
  const read = (): Every => {
    try {
      const v = localStorage.getItem(storageKey);
      if (v === 'month') return 'month';
      const n = Number(v);
      if (v && n >= 1 && n <= 120) return n;
    } catch {
      // sem localStorage (modo privado): usa o padrão
    }
    return defaultBillEvery(supplier);
  };
  const [state, setState] = useState<{ key: string; every: Every }>(() => ({ key: storageKey, every: read() }));
  const every = state.key === storageKey ? state.every : read();
  const set = (e: Every) => {
    setState({ key: storageKey, every: e });
    try {
      localStorage.setItem(storageKey, String(e));
    } catch {
      // sem localStorage: vale só nesta tela
    }
  };
  return [every, set];
}
