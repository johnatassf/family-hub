// Aviso de revista pronta (#29): a leitura é feita no servidor, então o app consulta de tempos em tempos enquanto
// há partes na fila e, quando a revista termina, mostra um aviso em qualquer tela da loja. Com o app em segundo plano
// (outra aba, minimizado) e a permissão dada, vira notificação do aparelho. O aviso some para todos ao ser visto.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router';
import type { CatalogNews } from '../shared';
import { useBiz } from './context';

type Finished = CatalogNews['finished'][number];

const summary = (c: Finished) =>
  [`${c.items} produto(s)`, c.promos ? `${c.promos} promoção(ões)` : null, c.errors ? `${c.errors} parte(s) não foram lidas` : null].filter(Boolean).join(' · ');

/** Notificação do aparelho, só com o app escondido (com ele na frente, o aviso na tela basta). */
async function notifyDevice(c: Finished, url: string) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || document.visibilityState !== 'hidden') return;
  const title = `Revista pronta: ${c.title}`;
  const options = { body: summary(c), tag: `revista-${c.id}`, icon: '/icons/icon-192.png', data: { url } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return void (await reg.showNotification(title, options));
    const n = new Notification(title, options);
    n.onclick = () => (window.focus(), window.location.assign(url));
  } catch {
    // Sem notificação (navegador não deixa): fica o aviso na tela.
  }
}

export function CatalogNewsBanner() {
  const { api, key } = useBiz();
  const qc = useQueryClient();
  const { pathname } = useLocation();
  const news = useQuery({
    queryKey: [...key, 'catalog-news'],
    queryFn: api.catalogNews,
    // Com parte na fila, consulta a cada 15 s; sem nada lendo, só ao voltar para o app (padrão do React Query).
    refetchInterval: (q) => (q.state.data?.reading ? 15_000 : false),
  });
  const seen = useMutation({
    mutationFn: (id: string) => api.markCatalogSeen(id),
    onSettled: () => qc.invalidateQueries({ queryKey: [...key, 'catalog-news'] }),
  });
  const finished = news.data?.finished ?? [];
  const reading = news.data?.reading ?? 0;

  // Terminou alguma leitura (ou a fila andou): atualiza as listas de revistas e de ofertas.
  const last = useRef<string | null>(null);
  useEffect(() => {
    const sig = `${reading}:${finished.map((c) => c.id).join(',')}`;
    if (last.current !== null && last.current !== sig) qc.invalidateQueries({ queryKey: key });
    last.current = sig;
  }, [reading, finished, qc, key]);

  // Notificação do aparelho, uma vez por revista.
  const notified = useRef(new Set<string>());
  useEffect(() => {
    for (const c of finished) {
      if (notified.current.has(c.id)) continue;
      notified.current.add(c.id);
      void notifyDevice(c, `/loja/revistas/${c.id}`);
    }
  }, [finished]);

  // Abriu a própria revista: o aviso dela já foi visto.
  const here = finished.find((c) => pathname === `/loja/revistas/${c.id}`);
  const hereId = here?.id;
  const markSeen = seen.mutate;
  useEffect(() => {
    if (hereId) markSeen(hereId);
  }, [hereId, markSeen]);

  const show = finished.filter((c) => c.id !== here?.id).slice(0, 2);
  if (!show.length) return null;
  return (
    <div className="fixed inset-x-3 bottom-20 z-40 grid gap-2 lg:inset-x-auto lg:right-6 lg:bottom-6 lg:w-96" role="status" aria-live="polite">
      {show.map((c) => (
        <div key={c.id} className="flex items-start gap-3 rounded-2xl border border-line-strong bg-card px-4 py-3 shadow-lg">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">
              {c.errors ? 'Revista lida, com partes faltando' : 'Revista pronta'}: <span className="break-words">{c.title}</span>
            </p>
            <p className={c.errors ? 'text-xs text-warn-ink' : 'text-xs text-muted'}>{summary(c)}</p>
            <Link to={`/loja/revistas/${c.id}`} className="mt-1 inline-block text-xs font-semibold text-accent hover:underline" onClick={() => seen.mutate(c.id)}>
              Ver os produtos
            </Link>
          </div>
          <button type="button" aria-label="Fechar aviso" className="-mr-1 rounded-md px-1.5 text-lg leading-none text-muted hover:text-ink" onClick={() => seen.mutate(c.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
