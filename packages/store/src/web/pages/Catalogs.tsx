// Revista do ciclo (#17): sobe o PDF, o navegador corta em partes de 12 páginas e envia; o servidor lê cada parte com a IA
// em segundo plano (#29: tenta de novo sozinho e o app avisa quando termina) e os itens são ligados aos produtos do cadastro. O PDF das revistas mais recentes fica guardado para abrir a página.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  ApiError,
  Button,
  Card,
  Empty,
  FilterBar,
  Field,
  Input,
  Loading,
  Notice,
  PageHeader,
  Plus,
  Pill,
  SearchField,
  Select,
  cx,
  errorMessage,
  formatDate,
  formatDateTime,
  matchesSearch,
  tableClass,
  tdClass,
  thClass,
} from '@familia/ui';
import { CATALOG_PART_PAGES, CATEGORIES, type Catalog, type CatalogItem, type Product, formatBRL, isGenericName, matchProduct } from '../../shared';
import { type PartResult, todayBR } from '../api';
import { BrandDot, useBrands } from '../brands';
import { useBiz } from '../context';
import { Chips, RowMenu } from '../menu';
import { Modal } from '../modal';
import { useCycles } from '../period';

const primaryBtn = 'inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-110';
const outlineBtn =
  'inline-flex h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-card px-4 text-sm font-semibold text-ink hover:border-accent disabled:cursor-not-allowed disabled:opacity-60';
const smallOutlineBtn = 'inline-flex min-h-8 items-center rounded-lg border border-line-strong bg-card px-3 text-xs font-semibold text-ink hover:border-accent';

/** Acima disso a parte não cabe numa leitura da IA (o PDF vai em base64). */
const MAX_PART_BYTES = 18 * 1024 * 1024;

type Failure = { pages: string; error: string };
/** Envio das partes (o navegador corta o PDF e manda; quem lê é o servidor). */
type Progress = { done: number; total: number; errors: number; current?: string; failures: Failure[] };

/** Corta o PDF nas partes pedidas e envia (2 por vez). A leitura fica na fila do servidor. */
async function uploadParts(
  file: File,
  parts: { part: number; firstPage: number; lastPage: number }[],
  upload: (part: number, pdf: Blob) => Promise<PartResult>,
  onProgress: (p: Progress) => void,
) {
  const { PDFDocument } = await import('pdf-lib');
  const src = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
  const progress: Progress = { done: 0, total: parts.length, errors: 0, failures: [] };
  onProgress({ ...progress });
  const queue = [...parts];
  const worker = async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      const doc = await PDFDocument.create();
      const pages = await doc.copyPages(
        src,
        Array.from({ length: p.lastPage - p.firstPage + 1 }, (_, k) => p.firstPage - 1 + k),
      );
      for (const page of pages) doc.addPage(page);
      const bytes = await doc.save();
      const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
      progress.current = `páginas ${p.firstPage}–${p.lastPage}`;
      onProgress({ ...progress });
      let error: string | null = null;
      if (blob.size > MAX_PART_BYTES) error = 'Parte grande demais para ler (imagens pesadas).';
      else {
        try {
          await upload(p.part, blob);
        } catch (e) {
          error = errorMessage(e);
        }
      }
      progress.done += 1;
      if (error) {
        progress.errors += 1;
        progress.failures = [...progress.failures, { pages: `páginas ${p.firstPage}–${p.lastPage}`, error }];
      }
      onProgress({ ...progress });
    }
  };
  await Promise.all([worker(), worker()]);
  return progress;
}

async function countPages(file: File) {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
  return doc.getPageCount();
}

/** Pede, uma vez, para avisar com notificação do aparelho quando a revista terminar (só com o app aberto). */
function askToNotify() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission().catch(() => undefined);
}

/** O motivo de cada parte que falhou; quando todas falharam pelo mesmo motivo, ele aparece uma vez só. */
function FailureList({ failures }: { failures: Failure[] }) {
  if (!failures.length) return null;
  const reasons = [...new Set(failures.map((f) => f.error))];
  return (
    <div className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-ink-2">
      {reasons.length === 1 ? (
        <p>
          <span className="font-semibold text-danger">Por que falhou: </span>
          {reasons[0]}
        </p>
      ) : (
        <ul className="grid gap-1">
          {failures.map((f) => (
            <li key={f.pages}>
              <span className="font-semibold text-danger">{f.pages}: </span>
              {f.error}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Bar({ done, total }: { done: number; total: number }) {
  return (
    <div className="h-2.5 overflow-hidden rounded-full bg-card-2" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.round((done / Math.max(1, total)) * 100)}%` }} />
    </div>
  );
}

/** Andamento do envio das partes. */
function UploadBar({ p }: { p: Progress }) {
  return (
    <div className="grid gap-1.5">
      <Bar done={p.done} total={p.total} />
      <p className="text-xs text-muted">
        {p.done} de {p.total} parte(s) enviadas
        {p.errors > 0 && <span className="text-danger"> · {p.errors} não foram enviadas</span>}
        {p.done < p.total && p.current && ` · enviando ${p.current}…`}
      </p>
      <FailureList failures={p.failures} />
    </div>
  );
}

const hhmm = (iso: string) => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(new Date(iso));

/** Andamento da leitura no servidor (vem da lista de revistas, que se atualiza enquanto há parte na fila). */
export function readingOf(c: Catalog) {
  const sent = c.parts.filter((p) => p.hasFile || p.status !== 'pending');
  const queued = c.parts.filter((p) => p.status === 'pending' && p.hasFile);
  const retry = queued.filter((p) => p.nextTryAt && !p.reading).map((p) => p.nextTryAt!).sort();
  return {
    sent: sent.length,
    read: sent.filter((p) => p.status !== 'pending').length,
    reading: queued.filter((p) => p.reading).length,
    queued: queued.length,
    retryAt: retry[0] ?? null,
    /** Motivo da última falha das partes que vão ser tentadas de novo. */
    retryReason: queued.find((p) => p.error)?.error ?? null,
  };
}

function ReadingBar({ c }: { c: Catalog }) {
  const r = readingOf(c);
  return (
    <div className="grid gap-1.5">
      <Bar done={r.read} total={r.sent} />
      <p className="text-xs text-muted">
        {r.read} de {r.sent} parte(s) lidas · {c.items} produto(s)
        {r.reading > 0 && ` · lendo ${r.reading}…`}
        {r.retryAt && <span className="text-warn-ink"> · vou tentar de novo às {hhmm(r.retryAt)}</span>}
      </p>
      {r.retryAt && r.retryReason && <p className="text-xs text-muted">Última falha: {r.retryReason}</p>}
    </div>
  );
}

/** Lista de revistas que se atualiza sozinha enquanto alguma parte está na fila do servidor. */
function useCatalogs() {
  const { api, key } = useBiz();
  return useQuery({
    queryKey: [...key, 'catalogs'],
    queryFn: api.catalogs,
    refetchInterval: (q) => (q.state.data?.some((c) => readingOf(c).queued > 0) ? 8000 : false),
  });
}

// ---------- Nova revista ----------

function NewCatalogModal({ onDone }: { onDone: (id?: string) => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const brands = useBrands();
  const cycles = useCycles();
  const formId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [pages, setPages] = useState<number | null>(null);
  const [brand, setBrand] = useState(brands.active[0]?.name ?? '');
  const [cycleId, setCycleId] = useState('');
  const [title, setTitle] = useState('');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const catalog = useCatalogs().data?.find((c) => c.id === created);
  const brandCycles = cycles.filter((c) => c.brand === brand).slice(0, 6);
  const pick = async (f: File | undefined) => {
    setFile(f ?? null);
    setPages(null);
    if (!f) return;
    if (!title) setTitle(f.name.replace(/\.pdf$/i, ''));
    setPages(await countPages(f).catch(() => null));
  };
  const run = useMutation({
    mutationFn: async () => {
      if (!file || !pages) throw new Error('Escolha o PDF da revista.');
      askToNotify();
      const c = await api.createCatalog({ brand, cycleId: cycleId || null, title: title.trim(), fileName: file.name, pages });
      setCreated(c.id);
      qc.invalidateQueries({ queryKey: [...key, 'catalogs'] });
      return uploadParts(file, c.parts, (part, pdf) => api.uploadCatalogPart(c.id, part, pdf), setProgress);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  const sent = run.isSuccess;
  const busy = run.isPending;
  return (
    <Modal
      title="Nova revista"
      onClose={() => !busy && onDone(created ?? undefined)}
      footer={
        sent ? (
          <>
            <Button type="button" variant="outline" onClick={() => onDone()}>
              Fechar
            </Button>
            <Button type="button" onClick={() => onDone(created ?? undefined)}>
              Ver a revista
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={() => onDone(created ?? undefined)}>
              Cancelar
            </Button>
            <Button type="submit" form={formId} loading={busy} disabled={!file || !pages || !brand}>
              Enviar revista
            </Button>
          </>
        )
      }
    >
      <form
        id={formId}
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          run.mutate();
        }}
      >
        <Field label="PDF da revista" hint={pages ? `${pages} página(s) · ${Math.ceil(pages / CATALOG_PART_PAGES)} parte(s) de até ${CATALOG_PART_PAGES} páginas` : 'O arquivo é cortado aqui no aparelho e enviado em partes.'}>
          <Input type="file" accept="application/pdf" disabled={busy || sent} onChange={(e) => void pick(e.target.files?.[0])} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Marca">
            <Select className="w-full" value={brand} disabled={busy || sent} onChange={(e) => (setBrand(e.target.value), setCycleId(''))}>
              {brands.active.map((b) => (
                <option key={b.id}>{b.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Ciclo" hint="Deixe em branco: a IA lê o ciclo e a validade na capa (se não der, pergunto depois).">
            <Select className="w-full" value={cycleId} disabled={busy || sent} onChange={(e) => setCycleId(e.target.value)}>
              <option value="">Ler da revista</option>
              {brandCycles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Nome">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} disabled={busy || sent} placeholder="ex.: Natura ciclo 17" />
        </Field>
        {pages && !progress && (
          <p className="text-xs text-muted">
            Deixe a tela aberta só enquanto as partes são enviadas (alguns segundos). A leitura é feita no servidor: depois do envio dá para fechar, e o app avisa
            quando a revista estiver pronta.
          </p>
        )}
        {progress && !sent && <UploadBar p={progress} />}
        {sent && progress && (
          <>
            <Notice tone={progress.errors ? 'warn' : 'success'}>
              {progress.errors
                ? `${progress.done - progress.errors} de ${progress.total} parte(s) enviadas. As que faltam podem ser enviadas depois em “Continuar leitura”.`
                : 'Revista enviada. Pode fechar esta tela: a leitura continua no servidor e o app avisa quando terminar.'}
            </Notice>
            <FailureList failures={progress.failures} />
            {catalog && <ReadingBar c={catalog} />}
          </>
        )}
        {run.isError && (
          <Notice tone={run.error instanceof ApiError && run.error.code === 'AI_NOT_CONFIGURED' ? 'info' : 'error'}>{errorMessage(run.error)}</Notice>
        )}
      </form>
    </Modal>
  );
}

/** Continua uma revista que parou no meio: põe na fila o que já está guardado e envia as partes que faltam. */
function ResumeModal({ catalog, onDone }: { catalog: Catalog; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const [progress, setProgress] = useState<Progress | null>(null);
  const live = useCatalogs().data?.find((c) => c.id === catalog.id) ?? catalog;
  const missing = catalog.parts.filter((p) => p.status !== 'done' && !p.hasFile);
  const reread = catalog.parts.filter((p) => p.status === 'error' && p.hasFile);
  const run = useMutation({
    mutationFn: async (file: File | null) => {
      askToNotify();
      if (reread.length) await api.rereadCatalog(catalog.id);
      if (!missing.length) return null;
      if (!file) throw new Error('Escolha o PDF da revista.');
      const pages = await countPages(file);
      if (pages !== catalog.pages) throw new Error(`Esse PDF tem ${pages} páginas; a revista tinha ${catalog.pages}. É o mesmo arquivo?`);
      return uploadParts(file, missing, (part, pdf) => api.uploadCatalogPart(catalog.id, part, pdf), setProgress);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  return (
    <Modal
      title={`Continuar: ${catalog.title}`}
      onClose={() => !run.isPending && onDone()}
      footer={
        <Button type="button" variant={run.isSuccess ? 'primary' : 'outline'} disabled={run.isPending} onClick={onDone}>
          {run.isSuccess ? 'Fechar' : 'Cancelar'}
        </Button>
      }
    >
      <div className="grid gap-3">
        <p className="text-sm text-ink-2">
          {missing.length > 0 && `${missing.length} parte(s) ainda não foram enviadas: escolha o mesmo PDF. `}
          {reread.length > 0 && `${reread.length} parte(s) deram erro e vão para a fila de novo.`}
          {!missing.length && !reread.length && 'As partes que faltam já estão na fila do servidor.'}
        </p>
        {missing.length > 0 ? (
          <Input type="file" accept="application/pdf" disabled={run.isPending || run.isSuccess} onChange={(e) => e.target.files?.[0] && run.mutate(e.target.files[0])} />
        ) : (
          reread.length > 0 &&
          !run.isSuccess && (
            <div>
              <Button type="button" loading={run.isPending} onClick={() => run.mutate(null)}>
                Ler de novo
              </Button>
            </div>
          )
        )}
        {progress && !run.isSuccess && <UploadBar p={progress} />}
        {run.isSuccess && (
          <>
            <Notice tone="success">Na fila. Pode fechar: o servidor lê sozinho e o app avisa quando terminar.</Notice>
            {progress && <FailureList failures={progress.failures} />}
            <ReadingBar c={live} />
          </>
        )}
        {run.isError && <Notice tone="error">{errorMessage(run.error)}</Notice>}
      </div>
    </Modal>
  );
}

// ---------- Lista de revistas ----------

/** Validade da revista: vale até, acabou, começa ou sem data. */
export function validityOf(c: Pick<Catalog, 'cycleStart' | 'cycleEnd'>, today = todayBR()) {
  if (!c.cycleEnd || !c.cycleStart) return { tone: 'warn' as const, label: 'sem validade', active: false };
  const d = (iso: string) => formatDate(iso).slice(0, 5);
  if (c.cycleEnd < today) return { tone: 'neutral' as const, label: `acabou ${d(c.cycleEnd)}`, active: false };
  if (c.cycleStart > today) return { tone: 'neutral' as const, label: `começa ${d(c.cycleStart)}`, active: false };
  return { tone: 'accent' as const, label: `vale até ${d(c.cycleEnd)}`, active: true };
}

function ValidityPill({ c }: { c: Catalog }) {
  const v = validityOf(c);
  return <Pill tone={v.tone}>{v.label}</Pill>;
}

/** Até quando vale a revista: o que a IA leu da capa, um ciclo já cadastrado ou as datas. */
function CycleModal({ catalog, onDone }: { catalog: Catalog; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const cycles = useCycles().filter((c) => c.brandId === catalog.brandId);
  const brand = useBrands().all.find((b) => b.id === catalog.brandId);
  const sug = catalog.cycleSuggestion;
  const formId = useId();
  const [cycleId, setCycleId] = useState('');
  const [name, setName] = useState(sug?.name ?? catalog.cycleName ?? '');
  const [startDate, setStart] = useState(sug?.startDate ?? catalog.cycleStart ?? todayBR());
  const [endDate, setEnd] = useState(sug?.endDate ?? catalog.cycleEnd ?? '');
  const save = useMutation({
    mutationFn: () => api.setCatalogCycle(catalog.id, cycleId ? { cycleId } : { name: name.trim() || null, startDate, endDate }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: key }), onDone()),
  });
  const hint = catalog.cycleHint;
  const days = brand?.learnedCycleDays ?? brand?.cycleDays ?? sug?.days ?? null;
  return (
    <Modal
      title="Até quando a revista vale?"
      onClose={onDone}
      footer={
        <>
          <Button variant="outline" onClick={onDone}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            Salvar
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <p className="text-sm text-ink-2">
          {hint?.endDate
            ? `Li na capa: ${[hint.name, hint.startDate && `de ${formatDate(hint.startDate)}`, `até ${formatDate(hint.endDate)}`].filter(Boolean).join(' ')}.`
            : hint?.name
              ? `Li na capa “${hint.name}”, mas não a validade.`
              : 'Não deu para ler a validade na revista.'}{' '}
          Só os itens de revistas em vigor aparecem na venda e no pedido.
          {days ? ` As revistas da ${catalog.brand} costumam durar ${days} dias.` : ''}
        </p>
        {cycles.length > 0 && (
          <Field label="Ciclo já cadastrado">
            <Select value={cycleId} onChange={(e) => setCycleId(e.target.value)}>
              <option value="">Informar as datas abaixo</option>
              {cycles.slice(0, 8).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {formatDate(c.startDate)} a {formatDate(c.endDate)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {!cycleId && (
          <>
            <Field label="Ciclo">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="ex.: Ciclo 18/2026" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Começa">
                <Input type="date" value={startDate} onChange={(e) => setStart(e.target.value)} />
              </Field>
              <Field label="Vale até">
                <Input type="date" required value={endDate} onChange={(e) => setEnd(e.target.value)} />
              </Field>
            </div>
          </>
        )}
        {save.isError && <p className="text-sm text-danger">{errorMessage(save.error)}</p>}
      </form>
    </Modal>
  );
}

const statusOf = (c: Catalog) => {
  const done = c.parts.filter((p) => p.status === 'done').length;
  const errors = c.parts.filter((p) => p.status === 'error').length;
  const r = readingOf(c);
  return {
    done,
    errors,
    complete: done === c.parts.length,
    /** Partes na fila do servidor (lendo ou esperando a vez). */
    queued: r.queued,
    /** Tem parte com erro ou que nunca foi enviada: dá para continuar. */
    resumable: c.parts.some((p) => p.status === 'error' || (p.status === 'pending' && !p.hasFile)),
  };
};

/** Situação da leitura em uma etiqueta. */
function ReadingPill({ c }: { c: Catalog }) {
  const s = statusOf(c);
  if (s.complete) return <Pill tone="accent">completa</Pill>;
  if (s.queued) return <Pill tone="warn">{`lendo ${s.done}/${c.parts.length}`}</Pill>;
  return <Pill tone={s.errors ? 'danger' : 'warn'}>{`${s.done}/${c.parts.length} partes${s.errors ? ` · ${s.errors} erro(s)` : ''}`}</Pill>;
}

function CatalogList() {
  const { api, key, canWrite } = useBiz();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const list = useCatalogs();
  const usage = useQuery({ queryKey: [...key, 'ai-usage'], queryFn: api.aiUsage }).data;
  const [creating, setCreating] = useState(false);
  const [resuming, setResuming] = useState<Catalog | null>(null);
  const [dating, setDating] = useState<Catalog | null>(null);
  const del = useMutation({ mutationFn: (id: string) => api.deleteCatalog(id), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  const actions = (c: Catalog) => [
    { label: 'Ver produtos', to: `/loja/revistas/${c.id}` },
    { label: 'Continuar leitura', onSelect: () => setResuming(c), hidden: !canWrite || !statusOf(c).resumable },
    { label: 'Até quando vale', onSelect: () => setDating(c), hidden: !canWrite },
    { label: 'Excluir', danger: true, hidden: !canWrite, onSelect: () => confirm(`Excluir a revista “${c.title}” e o que foi lido dela?`) && del.mutate(c.id) },
  ];
  const rows = list.data ?? [];
  const current = rows.filter((c) => validityOf(c).active).length;
  return (
    <>
      {/* O ➕ do celular só traz para esta tela, então o botão de nova revista continua aparecendo no celular. */}
      <PageHeader
        title="Revistas"
        description={list.data ? [`${rows.length} revista(s)`, current ? `${current} em vigor` : null].filter(Boolean).join(' · ') : undefined}
        actions={
          canWrite && (
            <button type="button" onClick={() => setCreating(true)} className={primaryBtn}>
              <Plus aria-hidden className="size-4" strokeWidth={2.4} />
              Nova revista
            </button>
          )
        }
      />
      {usage && !usage.enabled && <Notice tone="info">A leitura por IA ainda não foi ligada. Sem ela, a revista não é lida.</Notice>}
      {(list.isError || del.isError) && <Notice tone="error">{errorMessage(list.error ?? del.error)}</Notice>}
      {creating && <NewCatalogModal onDone={(id) => (setCreating(false), id && navigate(`/loja/revistas/${id}`))} />}
      {resuming && <ResumeModal catalog={resuming} onDone={() => setResuming(null)} />}
      {dating && <CycleModal catalog={dating} onDone={() => setDating(null)} />}
      {list.isLoading ? (
        <Loading />
      ) : !rows.length ? (
        <Card>
          <Empty>Nenhuma revista ainda. Suba o PDF da revista do ciclo para ver as promoções ligadas aos seus produtos.</Empty>
        </Card>
      ) : (
        <>
          {/* Celular: linhas compactas; tocar abre os produtos da revista. */}
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card lg:hidden">
            {rows.map((c) => {
              const s = statusOf(c);
              return (
                <li key={c.id} className="flex items-center gap-1 pr-1.5">
                  <Link to={`/loja/revistas/${c.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3.5">
                    <BrandDot brand={c.brand} />
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate text-sm font-semibold text-ink">{c.title}</strong>
                      <span className="block truncate text-xs text-muted">{[c.cycleName, `${c.items} produtos`, `${c.promos} promoções`, `${c.linked} ligados`].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <ValidityPill c={c} />
                      {!s.complete && <ReadingPill c={c} />}
                    </span>
                  </Link>
                  <RowMenu label={`Ações de ${c.title}`} actions={actions(c)} />
                </li>
              );
            })}
          </ul>
          {/* Computador: tabela com menu ⋯. */}
          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-card px-2 lg:block">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Revista</th>
                  <th className={thClass}>Ciclo</th>
                  <th className={cx(thClass, 'text-right')}>Páginas</th>
                  <th className={cx(thClass, 'text-right')}>Produtos</th>
                  <th className={cx(thClass, 'text-right')}>Promoções</th>
                  <th className={cx(thClass, 'text-right')}>Ligados</th>
                  <th className={thClass}>Leitura</th>
                  <th className={thClass} />
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const s = statusOf(c);
                  return (
                    <tr key={c.id}>
                      <td className={tdClass}>
                        <Link to={`/loja/revistas/${c.id}`} className="flex items-center gap-2 font-semibold text-ink hover:underline">
                          <BrandDot brand={c.brand} />
                          {c.title}
                        </Link>
                        <span className="block text-xs text-muted">{formatDateTime(c.createdAt)}</span>
                      </td>
                      <td className={cx(tdClass, 'text-ink-2')}>
                        <span className="block">{c.cycleName ?? '—'}</span>
                        {canWrite && !c.cycleEnd ? (
                          <button type="button" className="text-xs font-semibold text-accent hover:underline" onClick={() => setDating(c)}>
                            Informar até quando vale
                          </button>
                        ) : (
                          <ValidityPill c={c} />
                        )}
                      </td>
                      <td className={cx(tdClass, 'text-right tabular-nums')}>{c.pages}</td>
                      <td className={cx(tdClass, 'text-right tabular-nums')}>{c.items}</td>
                      <td className={cx(tdClass, 'text-right tabular-nums')}>{c.promos}</td>
                      <td className={cx(tdClass, 'text-right tabular-nums')}>{c.linked}</td>
                      <td className={tdClass}>
                        <ReadingPill c={c} />
                        {!c.filesKept && <span className="ml-1 text-xs text-muted">PDF não guardado</span>}
                      </td>
                      <td className={cx(tdClass, 'text-right')}>
                        <RowMenu label={`Ações de ${c.title}`} actions={actions(c)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="px-3 pt-1 pb-3 text-xs text-muted">O PDF das 6 revistas mais recentes fica guardado para abrir a página; das mais antigas fica só a lista de produtos.</p>
          </div>
        </>
      )}
    </>
  );
}

// ---------- Produtos de uma revista ----------

function LinkModal({ item, brand, onDone }: { item: CatalogItem; brand: string; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const products = useQuery({ queryKey: [...key, 'products'], queryFn: api.products }).data ?? [];
  const [search, setSearch] = useState('');
  const candidates = products.filter((p) => p.active && p.kind === 'product');
  const suggested = matchProduct(item.name, candidates, { brand, code: item.code, limit: 5 })
    .map((m) => candidates.find((p) => p.id === m.productId))
    .filter((p): p is Product => Boolean(p));
  const found = search.trim().length >= 2 ? candidates.filter((p) => matchesSearch(search, p.name, p.sku, p.brand, ...(p.aliases ?? []))).slice(0, 30) : suggested;
  const link = useMutation({
    mutationFn: (productId: string) => api.linkCatalogItem(item.id, productId),
    onSuccess: () => (qc.invalidateQueries({ queryKey: key }), onDone()),
  });
  return (
    <Modal title="Ligar ao produto" onClose={onDone} tall>
      <div className="grid gap-3">
        <p className="text-sm text-ink-2">
          Na revista: <b className="text-ink">{item.name}</b>
          {item.code && ` · cód. ${item.code}`}
          {item.size && ` · ${item.size}`}
        </p>
        <Input type="search" placeholder="Buscar no cadastro…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar produto" />
        {!search && suggested.length > 0 && <p className="text-xs text-muted">Parecidos:</p>}
        <ul className="grid max-h-72 gap-1 overflow-y-auto">
          {found.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={link.isPending}
                onClick={() => link.mutate(p.id)}
                className="flex w-full items-center gap-2 rounded-xl border border-line px-3 py-2 text-left text-sm hover:border-accent"
              >
                <BrandDot brand={p.brand} />
                <span className="min-w-0 flex-1 truncate text-ink">{p.name}</span>
                <span className="text-xs text-muted">{[p.sku, p.priceCents !== null ? formatBRL(p.priceCents) : null].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
          {!found.length && <li className="text-sm text-muted">{search ? 'Nada encontrado.' : 'Nenhum parecido. Busque pelo nome ou cadastre o produto.'}</li>}
        </ul>
        <p className="text-xs text-muted">O nome da revista vira um “outro nome” do produto, e o código entra no cadastro se ele ainda não tiver.</p>
        {link.isError && <p className="text-sm text-danger">{errorMessage(link.error)}</p>}
      </div>
    </Modal>
  );
}

function CreateFromItemModal({ item, onDone }: { item: CatalogItem; onDone: () => void }) {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const [category, setCategory] = useState('');
  const create = useMutation({
    mutationFn: () => api.productFromCatalogItem(item.id, category || null),
    onSuccess: () => (qc.invalidateQueries({ queryKey: key }), onDone()),
  });
  const price = item.regularPriceCents ?? item.priceCents;
  return (
    <Modal
      title="Cadastrar produto"
      onClose={onDone}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancelar
          </Button>
          <Button type="button" loading={create.isPending} onClick={() => create.mutate()}>
            Cadastrar
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-sm text-ink-2">
          <b className="text-ink">{item.name}</b>
          {item.code && ` · cód. ${item.code}`}
          {item.size && ` · ${item.size}`}
          {price !== null && ` · preço de venda ${formatBRL(price)}`}
        </p>
        <Field label="Categoria">
          <Select className="w-full" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">—</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <p className="text-xs text-muted">O preço de venda é o preço normal da revista (o “de”, quando está em promoção). Custo e estoque você completa depois.</p>
        {create.isError && <p className="text-sm text-danger">{errorMessage(create.error)}</p>}
      </div>
    </Modal>
  );
}

type ItemFilter = 'promo' | 'all' | 'unlinked' | 'linked';

function PriceCell({ i }: { i: CatalogItem }) {
  return (
    <span className="grid text-right">
      <span className="font-semibold text-ink tabular-nums">{i.priceCents !== null ? formatBRL(i.priceCents) : '—'}</span>
      {i.regularPriceCents !== null && <span className="text-xs text-muted line-through tabular-nums">{formatBRL(i.regularPriceCents)}</span>}
    </span>
  );
}

function CatalogDetail({ id }: { id: string }) {
  const { api, key, canWrite } = useBiz();
  const qc = useQueryClient();
  const catalogs = useCatalogs();
  const catalog = catalogs.data?.find((c) => c.id === id);
  const queued = catalog ? statusOf(catalog).queued : 0;
  // Enquanto o servidor lê, os produtos aparecem conforme cada parte termina.
  const items = useQuery({ queryKey: [...key, 'catalogs', id, 'items'], queryFn: () => api.catalogItems(id), refetchInterval: queued ? 8000 : false });
  const [filter, setFilter] = useState<ItemFilter>('promo');
  const [search, setSearch] = useState('');
  const [linking, setLinking] = useState<CatalogItem | null>(null);
  const [creating, setCreating] = useState<CatalogItem | null>(null);
  const [resuming, setResuming] = useState(false);
  const [dating, setDating] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const opening = useRef(false);
  const all = items.data ?? [];
  const counts = useMemo(
    () => ({ promo: all.filter((i) => i.isPromo).length, all: all.length, unlinked: all.filter((i) => !i.productId).length, linked: all.filter((i) => i.productId).length }),
    [all],
  );
  const list = all.filter(
    (i) =>
      (filter === 'all' || (filter === 'promo' ? i.isPromo : filter === 'unlinked' ? !i.productId : Boolean(i.productId))) &&
      matchesSearch(search, i.name, i.code, i.promoText, i.productName),
  );
  const done = () => qc.invalidateQueries({ queryKey: key });
  const unlink = useMutation({ mutationFn: (itemId: string) => api.linkCatalogItem(itemId, null), onSuccess: done });
  const applyPrice = useMutation({ mutationFn: (itemId: string) => api.applyCatalogPrice(itemId), onSuccess: (r) => (setNote(`Preço atualizado para ${formatBRL(r.priceCents)}.`), done()) });
  const relink = useMutation({ mutationFn: () => api.relinkCatalog(id), onSuccess: (r) => (setNote(r.linked ? `${r.linked} item(ns) ligados sozinhos.` : 'Nenhum item novo para ligar.'), done()) });
  const rereadAll = useMutation({
    mutationFn: () => (askToNotify(), api.rereadCatalog(id, true)),
    onSuccess: (r) => (setNote(r.queued ? 'A revista inteira foi para a fila. O servidor lê sozinho e o app avisa quando terminar.' : 'O PDF desta revista não está mais guardado.'), done()),
  });
  const confirmReread = () =>
    confirm('Ler a revista inteira de novo? Os produtos dela são trocados pelos da nova leitura e ligados de novo aos produtos do cadastro (pelo código e pelo nome).') &&
    rereadAll.mutate();
  const generic = useMemo(() => all.filter((i) => isGenericName(i.name)), [all]);

  /** Abre a página no PDF guardado (a janela abre antes, para o navegador não bloquear). */
  const openPage = async (page: number | null) => {
    if (!catalog || page === null || opening.current) return;
    const part = catalog.parts.find((p) => p.firstPage <= page && page <= p.lastPage);
    if (!part?.hasFile) return setNote('O PDF dessa página não está guardado.');
    opening.current = true;
    const win = window.open('', '_blank');
    try {
      const blob = await api.catalogPartFile(id, part.part);
      const url = URL.createObjectURL(blob);
      const target = `${url}#page=${page - part.firstPage + 1}`;
      if (win) win.location.href = target;
      else window.location.href = target;
    } catch (e) {
      win?.close();
      setNote(errorMessage(e));
    } finally {
      opening.current = false;
    }
  };

  const actions = (i: CatalogItem) => [
    { label: 'Ver na revista', onSelect: () => void openPage(i.page), hidden: i.page === null },
    { label: 'Ligar a um produto', onSelect: () => setLinking(i), hidden: !canWrite || Boolean(i.productId) },
    { label: 'Cadastrar produto', onSelect: () => setCreating(i), hidden: !canWrite || Boolean(i.productId) },
    {
      label: 'Usar o preço da revista',
      onSelect: () => applyPrice.mutate(i.id),
      hidden: !canWrite || !i.productId || (i.regularPriceCents ?? i.priceCents) === null || (i.regularPriceCents ?? i.priceCents) === i.productPriceCents,
    },
    { label: 'Trocar o produto', onSelect: () => setLinking(i), hidden: !canWrite || !i.productId },
    { label: 'Desligar do produto', onSelect: () => unlink.mutate(i.id), hidden: !canWrite || !i.productId },
  ];

  if (catalogs.isLoading) return <Loading />;
  if (!catalog)
    return (
      <Card>
        <Empty>
          Revista não encontrada. <Link to="/loja/revistas">Voltar</Link>
        </Empty>
      </Card>
    );
  const s = statusOf(catalog);
  const error = items.error ?? unlink.error ?? applyPrice.error ?? relink.error ?? rereadAll.error;
  return (
    <>
      <PageHeader
        title={catalog.title}
        phoneTitle
        description={
          <>
            <Link to="/loja/revistas" className="text-accent hover:underline">
              ‹ Revistas
            </Link>{' '}
            · {catalog.brand}
            {catalog.cycleName && ` · ${catalog.cycleName}`} · {catalog.pages} pág. · {validityOf(catalog).label}
          </>
        }
        actions={
          canWrite && (
            <>
              {s.resumable && !s.queued && (
                <button type="button" className={outlineBtn} onClick={() => setResuming(true)}>
                  Continuar leitura ({s.done}/{catalog.parts.length})
                </button>
              )}
              {catalog.filesKept && !s.queued && s.done > 0 && (
                <button type="button" className={outlineBtn} disabled={rereadAll.isPending} onClick={confirmReread}>
                  Ler de novo
                </button>
              )}
              <button type="button" className={outlineBtn} disabled={relink.isPending} onClick={() => relink.mutate()}>
                {relink.isPending && <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
                Ligar sozinho
              </button>
            </>
          )
        }
      />
      {error && <Notice tone="error">{errorMessage(error)}</Notice>}
      {s.queued > 0 && (
        <div className="mb-3 grid gap-2 rounded-2xl border border-line bg-card px-3.5 py-3">
          <p className="text-sm font-semibold text-ink">Lendo a revista no servidor</p>
          <ReadingBar c={catalog} />
          <p className="text-xs text-muted">Pode sair desta tela: o app avisa quando terminar. Se a IA falhar, o servidor tenta de novo sozinho mais 3 vezes.</p>
        </div>
      )}
      {generic.length > 0 && !s.queued && (
        <Notice tone="warn">
          {generic.length} produto(s) ficaram com o nome incompleto (ex.: “{generic[0]!.name}”) e não aparecem quando você busca pelo nome.{' '}
          {canWrite && catalog.filesKept && (
            <button type="button" className="font-semibold underline" onClick={confirmReread}>
              Ler a revista de novo
            </button>
          )}
        </Notice>
      )}
      {s.errors > 0 && (
        <div className="mb-3 grid gap-2">
          <p className="text-sm font-semibold text-danger">{s.errors} parte(s) não foram lidas, mesmo tentando de novo. Corrija o motivo abaixo e use “Continuar leitura”.</p>
          <FailureList
            failures={catalog.parts
              .filter((p) => p.status === 'error')
              .map((p) => ({ pages: `páginas ${p.firstPage}–${p.lastPage}`, error: p.error ?? 'Falha na leitura.' }))}
          />
        </div>
      )}
      {note && (
        <Notice tone="info" onClose={() => setNote(null)}>
          {note}
        </Notice>
      )}
      {resuming && <ResumeModal catalog={catalog} onDone={() => (setResuming(false), done())} />}
      {linking && <LinkModal item={linking} brand={catalog.brand} onDone={() => setLinking(null)} />}
      {creating && <CreateFromItemModal item={creating} onDone={() => setCreating(null)} />}
      {dating && <CycleModal catalog={catalog} onDone={() => setDating(false)} />}
      {!catalog.cycleEnd && s.done > 0 && (
        <Notice tone="warn">
          Não deu para saber até quando esta revista vale. Sem a validade, os produtos dela não aparecem na venda nem no pedido.{' '}
          {canWrite && (
            <button type="button" className="font-semibold underline" onClick={() => setDating(true)}>
              Informar até quando vale
            </button>
          )}
        </Notice>
      )}
      <FilterBar
        search={<SearchField value={search} onChange={setSearch} placeholder="Nome, código ou oferta" label="Buscar na revista" />}
        chips={
          <Chips<ItemFilter>
            label="Filtrar itens"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'promo', label: 'Promoções', count: counts.promo },
              { value: 'all', label: 'Todos', count: counts.all },
              { value: 'unlinked', label: 'Sem produto', count: counts.unlinked },
              { value: 'linked', label: 'Ligados', count: counts.linked },
            ]}
          />
        }
      />
      {items.isLoading ? (
        <Loading />
      ) : !list.length ? (
        <Card>
          <Empty>{all.length ? 'Nada com esse filtro.' : 'Nenhum produto lido ainda.'}</Empty>
        </Card>
      ) : (
        <>
          {/* Celular: linhas compactas; tocar abre os detalhes da oferta ali mesmo. */}
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card lg:hidden">
            {list.map((i) => {
              const isOpen = expanded === i.id;
              const offer = [i.discountPct && `−${i.discountPct}%`, i.promoText].filter(Boolean).join(' · ');
              return (
                <li key={i.id}>
                  <div className={cx('flex items-center gap-1 pr-1.5', isOpen && 'bg-card-2')}>
                    <button type="button" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : i.id)} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3.5 text-left">
                      <span className="min-w-0 flex-1">
                        <strong className={cx('block text-sm font-semibold text-ink', !isOpen && 'truncate')}>{i.name}</strong>
                        <span className="block truncate text-xs">
                          {offer && <span className="font-semibold text-accent">{offer} · </span>}
                          <span className={i.productId ? 'text-muted' : 'text-warn'}>{i.productId ? `→ ${i.productName}` : 'sem produto ligado'}</span>
                        </span>
                      </span>
                      <PriceCell i={i} />
                    </button>
                    <RowMenu label={`Ações de ${i.name}`} actions={actions(i)} />
                  </div>
                  {isOpen && (
                    <div className="grid gap-2 border-t border-line bg-card-2/50 px-3.5 py-2.5 text-xs text-ink-2">
                      {(i.code || i.size || i.page !== null) && <span className="text-muted">{[i.code && `cód. ${i.code}`, i.size, i.page !== null && `pág. ${i.page}`].filter(Boolean).join(' · ')}</span>}
                      {(i.discountPct || i.promoText) && (
                        <span className="flex flex-wrap gap-1">
                          {i.discountPct && <Pill tone="accent">−{i.discountPct}%</Pill>}
                          {i.promoText && <Pill tone="warn">{i.promoText}</Pill>}
                        </span>
                      )}
                      <span className={i.productId ? '' : 'text-warn'}>
                        {i.productId ? `Produto: ${i.productName}${i.productPriceCents !== null ? ` (${formatBRL(i.productPriceCents)})` : ''}` : 'Sem produto do cadastro ligado.'}
                      </span>
                      <span className="flex flex-wrap gap-2">
                        {i.page !== null && (
                          <button type="button" className={smallOutlineBtn} onClick={() => void openPage(i.page)}>
                            Ver na revista
                          </button>
                        )}
                        {canWrite && !i.productId && (
                          <button type="button" className={smallOutlineBtn} onClick={() => setLinking(i)}>
                            Ligar a um produto
                          </button>
                        )}
                      </span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {/* Computador: tabela com menu ⋯. */}
          <div className="hidden overflow-x-auto rounded-2xl border border-line bg-card px-2 lg:block">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Pág.</th>
                  <th className={thClass}>Na revista</th>
                  <th className={thClass}>Oferta</th>
                  <th className={cx(thClass, 'text-right')}>Preço</th>
                  <th className={thClass}>Produto do cadastro</th>
                  <th className={thClass} />
                </tr>
              </thead>
              <tbody>
                {list.map((i) => (
                  <tr key={i.id}>
                    <td className={cx(tdClass, 'tabular-nums')}>
                      {i.page !== null ? (
                        <button type="button" className="text-accent hover:underline" onClick={() => void openPage(i.page)}>
                          {i.page}
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className={cx(tdClass, 'max-w-80')}>
                      <span className="block truncate text-ink" title={i.name}>
                        {i.name}
                      </span>
                      <span className="text-xs text-muted">{[i.code && `cód. ${i.code}`, i.size].filter(Boolean).join(' · ')}</span>
                    </td>
                    <td className={tdClass}>
                      <span className="flex flex-wrap gap-1">
                        {i.discountPct && <Pill tone="accent">−{i.discountPct}%</Pill>}
                        {i.promoText && (
                          <span className="max-w-48 truncate" title={i.promoText}>
                            <Pill tone="warn">{i.promoText}</Pill>
                          </span>
                        )}
                        {!i.isPromo && <span className="text-xs text-muted">—</span>}
                      </span>
                    </td>
                    <td className={cx(tdClass, 'text-right')}>
                      <PriceCell i={i} />
                    </td>
                    <td className={cx(tdClass, 'max-w-64')}>
                      {i.productId ? (
                        <span className="block truncate text-ink-2" title={i.productName ?? ''}>
                          {i.productName}
                          {i.productPriceCents !== null && <span className="ml-1 text-xs text-muted">({formatBRL(i.productPriceCents)})</span>}
                        </span>
                      ) : canWrite ? (
                        <button type="button" className="text-sm font-semibold text-accent hover:underline" onClick={() => setLinking(i)}>
                          Ligar…
                        </button>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </td>
                    <td className={cx(tdClass, 'text-right')}>
                      <RowMenu label={`Ações de ${i.name}`} actions={actions(i)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-3 pt-1 pb-3 text-xs text-muted">Preço: o “por” (o que a cliente paga agora); riscado, o “de”. O preço de venda do produto usa o “de”.</p>
          </div>
        </>
      )}
    </>
  );
}

export function Catalogs() {
  const { id } = useParams();
  return id ? <CatalogDetail key={id} id={id} /> : <CatalogList />;
}
