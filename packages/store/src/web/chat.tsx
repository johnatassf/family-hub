// Conversa do WhatsApp com a cliente (#25), na ficha: as mensagens que o conector gravou, enviar pela plataforma
// e "Registrar pedido": escolhe as mensagens, a IA lê só esse trecho e a tela mostra os itens compatíveis do
// cadastro e da revista para confirmar um a um. Nada vira pedido sem a dona confirmar.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  Button,
  Check,
  CheckCheck,
  CircleAlert,
  ClipboardList,
  Clock,
  Empty,
  Field,
  Input,
  Loading,
  Notice,
  Pill,
  Select,
  Send,
  centsToInput,
  cx,
  errorMessage,
  formatDate,
  parseBRL,
} from '@familia/ui';
import { type ChatOrderSuggestion, type Customer, type WaMessage, type WaMessageKind, formatBRL, waPhone } from '../shared';
import { useBrands } from './brands';
import { useBiz } from './context';
import { Chips } from './menu';
import { Modal } from './modal';

const KIND: Record<WaMessageKind, string> = { text: '', image: '📷 Foto', video: '🎬 Vídeo', audio: '🎤 Áudio', document: '📄 Documento', sticker: 'Figurinha', other: 'Mensagem' };
const time = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const dayOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso));

function Ticks({ m }: { m: WaMessage }) {
  if (m.status === 'queued' || m.status === 'sending')
    return (
      <span title={m.status === 'queued' ? 'Na fila: sai quando o conector estiver ligado' : 'Enviando…'} className="inline-flex">
        <Clock aria-label={m.status === 'queued' ? 'na fila' : 'enviando'} className="size-3.5" />
      </span>
    );
  if (m.status === 'failed') return <CircleAlert aria-label="não enviada" className="size-3.5 text-danger" />;
  if (m.status === 'sent') return <Check aria-label="enviada" className="size-3.5" />;
  if (m.status === 'delivered') return <CheckCheck aria-label="entregue" className="size-3.5" />;
  if (m.status === 'read') return <CheckCheck aria-label="lida" className="size-3.5 text-info" />;
  return null;
}

export function CustomerChat({ customer }: { customer: Customer }) {
  const { api, key, canWrite } = useBiz();
  const qc = useQueryClient();
  const link = useQuery({ queryKey: [...key, 'whatsapp'], queryFn: api.whatsapp, refetchInterval: 30_000 });
  const messages = useQuery({
    queryKey: [...key, 'wa', customer.id],
    queryFn: () => api.messages(customer.id),
    // Com mensagem saindo, olha mais vezes; parado, a cada 10 s (a tela só pede enquanto a aba está aberta).
    refetchInterval: (q) => ((q.state.data ?? []).some((m) => m.status === 'queued' || m.status === 'sending') ? 4_000 : 10_000),
  });
  const list = messages.data ?? [];
  const [text, setText] = useState('');
  const [picking, setPicking] = useState<Set<string> | null>(null);
  const [ordering, setOrdering] = useState<string[] | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: [...key, 'wa', customer.id] });

  const send = useMutation({ mutationFn: () => api.sendMessage(customer.id, text.trim()), onSuccess: () => (setText(''), refresh()) });
  const retry = useMutation({ mutationFn: api.retryMessage, onSuccess: refresh });
  const cancel = useMutation({ mutationFn: api.cancelMessage, onSuccess: refresh });

  useEffect(() => bottom.current?.scrollIntoView({ block: 'end' }), [list.length]);

  const byDay = useMemo(() => {
    const map = new Map<string, WaMessage[]>();
    for (const m of list) map.set(dayOf(m.sentAt), [...(map.get(dayOf(m.sentAt)) ?? []), m]);
    return [...map];
  }, [list]);

  // Para o pedido: começa com as mensagens das últimas 24 horas (até 30).
  const startPicking = () => {
    const since = Date.now() - 86400_000;
    setPicking(new Set(list.filter((m) => Date.parse(m.sentAt) >= since).slice(-30).map((m) => m.id)));
  };
  const toggle = (id: string) =>
    setPicking((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const l = link.data;
  const hasPhone = Boolean(waPhone(customer.phone));
  if (link.isLoading || messages.isLoading) return <Loading />;

  return (
    <div className="grid gap-3">
      {!l?.configured ? (
        <Notice tone="info">
          O WhatsApp ainda não está conectado. Conecte em <Link to="/loja/config" className="font-semibold underline">Configurações → WhatsApp</Link> para ver e mandar mensagens daqui.
        </Notice>
      ) : !l.online ? (
        <Notice tone="warn">O conector do WhatsApp está desligado (o computador onde ele roda). As mensagens ficam na fila e saem quando ele ligar.</Notice>
      ) : null}
      {!hasPhone && <Notice tone="warn">Cadastre o WhatsApp da cliente na ficha (Resumo → Editar) para conversar por aqui.</Notice>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted">
          {l?.configured && l.online && (
            <>
              <span className="mr-1.5 inline-block size-2 rounded-full bg-positive align-middle" aria-hidden />
              Conector ligado
            </>
          )}
          {list.length > 0 && ` · ${list.length} mensagem(ns) dos últimos ${l?.historyDays ?? 30} dias`}
        </span>
        {canWrite && list.length > 0 && !picking && (
          <Button size="sm" variant="outline" onClick={startPicking}>
            <ClipboardList aria-hidden className="mr-1.5 size-4" />
            Registrar pedido
          </Button>
        )}
      </div>

      {picking && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-accent bg-accent-soft p-3 text-sm">
          <span className="mr-auto text-ink">
            Marque as mensagens do pedido: <b>{picking.size}</b> escolhida(s). Só esse trecho vai para a IA.
          </span>
          <Button size="sm" variant="ghost" onClick={() => setPicking(null)}>
            Cancelar
          </Button>
          <Button size="sm" disabled={!picking.size} onClick={() => (setOrdering([...picking]), setPicking(null))}>
            Analisar pedido
          </Button>
        </div>
      )}

      <div className="max-h-[55vh] min-h-48 overflow-y-auto rounded-2xl border border-line bg-card-2/40 p-3">
        {!list.length ? (
          <Empty>
            Nenhuma mensagem gravada ainda. Aparecem aqui as conversas com esta cliente dos últimos {l?.historyDays ?? 30} dias, depois que o conector liga.
          </Empty>
        ) : (
          byDay.map(([day, msgs]) => (
            <section key={day} className="grid gap-1.5">
              <p className="my-2 text-center">
                <span className="rounded-full bg-card px-2.5 py-0.5 text-[11px] font-semibold text-muted shadow-sm">{formatDate(day)}</span>
              </p>
              {msgs.map((m) => {
                const out = m.direction === 'out';
                const picked = picking?.has(m.id);
                return (
                  <div key={m.id} className={cx('flex items-end gap-2', out ? 'justify-end' : 'justify-start')}>
                    {picking && !out && <input type="checkbox" className="mb-2 size-4 accent-[var(--color-accent)]" checked={picked} onChange={() => toggle(m.id)} aria-label="Usar no pedido" />}
                    <div
                      className={cx(
                        'max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow-sm',
                        out ? 'rounded-br-md bg-accent-soft text-ink' : 'rounded-bl-md bg-card text-ink',
                        picking && picked && 'ring-2 ring-accent',
                        m.status === 'failed' && 'ring-1 ring-danger',
                      )}
                    >
                      {m.kind !== 'text' && <span className="block text-xs font-semibold text-muted">{KIND[m.kind]}</span>}
                      {m.body && <span className="break-words whitespace-pre-wrap">{m.body}</span>}
                      <span className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-muted">
                        {time(m.sentAt)}
                        {out && <Ticks m={m} />}
                      </span>
                      {m.status === 'failed' && canWrite && (
                        <span className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-danger">{m.error ?? 'Não foi enviada.'}</span>
                          <button type="button" className="font-semibold text-accent hover:underline" onClick={() => retry.mutate(m.id)}>
                            Reenviar
                          </button>
                          <button type="button" className="text-muted hover:underline" onClick={() => cancel.mutate(m.id)}>
                            Apagar
                          </button>
                        </span>
                      )}
                      {m.status === 'queued' && canWrite && (
                        <button type="button" className="mt-1 block text-xs text-muted hover:underline" onClick={() => cancel.mutate(m.id)}>
                          Desistir de enviar
                        </button>
                      )}
                    </div>
                    {picking && out && <input type="checkbox" className="mb-2 size-4 accent-[var(--color-accent)]" checked={picked} onChange={() => toggle(m.id)} aria-label="Usar no pedido" />}
                  </div>
                );
              })}
            </section>
          ))
        )}
        <div ref={bottom} />
      </div>

      {canWrite && l?.configured && hasPhone && !picking && (
        <form
          className="grid gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) send.mutate();
          }}
        >
          <div className="flex items-end gap-2">
            <textarea
              className="min-h-11 flex-1 resize-y rounded-xl border border-line-strong bg-card px-3 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
              rows={2}
              maxLength={4000}
              placeholder={`Mensagem para ${customer.name.split(' ')[0]}`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text.trim()) send.mutate();
              }}
              aria-label="Mensagem"
            />
            <Button type="submit" loading={send.isPending} disabled={!text.trim()} aria-label="Enviar">
              <Send aria-hidden className="size-4" />
            </Button>
          </div>
          <p className="text-[11px] text-muted">Sai pelo seu WhatsApp, com uma pausa e “digitando…”, como se você mesma escrevesse. Ctrl+Enter envia.</p>
          {(send.isError || retry.isError || cancel.isError) && <p className="text-sm text-danger">{errorMessage(send.error ?? retry.error ?? cancel.error)}</p>}
        </form>
      )}

      {ordering && <ChatOrderModal customer={customer} messageIds={ordering} onClose={() => setOrdering(null)} />}
    </div>
  );
}

// ---------- Registrar pedido pela conversa ----------

interface Line {
  s: ChatOrderSuggestion;
  /** Índice do candidato escolhido; -1 = item livre (não está no cadastro nem na revista). */
  pick: number;
  qty: number;
  price: string;
  ok: boolean;
}

const candidateLabel = (c: ChatOrderSuggestion['candidates'][number]) =>
  [
    c.kind === 'offer' ? `Revista${c.cycleName ? ` (${c.cycleName})` : ''}` : 'Cadastro',
    c.name,
    c.code ? `cód. ${c.code}` : null,
    c.priceCents !== null ? formatBRL(c.priceCents) : null,
    c.stockQty !== null && c.stockQty > 0 ? `tem ${c.stockQty} no estoque` : null,
  ]
    .filter(Boolean)
    .join(' · ');

function ChatOrderModal({ customer, messageIds, onClose }: { customer: Customer; messageIds: string[]; onClose: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const brands = useBrands();
  const [lines, setLines] = useState<Line[] | null>(null);
  const read = useMutation({
    mutationFn: () => api.chatOrder(customer.id, messageIds),
    onSuccess: ({ items }) =>
      setLines(
        items.map((s) => {
          const pick = s.candidates.length ? 0 : -1;
          const c = s.candidates[0];
          const price = s.unitPriceCents ?? c?.priceCents ?? null;
          return { s, pick, qty: s.qty, price: price !== null ? centsToInput(price) : '', ok: true };
        }),
      ),
  });
  // Lê uma vez, ao abrir (é o único momento em que a IA é chamada).
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      read.mutate();
    }
  }, [read]);

  const update = (i: number, patch: Partial<Line>) => setLines((ls) => ls!.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const knownBrand = (b: string | null | undefined) => (b ? (brands.all.find((x) => x.name.toLowerCase() === b.toLowerCase())?.name ?? null) : null);
  const chosen = (lines ?? []).filter((l) => l.ok);
  const total = chosen.reduce((a, l) => a + l.qty * (parseBRL(l.price) ?? 0), 0);

  const save = useMutation({
    mutationFn: () => {
      const cycle = chosen.map((l) => l.s.candidates[l.pick]).find((c) => c?.kind === 'offer')?.cycleName ?? null;
      return api.createOrder({
        customerId: customer.id,
        cycle,
        items: chosen.map((l) => {
          const c = l.pick >= 0 ? l.s.candidates[l.pick] : undefined;
          return {
            productId: c?.productId ?? null,
            brand: knownBrand(c?.brand ?? l.s.brand),
            code: c?.code ?? l.s.code,
            description: c?.name ?? l.s.description,
            qty: l.qty,
            unitPriceCents: l.price.trim() ? parseBRL(l.price) : null,
          };
        }),
      });
    },
    onSuccess: () => (qc.invalidateQueries({ queryKey: key }), onClose()),
  });

  return (
    <Modal
      title="Registrar pedido pela conversa"
      wide
      onClose={onClose}
      footer={
        lines && (
          <>
            <span className="mr-auto self-center text-sm text-muted">
              {chosen.length} {chosen.length === 1 ? 'item' : 'itens'} · {formatBRL(total)}
            </span>
            <Button variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!chosen.length}>
              Salvar pedido
            </Button>
          </>
        )
      }
    >
      {read.isPending || (!lines && !read.isError) ? (
        <Loading label="Lendo a conversa…" />
      ) : read.isError ? (
        <Notice tone="error">{errorMessage(read.error)}</Notice>
      ) : !lines!.length ? (
        <Empty>Não achei itens pedidos nessas mensagens. Escolha outro trecho ou monte o pedido à mão em Pedidos.</Empty>
      ) : (
        <div className="grid gap-3">
          <p className="text-sm text-muted">
            Confira cada item: escolha o produto certo (do cadastro ou da revista em vigor), ajuste quantidade e preço e marque <b>Sim</b> no que entra. O pedido vai para <b>Pedidos</b>, como encomenda de {customer.name.split(' ')[0]}.
          </p>
          <ul className="grid gap-2">
            {lines!.map((l, i) => (
              <li key={i} className={cx('grid gap-2 rounded-xl border p-3', l.ok ? 'border-line' : 'border-dashed border-line opacity-60')}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className="text-sm">
                    <span className="text-xs text-muted">Na conversa: </span>
                    <b className="text-ink">{l.s.description}</b>
                    {l.s.code && <span className="text-xs text-muted"> · cód. {l.s.code}</span>}
                  </span>
                  <Chips<'sim' | 'nao'>
                    label="Entra no pedido?"
                    value={l.ok ? 'sim' : 'nao'}
                    onChange={(v) => update(i, { ok: v === 'sim' })}
                    options={[
                      { value: 'sim', label: 'Sim' },
                      { value: 'nao', label: 'Não' },
                    ]}
                  />
                </div>
                {l.ok && (
                  <div className="grid gap-2 sm:grid-cols-[1fr_5rem_7rem]">
                    <Field label={l.s.candidates.length ? 'É este?' : 'Item'}>
                      <Select
                        className="w-full"
                        value={l.pick}
                        onChange={(e) => {
                          const pick = Number(e.target.value);
                          const c = l.s.candidates[pick];
                          update(i, { pick, price: c?.priceCents != null ? centsToInput(c.priceCents) : l.price });
                        }}
                      >
                        {l.s.candidates.map((c, k) => (
                          <option key={k} value={k}>
                            {candidateLabel(c)}
                          </option>
                        ))}
                        <option value={-1}>Não está no cadastro: “{l.s.description}”</option>
                      </Select>
                    </Field>
                    <Field label="Qtd.">
                      <Input type="number" min={1} value={l.qty} onChange={(e) => update(i, { qty: Math.max(1, Number(e.target.value) || 1) })} />
                    </Field>
                    <Field label="Preço un.">
                      <Input inputMode="decimal" value={l.price} onChange={(e) => update(i, { price: e.target.value })} placeholder="a ver" />
                    </Field>
                  </div>
                )}
                {l.ok && l.pick >= 0 && l.s.candidates[l.pick]!.score < 70 && <Pill tone="warn">Parecido, mas não igual: confira</Pill>}
              </li>
            ))}
          </ul>
          {save.isError && <Notice tone="error">{errorMessage(save.error)}</Notice>}
        </div>
      )}
    </Modal>
  );
}
