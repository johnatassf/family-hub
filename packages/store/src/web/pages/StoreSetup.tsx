// Configurações da loja (#3, #5, #12): marcas e suas regras, ciclos de cada marca e regras de clientes e reposição.
// Celular: cartões; computador: tabelas com o menu ⋯. Cadastro e edição sempre em janela.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { Button, Card, Empty, Field, Input, Notice, Pill, Select, centsToInput, cx, errorMessage, formatDate, inputClass, parseBRL, tableClass, tdClass, thClass } from '@familia/ui';
import { type Brand, CATEGORIES, type Cycle, formatBRL } from '../../shared';
import { todayBR } from '../api';
import { BrandDot, brandColor, useBrands } from '../brands';
import { useBiz } from '../context';
import { RowMenu } from '../menu';
import { Modal } from '../modal';

const intOrNull = (s: string) => (s.trim() === '' ? null : Number.parseInt(s, 10));
const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));

function FormModal({ title, onClose, saving, error, onSubmit, children, submitLabel = 'Salvar' }: { title: string; onClose: () => void; saving: boolean; error: unknown; onSubmit: () => void; children: React.ReactNode; submitLabel?: string }) {
  const formId = useId();
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={saving}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        {children}
        {Boolean(error) && <p className="text-sm text-danger sm:col-span-2">{errorMessage(error)}</p>}
      </form>
    </Modal>
  );
}

// ---------- Marcas ----------

function BrandModal({ brand, onDone }: { brand?: Brand; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const [name, setName] = useState(brand?.name ?? '');
  const [color, setColor] = useState(brand?.color ?? brandColor(brand?.name));
  const [active, setActive] = useState(brand?.active ?? true);
  const [cycleDays, setCycleDays] = useState(brand?.cycleDays != null ? String(brand.cycleDays) : '');
  const [billDays, setBillDays] = useState(brand?.billDays != null ? String(brand.billDays) : '');
  const [margin, setMargin] = useState(brand?.marginPct != null ? String(brand.marginPct).replace('.', ',') : '');
  const [minOrder, setMinOrder] = useState(brand?.minOrderCents != null ? centsToInput(brand.minOrderCents) : '');
  const [minPoints, setMinPoints] = useState(brand?.minOrderPoints != null ? String(brand.minOrderPoints) : '');
  const [keywords, setKeywords] = useState(brand?.keywords ?? '');
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        color,
        active,
        cycleDays: intOrNull(cycleDays),
        billDays: intOrNull(billDays),
        marginPct: numOrNull(margin),
        minOrderCents: minOrder.trim() ? parseBRL(minOrder) : null,
        minOrderPoints: intOrNull(minPoints),
        keywords: keywords.trim() || null,
      };
      return brand ? api.updateBrand(brand.id, body) : api.createBrand(body);
    },
    onSuccess: () => {
      // Renomear muda produtos, pedidos e revistas: recarrega tudo da loja.
      qc.invalidateQueries({ queryKey: key });
      onDone();
    },
  });
  return (
    <FormModal title={brand ? `Marca: ${brand.name}` : 'Nova marca'} onClose={onDone} saving={save.isPending} error={save.error} onSubmit={() => name.trim() && save.mutate()} submitLabel={brand ? 'Salvar' : 'Cadastrar'}>
      <Field label="Nome" hint={brand ? 'Renomear atualiza produtos, pedidos e revistas.' : undefined}>
        <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} placeholder="ex.: O Boticário" />
      </Field>
      <Field label="Cor">
        <span className="flex items-center gap-2">
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-10 w-14 cursor-pointer rounded-lg border border-line bg-card" aria-label="Cor da marca" />
          <label className="flex items-center gap-2 text-sm text-ink-2">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Ativa (aparece nas listas)
          </label>
        </span>
      </Field>
      <Field label="Ciclo dura (dias)" hint="Para sugerir o próximo ciclo.">
        <Input type="number" min={1} max={120} value={cycleDays} onChange={(e) => setCycleDays(e.target.value)} placeholder="ex.: 21" />
      </Field>
      <Field label="Boleto vence (dias após o pedido)">
        <Input type="number" min={0} max={120} value={billDays} onChange={(e) => setBillDays(e.target.value)} placeholder="ex.: 21" />
      </Field>
      <Field label="Margem desejada (%)" hint="Para sugerir o preço de venda.">
        <Input inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} placeholder="ex.: 30" />
      </Field>
      <Field label="Pedido mínimo (R$)">
        <Input inputMode="decimal" value={minOrder} onChange={(e) => setMinOrder(e.target.value)} placeholder="0,00" />
      </Field>
      <Field label="Pedido mínimo (pontos)">
        <Input type="number" min={0} value={minPoints} onChange={(e) => setMinPoints(e.target.value)} />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Palavras que identificam a marca" hint="Separadas por vírgula. Ex.: kaiak, ekos, tododia — ajuda a achar a marca de um produto pelo nome.">
          <textarea className={cx(inputClass, 'min-h-16')} value={keywords} onChange={(e) => setKeywords(e.target.value)} maxLength={300} />
        </Field>
      </div>
    </FormModal>
  );
}

function BrandsCard() {
  const { canWrite } = useBiz();
  const { all } = useBrands();
  const [editing, setEditing] = useState<Brand | null>(null);
  const [creating, setCreating] = useState(false);
  const rules = (b: Brand) =>
    [
      b.cycleDays ? `ciclo ${b.cycleDays} dias` : null,
      b.billDays != null ? `boleto em ${b.billDays} dias` : null,
      b.marginPct != null ? `margem ${String(b.marginPct).replace('.', ',')}%` : null,
      b.minOrderCents ? `mínimo ${formatBRL(b.minOrderCents)}` : null,
      b.minOrderPoints ? `mínimo ${b.minOrderPoints} pts` : null,
    ].filter(Boolean);
  return (
    <Card title="Marcas" actions={canWrite && <Button size="sm" onClick={() => setCreating(true)}>+ Marca</Button>}>
      <p className="mb-3 text-sm text-muted">Uma loja só, com todas as marcas: a marca filtra e soma, nunca separa.</p>
      {creating && <BrandModal onDone={() => setCreating(false)} />}
      {editing && <BrandModal brand={editing} onDone={() => setEditing(null)} />}
      <ul className="grid gap-2 lg:hidden">
        {all.map((b) => (
          <li key={b.id} className={cx('flex items-center gap-3 rounded-2xl border border-line bg-card p-3.5', !b.active && 'opacity-50')}>
            <BrandDot brand={b.name} />
            <button type="button" disabled={!canWrite} onClick={() => setEditing(b)} className="min-w-0 flex-1 text-left">
              <span className="block font-semibold text-ink">{b.name}</span>
              <span className="text-xs text-muted">{[`${b.products} produto(s)`, ...rules(b)].join(' · ')}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="-mx-2 hidden overflow-x-auto px-2 lg:block">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Marca</th>
              <th className={cx(thClass, 'text-right')}>Produtos</th>
              <th className={thClass}>Regras</th>
              <th className={thClass} />
            </tr>
          </thead>
          <tbody>
            {all.map((b) => (
              <tr key={b.id} className={cx(!b.active && 'opacity-50')}>
                <td className={tdClass}>
                  <span className="flex items-center gap-2 text-ink">
                    <BrandDot brand={b.name} />
                    {b.name}
                    {!b.active && <Pill>desativada</Pill>}
                  </span>
                </td>
                <td className={cx(tdClass, 'text-right tabular-nums')}>{b.products}</td>
                <td className={cx(tdClass, 'text-ink-2')}>{rules(b).join(' · ') || '—'}</td>
                <td className={cx(tdClass, 'text-right')}>{canWrite && <RowMenu label={`Ações de ${b.name}`} actions={[{ label: 'Editar', onSelect: () => setEditing(b) }]} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// ---------- Ciclos ----------

function CycleModal({ cycle, onDone }: { cycle?: Cycle; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const { active } = useBrands();
  const [brandId, setBrandId] = useState(cycle?.brandId ?? active[0]?.id ?? '');
  const [name, setName] = useState(cycle?.name ?? '');
  const [start, setStart] = useState(cycle?.startDate ?? todayBR());
  const [end, setEnd] = useState(cycle?.endDate ?? '');
  const [deadline, setDeadline] = useState(cycle?.orderDeadline ?? '');
  const [notes, setNotes] = useState(cycle?.notes ?? '');
  const suggest = useMutation({
    mutationFn: () => api.suggestCycle(brandId),
    onSuccess: (s) => {
      setName(s.name);
      setStart(s.startDate);
      setEnd(s.endDate);
      setDeadline(s.orderDeadline);
    },
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { brandId, name: name.trim(), startDate: start, endDate: end, orderDeadline: deadline || null, notes: notes.trim() || null };
      return cycle ? api.updateCycle(cycle.id, body) : api.createCycle(body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...key, 'cycles'] });
      onDone();
    },
  });
  return (
    <FormModal title={cycle ? `Ciclo ${cycle.name}` : 'Novo ciclo'} onClose={onDone} saving={save.isPending} error={save.error ?? suggest.error} onSubmit={() => brandId && name.trim() && end && save.mutate()} submitLabel={cycle ? 'Salvar' : 'Cadastrar'}>
      <Field label="Marca">
        <Select className="w-full" value={brandId} onChange={(e) => setBrandId(e.target.value)} required>
          {active.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Nome" hint={!cycle ? <button type="button" className="font-semibold text-accent" onClick={() => brandId && suggest.mutate()}>Sugerir o próximo</button> : undefined}>
        <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} placeholder="ex.: Ciclo 17/2026" />
      </Field>
      <Field label="Começa">
        <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} required />
      </Field>
      <Field label="Termina">
        <Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} required />
      </Field>
      <Field label="Fazer o pedido até" hint="Aparece no Início como lembrete.">
        <Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
      </Field>
      <Field label="Observação">
        <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} />
      </Field>
    </FormModal>
  );
}

export function CyclesCard() {
  const { api, key, canWrite } = useBiz();
  const qc = useQueryClient();
  const cycles = useQuery({ queryKey: [...key, 'cycles'], queryFn: api.cycles });
  const [editing, setEditing] = useState<Cycle | null>(null);
  const [creating, setCreating] = useState(false);
  const del = useMutation({ mutationFn: (id: string) => api.deleteCycle(id), onSuccess: () => qc.invalidateQueries({ queryKey: [...key, 'cycles'] }) });
  const today = todayBR();
  const list = (cycles.data ?? []).slice(0, 40);
  const state = (c: Cycle) => (c.endDate < today ? 'encerrado' : c.startDate > today ? 'próximo' : 'vigente');
  const actions = (c: Cycle) => [
    { label: 'Editar', onSelect: () => setEditing(c) },
    { label: 'Excluir', danger: true, onSelect: () => confirm(`Excluir o ciclo ${c.name} da ${c.brand}?`) && del.mutate(c.id) },
  ];
  return (
    <Card title="Ciclos das marcas" actions={canWrite && <Button size="sm" onClick={() => setCreating(true)}>+ Ciclo</Button>}>
      <p className="mb-3 text-sm text-muted">Com o ciclo cadastrado, o pedido novo já sai com o ciclo certo e o Início e os relatórios filtram por ciclo.</p>
      {creating && <CycleModal onDone={() => setCreating(false)} />}
      {editing && <CycleModal cycle={editing} onDone={() => setEditing(null)} />}
      {del.isError && <Notice tone="error">{errorMessage(del.error)}</Notice>}
      {!list.length ? (
        <Empty>Nenhum ciclo ainda. Cadastre o ciclo atual de cada marca (dá para pedir a sugestão do próximo).</Empty>
      ) : (
        <>
          <ul className="grid gap-2 lg:hidden">
            {list.map((c) => (
              <li key={c.id} className="flex items-center gap-3 rounded-2xl border border-line bg-card p-3.5">
                <BrandDot brand={c.brand} />
                <button type="button" disabled={!canWrite} onClick={() => setEditing(c)} className="min-w-0 flex-1 text-left">
                  <span className="block font-semibold text-ink">
                    {c.brand} · {c.name}
                  </span>
                  <span className="text-xs text-muted">
                    {formatDate(c.startDate)} a {formatDate(c.endDate)}
                    {c.orderDeadline && ` · pedir até ${formatDate(c.orderDeadline)}`}
                  </span>
                </button>
                <Pill tone={state(c) === 'vigente' ? 'accent' : 'neutral'}>{state(c)}</Pill>
                {canWrite && <RowMenu label={`Ações do ciclo ${c.name}`} actions={actions(c)} />}
              </li>
            ))}
          </ul>
          <div className="-mx-2 hidden overflow-x-auto px-2 lg:block">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Marca</th>
                  <th className={thClass}>Ciclo</th>
                  <th className={thClass}>Período</th>
                  <th className={thClass}>Pedir até</th>
                  <th className={thClass} />
                  <th className={thClass} />
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id}>
                    <td className={tdClass}>
                      <span className="flex items-center gap-2">
                        <BrandDot brand={c.brand} />
                        {c.brand}
                      </span>
                    </td>
                    <td className={cx(tdClass, 'text-ink')}>{c.name}</td>
                    <td className={cx(tdClass, 'text-ink-2')}>
                      {formatDate(c.startDate)} a {formatDate(c.endDate)}
                    </td>
                    <td className={cx(tdClass, 'text-ink-2')}>{formatDate(c.orderDeadline)}</td>
                    <td className={tdClass}>
                      <Pill tone={state(c) === 'vigente' ? 'accent' : 'neutral'}>{state(c)}</Pill>
                    </td>
                    <td className={cx(tdClass, 'text-right')}>{canWrite && <RowMenu label={`Ações do ciclo ${c.name}`} actions={actions(c)} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

// ---------- Regras de clientes e reposição ----------

const DURATION_CATEGORIES = CATEGORIES.filter((c) => c !== 'Kits e cestas' && c !== 'Embalagens e insumos');

export function RulesCard() {
  const { api, key, canWrite } = useBiz();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: [...key, 'settings'], queryFn: api.settings });
  const [editing, setEditing] = useState(false);
  const s = settings.data;
  if (!s) return null;
  return (
    <Card title="Clientes e reposição" actions={canWrite && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Editar</Button>}>
      <ul className="grid gap-1.5 text-sm text-ink-2">
        <li>
          Cliente “sumida”: sem comprar há mais de <b className="text-ink">{s.goneDays} dias</b>.
        </li>
        <li>
          Aviso de reposição: <b className="text-ink">{s.leadDays} dia(s)</b> antes de o produto acabar.
        </li>
        <li>
          Duração padrão (produto sem duração própria e cliente sem histórico):{' '}
          {Object.entries(s.categoryDays)
            .map(([c, d]) => `${c} ${d} dias`)
            .join(' · ')}
          .
        </li>
      </ul>
      {editing && <RulesModal current={s} onDone={() => (setEditing(false), qc.invalidateQueries({ queryKey: [...key, 'settings'] }))} />}
    </Card>
  );
}

function RulesModal({ current, onDone }: { current: { goneDays: number; leadDays: number; categoryDays: Record<string, number> }; onDone: () => void }) {
  const { api } = useBiz();
  const [gone, setGone] = useState(String(current.goneDays));
  const [lead, setLead] = useState(String(current.leadDays));
  const [days, setDays] = useState<Record<string, string>>(Object.fromEntries(DURATION_CATEGORIES.map((c) => [c, current.categoryDays[c] ? String(current.categoryDays[c]) : ''])));
  const save = useMutation({
    mutationFn: () =>
      api.updateSettings({
        goneDays: Number(gone),
        leadDays: Number(lead),
        categoryDays: Object.fromEntries(Object.entries(days).filter(([, v]) => Number(v) > 0).map(([c, v]) => [c, Number(v)])),
      }),
    onSuccess: onDone,
  });
  return (
    <FormModal title="Clientes e reposição" onClose={onDone} saving={save.isPending} error={save.error} onSubmit={() => save.mutate()}>
      <Field label="Cliente sumida após (dias)">
        <Input type="number" min={7} max={730} value={gone} onChange={(e) => setGone(e.target.value)} required />
      </Field>
      <Field label="Avisar reposição com (dias de antecedência)">
        <Input type="number" min={0} max={60} value={lead} onChange={(e) => setLead(e.target.value)} required />
      </Field>
      <p className="text-sm text-muted sm:col-span-2">Quanto dura, em dias, um produto de cada categoria (vale quando o produto não tem duração própria):</p>
      {DURATION_CATEGORIES.map((c) => (
        <Field key={c} label={c}>
          <Input type="number" min={1} max={730} value={days[c] ?? ''} onChange={(e) => setDays((d) => ({ ...d, [c]: e.target.value }))} placeholder="sem padrão" />
        </Field>
      ))}
    </FormModal>
  );
}

export { BrandsCard };
