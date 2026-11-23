import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { isManager } from '@familia/shared';
import { Button, cellInputClass, cx, errorMessage, formatDate, inputClass, useSession } from '@familia/ui';
import { formatBRL } from '../shared';
import { financeApi } from './api';

/**
 * Depois de trocar a categoria de um lançamento, sugere os parecidos (ex.: as outras parcelas da mesma
 * compra) para mudar junto e, para dono(a)/administrador(a), uma regra que já categoriza os próximos.
 * Fica fixo no canto da tela, então aparece mesmo com a lista rolada. Sem parecidos, não aparece.
 */
export function SimilarPanel({ txId, category, onClose }: { txId: string; category: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { household } = useSession();
  const manager = isManager(household.role);
  const similar = useQuery({ queryKey: ['finance', 'similar', txId, category], queryFn: () => financeApi.similar(txId), staleTime: 0 });
  const rows = similar.data?.transactions ?? [];
  const sameIds = new Set(similar.data?.sameIds ?? []);
  const groups = [
    { title: 'Mesma descrição', rows: rows.filter((r) => sameIds.has(r.id)) },
    { title: 'Mesmo estabelecimento, outra descrição', rows: rows.filter((r) => !sameIds.has(r.id)) },
  ].filter((g) => g.rows.length);

  // Já vem marcado só o de mesma descrição que ainda não foi revisto à mão nem está fora dos totais.
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const selected = picked ?? new Set(rows.filter((r) => sameIds.has(r.id) && !r.excluded && r.confidence !== 'Manual').map((r) => r.id));
  const [withRule, setWithRule] = useState(false);
  const [pattern, setPattern] = useState<string | null>(null);
  const rulePattern = (pattern ?? similar.data?.pattern ?? '').trim();

  const apply = useMutation({
    mutationFn: async () => {
      if (selected.size) await financeApi.categorize([...selected], category);
      if (withRule) await financeApi.addRule(rulePattern, category);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['finance'] });
      onClose();
    },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!rows.length) return null;
  const toggle = (id: string) =>
    setPicked(() => {
      const next = new Set(selected);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const all = selected.size === rows.length;

  return (
    <div
      role="dialog"
      aria-labelledby="similar-title"
      className="fixed inset-x-3 bottom-3 z-40 flex max-h-[75vh] flex-col rounded-2xl border border-line-strong bg-card shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-[32rem]"
    >
      <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 id="similar-title" className="text-sm font-semibold text-ink">
            {rows.length} {rows.length === 1 ? 'lançamento parecido' : 'lançamentos parecidos'}
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Mudar também para <span className="font-medium text-ink-2">{category}</span>?
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Fechar" className="rounded px-1 text-muted hover:text-ink">
          ✕
        </button>
      </div>

      <div className="overflow-y-auto px-4 py-2">
        <label className="flex items-center gap-2 py-1.5 text-xs font-medium text-ink-2">
          <input type="checkbox" checked={all} onChange={() => setPicked(all ? new Set() : new Set(rows.map((r) => r.id)))} />
          Selecionar todos
        </label>
        {groups.map((g) => (
          <section key={g.title} className="mt-1">
            {groups.length > 1 && (
              <h3 className="pt-2 pb-1 text-[11px] font-semibold tracking-wide text-muted uppercase">
                {g.title} ({g.rows.length})
              </h3>
            )}
            <ul>
              {g.rows.map((r) => (
                <li key={r.id}>
                  <label className={cx('flex items-center gap-2 border-t border-line/60 py-1.5 text-xs', r.excluded && 'opacity-60')}>
                    <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                    <span className="w-[4.5rem] shrink-0 text-muted tabular-nums">{formatDate(r.date)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-ink" title={r.description}>
                        {r.description}
                      </span>
                      <span className="block truncate text-muted">
                        hoje: {r.category}
                        {r.confidence === 'Manual' ? ' (escolhida à mão)' : ''}
                        {r.excluded ? ' · fora dos totais' : ''}
                      </span>
                    </span>
                    <span className={cx('shrink-0 font-medium tabular-nums', r.amountCents < 0 ? 'text-danger' : 'text-positive')}>{formatBRL(r.amountCents)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {manager && (
        <div className="border-t border-line px-4 py-3 text-xs">
          <label className="flex items-center gap-2 font-medium text-ink-2">
            <input type="checkbox" checked={withRule} onChange={(e) => setWithRule(e.target.checked)} />
            Criar regra para os próximos lançamentos
          </label>
          {withRule && (
            <div className="mt-2">
              <input
                aria-label="Texto da regra"
                className={cx(inputClass, 'py-1.5 font-mono text-xs')}
                value={pattern ?? similar.data?.pattern ?? ''}
                onChange={(e) => setPattern(e.target.value)}
                maxLength={60}
              />
              <p className="mt-1 text-muted">
                Lançamentos novos cuja descrição contém este texto já chegam como {category}. Dá para apagar a regra em Conexões.
              </p>
            </div>
          )}
        </div>
      )}

      {apply.isError && <p className="px-4 pb-2 text-xs text-danger">{errorMessage(apply.error)}</p>}
      <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
        <Button variant="ghost" size="sm" onClick={onClose}>
          Agora não
        </Button>
        <Button
          size="sm"
          onClick={() => apply.mutate()}
          loading={apply.isPending}
          disabled={!selected.size && !(withRule && rulePattern.length >= 2)}
        >
          {selected.size ? `Mudar ${selected.size}` : 'Só criar a regra'}
          {selected.size && withRule ? ' e criar a regra' : ''}
        </Button>
      </div>
    </div>
  );
}

/** Campo para criar uma categoria na própria linha da tabela. Devolve o nome que ficou valendo. */
export function NewCategoryInline({ onCreated, onCancel }: { onCreated: (name: string) => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const add = useMutation({
    mutationFn: () => financeApi.addCategory(name.trim()),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['finance', 'categories'] });
      onCreated(r.name);
    },
  });
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim().length >= 2) add.mutate();
      }}
    >
      <input
        autoFocus
        aria-label="Nome da nova categoria"
        className={cellInputClass}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        placeholder="Nova categoria"
        minLength={2}
        maxLength={40}
        required
      />
      <button type="submit" disabled={add.isPending} className="text-xs font-semibold text-accent hover:underline disabled:opacity-60">
        Criar
      </button>
      <button type="button" onClick={onCancel} aria-label="Cancelar nova categoria" className="text-xs text-muted hover:text-ink">
        ✕
      </button>
      {add.isError && <span className="text-xs text-danger">{errorMessage(add.error)}</span>}
    </form>
  );
}
