import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { isManager } from '@familia/shared';
import { Card, Loading, Notice, PageHeader, Segmented, Select, StatTile, errorMessage, formatMonth, useSession } from '@familia/ui';
import { type CardMonth, PAYMENT_METHOD_LABELS, THIRD_PARTY_CATEGORY, formatBRL } from '../../shared';
import { financeApi } from '../api';
import { CardBillsTable } from '../bills';
import { SERIES, StackedMonthsChart } from '../charts';
import { BarList, ScopeBar, TxTable, useScope } from '../components';

const currentMonth = () => new Date().toISOString().slice(0, 7);

/**
 * Em que mês contam os cartões. Mês da fatura = igual ao app do banco (parcelas futuras no mês em que serão pagas).
 * Vale para a família toda, então só dono(a) ou administrador(a) troca; os demais veem qual está em uso.
 */
function CardMonthSetting({ mode }: { mode: CardMonth }) {
  const { household } = useSession();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (cardMonth: CardMonth) => financeApi.updateSettings({ cardMonth }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['finance'] }),
  });
  const shown = (save.isPending && save.variables) || mode;
  if (!isManager(household.role)) {
    return <span className="text-xs text-muted">Cartões contam no mês {shown === 'bill' ? 'da fatura' : 'da compra'}</span>;
  }
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted">Cartões contam no mês</span>
      <Segmented<CardMonth>
        label="Cartões contam no mês"
        value={shown}
        onChange={(v) => v !== shown && save.mutate(v)}
        options={[
          { value: 'bill', label: 'da fatura' },
          { value: 'purchase', label: 'da compra' },
        ]}
      />
      {save.isError && <span className="text-xs text-danger">{errorMessage(save.error)}</span>}
    </div>
  );
}

export function Overview() {
  const { query, params, set } = useScope();
  const all = useQuery({ queryKey: ['finance', 'summary', query.toString()], queryFn: () => financeApi.summary(query.toString()) });
  const settings = useQuery({ queryKey: ['finance', 'plan', 'settings'], queryFn: financeApi.settings });
  const cardMonth = settings.data?.cardMonth ?? 'bill';

  const months = all.data?.months ?? [];
  const today = currentMonth();
  const fallback = [...months].reverse().find((m) => m.month <= today)?.month ?? months.at(-1)?.month ?? today;
  const selected = params.get('mes') ?? fallback;

  const monthQuery = new URLSearchParams(query);
  monthQuery.set('month', selected);
  const month = useQuery({
    queryKey: ['finance', 'summary', monthQuery.toString()],
    queryFn: () => financeApi.summary(monthQuery.toString()),
    enabled: all.isSuccess,
  });
  const bills = useQuery({
    queryKey: ['finance', 'cards', monthQuery.toString()],
    queryFn: () => financeApi.cardBills(monthQuery.toString()),
    enabled: all.isSuccess,
  });
  const recentQuery = new URLSearchParams(query);
  recentQuery.set('limit', '8');
  // Parcelas futuras têm data à frente: "últimas" são só as que já aconteceram (data local do aparelho).
  recentQuery.set('until', new Date().toLocaleDateString('en-CA'));
  const recent = useQuery({ queryKey: ['finance', 'tx', recentQuery.toString()], queryFn: () => financeApi.transactions(recentQuery.toString()) });

  const m = months.find((x) => x.month === selected);
  const chartMonths = months.filter((x) => x.month <= selected).slice(-12);
  const review = month.data?.review ?? 0;
  const byBill = cardMonth === 'bill';
  const thirdCard = m?.thirdPartyCardCents ?? 0;
  const thirdAccount = m?.thirdPartyAccountCents ?? 0;
  const thirdTotal = thirdCard + thirdAccount;
  // Lista do que foi pago para outras pessoas no mês (só busca quando existe).
  const thirdQuery = new URLSearchParams(monthQuery);
  thirdQuery.set('category', THIRD_PARTY_CATEGORY);
  const third = useQuery({
    queryKey: ['finance', 'tx', thirdQuery.toString()],
    queryFn: () => financeApi.transactions(thirdQuery.toString()),
    enabled: thirdTotal > 0,
  });
  const besides = (cents: number) => (cents > 0 ? ` · fora ${formatBRL(cents)} de terceiros` : '');

  return (
    <>
      <PageHeader eyebrow="Financeiro" title="Visão geral" description="Gastos das suas contas e dos cartões que a família compartilhou." actions={<ScopeBar />} />
      {all.isError && <Notice tone="error">{errorMessage(all.error)}</Notice>}
      {all.isLoading ? (
        <Loading />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Select aria-label="Mês" value={selected} onChange={(e) => set('mes', e.target.value)}>
              {[...months].reverse().map((x) => (
                <option key={x.month} value={x.month}>
                  {formatMonth(x.month)}
                </option>
              ))}
              {!months.length && <option value={selected}>{formatMonth(selected)}</option>}
            </Select>
            {settings.data && <CardMonthSetting mode={cardMonth} />}
            {review > 0 && (
              <Link to="revisar" className="text-xs text-accent hover:underline">
                {review} {review === 1 ? 'lançamento' : 'lançamentos'} com categoria incerta →
              </Link>
            )}
          </div>
          <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatTile
              label="Total do mês"
              value={formatBRL(m?.expensesCents ?? 0)}
              sub={thirdTotal > 0 ? `Seus gastos${besides(thirdTotal)}` : 'Faturas de cartão + gastos na conta'}
            />
            <StatTile
              label={byBill ? 'Faturas de cartão' : 'Compras no cartão'}
              value={formatBRL(m?.cardCents ?? 0)}
              sub={(byBill ? `Vencem em ${formatMonth(selected)}` : `Feitas em ${formatMonth(selected)}`) + besides(thirdCard)}
            />
            <StatTile label="Gastos na conta" value={formatBRL(m?.accountCents ?? 0)} sub={`Pix, boletos, débito…${besides(thirdAccount)}`} />
            <StatTile label="Entradas" value={formatBRL(m?.incomeCents ?? 0)} sub={`Saldo do mês: ${formatBRL(m?.netCents ?? 0)}`} />
          </div>
          <Card
            title="Faturas dos cartões"
            className="mb-5"
            actions={<span className="text-xs text-muted">Pagamento de fatura e transferência entre as suas contas não entram nos totais</span>}
          >
            {bills.isError ? (
              <Notice tone="error">{errorMessage(bills.error)}</Notice>
            ) : bills.data ? (
              <>
                <CardBillsTable data={bills.data} selected={selected} linkable={byBill} />
                {params.get('pessoa') && (
                  <p className="mt-3 text-xs text-muted">As faturas mostram o cartão inteiro, não só os gastos da pessoa escolhida.</p>
                )}
              </>
            ) : (
              <Loading />
            )}
          </Card>
          <div className="mb-5 grid gap-5 xl:grid-cols-[1.4fr_1fr]">
            <Card title="Gastos por mês">
              <StackedMonthsChart
                rows={chartMonths}
                height={256}
                label="Gastos por mês, em reais: faturas de cartão e gastos na conta"
                series={[
                  { key: 'cardCents', label: byBill ? 'Faturas de cartão' : 'Compras no cartão', color: SERIES[0]! },
                  { key: 'accountCents', label: 'Gastos na conta', color: SERIES[1]! },
                ]}
              />
            </Card>
            <Card title={`Gastos na conta em ${formatMonth(selected)}`}>
              <BarList
                rows={(month.data?.byMethod ?? []).map((r) => ({ key: r.method, label: PAYMENT_METHOD_LABELS[r.method] ?? r.method, cents: r.totalCents }))}
                empty="Sem gastos na conta neste mês."
              />
              {(month.data?.movedBetweenAccountsCents ?? 0) > 0 && (
                <p className="mt-4 rounded-lg border border-line px-3 py-2 text-xs text-ink-2">
                  <span className="font-semibold text-ink tabular-nums">{formatBRL(month.data!.movedBetweenAccountsCents)}</span> passaram entre as suas
                  contas (Pix e transferências para você mesmo) e não contam como gasto nem como entrada.{' '}
                  <Link to={`transacoes?categoria=Transfer%C3%AAncias&mes=${selected}`} className="text-accent hover:underline">
                    Ver lançamentos →
                  </Link>
                </p>
              )}
              <p className="mt-4 text-xs text-muted">
                Saídas das contas correntes por forma de pagamento, sem faturas de cartão. O que você pagou para outras pessoas, marque
                com a categoria <span className="text-ink-2">{THIRD_PARTY_CATEGORY}</span> na tela de transações.
              </p>
            </Card>
          </div>
          {thirdTotal > 0 && (
            <Card
              title={`Pago para terceiros em ${formatMonth(selected)}`}
              className="mb-5"
              actions={<span className="text-sm font-semibold text-ink tabular-nums">{formatBRL(thirdTotal)}</span>}
            >
              <p className="mb-3 text-xs text-muted">
                Contas que você pagou e não são da família: ficam fora dos seus gastos
                {thirdCard > 0 ? `, mas as do cartão continuam na fatura (${formatBRL(thirdCard)})` : ''}.
              </p>
              {third.isError ? <Notice tone="error">{errorMessage(third.error)}</Notice> : third.data ? <TxTable rows={third.data} compact /> : <Loading />}
            </Card>
          )}
          <div className="mb-5 grid gap-5 xl:grid-cols-2">
            <Card title={`Categorias em ${formatMonth(selected)}`}>
              <BarList
                rows={(month.data?.categories ?? []).slice(0, 8).map((c) => ({ key: c.category, label: c.category, cents: c.totalCents }))}
                empty="Sem despesas neste mês."
              />
            </Card>
            <Card title={`Quem gastou em ${formatMonth(selected)}`}>
              <BarList
                rows={(month.data?.byPerson ?? []).map((p) => ({ key: p.userId, label: p.name, cents: p.expensesCents }))}
                empty="Sem despesas neste mês."
              />
              <p className="mt-4 text-xs text-muted">
                Em cartões compartilhados, o dono da conta pode indicar quem fez cada gasto na tela de transações.
              </p>
            </Card>
          </div>
          <Card
            title="Últimas transações"
            actions={
              <Link to="transacoes" className="text-sm text-accent hover:underline">
                Ver todas →
              </Link>
            }
          >
            <TxTable rows={recent.data ?? []} compact />
          </Card>
        </>
      )}
    </>
  );
}
