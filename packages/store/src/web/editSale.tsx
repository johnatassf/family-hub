// Corrigir uma venda lançada errado (produto, quantidade, preço, desconto, forma de pagamento, cliente, data),
// sem cancelar e lançar de novo. A observação é opcional. Abre pelas Vendas e pela ficha da cliente.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Field, Input, Notice, Pill, Select, centsToInput, cx, errorMessage, formatDate, parseBRL } from '@familia/ui';
import { PAYMENT_LABEL, PAYMENT_METHODS, type PaymentMethod, type Product, type Sale, formatBRL } from '../shared';
import { addDays } from './api';
import { BrandDot } from './brands';
import { useBiz } from './context';
import { CustomerPicker } from './customerPicker';
import { InstallmentsField, initialDates, installmentsError, installmentsInput } from './installments';
import { Modal } from './modal';

const fold = (s: string | null | undefined) =>
  (s ?? '')
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

interface Line {
  key: string;
  /** Item que já estava na venda (mantém o custo do dia da venda). */
  id?: string;
  productId: string | null;
  description: string;
  qty: number;
  price: string;
}

const fromProduct = (p: Product): Line => ({ key: crypto.randomUUID(), productId: p.id, description: p.name, qty: 1, price: p.priceCents !== null ? centsToInput(p.priceCents) : '' });

/** Quando a venda foi editada, para mostrar no recibo e no histórico. */
export const editedLabel = (s: Sale) => (s.editedAt ? `editada em ${formatDate(s.editedAt.slice(0, 10))}` : null);

export function EditSaleModal({ sale, onClose }: { sale: Sale; onClose: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const customers = useQuery({ queryKey: [...key, 'customers'], queryFn: api.customers });
  const products = useQuery({ queryKey: [...key, 'products'], queryFn: api.products });
  const [lines, setLines] = useState<Line[]>(() =>
    sale.items.map((i) => ({ key: i.id, id: i.id, productId: i.productId, description: i.description, qty: i.qty, price: centsToInput(i.unitPriceCents) })),
  );
  const [date, setDate] = useState(sale.date);
  const [customerId, setCustomerId] = useState(sale.customerId ?? '');
  const [method, setMethod] = useState<PaymentMethod>(sale.paymentMethod);
  const [dueDates, setDueDates] = useState(() => initialDates(sale.installments, sale.dueDate, addDays(sale.date, 30)));
  const [discount, setDiscount] = useState(sale.discountCents ? centsToInput(sale.discountCents) : '');
  const [notes, setNotes] = useState(sale.notes ?? '');
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);

  const catalog = (products.data ?? []).filter((p) => p.active && p.kind !== 'supply');
  const stockOf = new Map((products.data ?? []).map((p) => [p.id, p.stockQty]));
  const found =
    search.trim().length >= 2
      ? catalog
          .filter((p) => fold(`${p.name} ${p.sku ?? ''} ${p.brand ?? ''} ${(p.aliases ?? []).join(' ')}`).includes(fold(search)))
          .sort((a, b) => Number((b.stockQty ?? 0) > 0) - Number((a.stockQty ?? 0) > 0))
          .slice(0, 6)
      : [];
  const update = (k: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));

  const subtotal = lines.reduce((a, l) => a + l.qty * (parseBRL(l.price) ?? 0), 0);
  const discountCents = parseBRL(discount) ?? 0;
  const total = subtotal - discountCents;
  const wasFiado = sale.paymentMethod === 'fiado';
  const received = wasFiado ? sale.paidCents : 0;

  const save = useMutation({
    mutationFn: () =>
      api.updateSale(sale.id, {
        date,
        customerId: customerId || null,
        items: lines.map((l) => ({
          ...(l.id ? { id: l.id } : {}),
          productId: l.productId,
          description: l.productId ? null : l.description.trim(),
          qty: l.qty,
          unitPriceCents: parseBRL(l.price)!,
        })),
        discountCents,
        paymentMethod: method,
        dueDate: method === 'fiado' ? dueDates[0]! : null,
        installments: method === 'fiado' ? installmentsInput(dueDates, total) : null,
        notes: notes.trim() || null,
      }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: key }), onClose()),
  });

  const submit = () => {
    if (!lines.length) return setError('A venda precisa de pelo menos um item. Para desfazer a venda toda, use Cancelar venda.');
    if (lines.some((l) => !l.description.trim())) return setError('Todo item precisa de um nome.');
    if (lines.some((l) => parseBRL(l.price) === null)) return setError('Informe o preço de todos os itens.');
    if (discountCents > subtotal) return setError('O desconto é maior que o total.');
    if (method === 'fiado' && !customerId) return setError('Fiado precisa de cliente.');
    if (method === 'fiado' && installmentsError(dueDates)) return setError(installmentsError(dueDates));
    if (received > total) return setError(`Ela já pagou ${formatBRL(received)} desta compra; o total não pode ficar menor que isso.`);
    setError(null);
    save.mutate();
  };

  // O que vai acontecer com o pagamento, em palavras.
  const paymentNote =
    method === 'fiado'
      ? received > 0
        ? `Os ${formatBRL(received)} que ela já pagou continuam lançados; fica faltando ${formatBRL(Math.max(0, total - received))}.`
        : wasFiado
          ? null
          : `Vira fiado: o pagamento de ${formatBRL(sale.paidCents)} sai e a compra fica em aberto.`
      : received > 0
        ? `Os ${formatBRL(received)} já pagos ficam; o que faltava (${formatBRL(Math.max(0, total - received))}) entra como pago em ${PAYMENT_LABEL[method]}.`
        : `O pagamento fica ${formatBRL(total)} em ${PAYMENT_LABEL[method]}.`;

  return (
    <Modal
      title={`Editar venda de ${formatDate(sale.date)}`}
      wide
      tall
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto self-center text-sm text-muted">
            Total <b className="text-ink tabular-nums">{formatBRL(Math.max(0, total))}</b>
            {total !== sale.totalCents && <span className="tabular-nums"> (antes {formatBRL(sale.totalCents)})</span>}
          </span>
          <Button variant="outline" onClick={onClose}>
            Voltar
          </Button>
          <Button onClick={submit} loading={save.isPending}>
            Salvar alterações
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
          <Field label="Cliente">
            <CustomerPicker customers={customers.data} value={customerId} onChange={setCustomerId} emptyLabel="Sem cliente (balcão)" />
          </Field>
          <Field label="Data">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value || sale.date)} />
          </Field>
        </div>

        <div className="grid gap-2">
          <span className="text-sm font-medium text-ink-2">Itens</span>
          <ul className="grid gap-2">
            {lines.map((l) => {
              const stock = l.productId ? stockOf.get(l.productId) : null;
              return (
                <li key={l.key} className="grid grid-cols-[1fr_4.5rem_6.5rem_auto] items-end gap-2 rounded-xl border border-line p-3">
                  <Field label="Item">
                    {l.productId ? (
                      <span className="flex min-h-10 items-center gap-2 text-sm text-ink">
                        <span className="min-w-0 truncate">{l.description}</span>
                        {stock !== null && stock !== undefined && <span className="shrink-0 text-xs text-muted">estoque {stock}</span>}
                      </span>
                    ) : (
                      <Input value={l.description} onChange={(e) => update(l.key, { description: e.target.value })} maxLength={200} />
                    )}
                  </Field>
                  <Field label="Qtd.">
                    <Input type="number" min={1} value={l.qty} onChange={(e) => update(l.key, { qty: Math.max(1, Number(e.target.value) || 1) })} />
                  </Field>
                  <Field label="Preço un.">
                    <Input inputMode="decimal" value={l.price} onChange={(e) => update(l.key, { price: e.target.value })} />
                  </Field>
                  <button
                    type="button"
                    onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                    className="min-h-10 rounded-lg px-2 text-sm text-muted hover:bg-card-2 hover:text-danger"
                    aria-label={`Tirar ${l.description}`}
                  >
                    Tirar
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Input type="search" className="min-w-0 flex-1" placeholder="Trocar ou acrescentar produto: nome ou código" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar produto" />
            <Button variant="outline" onClick={() => (setLines((ls) => [...ls, { key: crypto.randomUUID(), productId: null, description: search.trim(), qty: 1, price: '' }]), setSearch(''))}>
              + Item livre
            </Button>
          </div>
          {found.length > 0 && (
            <ul className="grid gap-1 rounded-xl border border-line p-1">
              {found.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => (setLines((ls) => [...ls, fromProduct(p)]), setSearch(''))}
                    className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-card-2"
                  >
                    <BrandDot brand={p.brand} />
                    <span className="flex-1 truncate">{p.name}</span>
                    {(p.stockQty ?? 0) > 0 && <Pill>tem {p.stockQty} no estoque</Pill>}
                    {p.sku && <span className="text-xs text-muted">{p.sku}</span>}
                    <span className="font-semibold tabular-nums">{p.priceCents !== null ? formatBRL(p.priceCents) : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted">O estoque é acertado pela diferença: o que sair da venda volta, o que entrar baixa.</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <Field label="Desconto">
            <Input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0,00" />
          </Field>
          <div>
            <span className="mb-1.5 block text-sm font-medium text-ink-2">Pagamento</span>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Forma de pagamento">
              {PAYMENT_METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={method === m}
                  onClick={() => setMethod(m)}
                  className={cx('rounded-md border px-2.5 py-1.5 text-xs font-medium', method === m ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong text-ink-2 hover:text-ink')}
                >
                  {PAYMENT_LABEL[m]}
                </button>
              ))}
            </div>
          </div>
        </div>
        {method === 'fiado' && (
          <InstallmentsField
            totalCents={total}
            dates={dueDates}
            onChange={setDueDates}
            paidCents={received}
            hint={!customerId ? 'Escolha a cliente: fiado precisa de cliente.' : undefined}
          />
        )}
        {paymentNote && <p className="rounded-xl bg-card-2 px-3 py-2 text-xs text-ink-2">{paymentNote}</p>}

        <Field label="Observação (opcional)">
          <textarea
            className="min-h-20 w-full rounded-lg border border-line-strong bg-card p-3 text-sm text-ink focus:border-accent focus:outline-none"
            placeholder="Ex.: era o batom vermelho, não o rosa; pagou no pix"
            value={notes}
            maxLength={500}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>

        {(error || save.isError) && <Notice tone="error">{error ?? errorMessage(save.error)}</Notice>}
      </div>
    </Modal>
  );
}
