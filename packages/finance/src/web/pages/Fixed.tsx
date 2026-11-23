import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { Button, Card, Empty, Field, Input, Loading, Notice, PageHeader, Pill, Select, StatTile, centsToInput, cx, errorMessage, formatMonth, parseBRL } from '@familia/ui';
import { matchesText } from '../../planning';
import { type AmountMode, type BillSuggestion, type FixedExpense, type FixedStatus, formatBRL } from '../../shared';
import { type EntryInput, financeApi } from '../api';

const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const dayMonth = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const invalidatePlan = (qc: ReturnType<typeof useQueryClient>) => qc.invalidateQueries({ queryKey: ['finance', 'plan'] });

/** Valor com atraso: só consulta depois que a pessoa para de digitar. */
function useDebounced<T>(value: T, ms = 400) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const STATUS: Record<FixedStatus, { tone: 'neutral' | 'accent' | 'warn'; label: (e: FixedExpense) => string }> = {
  paid: { tone: 'accent', label: (e) => `Pago ${formatBRL(e.paidThisMonthCents)}${e.lastPaidDate ? ` em ${dayMonth(e.lastPaidDate)}` : ''}` },
  waiting: { tone: 'neutral', label: (e) => (e.dueDay ? `A pagar até dia ${e.dueDay}` : 'A pagar') },
  not_found: { tone: 'warn', label: (e) => `Venceu dia ${e.dueDay} · pagamento não apareceu` },
  unlinked: { tone: 'neutral', label: () => 'Sem busca: não dá para conferir' },
  not_this_month: { tone: 'neutral', label: () => 'Não cai neste mês' },
};

const describe = (e: FixedExpense) =>
  [
    e.amountMode === 'average' ? `média de ${e.avgMonths} ${e.avgMonths === 1 ? 'mês' : 'meses'}` : 'valor fixo',
    e.frequency === 'yearly' ? `todo ano em ${MONTH_NAMES[(e.monthOfYear ?? 1) - 1]}` : e.frequency === 'once' ? `só em ${formatMonth(e.startMonth)}` : null,
    e.endMonth && e.frequency === 'monthly' ? `até ${formatMonth(e.endMonth)}` : null,
    e.dueDay ? `vence dia ${e.dueDay}` : null,
    e.editable ? (e.visibility === 'family' ? 'família vê' : 'só você vê') : `de ${e.ownerName}`,
  ]
    .filter(Boolean)
    .join(' · ');

/** Barrinhas dos últimos meses (o mês atual em outra cor). */
function History({ history, current }: { history: FixedExpense['history']; current: string }) {
  const max = Math.max(...history.map((h) => h.cents), 1);
  return (
    <div className="flex h-8 items-end gap-0.5" role="img" aria-label={`Pagamentos: ${history.map((h) => `${formatMonth(h.month)} ${formatBRL(h.cents)}`).join(', ')}`}>
      {history.map((h) => (
        <span
          key={h.month}
          title={`${formatMonth(h.month)}: ${h.cents ? formatBRL(h.cents) : 'nada encontrado'}`}
          className={cx('w-2 rounded-sm', !h.cents ? 'bg-line' : h.month === current ? 'bg-accent' : 'bg-ink-2/40')}
          style={{ height: `${h.cents ? Math.max(12, Math.round((h.cents / max) * 100)) : 8}%` }}
        />
      ))}
    </div>
  );
}

// ---------- Formulário (novo e edição) ----------

type FormInitial = Partial<EntryInput> & { id?: string };

function FixedForm({ current, initial, onDone }: { current: string; initial: FormInitial; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(initial.name ?? '');
  const [mode, setMode] = useState<AmountMode>(initial.amountMode ?? 'fixed');
  const [matchText, setMatch] = useState(initial.matchText ?? '');
  const [avgMonths, setAvgMonths] = useState(initial.avgMonths ?? 3);
  const [amount, setAmount] = useState(initial.amountCents ? centsToInput(initial.amountCents) : '');
  const [frequency, setFrequency] = useState<EntryInput['frequency']>(initial.frequency ?? 'monthly');
  const [monthOfYear, setMonthOfYear] = useState(initial.monthOfYear ?? Number(current.slice(5, 7)));
  const [startMonth, setStart] = useState(initial.startMonth ?? current);
  const [endMonth, setEnd] = useState(initial.endMonth ?? '');
  const [dueDay, setDueDay] = useState(initial.dueDay ? String(initial.dueDay) : '');
  const [visibility, setVisibility] = useState<EntryInput['visibility']>(initial.visibility ?? 'family');
  const [error, setError] = useState<string | null>(null);

  const search = useDebounced(matchText.trim());
  const preview = useQuery({
    queryKey: ['finance', 'plan', 'fixed-preview', search, avgMonths],
    queryFn: () => financeApi.fixedPreview(search, avgMonths),
    enabled: search.length >= 2,
    staleTime: 60_000,
  });
  const avg = search.length >= 2 ? (preview.data?.averageCents ?? null) : null;

  const save = useMutation({
    mutationFn: (e: EntryInput) => (initial.id ? financeApi.updateEntry(initial.id, e) : financeApi.createEntry(e)),
    onSuccess: () => {
      invalidatePlan(qc);
      onDone();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'average' && !matchText.trim()) return setError('Para usar a média, diga que texto procurar nas transações.');
    // Sem valor digitado, usa a média encontrada nas transações (a mesma que aparece de exemplo no campo).
    const cents = parseBRL(amount) ?? avg;
    if (!cents || cents <= 0) return setError(mode === 'average' ? 'Nenhuma conta encontrada ainda: informe um valor estimado.' : 'Informe o valor.');
    const day = dueDay ? Number(dueDay) : null;
    if (day !== null && !(day >= 1 && day <= 31)) return setError('Dia do vencimento entre 1 e 31.');
    setError(null);
    save.mutate({
      kind: 'expense',
      name: name.trim(),
      amountCents: cents,
      frequency,
      monthOfYear: frequency === 'yearly' ? monthOfYear : null,
      startMonth,
      endMonth: frequency === 'monthly' && endMonth ? endMonth : null,
      visibility,
      amountMode: frequency === 'monthly' ? mode : 'fixed',
      matchText: matchText.trim() || null,
      avgMonths,
      dueDay: day,
    });
  };

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-xl border border-line bg-card-2/40 p-4 sm:grid-cols-2">
      <Field label="Nome">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="ex.: Luz, Aluguel, Internet" required maxLength={80} />
      </Field>
      <Field label="Frequência">
        <Select className="w-full" value={frequency} onChange={(e) => setFrequency(e.target.value as EntryInput['frequency'])}>
          <option value="monthly">Todo mês</option>
          <option value="yearly">Uma vez por ano (ex.: IPVA, IPTU)</option>
          <option value="once">Uma vez só</option>
        </Select>
      </Field>
      {frequency === 'monthly' && (
        <Field label="Como calcular o valor">
          <Select className="w-full" value={mode} onChange={(e) => setMode(e.target.value as AmountMode)}>
            <option value="fixed">Valor fixo (ex.: aluguel, escola, internet)</option>
            <option value="average">Média das últimas contas (ex.: luz, água, gás)</option>
          </Select>
        </Field>
      )}
      {frequency === 'monthly' && mode === 'average' && (
        <Field label="Meses na média">
          <Select className="w-full" value={avgMonths} onChange={(e) => setAvgMonths(Number(e.target.value))}>
            <option value={3}>Últimos 3 meses</option>
            <option value={6}>Últimos 6 meses</option>
            <option value={12}>Últimos 12 meses</option>
          </Select>
        </Field>
      )}
      <div className="sm:col-span-2">
        <Field
          label={mode === 'average' && frequency === 'monthly' ? 'Texto para achar a conta nas transações' : 'Texto para achar a conta nas transações (opcional)'}
          hint="Uma parte da descrição como aparece no extrato, ex.: ELEKTRO, SABESP, VIVO. Também entende luz, água, gás, telefone, internet e prefeitura. Serve para calcular a média e saber se o mês já foi pago."
        >
          <Input value={matchText} onChange={(e) => setMatch(e.target.value)} placeholder="ex.: ENEL" maxLength={60} />
        </Field>
        {search.length >= 2 && (
          <div className="mt-2 rounded-lg border border-line px-3 py-2 text-xs">
            {preview.isLoading ? (
              <span className="text-muted">Procurando…</span>
            ) : preview.data && preview.data.samples.length ? (
              <>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted">
                  {preview.data.months.map((m) => (
                    <span key={m.month} className={cx(m.month === current && 'text-ink')}>
                      {formatMonth(m.month)}: <b className="tabular-nums text-ink-2">{m.cents ? formatBRL(m.cents) : '—'}</b>
                      {m.count > 1 && ` (${m.count}×)`}
                    </span>
                  ))}
                </div>
                {avg !== null && (
                  <div className="mt-1.5 text-ink">
                    Média dos últimos {avgMonths} meses: <b className="tabular-nums">{formatBRL(avg)}</b>
                  </div>
                )}
                <ul className="mt-2 grid gap-0.5 text-muted">
                  {preview.data.samples.map((s, i) => (
                    <li key={i} className="truncate">
                      {dayMonth(s.date)} · {s.description} · {formatBRL(-s.amountCents)} · {s.accountLabel}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <span className="text-muted">Nada encontrado nos últimos 12 meses com esse texto.</span>
            )}
          </div>
        )}
      </div>
      <Field
        label={mode === 'average' && frequency === 'monthly' ? 'Valor estimado' : 'Valor'}
        hint={
          mode === 'average' && frequency === 'monthly'
            ? 'Usado só enquanto não houver conta nos últimos meses. Vazio = usa a média encontrada.'
            : avg !== null
              ? 'Vazio = usa o valor médio encontrado.'
              : undefined
        }
      >
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={avg !== null ? centsToInput(avg) : 'ex.: 250,00'} />
      </Field>
      <Field label="Dia do vencimento (opcional)" hint="Avisa quando passar do dia e o pagamento não aparecer.">
        <Input type="number" min={1} max={31} value={dueDay} onChange={(e) => setDueDay(e.target.value)} placeholder="ex.: 10" />
      </Field>
      {frequency === 'yearly' && (
        <Field label="Mês do ano">
          <Select className="w-full" value={monthOfYear} onChange={(e) => setMonthOfYear(Number(e.target.value))}>
            {MONTH_NAMES.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label={frequency === 'once' ? 'Mês' : 'A partir de'}>
        <Input type="month" value={startMonth} onChange={(e) => setStart(e.target.value)} required />
      </Field>
      {frequency === 'monthly' && (
        <Field label="Até (opcional)" hint="Deixe vazio se não tem fim.">
          <Input type="month" value={endMonth} min={startMonth} onChange={(e) => setEnd(e.target.value)} />
        </Field>
      )}
      <Field label="Quem vê" hint="Só o que é da família entra no planejamento da família.">
        <Select className="w-full" value={visibility} onChange={(e) => setVisibility(e.target.value as EntryInput['visibility'])}>
          <option value="family">Família</option>
          <option value="private">Só eu</option>
        </Select>
      </Field>
      {(error || save.isError) && <p className="text-sm text-danger sm:col-span-2">{error ?? errorMessage(save.error)}</p>}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" loading={save.isPending}>
          {initial.id ? 'Salvar alterações' : 'Salvar'}
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

// ---------- Sugestões ----------

function Suggestions({ known, onUse }: { known: string[]; onUse: (s: BillSuggestion) => void }) {
  const q = useQuery({ queryKey: ['finance', 'plan', 'fixed-suggestions'], queryFn: financeApi.fixedSuggestions, staleTime: 5 * 60_000 });
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  // Some se algum gasto já cadastrado acha essa conta (ex.: busca "netflix" cobre "NETFLIX COM").
  const list = (q.data ?? []).filter((s) => !known.some((k) => matchesText(s.matchText, k)) && !dismissed.has(s.matchText));
  if (!list.length) return null;
  return (
    <Card title="Encontradas nas suas contas" className="mt-5">
      <p className="mb-3 text-xs text-muted">
        Saídas que voltam todo mês nos últimos 6 meses, uma vez por mês. As que mudam de valor (como a luz) já vêm com a média. Confira antes de adicionar.
      </p>
      <ul className="grid gap-2 lg:grid-cols-2">
        {list.map((s) => (
          <li key={s.matchText} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-line-strong px-3 py-2 text-sm">
            <div className="min-w-0">
              <div className="truncate text-ink">{s.name}</div>
              <div className="text-xs text-muted">
                em {s.monthsSeen} dos últimos 6 meses · por volta do dia {s.dayOfMonth}
                {s.variable && ' · valor varia'}
              </div>
            </div>
            <div className="flex items-center gap-1">
              <span className="mr-1 font-medium tabular-nums">
                {s.variable && <span className="mr-1 text-xs font-normal text-muted">média</span>}
                {formatBRL(s.averageCents)}
              </span>
              <Button size="sm" variant="outline" onClick={() => onUse(s)}>
                Usar
              </Button>
              <Button size="sm" variant="ghost" aria-label={`Ignorar ${s.name}`} onClick={() => setDismissed((d) => new Set(d).add(s.matchText))}>
                ×
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------- Página ----------

export function Fixed() {
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['finance', 'plan', 'fixed'], queryFn: financeApi.fixed });
  const [form, setForm] = useState<FormInitial | null>(null);
  const del = useMutation({ mutationFn: financeApi.deleteEntry, onSuccess: () => invalidatePlan(qc) });
  const current = data.data?.current;
  const items = [...(data.data?.items ?? [])].sort((a, b) => b.expectedCents - a.expectedCents);
  const t = data.data?.totals;
  // Textos que já identificam um gasto cadastrado (a busca, ou o nome quando não há busca).
  const known = items.map((i) => i.matchText ?? i.name);

  const openForm = (f: FormInitial) => {
    setForm(f);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const edit = (e: FixedExpense) =>
    openForm({
      id: e.id,
      name: e.name,
      amountMode: e.amountMode,
      matchText: e.matchText,
      avgMonths: e.avgMonths,
      amountCents: e.amountCents,
      frequency: e.frequency,
      monthOfYear: e.monthOfYear,
      startMonth: e.startMonth,
      endMonth: e.endMonth,
      dueDay: e.dueDay,
      visibility: e.visibility,
    });

  return (
    <>
      <PageHeader
        title="Gastos fixos"
        description="Contas que se repetem: aluguel, luz, água, internet, escola… As que mudam de valor (como a luz) podem usar a média das últimas contas. Tudo aqui entra no Planejamento."
        actions={
          !form && current ? (
            <Button onClick={() => setForm({})}>+ Adicionar gasto fixo</Button>
          ) : undefined
        }
      />
      {(data.isError || del.isError) && <Notice tone="error">{errorMessage(data.error ?? del.error)}</Notice>}
      {data.isLoading || !current || !t ? (
        <Loading />
      ) : (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-3">
            <StatTile label={`Fixos de ${formatMonth(current)}`} value={formatBRL(t.monthCents)} sub="Contas pela média entram com a média" />
            <StatTile label="Já pago" value={formatBRL(t.paidCents)} sub="Encontrado nas suas contas" />
            <StatTile
              label="Falta pagar"
              value={formatBRL(t.pendingCents)}
              sub={t.unlinked ? `Inclui ${t.unlinked} sem texto de busca (o app não sabe se foi pago)` : 'O que ainda não apareceu nas contas'}
            />
          </div>

          {form && (
            <div className="mb-5">
              <FixedForm key={JSON.stringify(form)} current={current} initial={form} onDone={() => setForm(null)} />
            </div>
          )}

          <Card title="Contas fixas">
            {!items.length ? (
              <Empty>Nenhum gasto fixo cadastrado. Adicione, ou use as contas encontradas abaixo.</Empty>
            ) : (
              <ul className="grid gap-2">
                {items.map((e) => {
                  const st = STATUS[e.status];
                  return (
                    <li key={e.id} className="grid gap-2 rounded-lg border border-line px-3 py-2.5 text-sm sm:grid-cols-[1fr_auto_auto] sm:items-center sm:gap-4">
                      <div className="min-w-0">
                        <div className="truncate text-ink">{e.name}</div>
                        <div className="text-xs text-muted">{describe(e)}</div>
                        <div className="mt-1">
                          <Pill tone={st.tone}>{st.label(e)}</Pill>
                        </div>
                      </div>
                      {e.matchText ? <History history={e.history} current={current} /> : <span className="hidden sm:block" />}
                      <div className="flex items-center justify-between gap-2 sm:justify-end">
                        <div className="text-right">
                          <div className="font-semibold tabular-nums text-ink">{formatBRL(e.expectedCents)}</div>
                          <div className="text-xs text-muted">
                            {e.amountMode === 'average' ? (e.averageCents !== null ? 'média' : 'estimado (sem histórico)') : 'por mês'}
                          </div>
                        </div>
                        {e.editable && (
                          <div className="flex">
                            <Button size="sm" variant="ghost" onClick={() => edit(e)}>
                              Editar
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => window.confirm(`Apagar "${e.name}"?`) && del.mutate(e.id)} aria-label={`Apagar ${e.name}`}>
                              ×
                            </Button>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Suggestions
            known={known}
            onUse={(s) =>
              openForm({
                name: s.name,
                matchText: s.matchText,
                amountMode: s.variable ? 'average' : 'fixed',
                amountCents: s.averageCents,
                dueDay: s.dayOfMonth,
                frequency: 'monthly',
                startMonth: current,
                visibility: 'family',
              })
            }
          />
        </>
      )}
    </>
  );
}
