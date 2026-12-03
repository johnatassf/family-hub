// Cadastrar produtos pela nota / PDF / foto da compra: a IA lê, a dona confere e confirma.
// Nada entra no estoque nem vira produto sem a confirmação dela.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, Button, Field, Input, Notice, Select, centsToInput, cx, errorMessage, parseBRL } from '@familia/ui';
import { type MatchCandidate, type Product, type ReceiptReading, bestMatch, foldKey, formatBRL, inferBrand, matchProduct, suggestedPrice } from '../shared';
import { fileForAi } from './api';
import { BrandDot, brandOptions, useBrands } from './brands';
import { useBiz } from './context';
import { Modal } from './modal';

interface Row {
  key: string;
  on: boolean;
  /** '' = cadastrar novo. */
  productId: string;
  /** A dona trocou o produto à mão: mudar a marca não refaz o casamento. */
  manual: boolean;
  /** Produtos parecidos para escolher (calculados na leitura e ao trocar a marca). */
  near: string[];
  readAs: string;
  name: string;
  code: string;
  qty: string;
  cost: string;
  price: string;
}

const money = (s: string) => (s.trim() === '' ? null : parseBRL(s));

export function ImportNoteModal({ products, onDone }: { products: Product[]; onDone: (msg?: string) => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const brands = useBrands().all;
  const [brand, setBrand] = useState('');
  const [addStock, setAddStock] = useState(true);
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState<{ tone: 'info' | 'error' | 'success'; text: string } | null>(null);

  const candidates: MatchCandidate[] = products.filter((p) => p.kind === 'product' && p.active).map((p) => ({ id: p.id, name: p.name, brand: p.brand, sku: p.sku, aliases: p.aliases }));
  const byId = new Map(products.map((p) => [p.id, p]));
  const marginOf = (b: string) => brands.find((x) => x.name === b)?.marginPct ?? null;
  const match = (r: Pick<Row, 'readAs' | 'code'>, b: string) => {
    const opts = { brand: b || null, code: r.code || null };
    return {
      productId: bestMatch(r.readAs, candidates, opts)?.productId ?? '',
      near: matchProduct(r.readAs, candidates, { ...opts, limit: 6 }).map((m) => m.productId),
    };
  };

  const read = useMutation({
    mutationFn: async (file: File) => api.readReceipt(await fileForAi(file)),
    onSuccess: (r: ReceiptReading) => {
      const known = r.brand ? brands.find((b) => foldKey(b.name) === foldKey(r.brand)) : undefined;
      const b = known?.name ?? inferBrand(r.items.map((i) => i.description).join(' '), brands) ?? brand;
      setBrand(b);
      const margin = marginOf(b);
      const next = r.items.map((it): Row => {
        const base = { readAs: it.description, name: it.description, code: it.code ?? '' };
        const price = it.unitPriceCents ?? (it.unitCostCents !== null && margin ? suggestedPrice(it.unitCostCents, margin) : null);
        return {
          key: crypto.randomUUID(),
          on: true,
          ...match(base, b),
          manual: false,
          ...base,
          qty: String(it.qty),
          cost: it.unitCostCents !== null ? centsToInput(it.unitCostCents) : '',
          price: price !== null ? centsToInput(price) : '',
        };
      });
      setRows(next);
      const found = next.filter((x) => x.productId).length;
      setNote({
        tone: 'success',
        text: `Li ${next.length} item(ns): ${found} já cadastrado(s) e ${next.length - found} novo(s). Confira nome, código, custo e preço antes de confirmar.`,
      });
    },
    onError: (e) => setNote({ tone: e instanceof ApiError && e.code === 'AI_NOT_CONFIGURED' ? 'info' : 'error', text: errorMessage(e) }),
  });

  const changeBrand = (b: string) => {
    setBrand(b);
    setRows((rs) => rs.map((r) => (r.manual ? { ...r, near: match(r, b).near } : { ...r, ...match(r, b) })));
  };
  const patch = (k: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...p } : r)));

  const chosen = rows.filter((r) => r.on);
  const invalid = chosen.filter((r) => !r.productId && !r.name.trim()).length;
  const fresh = chosen.filter((r) => !r.productId).length;
  const units = addStock ? chosen.reduce((s, r) => s + (Number.parseInt(r.qty, 10) || 0), 0) : 0;

  const save = useMutation({
    mutationFn: () =>
      api.importProducts({
        brand: brand || null,
        addStock,
        items: chosen.map((r) => ({
          productId: r.productId || null,
          name: (r.productId ? byId.get(r.productId)?.name : r.name.trim()) || r.readAs,
          code: r.code.trim() || null,
          readAs: r.readAs !== r.name || r.productId ? r.readAs : null,
          qty: Math.max(0, Number.parseInt(r.qty, 10) || 0),
          unitCostCents: money(r.cost),
          priceCents: money(r.price),
        })),
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: key });
      onDone(
        [
          r.created ? `${r.created} produto(s) cadastrado(s)` : null,
          r.updated ? `${r.updated} já cadastrado(s) atualizado(s)` : null,
          r.units ? `${r.units} un. no estoque` : null,
        ]
          .filter(Boolean)
          .join(' · ') + '.',
      );
    },
  });

  /** Opções do produto: o escolhido, os parecidos e "cadastrar novo". */
  const options = (r: Row) => {
    const ids = [...new Set([r.productId, ...r.near].filter(Boolean))];
    return ids.map((id) => byId.get(id)).filter((p): p is Product => Boolean(p));
  };
  const productSelect = (r: Row) => (
    <Select aria-label="Produto do cadastro" value={r.productId} onChange={(e) => patch(r.key, { productId: e.target.value, manual: true })}>
      <option value="">＋ Cadastrar novo</option>
      {options(r).map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
          {p.sku ? ` · ${p.sku}` : ''}
        </option>
      ))}
    </Select>
  );
  const costHint = (r: Row) => {
    const p = r.productId ? byId.get(r.productId) : undefined;
    if (!p) return null;
    return [p.stockQty !== null ? `${p.stockQty} un. hoje` : null, p.costCents !== null ? `custo ${formatBRL(p.costCents)}` : 'sem custo', p.priceCents !== null ? `vende ${formatBRL(p.priceCents)}` : 'sem preço']
      .filter(Boolean)
      .join(' · ');
  };

  return (
    <Modal
      title="Cadastrar pela nota da compra"
      wide
      onClose={() => onDone()}
      footer={
        <>
          {rows.length > 0 && (
            <span className="mr-auto self-center text-sm text-muted">
              {chosen.length} item(ns) · {fresh} novo(s){addStock ? ` · ${units} un.` : ''}
            </span>
          )}
          <Button variant="outline" onClick={() => onDone()}>
            Cancelar
          </Button>
          <Button disabled={!chosen.length || invalid > 0} loading={save.isPending} onClick={() => save.mutate()}>
            Confirmar
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-accent/50 bg-accent-soft/40 px-4 text-center text-sm font-semibold text-accent hover:bg-accent-soft">
          <input
            type="file"
            accept="image/*,application/pdf"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) read.mutate(f);
              e.target.value = '';
            }}
          />
          {read.isPending ? 'Lendo a nota…' : rows.length ? '📄 Ler outro arquivo' : '📄 PDF da conferência, nota ou foto da caixa: a IA lê os produtos e códigos'}
        </label>
        {note && <Notice tone={note.tone}>{note.text}</Notice>}
        {rows.length > 0 && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Marca da compra">
                <Select value={brand} onChange={(e) => changeBrand(e.target.value)}>
                  <option value="">Sem marca</option>
                  {brandOptions(brands, brand).map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </Select>
              </Field>
              <label className="flex min-h-10 items-center gap-2 self-end text-sm">
                <input type="checkbox" className="size-4" checked={addStock} onChange={(e) => setAddStock(e.target.checked)} />
                Dar entrada no estoque (compra, com custo médio)
              </label>
            </div>
            <p className="text-xs text-muted">
              Já cadastrado: completa o código, o custo e o preço que faltam e guarda o nome da nota como outro nome. Novo sem preço fica “a conferir”.
            </p>

            {/* Celular: cartões. */}
            <ul className="grid gap-2 lg:hidden">
              {rows.map((r) => (
                <li key={r.key} className={cx('grid gap-2 rounded-2xl border p-3', r.on ? 'border-line bg-card' : 'border-line opacity-50')}>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4" checked={r.on} onChange={(e) => patch(r.key, { on: e.target.checked })} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-ink">{r.readAs}</span>
                      <span className="text-xs text-muted">{r.productId ? costHint(r) : 'novo produto'}</span>
                    </span>
                  </label>
                  {r.on && (
                    <>
                      {productSelect(r)}
                      {!r.productId && <Input aria-label="Nome do produto" value={r.name} onChange={(e) => patch(r.key, { name: e.target.value })} />}
                      <div className="grid grid-cols-4 gap-2">
                        <Field label="Código">
                          <Input inputMode="numeric" value={r.code} onChange={(e) => patch(r.key, { code: e.target.value })} />
                        </Field>
                        <Field label="Qtd.">
                          <Input type="number" min={0} value={r.qty} onChange={(e) => patch(r.key, { qty: e.target.value })} />
                        </Field>
                        <Field label="Custo">
                          <Input inputMode="decimal" value={r.cost} onChange={(e) => patch(r.key, { cost: e.target.value })} placeholder="0,00" />
                        </Field>
                        <Field label="Preço">
                          <Input inputMode="decimal" value={r.price} onChange={(e) => patch(r.key, { price: e.target.value })} placeholder="0,00" />
                        </Field>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>

            {/* Computador: tabela. */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted">
                    <th className="w-8 py-2" />
                    <th className="py-2">Na nota</th>
                    <th className="py-2">Produto do cadastro</th>
                    <th className="w-28 py-2">Código</th>
                    <th className="w-20 py-2">Qtd.</th>
                    <th className="w-28 py-2">Custo</th>
                    <th className="w-28 py-2">Preço</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className={cx('border-t border-line align-top', !r.on && 'opacity-50')}>
                      <td className="py-2">
                        <input type="checkbox" className="mt-2.5 size-4" aria-label={`Incluir ${r.readAs}`} checked={r.on} onChange={(e) => patch(r.key, { on: e.target.checked })} />
                      </td>
                      <td className="py-2 pr-3">
                        <span className="block pt-2 font-medium text-ink">{r.readAs}</span>
                        <span className="text-xs text-muted">{r.productId ? costHint(r) : 'novo produto'}</span>
                      </td>
                      <td className="grid gap-1 py-2 pr-2">
                        {productSelect(r)}
                        {!r.productId && <Input aria-label="Nome do produto novo" value={r.name} onChange={(e) => patch(r.key, { name: e.target.value })} />}
                      </td>
                      <td className="py-2 pr-2">
                        <Input aria-label="Código" inputMode="numeric" value={r.code} onChange={(e) => patch(r.key, { code: e.target.value })} />
                      </td>
                      <td className="py-2 pr-2">
                        <Input aria-label="Quantidade" type="number" min={0} value={r.qty} onChange={(e) => patch(r.key, { qty: e.target.value })} />
                      </td>
                      <td className="py-2 pr-2">
                        <Input aria-label="Custo unitário" inputMode="decimal" value={r.cost} onChange={(e) => patch(r.key, { cost: e.target.value })} placeholder="0,00" />
                      </td>
                      <td className="py-2">
                        <Input aria-label="Preço de venda" inputMode="decimal" value={r.price} onChange={(e) => patch(r.key, { price: e.target.value })} placeholder="0,00" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {invalid > 0 && <Notice tone="warn">Dê um nome aos produtos novos.</Notice>}
          </>
        )}
        {save.isError && <Notice tone="error">{errorMessage(save.error)}</Notice>}
      </div>
    </Modal>
  );
}
