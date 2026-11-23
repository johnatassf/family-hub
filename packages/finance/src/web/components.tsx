import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useSearchParams } from 'react-router';
import { isManager } from '@familia/shared';
import {
  Empty,
  Select,
  Segmented,
  type SortDir,
  type SortState,
  SortTh,
  cellInputClass,
  cx,
  errorMessage,
  formatDate,
  formatMonth,
  tableClass,
  tdClass,
  thClass,
  useSession,
} from '@familia/ui';
import { type FinTransaction, type Scope, type TxSortKey, formatBRL } from '../shared';
import { type TxPatch, financeApi } from './api';
import { NewCategoryInline, SimilarPanel } from './similar';

const NEW_CATEGORY = '__nova__';

/** Cor única das marcas dos gráficos (validada contra a superfície #141f2b: banda de luminosidade, croma e contraste). */
export const CHART_COLOR = '#36a877';

// ---------- Filtro de escopo (na URL, para sobreviver à navegação) ----------

export function useScope() {
  const [params, setParams] = useSearchParams();
  const scope = (params.get('escopo') as Scope | null) ?? 'all';
  const member = params.get('pessoa') ?? '';
  /**
   * Muda vários parâmetros numa navegação só. Duas chamadas seguidas de setParams no mesmo clique NÃO
   * se somam (cada uma parte do endereço antigo e a última vence), então quem muda mais de um usa esta.
   */
  const setMany = (values: Record<string, string>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(values)) {
          if (value && value !== 'all') next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  const set = (key: string, value: string) => setMany({ [key]: value });
  const query = new URLSearchParams();
  if (scope !== 'all') query.set('scope', scope);
  if (member) query.set('member', member);
  return { scope, member, query, setScope: (v: Scope) => set('escopo', v), setMember: (v: string) => set('pessoa', v), params, set, setMany };
}

export function useMembers() {
  return useQuery({ queryKey: ['finance', 'members'], queryFn: financeApi.members, staleTime: 60_000 });
}

export function ScopeBar() {
  const { scope, member, setScope, setMember } = useScope();
  const members = useMembers();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Segmented<Scope>
        label="Quais contas"
        value={scope}
        onChange={setScope}
        options={[
          { value: 'all', label: 'Tudo que vejo' },
          { value: 'mine', label: 'Minhas contas' },
          { value: 'family', label: 'Compartilhadas' },
        ]}
      />
      <Select aria-label="Gastos de quem" value={member} onChange={(e) => setMember(e.target.value)}>
        <option value="">Todas as pessoas</option>
        {members.data?.map((m) => (
          <option key={m.userId} value={m.userId}>
            Gastos de {m.name}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** Lista de barras horizontais (série única): rótulo, barra e valor na ponta. */
export function BarList({ rows, empty }: { rows: { key: string; label: string; cents: number }[]; empty: string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  const max = Math.max(1, ...rows.map((r) => r.cents));
  return (
    <ul className="grid gap-3.5">
      {rows.map((r) => (
        <li key={r.key} title={`${r.label}: ${formatBRL(r.cents)}`}>
          <div className="mb-1.5 flex justify-between gap-3 text-xs">
            <span className="truncate text-ink-2">{r.label}</span>
            <span className="font-medium text-ink tabular-nums">{formatBRL(r.cents)}</span>
          </div>
          <div className="h-2 rounded-r bg-line/60">
            <div className="h-full rounded-r" style={{ width: `${Math.max(1, (r.cents / max) * 100)}%`, background: CHART_COLOR }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

// ---------- Tabela de transações (edição só nas contas da própria pessoa) ----------

/**
 * Lista de transações. Com `sort`/`onSort`, os cabeçalhos ordenam (a ordem é aplicada por quem busca os
 * dados, porque a lista é paginada no servidor). Ao trocar a categoria, sugere os lançamentos parecidos.
 */
export function TxTable({
  rows,
  categories,
  compact,
  sort,
  onSort,
}: {
  rows: FinTransaction[];
  categories?: string[];
  compact?: boolean;
  sort?: SortState<TxSortKey>;
  onSort?: (next: SortState<TxSortKey>) => void;
}) {
  const qc = useQueryClient();
  const members = useMembers();
  const { household } = useSession();
  const canCreateCategory = isManager(household.role);
  const [creatingFor, setCreatingFor] = useState<string | null>(null);
  const [similarFor, setSimilarFor] = useState<{ id: string; category: string } | null>(null);
  const edit = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: TxPatch }) => financeApi.editTransaction(id, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['finance'] }),
  });
  const changeCategory = (id: string, category: string) =>
    edit.mutate({ id, patch: { category } }, { onSuccess: () => setSimilarFor({ id, category }) });

  const head = (k: TxSortKey, label: ReactNode, first: SortDir = 'asc', align?: 'right') =>
    sort && onSort ? (
      <SortTh k={k} sort={sort} onSort={onSort} first={first} align={align}>
        {label}
      </SortTh>
    ) : (
      <th className={cx(thClass, align === 'right' && 'text-right')}>{label}</th>
    );

  // O painel fica fora da tabela: na revisão, o lançamento editado some da lista e o painel continua.
  const panel = similarFor && (
    <SimilarPanel key={`${similarFor.id}:${similarFor.category}`} txId={similarFor.id} category={similarFor.category} onClose={() => setSimilarFor(null)} />
  );
  if (!rows.length) {
    return (
      <>
        {panel}
        <Empty>Nenhuma transação encontrada.</Empty>
      </>
    );
  }
  return (
    <div>
      {edit.isError && <p className="mb-3 text-sm text-danger">{errorMessage(edit.error)}</p>}
      {panel}
      <div className="-mx-2 overflow-x-auto px-2">
        <table className={tableClass}>
          <thead>
            <tr>
              {head('date', 'Data', 'desc')}
              {head('description', 'Descrição')}
              {!compact && head('account', 'Conta')}
              {head('spender', 'Quem gastou')}
              {!compact && head('category', 'Categoria')}
              {!compact && head('month', 'Mês ref.', 'desc')}
              {!compact && <th className={thClass}>Parcela</th>}
              {head('amount', 'Valor', 'desc', 'right')}
              {!compact && <th className={thClass}>Ignorar</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const can = r.editable && !compact;
              const patch = (p: TxPatch) => edit.mutate({ id: r.id, patch: p });
              return (
                <tr key={r.id} className={cx('hover:bg-card-2/60', r.excluded && 'opacity-50')}>
                  <td className={cx(tdClass, 'text-ink-2 tabular-nums')}>{formatDate(r.date)}</td>
                  <td className={cx(tdClass, 'max-w-[260px] truncate text-ink')} title={r.description}>
                    {r.description}
                  </td>
                  {!compact && (
                    <td className={cx(tdClass, 'max-w-[200px] truncate text-ink-2')} title={r.accountLabel}>
                      {r.accountLabel}
                      {r.cardLast4 && <span className="ml-1 text-muted">•{r.cardLast4}</span>}
                    </td>
                  )}
                  <td className={tdClass}>
                    {can ? (
                      <select
                        aria-label="Quem gastou"
                        className={cellInputClass}
                        value={r.assignedUserId ?? ''}
                        onChange={(e) => patch({ assignedUserId: e.target.value || null })}
                      >
                        <option value="">{r.ownerName} (dono)</option>
                        {members.data
                          ?.filter((m) => m.userId !== r.ownerUserId)
                          .map((m) => (
                            <option key={m.userId} value={m.userId}>
                              {m.name}
                            </option>
                          ))}
                      </select>
                    ) : (
                      <span className="text-ink-2">{r.spenderName}</span>
                    )}
                  </td>
                  {!compact && (
                    <td className={tdClass}>
                      <div className="flex items-center gap-1.5">
                        {can && categories && creatingFor === r.id ? (
                          <NewCategoryInline
                            onCancel={() => setCreatingFor(null)}
                            onCreated={(name) => {
                              setCreatingFor(null);
                              if (name !== r.category) changeCategory(r.id, name);
                            }}
                          />
                        ) : can && categories ? (
                          <select
                            aria-label="Categoria"
                            className={cellInputClass}
                            value={r.category}
                            onChange={(e) => (e.target.value === NEW_CATEGORY ? setCreatingFor(r.id) : changeCategory(r.id, e.target.value))}
                          >
                            {[...new Set([...categories, r.category])].map((c) => (
                              <option key={c}>{c}</option>
                            ))}
                            {canCreateCategory && <option value={NEW_CATEGORY}>+ Nova categoria…</option>}
                          </select>
                        ) : (
                          <span className="text-ink-2">{r.category}</span>
                        )}
                        {r.confidence === 'Baixa' && (
                          <span className="text-warn" title="Classificação automática incerta: confira a categoria" aria-label="Revisar categoria">
                            ●
                          </span>
                        )}
                      </div>
                    </td>
                  )}
                  {!compact && (
                    <td className={tdClass}>
                      {can ? (
                        <input
                          type="month"
                          aria-label="Mês de referência"
                          className={cellInputClass}
                          defaultValue={r.referenceMonth}
                          onBlur={(e) => e.target.value && e.target.value !== r.referenceMonth && patch({ referenceMonth: e.target.value })}
                        />
                      ) : (
                        <span className="text-ink-2">{formatMonth(r.referenceMonth)}</span>
                      )}
                    </td>
                  )}
                  {!compact && <td className={cx(tdClass, 'text-muted')}>{r.installment || '—'}</td>}
                  <td className={cx(tdClass, 'text-right font-medium tabular-nums', r.amountCents < 0 ? 'text-danger' : 'text-positive')}>
                    {formatBRL(r.amountCents)}
                  </td>
                  {!compact && (
                    <td className={tdClass}>
                      {can ? (
                        <input type="checkbox" aria-label="Ignorar nos totais" checked={r.excluded} onChange={(e) => patch({ excluded: e.target.checked })} />
                      ) : (
                        <span className="text-muted" title="Só quem conectou a conta edita">
                          {r.excluded ? 'Sim' : '—'}
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
