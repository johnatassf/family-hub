import { Link } from 'react-router';
import { Empty, Pill, cx, formatMonth, tableClass, tdClass, thClass } from '@familia/ui';
import { type BillStatus, type CardBill, type CardBillsResponse, formatBRL } from '../shared';

/** 2026-12-10 → 10/12; com `~` quando a data é estimada (fatura ainda não fechou). */
const dayMonth = (d: string | null, estimated: boolean) => (d ? `${estimated ? '~' : ''}${d.slice(8, 10)}/${d.slice(5, 7)}` : null);

/** Situação sempre com texto (nunca só cor). */
const STATUS: Record<BillStatus, { label: string; tone: 'neutral' | 'accent' | 'warn' | 'danger' }> = {
  paid: { label: 'Paga', tone: 'neutral' },
  unconfirmed: { label: 'Pagamento não identificado', tone: 'danger' },
  closed: { label: 'Fechada', tone: 'warn' },
  open: { label: 'Aberta', tone: 'accent' },
  future: { label: 'Prevista', tone: 'neutral' },
};

function when(b: CardBill) {
  const due = dayMonth(b.dueDate, b.estimatedDates);
  const closing = dayMonth(b.closingDate, b.estimatedDates);
  if (b.status === 'open') return [closing && `fecha ${closing}`, due && `vence ${due}`].filter(Boolean).join(' · ');
  if (b.status === 'paid' || b.status === 'unconfirmed') return due ? `venceu ${due}` : '';
  return due ? `vence ${due}` : '';
}

/**
 * Faturas por cartão e mês, como no app do banco: o que já fechou (e se foi paga), a fatura aberta
 * e as próximas (parcelas que já estão previstas). Clicar abre os lançamentos daquela fatura.
 */
export function CardBillsTable({ data, selected, linkable }: { data: CardBillsResponse; selected: string; linkable: boolean }) {
  if (!data.cards.length) return <Empty>Nenhum cartão de crédito nas contas que você vê.</Empty>;
  const totals = data.months.map((m) => data.cards.reduce((s, c) => s + (c.bills.find((b) => b.month === m)?.totalCents ?? 0), 0));
  const col = (m: string) => (m === selected ? 'bg-card-2/70' : undefined);
  const href = (accountId: string, month: string) => `transacoes?conta=${encodeURIComponent(accountId)}&mes=${month}`;
  return (
    <>
      {/* Celular: uma fatura embaixo da outra, para a aberta não ficar escondida numa rolagem lateral. */}
      <div className="grid gap-5 md:hidden">
        {data.cards.map((card) => (
          <div key={card.accountId}>
            <div className="mb-2 text-sm font-medium text-ink">
              {card.name}
              {!card.isMine && <span className="ml-1 text-xs font-normal text-muted">de {card.ownerName}</span>}
            </div>
            <ul className="divide-y divide-line rounded-xl border border-line">
              {card.bills.map((b) => {
                const s = STATUS[b.status];
                const row = (
                  <div className="flex items-start justify-between gap-3 px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="text-sm text-ink">Fatura de {formatMonth(b.month)}</div>
                      <div className="mt-0.5 text-[11px] text-muted">{when(b)}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-semibold text-ink tabular-nums">{formatBRL(b.totalCents)}</div>
                      <div className="mt-1">
                        <Pill tone={s.tone}>{s.label}</Pill>
                      </div>
                    </div>
                  </div>
                );
                return (
                  <li key={b.month} className={col(b.month)}>
                    {linkable ? (
                      <Link to={href(card.accountId, b.month)} className="block hover:bg-line/40">
                        {row}
                      </Link>
                    ) : (
                      row
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    <div className="-mx-5 hidden overflow-x-auto px-5 sm:-mx-6 sm:px-6 md:block">
      <table className={cx(tableClass, 'min-w-[640px]')}>
        <thead>
          <tr>
            <th className={thClass}>Cartão</th>
            {data.months.map((m) => (
              <th key={m} className={cx(thClass, 'text-right', col(m))} aria-current={m === selected ? 'true' : undefined}>
                Fatura de {formatMonth(m)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.cards.map((card) => (
            <tr key={card.accountId}>
              <td className={cx(tdClass, 'align-top')}>
                <div className="font-medium text-ink">{card.name}</div>
                {!card.isMine && <div className="text-xs text-muted">de {card.ownerName}</div>}
              </td>
              {card.bills.map((b) => {
                const s = STATUS[b.status];
                const body = (
                  <>
                    <div className="font-semibold text-ink tabular-nums">{formatBRL(b.totalCents)}</div>
                    <div className="mt-1 flex justify-end">
                      <Pill tone={s.tone}>{s.label}</Pill>
                    </div>
                    <div className="mt-1 text-[11px] text-muted">{when(b)}</div>
                  </>
                );
                return (
                  <td key={b.month} className={cx(tdClass, 'text-right align-top', col(b.month))}>
                    {linkable ? (
                      <Link
                        to={href(card.accountId, b.month)}
                        className="-m-1 block rounded-md p-1 hover:bg-line/40"
                        title={`Ver os lançamentos da fatura de ${formatMonth(b.month)}`}
                      >
                        {body}
                      </Link>
                    ) : (
                      body
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
          {data.cards.length > 1 && (
            <tr>
              <td className={cx(tdClass, 'font-medium text-ink-2')}>Total das faturas</td>
              {data.months.map((m, i) => (
                <td key={m} className={cx(tdClass, 'text-right font-semibold text-ink tabular-nums', col(m))}>
                  {formatBRL(totals[i]!)}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
    </>
  );
}
