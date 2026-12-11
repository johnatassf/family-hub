// Conta da cliente (#43): encomendas por situação, o fiado e o total, num lugar só.
// Resumo da conta no WhatsApp (#44): o que chegou, o que está na marca, o que faltou e o total.
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Button, Notice, cx, errorMessage, formatDate, whatsappLink } from '@familia/ui';
import { type AccountGroup, type CustomerAccount, accountMessage, customerAccount, formatBRL } from '../shared';
import { todayBR } from './api';
import { useBiz } from './context';
import { Modal } from './modal';

type GroupKey = 'arrived' | 'ordered' | 'toOrder' | 'missing';

const GROUPS: { key: GroupKey; title: string; hint: string; tone: string }[] = [
  { key: 'arrived', title: 'Chegou, pronto para entregar', hint: 'cobra na entrega', tone: 'border-accent/40 bg-accent-soft/40' },
  { key: 'ordered', title: 'Pedido à marca, aguardando', hint: 'cobra na entrega', tone: 'border-info/30 bg-info/5' },
  { key: 'toOrder', title: 'A pedir', hint: 'ainda não foi pedido à marca', tone: 'border-warn/40 bg-warn/5' },
  { key: 'missing', title: 'Em falta', hint: 'a marca não enviou; avise a cliente', tone: 'border-danger/30 bg-danger/5' },
];

/** `uncharged`: em falta não é cobrado, então o grupo não mostra total. */
function Group({ title, hint, tone, group, uncharged }: { title: string; hint: string; tone: string; group: AccountGroup; uncharged?: boolean }) {
  if (!group.items.length) return null;
  const units = group.items.reduce((a, i) => a + i.qty, 0);
  return (
    <section className={cx('rounded-xl border px-3 py-2.5', tone)}>
      <h3 className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold text-ink">
          {title} <span className="font-normal text-muted">· {units} {units === 1 ? 'item' : 'itens'}</span>
        </span>
        {group.cents > 0 && !uncharged && <span className="font-semibold text-ink tabular-nums">{formatBRL(group.cents)}</span>}
      </h3>
      <ul className="mt-1.5 grid gap-1">
        {group.items.map((i) => (
          <li key={i.id} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-ink-2">
              {i.qty}× {i.description}
              {(i.brand || i.cycle) && <span className="text-xs text-muted"> · {[i.brand, i.cycle ? `ciclo ${i.cycle}` : null].filter(Boolean).join(' · ')}</span>}
            </span>
            <span className="shrink-0 text-xs text-muted tabular-nums">{i.unitPriceCents !== null ? formatBRL(i.qty * i.unitPriceCents) : 'sem preço'}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted">
        {hint}
        {group.noPrice > 0 && ` · ${group.noPrice} sem preço (não entra no total)`}
      </p>
    </section>
  );
}

function Figure({ label, cents, note, tone }: { label: string; cents: number; note?: string | null; tone?: 'danger' | 'strong' }) {
  return (
    <div className={cx('rounded-xl px-3 py-2', tone === 'strong' ? 'bg-accent-soft' : 'bg-card-2')}>
      <span className="block text-xs text-muted">{label}</span>
      <strong className={cx('block text-lg tabular-nums', tone === 'danger' && cents > 0 ? 'text-danger' : tone === 'strong' ? 'text-accent' : 'text-ink')}>{formatBRL(cents)}</strong>
      {note && <span className="block text-xs text-muted">{note}</span>}
    </div>
  );
}

/** O "extrato" da cliente no topo da ficha: quanto deve, quanto vai cobrar na entrega, o total e cada encomenda. */
export function AccountPanel({
  account,
  canWrite,
  onDeliver,
  onReceive,
  onSummary,
}: {
  account: CustomerAccount;
  canWrite: boolean;
  onDeliver: () => void;
  onReceive: () => void;
  onSummary: () => void;
}) {
  const a = account;
  const pendingItems = a.arrived.items.length + a.ordered.items.length + a.toOrder.items.length;
  const nothing = a.totalCents === 0 && !a.missing.items.length;
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-3 gap-2">
        <Figure
          label="Deve agora"
          cents={a.owedCents}
          tone="danger"
          note={a.overdueCents > 0 ? `vencido ${formatBRL(a.overdueCents)}` : a.openSales.length ? `${a.openSales.length} compra(s) no fiado` : 'compras entregues'}
        />
        <Figure label="Cobrar na entrega" cents={a.onDeliveryCents} note={pendingItems ? `${pendingItems} encomenda(s)` : 'sem encomendas'} />
        <Figure label="Total da conta" cents={a.totalCents} tone="strong" note="deve + encomendas" />
      </div>
      {a.nextDue && (
        <p className={cx('rounded-xl px-3 py-2 text-sm', a.overdueCents > 0 ? 'bg-danger/10 text-ink-2' : 'bg-card-2 text-ink-2')}>
          Próximo pagamento: <b className="tabular-nums">{formatBRL(a.nextDue.amountCents)}</b> em {formatDate(a.nextDue.dueDate)}
          {a.overdueCents > 0 && <> · <b className="text-danger-ink">vencido {formatBRL(a.overdueCents)}</b></>}
        </p>
      )}
      {canWrite && !nothing && (
        <div className="flex flex-wrap gap-2">
          {a.arrived.items.length > 0 && (
            <Button size="sm" onClick={onDeliver}>
              Entregar o que chegou ({a.arrived.items.length})
            </Button>
          )}
          {a.owedCents > 0 && (
            <Button size="sm" variant="outline" onClick={onReceive}>
              Receber
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onSummary}>
            Mandar resumo no WhatsApp
          </Button>
        </div>
      )}
      {nothing ? (
        <p className="rounded-xl bg-card-2 px-3 py-2 text-sm text-ink-2">Nada em aberto: sem encomendas e sem fiado.</p>
      ) : (
        GROUPS.map((g) => <Group key={g.key} title={g.title} hint={g.hint} tone={g.tone} group={a[g.key]} uncharged={g.key === 'missing'} />)
      )}
    </div>
  );
}

/**
 * Prévia do resumo da conta para o WhatsApp, com o texto editável. Busca as encomendas e as vendas da cliente
 * na hora, para sair com tudo atualizado (inclusive logo depois de uma entrega).
 */
export function AccountSummaryModal({
  customer,
  delivered,
  title = 'Resumo da conta',
  intro,
  onClose,
}: {
  customer: { id: string; name: string; phone: string | null };
  delivered?: { items: { qty: number; description: string; totalCents: number }[]; totalCents: number; payment: string };
  title?: string;
  intro?: ReactNode;
  onClose: () => void;
}) {
  const { api, key, business, canWrite } = useBiz();
  const today = todayBR();
  const data = useQuery({
    queryKey: [...key, 'account', customer.id],
    queryFn: async () => {
      const [orders, sales] = await Promise.all([api.orders({ customerId: customer.id }), api.sales({ customerId: customer.id })]);
      return customerAccount(orders, sales, today);
    },
    staleTime: 0,
  });
  const link = useQuery({ queryKey: [...key, 'whatsapp'], queryFn: api.whatsapp, enabled: canWrite });
  const [text, setText] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const built = data.data ? accountMessage({ name: customer.name, businessName: business.name, account: data.data, today, delivered }) : '';
  const body = text ?? built;
  const wa = body ? whatsappLink(customer.phone, body) : null;
  const viaBridge = canWrite && link.data?.configured && Boolean(customer.phone);

  const sendBridge = async () => {
    setSending(true);
    setSendError(null);
    try {
      await api.sendMessage(customer.id, body.trim());
      setSent(link.data?.online ? 'Enviada pelo WhatsApp da loja.' : 'Na fila: sai quando o conector da loja estiver ligado.');
    } catch (e) {
      setSendError(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          <Button variant="outline" disabled={!body} onClick={() => navigator.clipboard?.writeText(body)}>
            Copiar
          </Button>
          {viaBridge && (
            <Button variant="outline" disabled={!body || Boolean(sent)} loading={sending} onClick={sendBridge}>
              Enviar pelo conector
            </Button>
          )}
          {wa ? (
            <a href={wa} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center rounded-lg bg-positive px-4 text-sm font-semibold text-page">
              Abrir no WhatsApp
            </a>
          ) : null}
        </>
      }
    >
      <div className="grid gap-3">
        {intro}
        {data.isError && <Notice tone="error">{errorMessage(data.error)}</Notice>}
        {data.isLoading ? (
          <p className="text-sm text-muted">Montando o resumo…</p>
        ) : (
          <>
            <textarea
              className="min-h-80 w-full rounded-lg border border-line-strong bg-card p-3 font-mono text-[13px] leading-relaxed text-ink focus:border-accent focus:outline-none"
              value={body}
              onChange={(e) => setText(e.target.value)}
              aria-label="Texto do resumo"
            />
            <p className="text-xs text-muted">
              Dá para mudar o texto antes de mandar.
              {text !== null && (
                <>
                  {' '}
                  <button type="button" className="font-semibold text-accent hover:underline" onClick={() => setText(null)}>
                    Voltar ao texto do app
                  </button>
                </>
              )}
            </p>
          </>
        )}
        {!customer.phone && <Notice tone="warn">Esta cliente está sem WhatsApp no cadastro: copie o texto e mande à mão.</Notice>}
        {sent && <Notice tone="success">{sent}</Notice>}
        {sendError && <Notice tone="error">{sendError}</Notice>}
      </div>
    </Modal>
  );
}
