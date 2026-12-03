// Escolha de período usada no Início, Clientes, Vendas e Relatórios: mês, mês passado, ciclo de uma marca ou datas livres.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Input, Select, formatDate, formatMonth } from '@familia/ui';
import { type Cycle, type Period, monthPeriod, previousPeriod } from '../shared';
import { todayBR } from './api';
import { useBiz } from './context';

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

export function PeriodPicker({ value, onChange, allowAll = false }: { value: PeriodChoice | null; onChange: (p: PeriodChoice | null) => void; allowAll?: boolean }) {
  const cycles = useCycles();
  const today = todayBR();
  const [custom, setCustom] = useState<Period>({ from: value?.from ?? monthPeriod(today.slice(0, 7)).from, to: value?.to ?? today });
  const prev = previousPeriod(monthPeriod(today.slice(0, 7)));
  const options = relevantCycles(cycles, today);
  const pick = (v: string) => {
    if (v === 'all') return onChange(null);
    if (v === 'month') return onChange(thisMonth());
    if (v === 'prev') return onChange({ value: 'prev', label: formatMonth(prev.from.slice(0, 7)), ...prev });
    if (v === 'custom') return onChange({ value: 'custom', label: `${formatDate(custom.from)} a ${formatDate(custom.to)}`, ...custom });
    const c = cycles.find((x) => `cycle:${x.id}` === v);
    if (c) onChange({ value: v, label: cycleLabel(c), from: c.startDate, to: c.endDate < today ? c.endDate : today, brand: c.brand });
  };
  const setDates = (p: Period) => {
    setCustom(p);
    if (p.from && p.to && p.from <= p.to) onChange({ value: 'custom', label: `${formatDate(p.from)} a ${formatDate(p.to)}`, ...p });
  };
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Select aria-label="Período" value={value?.value ?? 'all'} onChange={(e) => pick(e.target.value)}>
        {allowAll && <option value="all">Todo o período</option>}
        <option value="month">Este mês</option>
        <option value="prev">Mês passado</option>
        {options.length > 0 && (
          <optgroup label="Ciclos">
            {options.map((c) => (
              <option key={c.id} value={`cycle:${c.id}`}>
                {cycleLabel(c)}
                {c.startDate <= today && today <= c.endDate ? ' (atual)' : ''}
              </option>
            ))}
          </optgroup>
        )}
        <option value="custom">Escolher datas…</option>
      </Select>
      {value?.value === 'custom' && (
        <>
          <Input type="date" aria-label="De" className="w-auto" value={custom.from} onChange={(e) => setDates({ ...custom, from: e.target.value })} />
          <Input type="date" aria-label="Até" className="w-auto" value={custom.to} onChange={(e) => setDates({ ...custom, to: e.target.value })} />
        </>
      )}
    </span>
  );
}
