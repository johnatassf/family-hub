import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button, Card, Input, Loading, Notice, PageHeader, Select, type SortState, cx, errorMessage } from '@familia/ui';
import { TX_SORT_KEYS, type TxSortKey, formatBRL } from '../../shared';
import { financeApi } from '../api';
import { ScopeBar, TxTable, useScope } from '../components';

const PAGE = 500;
const DEFAULT_SORT: SortState<TxSortKey> = { key: 'date', dir: 'desc' };
const FILTER_KEYS = ['mes', 'categoria', 'conta', 'busca'];

export function Transactions({ review = false }: { review?: boolean }) {
  const { query, params, set, setMany } = useScope();
  const [limit, setLimit] = useState(PAGE);
  const month = params.get('mes') ?? '';
  const category = params.get('categoria') ?? '';
  const accountId = params.get('conta') ?? '';
  const search = params.get('busca') ?? '';
  const sortKey = params.get('ordem');
  const sort: SortState<TxSortKey> =
    sortKey && (TX_SORT_KEYS as readonly string[]).includes(sortKey)
      ? { key: sortKey as TxSortKey, dir: params.get('dir') === 'asc' ? 'asc' : 'desc' }
      : DEFAULT_SORT;

  // A busca vai para o endereço depois de uma pausa na digitação (não busca a cada letra). `set` muda a
  // cada render e fica fora das dependências de propósito.
  const [text, setText] = useState(search);
  useEffect(() => setText((t) => (t.trim() === search ? t : search)), [search]); // "Limpar filtros", voltar no navegador
  useEffect(() => {
    if (text.trim() === search) return;
    const t = setTimeout(() => set('busca', text.trim()), 350);
    return () => clearTimeout(t);
  }, [text, search]);

  const setSort = (s: SortState<TxSortKey>) => {
    const isDefault = s.key === DEFAULT_SORT.key && s.dir === DEFAULT_SORT.dir;
    setMany({ ordem: isDefault ? '' : s.key, dir: isDefault ? '' : s.dir });
  };

  const q = new URLSearchParams(query);
  if (review) {
    q.set('review', '1');
    q.set('scope', 'mine'); // revisão é só do que a pessoa pode editar
  }
  if (month) q.set('month', month);
  if (category) q.set('category', category);
  if (accountId) q.set('accountId', accountId);
  if (search) q.set('search', search);
  if (sort !== DEFAULT_SORT) {
    q.set('sort', sort.key);
    q.set('dir', sort.dir);
  }
  q.set('limit', String(limit));

  // Mantém a lista na tela enquanto a nova ordem/busca carrega (não pisca nem perde a edição em andamento).
  const tx = useQuery({ queryKey: ['finance', 'tx', q.toString()], queryFn: () => financeApi.transactions(q.toString()), placeholderData: keepPreviousData });
  const cats = useQuery({ queryKey: ['finance', 'categories'], queryFn: financeApi.categories });
  const accounts = useQuery({ queryKey: ['finance', 'accounts'], queryFn: financeApi.accounts });
  const csv = useMutation({
    mutationFn: () => {
      const exportQuery = new URLSearchParams(q);
      exportQuery.delete('limit');
      return financeApi.downloadCsv(exportQuery.toString());
    },
  });

  const rows = tx.data ?? [];
  const filtered = Boolean(month || category || accountId || search);
  const totalCents = rows.filter((r) => !r.excluded).reduce((a, r) => a + r.amountCents, 0);

  return (
    <>
      <PageHeader
        eyebrow="Financeiro"
        title={review ? 'Revisar lançamentos' : 'Transações'}
        description={
          review
            ? 'Lançamentos das suas contas com categoria incerta. Ajuste a categoria e o mês de referência; a mudança fica salva.'
            : 'Você edita as transações das contas que conectou. Nas contas compartilhadas por outras pessoas, só visualiza.'
        }
        actions={
          <>
            {!review && <ScopeBar />}
            <Button variant="outline" onClick={() => csv.mutate()} loading={csv.isPending}>
              Exportar CSV
            </Button>
          </>
        }
      />
      {(tx.isError || csv.isError) && <Notice tone="error">{errorMessage(tx.error ?? csv.error)}</Notice>}
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Input
            type="search"
            className="w-full sm:w-64"
            placeholder="Buscar na descrição…"
            aria-label="Buscar na descrição"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={80}
          />
          <Input type="month" aria-label="Mês de referência" className="w-auto" value={month} onChange={(e) => set('mes', e.target.value)} />
          <Select aria-label="Categoria" value={category} onChange={(e) => set('categoria', e.target.value)}>
            <option value="">Todas as categorias</option>
            {cats.data?.categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
          <Select aria-label="Conta" value={accountId} onChange={(e) => set('conta', e.target.value)}>
            <option value="">Todas as contas</option>
            {accounts.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nickname || a.name} {a.isMine ? '' : `(${a.ownerName})`}
              </option>
            ))}
          </Select>
          {filtered && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setText('');
                setMany(Object.fromEntries(FILTER_KEYS.map((k) => [k, ''])));
              }}
            >
              Limpar filtros
            </Button>
          )}
        </div>
        {tx.isLoading ? (
          <Loading />
        ) : (
          <>
            {filtered && rows.length > 0 && (
              <p className="mb-3 text-xs text-muted">
                {rows.length >= limit ? `Primeiros ${rows.length}` : rows.length} {rows.length === 1 ? 'lançamento' : 'lançamentos'} · soma{' '}
                <span className="font-medium text-ink-2 tabular-nums">{formatBRL(totalCents)}</span>
                {rows.some((r) => r.excluded) ? ' (sem os ignorados)' : ''}
              </p>
            )}
            <div className={cx('transition-opacity', tx.isPlaceholderData && 'opacity-60')}>
              <TxTable rows={rows} categories={cats.data?.categories} sort={sort} onSort={setSort} />
            </div>
          </>
        )}
        {tx.data && tx.data.length >= limit && (
          <div className="mt-4 text-center">
            <Button variant="outline" onClick={() => setLimit((l) => l + PAGE)}>
              Carregar mais
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}

export const Review = () => <Transactions review />;
