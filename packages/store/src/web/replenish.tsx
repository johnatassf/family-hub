// Reposição (#12, #18): quem deve precisar comprar de novo, com a mensagem pronta no WhatsApp.
import { Link } from 'react-router';
import { Pill, formatDate, whatsappLink } from '@familia/ui';
import { REPURCHASE_SOURCE_LABEL, type Replenishment, replenishMessage } from '../shared';
import { BrandDot } from './brands';

export const dueText = (d: number) => (d < 0 ? `acabou há ${-d} dia(s)` : d === 0 ? 'acaba hoje' : `acaba em ${d} dia(s)`);

export function ReplenishList({ items, showCustomer = true }: { items: Replenishment[]; showCustomer?: boolean }) {
  return (
    <ul className="grid gap-2">
      {items.map((r) => {
        const wa = whatsappLink(r.customerPhone, replenishMessage(r));
        return (
          <li key={`${r.customerId}-${r.productId}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-line p-3 text-sm">
            <BrandDot brand={r.brand} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-ink">
                {showCustomer ? (
                  <>
                    <Link to={`/loja/clientes/${r.customerId}`} className="hover:underline">
                      {r.customerName}
                    </Link>{' '}
                    · {r.productName}
                  </>
                ) : (
                  r.productName
                )}
              </span>
              <span className="text-xs text-muted">
                Última compra {formatDate(r.lastDate)} · a cada ~{r.intervalDays} dias ({REPURCHASE_SOURCE_LABEL[r.source]})
              </span>
            </span>
            <Pill tone={r.daysLeft < 0 ? 'danger' : r.daysLeft <= 7 ? 'warn' : 'neutral'}>{dueText(r.daysLeft)}</Pill>
            {wa && (
              <a href={wa} target="_blank" rel="noreferrer" className="text-xs font-semibold text-accent hover:underline">
                Chamar no WhatsApp →
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
