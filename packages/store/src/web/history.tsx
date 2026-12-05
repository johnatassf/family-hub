// Histórico da cliente, como um extrato: por mês, cada compra com os produtos e o total, os pagamentos do fiado
// no dia em que entraram e as encomendas que ainda vão chegar. No fim, o resumo financeiro.
import { Empty, Pill, cx, formatDate, tableClass, tdClass, thClass } from '@familia/ui';
import { editedLabel } from './editSale';
import { ORDER_STATUS_LABEL, type OrderItem, PAYMENT_LABEL, type Sale, formatBRL } from '../shared';

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]}/${ym.slice(0, 4)}`;
const short = (iso: string) => formatDate(iso).slice(0, 5);

type Event =
  | { kind: 'sale'; date: string; sale: Sale }
  | { kind: 'payment'; date: string; sale: Sale; amountCents: number; method: string; settles: boolean }
  | { kind: 'orders'; date: string; items: OrderItem[] };

/** Situação da compra: cancelada, paga na hora, quitada, ou em aberto (com quanto falta). */
export function saleStatus(s: Sale): { tone: 'neutral' | 'accent' | 'warn' | 'danger'; label: string } {
  if (s.status === 'canceled') return { tone: 'neutral', label: 'Cancelada' };
  if (s.balanceCents <= 0) return s.paymentMethod === 'fiado' ? { tone: 'accent', label: 'Compra quitada' } : { tone: 'accent', label: `Paga na hora · ${PAYMENT_LABEL[s.paymentMethod]}` };
  return { tone: 'warn', label: s.paidCents > 0 ? `Em aberto · falta ${formatBRL(s.balanceCents)}` : 'Em aberto' };
}

function SaleCard({ s, onEdit }: { s: Sale; onEdit?: (s: Sale) => void }) {
  const st = saleStatus(s);
  return (
    <article className={cx('rounded-2xl border border-line p-4', s.status === 'canceled' && 'opacity-55')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold text-ink">{short(s.date)} — Compra</h4>
        <span className="flex items-center gap-2">
          <Pill tone={st.tone}>{st.label}</Pill>
          {onEdit && s.status !== 'canceled' && (
            <button type="button" onClick={() => onEdit(s)} className="min-h-9 rounded-lg px-2 text-xs font-semibold text-accent hover:bg-card-2" aria-label={`Editar compra de ${short(s.date)}`}>
              Editar
            </button>
          )}
        </span>
      </div>
      <ul className="mt-2 grid gap-1 text-sm">
        {s.items.map((i) => (
          <li key={i.id} className="flex justify-between gap-3">
            <span className="min-w-0 text-ink-2">
              {i.qty > 1 && <span className="tabular-nums">{i.qty}× </span>}
              {i.description}
            </span>
            <span className="shrink-0 text-ink tabular-nums">{formatBRL(i.totalCents)}</span>
          </li>
        ))}
        {s.discountCents > 0 && (
          <li className="flex justify-between gap-3 text-muted">
            <span>Desconto</span>
            <span className="tabular-nums">−{formatBRL(s.discountCents)}</span>
          </li>
        )}
      </ul>
      <p className={cx('mt-2 flex justify-between border-t border-line pt-2 font-bold', s.status === 'canceled' && 'line-through')}>
        <span>Total</span>
        <span className="tabular-nums">{formatBRL(s.totalCents)}</span>
      </p>
      {s.paymentMethod === 'fiado' && s.status !== 'canceled' && (
        <p className="mt-1 text-xs text-muted">
          {s.installments.length > 1
            ? `Fiado em ${s.installments.length}x (${s.installments.map((i) => formatDate(i.dueDate).slice(0, 5)).join(', ')})`
            : `Fiado${s.dueDate ? `, combinado para ${formatDate(s.dueDate)}` : ''}`}{' '}
          · pago {formatBRL(s.paidCents)}
          {s.balanceCents > 0 ? ` · falta ${formatBRL(s.balanceCents)}` : ''}
        </p>
      )}
      {(s.notes || s.editedAt) && <p className="mt-1 text-xs text-muted">{[s.notes, editedLabel(s)].filter(Boolean).join(' · ')}</p>}
    </article>
  );
}

export function CustomerHistory({ sales, orders, onEdit }: { sales: Sale[]; orders: OrderItem[]; onEdit?: (s: Sale) => void }) {
  const events: Event[] = [];
  for (const s of sales) {
    events.push({ kind: 'sale', date: s.date, sale: s });
    // Pagamentos do fiado entram no dia em que foram feitos; o que quitou a compra avisa.
    if (s.paymentMethod === 'fiado' && s.status !== 'canceled') {
      let paid = 0;
      for (const p of [...s.payments].sort((a, b) => a.date.localeCompare(b.date))) {
        paid += p.amountCents;
        events.push({ kind: 'payment', date: p.date, sale: s, amountCents: p.amountCents, method: p.method, settles: paid >= s.totalCents });
      }
    }
  }
  // Encomendas que ainda não viraram compra (as entregues aparecem como compra).
  const pending = orders.filter((o) => o.status !== 'delivered' && o.status !== 'canceled');
  const byDay = new Map<string, OrderItem[]>();
  for (const o of pending) byDay.set(o.createdAt.slice(0, 10), [...(byDay.get(o.createdAt.slice(0, 10)) ?? []), o]);
  for (const [date, items] of byDay) events.push({ kind: 'orders', date, items });

  if (!events.length) return <Empty>Nenhuma compra registrada.</Empty>;
  // Mais recente primeiro; dentro do dia, a compra antes do pagamento.
  const rank = { sale: 0, orders: 1, payment: 2 } as const;
  events.sort((a, b) => b.date.localeCompare(a.date) || rank[a.kind] - rank[b.kind]);
  const months = new Map<string, Event[]>();
  for (const e of events) months.set(e.date.slice(0, 7), [...(months.get(e.date.slice(0, 7)) ?? []), e]);

  const valid = sales.filter((s) => s.status !== 'canceled');
  const bought = valid.reduce((a, s) => a + s.totalCents, 0);
  const paid = valid.reduce((a, s) => a + s.paidCents, 0);
  const open = valid.reduce((a, s) => a + s.balanceCents, 0);
  const ordered = pending.reduce((a, o) => a + o.qty * (o.unitPriceCents ?? 0), 0);

  return (
    <div className="grid gap-6">
      {[...months].map(([ym, list]) => (
        <section key={ym} className="grid gap-3">
          <h3 className="text-lg font-bold text-ink">{monthLabel(ym)}</h3>
          {list.map((e, k) =>
            e.kind === 'sale' ? (
              <SaleCard key={`s${e.sale.id}`} s={e.sale} onEdit={onEdit} />
            ) : e.kind === 'payment' ? (
              <div key={`p${e.sale.id}${k}`} className="rounded-2xl border border-line bg-card-2/60 px-4 py-3 text-sm">
                <p className="flex flex-wrap justify-between gap-2">
                  <span className="font-semibold text-ink">{short(e.date)} — Pagamento</span>
                  <span className="font-bold text-positive tabular-nums">− {formatBRL(e.amountCents)}</span>
                </p>
                <p className="text-xs text-muted">
                  {PAYMENT_LABEL[e.method as keyof typeof PAYMENT_LABEL] ?? e.method} · da compra de {short(e.sale.date)}
                  {e.settles ? ` · total pago da compra: ${formatBRL(e.sale.paidCents)} (quitada)` : ''}
                </p>
              </div>
            ) : (
              <article key={`o${e.date}`} className="rounded-2xl border border-dashed border-line-strong p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-semibold text-ink">{short(e.date)} — Novo pedido</h4>
                  <Pill tone="warn">Em aberto · paga na entrega</Pill>
                </div>
                <ul className="mt-2 grid gap-1 text-sm">
                  {e.items.map((o) => (
                    <li key={o.id} className="flex justify-between gap-3">
                      <span className="min-w-0 text-ink-2">
                        {o.qty > 1 && <span className="tabular-nums">{o.qty}× </span>}
                        {o.description}
                        <span className="text-xs text-muted"> · {ORDER_STATUS_LABEL[o.status]}</span>
                      </span>
                      <span className="shrink-0 text-ink tabular-nums">{o.unitPriceCents !== null ? formatBRL(o.qty * o.unitPriceCents) : 'a ver'}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ),
          )}
        </section>
      ))}

      <section className="grid gap-2">
        <h3 className="text-lg font-bold text-ink">Resumo financeiro</h3>
        <div className="-mx-1 overflow-x-auto px-1">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Descrição</th>
                <th className={cx(thClass, 'text-right')}>Valor</th>
                <th className={cx(thClass, 'text-right')}>Pago</th>
                <th className={cx(thClass, 'text-right')}>Falta</th>
              </tr>
            </thead>
            <tbody>
              {[...valid]
                .sort((a, b) => a.date.localeCompare(b.date))
                .map((s) => (
                  <tr key={s.id}>
                    <td className={tdClass}>Compra de {formatDate(s.date)}</td>
                    <td className={cx(tdClass, 'text-right tabular-nums')}>{formatBRL(s.totalCents)}</td>
                    <td className={cx(tdClass, 'text-right tabular-nums')}>{formatBRL(s.paidCents)}</td>
                    <td className={cx(tdClass, 'text-right tabular-nums', s.balanceCents > 0 && 'font-semibold text-danger')}>{s.balanceCents > 0 ? formatBRL(s.balanceCents) : '—'}</td>
                  </tr>
                ))}
              {ordered > 0 && (
                <tr>
                  <td className={tdClass}>Pedidos em aberto (paga na entrega)</td>
                  <td className={cx(tdClass, 'text-right tabular-nums')}>{formatBRL(ordered)}</td>
                  <td className={cx(tdClass, 'text-right')}>—</td>
                  <td className={cx(tdClass, 'text-right tabular-nums')}>{formatBRL(ordered)}</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="font-bold">
                <td className={tdClass}>Total</td>
                <td className={cx(tdClass, 'text-right tabular-nums')}>{formatBRL(bought + ordered)}</td>
                <td className={cx(tdClass, 'text-right tabular-nums')}>{formatBRL(paid)}</td>
                <td className={cx(tdClass, 'text-right tabular-nums', open + ordered > 0 && 'text-danger')}>{formatBRL(open + ordered)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="text-xs text-muted">
          Comprou {formatBRL(bought)} · pagou {formatBRL(paid)} · deve {formatBRL(open)}
          {ordered > 0 ? ` · pedidos a receber na entrega ${formatBRL(ordered)}` : ''}.
        </p>
      </section>
    </div>
  );
}
