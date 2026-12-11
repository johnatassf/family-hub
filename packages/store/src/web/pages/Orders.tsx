// Pedidos (encomendas): o que as clientes pediram, o que falta pedir à marca, o que está a caminho e o que chegou para entregar.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button, Card, ChevronDown, ChevronRight, Empty, FilterBar, Loading, Notice, PageHeader, Pill, Plus, SearchField, Select, cx, errorMessage, formatDate, matchesSearch, tableClass, tdClass, thClass } from '@familia/ui';
import { type BrandOrder, ORDER_STATUS_LABEL, type OrderItem, type OrderStatus, formatBRL } from '../../shared';
import { BrandDot } from '../brands';
import { useBiz } from '../context';
import { RowMenu, Tabs } from '../menu';
import { AccountSummaryModal } from '../account';
import { DeliverModal, EditOrderModal, NewOrderModal, type OrderToEdit, PlaceOrderModal, ReceiveModal, useByCustomer } from '../orders';

type Aba = 'clientes' | 'pedir' | 'marca' | 'entregar';
const ABAS: Aba[] = ['clientes', 'pedir', 'marca', 'entregar'];

const TONE: Record<OrderStatus, 'neutral' | 'accent' | 'warn' | 'danger'> = {
  pending: 'warn',
  ordered: 'accent',
  arrived: 'accent',
  delivered: 'neutral',
  unavailable: 'danger',
  canceled: 'neutral',
};

const BOX = 'min-w-0 rounded-2xl border border-line bg-card px-4 py-3';

const money = (i: OrderItem) => (i.unitPriceCents !== null ? formatBRL(i.qty * i.unitPriceCents) : 'a ver');

function ItemLine({ i, showCustomer = false, actions }: { i: OrderItem; showCustomer?: boolean; actions?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-2 text-sm">
      <BrandDot brand={i.brand} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">
          {i.qty}× {i.description}
        </span>
        <span className="text-xs text-muted">{[showCustomer ? (i.customerName ?? 'Loja') : null, i.code, i.cycle ? `ciclo ${i.cycle}` : null, i.notes].filter(Boolean).join(' · ')}</span>
      </span>
      <Pill tone={TONE[i.status]}>{ORDER_STATUS_LABEL[i.status]}</Pill>
      <span className="hidden w-20 text-right tabular-nums sm:block">{money(i)}</span>
      {actions}
    </li>
  );
}

export function Orders() {
  const { api, key, canWrite } = useBiz();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const aba: Aba = ABAS.includes(params.get('aba') as Aba) ? (params.get('aba') as Aba) : 'clientes';
  const setAba = (a: Aba) => setParams((p) => (a === 'clientes' ? p.delete('aba') : p.set('aba', a), p), { replace: true });
  const creating = params.get('novo') === '1' && canWrite;
  const setCreating = (on: boolean) =>
    setParams((p) => (on ? p.set('novo', '1') : p.delete('novo'), p), {
      replace: true,
    });
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [placing, setPlacing] = useState<{
    brand: string;
    items: OrderItem[];
  } | null>(null);
  const [receiving, setReceiving] = useState<BrandOrder | null>(null);
  // Editar pedido: guarda só de quem é; os itens vêm da lista atual (sem filtro), para nunca editar uma foto velha.
  const [editing, setEditing] = useState<Omit<OrderToEdit, 'items'> | null>(null);
  // Resumo da conta para avisar a cliente no WhatsApp (#44).
  const [summary, setSummary] = useState<{ id: string; name: string; phone: string | null } | null>(null);
  const [delivering, setDelivering] = useState<{
    customerId: string;
    name: string;
    phone: string | null;
    items: OrderItem[];
  } | null>(null);

  const items = useQuery({
    queryKey: [...key, 'orders'],
    queryFn: () => api.orders(),
  });
  const brandOrders = useQuery({
    queryKey: [...key, 'brand-orders'],
    queryFn: api.brandOrders,
  });
  // Filtros por marca e por ciclo (o ciclo vem sozinho do ciclo vigente da marca quando o pedido é criado).
  const [brand, setBrand] = useState('');
  const [cycle, setCycle] = useState('');
  const brandsIn = [...new Set((items.data ?? []).map((i) => i.brand).filter((b): b is string => Boolean(b)))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const cyclesIn = [...new Set((items.data ?? []).filter((i) => !brand || i.brand === brand).map((i) => i.cycle).filter((c): c is string => Boolean(c)))].sort((a, b) =>
    b.localeCompare(a, 'pt-BR', { numeric: true }),
  );
  const all = (items.data ?? []).filter(
    (i) => (!brand || i.brand === brand) && (!cycle || i.cycle === cycle) && matchesSearch(search, i.description, i.customerName, i.code, i.brand),
  );

  const patch = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'pending' | 'unavailable' | 'canceled' }) => api.updateOrderItem(id, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });
  const undo = useMutation({
    mutationFn: (id: string) => api.undoBrandOrder(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  const active = all.filter((i) => i.status !== 'delivered' && i.status !== 'canceled');
  const toOrder = all.filter((i) => i.status === 'pending' || i.status === 'unavailable');
  const toDeliver = all.filter((i) => i.status === 'arrived' && i.customerId);
  const byBrand = useMemo(() => {
    const map = new Map<string, OrderItem[]>();
    for (const i of toOrder) map.set(i.brand ?? 'Outra', [...(map.get(i.brand ?? 'Outra') ?? []), i]);
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [toOrder]);
  const customers = useByCustomer(active);
  const deliverGroups = useByCustomer(toDeliver);
  const placed = (brandOrders.data ?? []).filter((o) => o.status === 'placed');
  const received = (brandOrders.data ?? []).filter((o) => o.status === 'received').slice(0, 10);

  const openEdit = (customerId: string | null, name: string, extra: Pick<OrderToEdit, 'focusId' | 'add'> = {}) => setEditing({ customerId, customerName: name, ...extra });
  const editingItems = editing
    ? (items.data ?? []).filter((i) => i.customerId === editing.customerId && i.status !== 'delivered' && i.status !== 'canceled')
    : [];

  const itemActions = (i: OrderItem) =>
    canWrite && i.status !== 'delivered' && i.status !== 'canceled' ? (
      <RowMenu
        label={`Ações de ${i.description}`}
        actions={[
          {
            label: i.status === 'ordered' || i.status === 'arrived' ? 'Editar preço ou observação' : 'Editar item',
            onSelect: () => openEdit(i.customerId, i.customerName ?? 'Loja', { focusId: i.id }),
          },
          {
            label: i.customerId ? `Acrescentar ao pedido de ${(i.customerName ?? '').split(' ')[0]}` : 'Acrescentar à reposição',
            onSelect: () => openEdit(i.customerId, i.customerName ?? 'Loja', { add: true }),
          },
          {
            label: 'Marcar em falta',
            onSelect: () => patch.mutate({ id: i.id, status: 'unavailable' }),
            hidden: i.status !== 'pending',
          },
          {
            label: 'Voltar para a pedir',
            onSelect: () => patch.mutate({ id: i.id, status: 'pending' }),
            hidden: i.status !== 'unavailable',
          },
          {
            label: 'Cancelar item',
            danger: true,
            onSelect: () => confirm(`Cancelar “${i.description}”?`) && patch.mutate({ id: i.id, status: 'canceled' }),
            hidden: i.status !== 'pending' && i.status !== 'unavailable',
          },
        ]}
      />
    ) : null;

  const loading = items.isLoading || brandOrders.isLoading;
  const error = items.error ?? brandOrders.error ?? patch.error ?? undo.error;

  return (
    <>
      <PageHeader
        title="Pedidos"
        description={items.data ? `${active.length} item(ns) em andamento${toDeliver.length ? ` · ${toDeliver.length} para entregar` : ''}` : undefined}
        phoneActions={false}
        actions={
          canWrite && (
            <Button className="h-10" onClick={() => setCreating(true)}>
              <Plus aria-hidden className="size-4" strokeWidth={2.4} />
              Novo pedido
            </Button>
          )
        }
      />
      {error && <Notice tone="error">{errorMessage(error)}</Notice>}

      <div className="mb-4">
        <Tabs<Aba>
          label="Etapas do pedido"
          value={aba}
          onChange={setAba}
          options={[
            { value: 'clientes', label: 'Por cliente', count: active.length },
            { value: 'pedir', label: 'A pedir', count: toOrder.length },
            { value: 'marca', label: 'Na marca', count: placed.length },
            { value: 'entregar', label: 'Entregar', count: toDeliver.length },
          ]}
        />
      </div>
      {aba !== 'marca' && (
        <FilterBar
          search={<SearchField value={search} onChange={setSearch} placeholder="Item, cliente ou código" label="Buscar nos pedidos" />}
          active={(brand ? 1 : 0) + (cycle ? 1 : 0)}
          filters={
            (brandsIn.length > 1 || cyclesIn.length > 0) && (
              <>
                {brandsIn.length > 1 && (
                  <Select aria-label="Marca" value={brand} onChange={(e) => (setBrand(e.target.value), setCycle(''))}>
                    <option value="">Marca: todas</option>
                    {brandsIn.map((b) => (
                      <option key={b}>{b}</option>
                    ))}
                  </Select>
                )}
                {cyclesIn.length > 0 && (
                  <Select aria-label="Ciclo" value={cycle} onChange={(e) => setCycle(e.target.value)}>
                    <option value="">Ciclo: todos</option>
                    {cyclesIn.map((c) => (
                      <option key={c} value={c}>
                        {/^\d+$/.test(c) ? `Ciclo ${c}` : c}
                      </option>
                    ))}
                  </Select>
                )}
              </>
            )
          }
        />
      )}

      {loading ? (
        <Loading />
      ) : aba === 'clientes' ? (
        customers.length ? (
          // Uma linha por cliente; clicar abre os itens dela.
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
            {customers.map((g) => {
              const id = g.customerId ?? 'loja';
              const isOpen = expanded === id;
              const counts = new Map<OrderStatus, number>();
              for (const i of g.items) counts.set(i.status, (counts.get(i.status) ?? 0) + 1);
              return (
                <li key={id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setExpanded(isOpen ? null : id)}
                    className={cx('flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-card-2 lg:px-4', isOpen && 'bg-card-2')}
                  >
                    <ChevronDown aria-hidden className={cx('size-4 shrink-0 text-muted transition-transform', !isOpen && '-rotate-90')} />
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate text-sm font-semibold text-ink">{g.name}</strong>
                      <span className="block truncate text-xs text-muted">{g.items.map((i) => `${i.qty}× ${i.description}`).join(', ')}</span>
                    </span>
                    <span className="hidden flex-wrap justify-end gap-1 sm:flex">
                      {[...counts].map(([st, n]) => (
                        <Pill key={st} tone={TONE[st]}>
                          {n} {ORDER_STATUS_LABEL[st].toLowerCase()}
                        </Pill>
                      ))}
                    </span>
                    <span className="w-24 shrink-0 text-right text-sm font-semibold text-ink tabular-nums">{formatBRL(g.items.reduce((a, i) => a + i.qty * (i.unitPriceCents ?? 0), 0))}</span>
                  </button>
                  {isOpen && (
                    <div className="border-t border-line bg-card-2/50 px-3.5 pb-2 lg:px-4 lg:pl-11">
                      <ul className="divide-y divide-line/70">
                        {g.items.map((i) => (
                          <ItemLine key={i.id} i={i} actions={itemActions(i)} />
                        ))}
                      </ul>
                      <div className="flex flex-wrap items-center gap-2 py-2">
                        {canWrite && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => openEdit(g.customerId, g.name)}>
                              Editar pedido
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => openEdit(g.customerId, g.name, { add: true })}>
                              <Plus aria-hidden className="size-3.5" strokeWidth={2.4} />
                              Adicionar item
                            </Button>
                          </>
                        )}
                        {g.customerId && (
                          <Link to={`/loja/clientes/${g.customerId}?aba=pedidos`} className="ml-auto inline-flex min-h-9 items-center gap-0.5 px-1 text-xs font-semibold text-accent hover:underline">
                            Abrir ficha <ChevronRight aria-hidden className="size-3.5" />
                          </Link>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <Card>
            <Empty>Nenhuma encomenda em andamento. Use “+ Novo pedido” quando alguém pedir algo que você não tem.</Empty>
          </Card>
        )
      ) : aba === 'pedir' ? (
        byBrand.length ? (
          <div className="grid gap-3 lg:grid-cols-2">
            {byBrand.map(([brand, list]) => (
              <section key={brand} className={BOX}>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 font-bold text-ink">
                    <BrandDot brand={brand} /> {brand}
                    <span className="text-sm font-normal text-muted">{list.length} item(ns)</span>
                  </h2>
                  {canWrite && (
                    <Button size="sm" onClick={() => setPlacing({ brand, items: list })}>
                      Fiz o pedido
                    </Button>
                  )}
                </div>
                <ul className="divide-y divide-line/70">
                  {list.map((i) => (
                    <ItemLine key={i.id} i={i} showCustomer actions={itemActions(i)} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <Card>
            <Empty>Nada para pedir agora. 🎉</Empty>
          </Card>
        )
      ) : aba === 'marca' ? (
        <div className="grid gap-4">
          {placed.length ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {placed.map((o) => (
                <section key={o.id} className={BOX}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="flex items-center gap-2 font-bold text-ink">
                        <BrandDot brand={o.brand} /> {o.brand}
                        {o.cycle && <span className="text-sm font-normal text-muted">ciclo {o.cycle}</span>}
                      </h2>
                      <p className="text-xs text-muted">
                        Pedido em {formatDate(o.placedDate)} · {o.items.length} item(ns)
                        {o.payables.length > 0 && ` · boleto ${o.payables.map((p) => `${formatDate(p.dueDate)} ${formatBRL(p.amountCents)}`).join(', ')}`}
                      </p>
                    </div>
                    {canWrite && (
                      <div className="flex items-center gap-1">
                        <Button size="sm" onClick={() => setReceiving(o)}>
                          Chegou
                        </Button>
                        <RowMenu
                          label={`Ações do pedido ${o.brand}`}
                          actions={[
                            {
                              label: 'Desfazer o pedido',
                              danger: true,
                              onSelect: () => confirm('Desfazer? Os itens voltam para “a pedir” e os boletos em aberto deste pedido são apagados.') && undo.mutate(o.id),
                            },
                          ]}
                        />
                      </div>
                    )}
                  </div>
                  <ul className="mt-1 divide-y divide-line/70">
                    {o.items.map((i) => (
                      <ItemLine key={i.id} i={i} showCustomer actions={itemActions(i)} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          ) : (
            <Card>
              <Empty>Nenhum pedido a caminho.</Empty>
            </Card>
          )}
          {received.length > 0 && (
            <Card title="Já chegaram">
              <div className="-mx-2 overflow-x-auto px-2">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass}>Marca</th>
                      <th className={thClass}>Ciclo</th>
                      <th className={thClass}>Pedido</th>
                      <th className={thClass}>Chegou</th>
                      <th className={cx(thClass, 'text-right')}>Itens</th>
                    </tr>
                  </thead>
                  <tbody>
                    {received.map((o) => (
                      <tr key={o.id}>
                        <td className={tdClass}>
                          <span className="flex items-center gap-2">
                            <BrandDot brand={o.brand} /> {o.brand}
                          </span>
                        </td>
                        <td className={tdClass}>{o.cycle ?? '—'}</td>
                        <td className={tdClass}>{formatDate(o.placedDate)}</td>
                        <td className={tdClass}>{o.receivedDate ? formatDate(o.receivedDate) : '—'}</td>
                        <td className={cx(tdClass, 'text-right')}>{o.items.length}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      ) : deliverGroups.length ? (
        <div className="grid gap-3 lg:grid-cols-2">
          {deliverGroups.map((g) => {
            return (
              <section key={g.customerId!} className={BOX}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-bold text-ink">{g.name}</h2>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setSummary({ id: g.customerId!, name: g.name, phone: g.phone })}
                      className="rounded-lg bg-positive/15 px-3 py-2 text-xs font-semibold text-success-ink"
                    >
                      Avisar no WhatsApp
                    </button>
                    {canWrite && (
                      <Button
                        size="sm"
                        onClick={() =>
                          setDelivering({
                            customerId: g.customerId!,
                            name: g.name,
                            phone: g.phone,
                            items: g.items,
                          })
                        }
                      >
                        Entregar
                      </Button>
                    )}
                  </div>
                </div>
                <ul className="divide-y divide-line/70">
                  {g.items.map((i) => (
                    <ItemLine key={i.id} i={i} actions={itemActions(i)} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      ) : (
        <Card>
          <Empty>Nada esperando entrega.</Empty>
        </Card>
      )}

      {creating && <NewOrderModal customerId={params.get('cliente') ?? undefined} onClose={() => setCreating(false)} />}
      {placing && <PlaceOrderModal brand={placing.brand} items={placing.items} onClose={() => setPlacing(null)} />}
      {editing && (
        <EditOrderModal
          key={`${editing.customerId}-${editing.focusId ?? ''}-${editing.add ? 1 : 0}`}
          order={{ ...editing, items: editingItems }}
          onClose={() => setEditing(null)}
        />
      )}
      {receiving && <ReceiveModal order={receiving} onClose={() => setReceiving(null)} />}
      {summary && (
        <AccountSummaryModal
          title={`Avisar ${summary.name.split(' ')[0]}`}
          customer={summary}
          intro={<p className="text-sm text-ink-2">O que chegou, o que ainda está na marca, o que faltou e o total da conta.</p>}
          onClose={() => setSummary(null)}
        />
      )}
      {delivering && <DeliverModal customerId={delivering.customerId} customerName={delivering.name} phone={delivering.phone} items={delivering.items} onClose={() => setDelivering(null)} />}
    </>
  );
}
