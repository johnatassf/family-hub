// Pedidos (encomendas): o que as clientes pediram, o que falta pedir à marca, o que está a caminho e o que chegou para entregar.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button, Card, Empty, Input, Loading, Notice, PageHeader, Pill, Select, cx, errorMessage, formatDate, matchesSearch, tableClass, tdClass, thClass, whatsappLink } from '@familia/ui';
import { type BrandOrder, ORDER_STATUS_LABEL, type OrderItem, type OrderStatus, formatBRL } from '../../shared';
import { BrandDot } from '../brands';
import { useBiz } from '../context';
import { RowMenu, Tabs } from '../menu';
import { DeliverModal, NewOrderModal, PlaceOrderModal, ReceiveModal, arrivedMessage, useByCustomer } from '../orders';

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
  const { api, key, canWrite, business } = useBiz();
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
  const [placing, setPlacing] = useState<{
    brand: string;
    items: OrderItem[];
  } | null>(null);
  const [receiving, setReceiving] = useState<BrandOrder | null>(null);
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

  const itemActions = (i: OrderItem) =>
    canWrite && (i.status === 'pending' || i.status === 'unavailable') ? (
      <RowMenu
        label={`Ações de ${i.description}`}
        actions={[
          {
            label: 'Marcar em falta',
            onSelect: () => patch.mutate({ id: i.id, status: 'unavailable' }),
            hidden: i.status === 'unavailable',
          },
          {
            label: 'Voltar para a pedir',
            onSelect: () => patch.mutate({ id: i.id, status: 'pending' }),
            hidden: i.status === 'pending',
          },
          {
            label: 'Cancelar item',
            danger: true,
            onSelect: () => confirm(`Cancelar “${i.description}”?`) && patch.mutate({ id: i.id, status: 'canceled' }),
          },
        ]}
      />
    ) : null;

  const loading = items.isLoading || brandOrders.isLoading;
  const error = items.error ?? brandOrders.error ?? patch.error ?? undo.error;

  return (
    <>
      <PageHeader
        eyebrow={business.name}
        title="Pedidos"
        description="Encomendas das clientes e da loja, do pedido à marca até a entrega."
        actions={canWrite && <Button onClick={() => setCreating(true)}>+ Novo pedido</Button>}
      />
      {error && <Notice tone="error">{errorMessage(error)}</Notice>}

      <div className="mb-4 grid gap-3">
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
        {aba !== 'marca' && (
          <div className="flex flex-wrap items-center gap-2">
            <Input type="search" className="w-full sm:max-w-md" placeholder="Buscar item, cliente ou código" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar nos pedidos" />
            {brandsIn.length > 1 && (
              <Select aria-label="Marca" value={brand} onChange={(e) => (setBrand(e.target.value), setCycle(''))}>
                <option value="">Todas as marcas</option>
                {brandsIn.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </Select>
            )}
            {cyclesIn.length > 0 && (
              <Select aria-label="Ciclo" value={cycle} onChange={(e) => setCycle(e.target.value)}>
                <option value="">Todos os ciclos</option>
                {cyclesIn.map((c) => (
                  <option key={c} value={c}>
                    {/^\d+$/.test(c) ? `Ciclo ${c}` : c}
                  </option>
                ))}
              </Select>
            )}
          </div>
        )}
      </div>

      {loading ? (
        <Loading />
      ) : aba === 'clientes' ? (
        customers.length ? (
          <div className="grid gap-3 lg:grid-cols-2">
            {customers.map((g) => (
              <Card key={g.customerId ?? 'loja'}>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-bold text-ink">
                    {g.customerId ? (
                      <Link to={`/loja/clientes/${g.customerId}?aba=pedidos`} className="hover:underline">
                        {g.name}
                      </Link>
                    ) : (
                      g.name
                    )}
                  </h2>
                  <span className="text-sm text-muted tabular-nums">{formatBRL(g.items.reduce((a, i) => a + i.qty * (i.unitPriceCents ?? 0), 0))}</span>
                </div>
                <ul className="divide-y divide-line/70">
                  {g.items.map((i) => (
                    <ItemLine key={i.id} i={i} actions={itemActions(i)} />
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <Empty>Nenhuma encomenda em andamento. Use “+ Novo pedido” quando alguém pedir algo que você não tem.</Empty>
          </Card>
        )
      ) : aba === 'pedir' ? (
        byBrand.length ? (
          <div className="grid gap-3 lg:grid-cols-2">
            {byBrand.map(([brand, list]) => (
              <Card key={brand}>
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
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <Empty>Nada para pedir agora. 🎉</Empty>
          </Card>
        )
      ) : aba === 'marca' ? (
        <div className="grid gap-5">
          {placed.length ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {placed.map((o) => (
                <Card key={o.id}>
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
                      <ItemLine key={i.id} i={i} showCustomer />
                    ))}
                  </ul>
                </Card>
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
            const wa = whatsappLink(g.phone, arrivedMessage(g.name, g.items));
            return (
              <Card key={g.customerId!}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-bold text-ink">{g.name}</h2>
                  <div className="flex gap-2">
                    {wa && (
                      <a href={wa} target="_blank" rel="noreferrer" className="rounded-lg bg-positive/15 px-3 py-2 text-xs font-semibold text-success-ink">
                        Avisar no WhatsApp
                      </a>
                    )}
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
                    <ItemLine key={i.id} i={i} />
                  ))}
                </ul>
              </Card>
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
      {receiving && <ReceiveModal order={receiving} onClose={() => setReceiving(null)} />}
      {delivering && <DeliverModal customerId={delivering.customerId} customerName={delivering.name} phone={delivering.phone} items={delivering.items} onClose={() => setDelivering(null)} />}
    </>
  );
}
