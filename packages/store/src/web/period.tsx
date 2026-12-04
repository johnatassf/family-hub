// Escolha de período usada no Início, Clientes, Vendas e Relatórios: mês, mês passado, ciclo de uma marca ou datas livres.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, CalendarDays, Input, cx, formatDate, formatMonth } from '@familia/ui';
import { type Cycle, type Period, monthPeriod, previousPeriod } from '../shared';
import { addDays, todayBR } from './api';
import { useBiz } from './context';
import { Popover } from './menu';

export interface PeriodChoice extends Period {
  /** month | prev | all | cycle:<id> | custom */
  value: string;
  label: string;
  /** Marca do ciclo escolhido (para quem quiser filtrar junto). */
  brand?: string;
}

export const thisMonth = (): PeriodChoice => ({ value: 'month', label: formatMonth(todayBR().slice(0, 7)), ...monthPeriod(todayBR().slice(0, 7)) });

export function useCycles() {
  const { api, key } = useBiz();
  return useQuery({ queryKey: [...key, 'cycles'], queryFn: api.cycles, staleTime: 5 * 60_000 }).data ?? [];
}

const cycleLabel = (c: Cycle) => `${c.brand} · ${c.name}`;

/** Ciclos que fazem sentido na lista: os vigentes e os 2 anteriores de cada marca, e o próximo. */
function relevantCycles(cycles: Cycle[], today: string) {
  const byBrand = new Map<string, Cycle[]>();
  for (const c of cycles) byBrand.set(c.brandId, [...(byBrand.get(c.brandId) ?? []), c]);
  const out: Cycle[] = [];
  for (const list of byBrand.values()) {
    const sorted = [...list].sort((a, b) => b.startDate.localeCompare(a.startDate));
    const started = sorted.filter((c) => c.startDate <= today).slice(0, 3);
    out.push(...started);
  }
  return out.sort((a, b) => a.brand.localeCompare(b.brand, 'pt-BR') || b.startDate.localeCompare(a.startDate));
}

const customLabel = (p: Period) => `${formatDate(p.from)} a ${formatDate(p.to)}`;

/**
 * Botão de período com atalhos (todo o período, este mês, mês passado, últimos 90 dias, ciclos das marcas)
 * e "de tal data a tal data". `allowAll` liga o "Todo o período" (valor null).
 */
export function PeriodPicker({
  value,
  onChange,
  allowAll = false,
  align = 'right',
}: {
  value: PeriodChoice | null;
  onChange: (p: PeriodChoice | null) => void;
  allowAll?: boolean;
  /** De que lado do botão o painel abre no computador. */
  align?: 'left' | 'right';
}) {
  const cycles = useCycles();
  const today = todayBR();
  const [custom, setCustom] = useState<Period>({ from: value?.from ?? addDays(today, -30), to: value?.to ?? today });
  const prev = previousPeriod(monthPeriod(today.slice(0, 7)));
  const options = relevantCycles(cycles, today);
  const current = value?.value ?? 'all';
  const presets: { value: string; label: string; pick: () => PeriodChoice | null }[] = [
    ...(allowAll ? [{ value: 'all', label: 'Todo o período', pick: () => null }] : []),
    { value: 'month', label: 'Este mês', pick: thisMonth },
    { value: 'prev', label: 'Mês passado', pick: () => ({ value: 'prev', label: formatMonth(prev.from.slice(0, 7)), ...prev }) },
    { value: 'd90', label: 'Últimos 90 dias', pick: () => ({ value: 'd90', label: 'Últimos 90 dias', from: addDays(today, -89), to: today }) },
  ];
  const valid = !!custom.from && !!custom.to && custom.from <= custom.to;
  const option = (key: string, label: string, on: boolean, onPick: () => void) => (
    <button
      key={key}
      type="button"
      aria-pressed={on}
      onClick={onPick}
      className={cx(
        'min-h-9 rounded-lg border px-2.5 text-left text-[13px] font-semibold',
        on ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-card text-ink hover:border-line-strong hover:bg-card-2',
      )}
    >
      {label}
    </button>
  );
  return (
    <Popover
      label="Escolher período"
      align={align}
      active={current !== 'all' && current !== 'month'}
      button={
        <>
          <CalendarDays aria-hidden className="size-4" />
          {value ? value.label : 'Todo o período'}
        </>
      }
    >
      {(close) => (
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-1.5">
            {presets.map((p) => option(p.value, p.label, current === p.value, () => (onChange(p.pick()), close())))}
          </div>
          {options.length > 0 && (
            <div className="grid gap-1.5">
              <span className="text-xs font-semibold text-ink-2">Ciclos</span>
              <div className="grid max-h-36 grid-cols-2 gap-1.5 overflow-y-auto">
                {options.map((c) =>
                  option(c.id, `${cycleLabel(c)}${c.startDate <= today && today <= c.endDate ? ' · atual' : ''}`, current === `cycle:${c.id}`, () => {
                    onChange({ value: `cycle:${c.id}`, label: cycleLabel(c), from: c.startDate, to: c.endDate < today ? c.endDate : today, brand: c.brand });
                    close();
                  }),
                )}
              </div>
            </div>
          )}
          <form
            className="grid gap-2 border-t border-line pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!valid) return;
              onChange({ value: 'custom', label: customLabel(custom), ...custom });
              close();
            }}
          >
            <span className="text-xs font-semibold text-ink-2">De tal data a tal data</span>
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1 text-[11px] text-muted">
                De
                <Input type="date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
              </label>
              <label className="grid gap-1 text-[11px] text-muted">
                Até
                <Input type="date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
              </label>
            </div>
            <Button type="submit" size="sm" disabled={!valid}>
              Aplicar
            </Button>
          </form>
        </div>
      )}
    </Popover>
  );
}
