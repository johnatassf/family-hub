// Novidades: o que entrou em cada publicação, da mais nova para a mais antiga.
import { APP_VERSION, RELEASES } from '@familia/shared';
import { Card, PageHeader, Pill, formatDate } from '@familia/ui';
import { usePublicConfig } from '../lib/config';

export function Releases() {
  const config = usePublicConfig();
  const published = config.data?.version;
  return (
    <>
      <PageHeader
        title="Novidades"
        description={
          <>
            Você está na versão <b>{APP_VERSION}</b>.
            {published && published !== APP_VERSION && (
              <>
                {' '}
                Já existe a versão <b>{published}</b>:{' '}
                <button type="button" className="font-semibold text-accent hover:underline" onClick={() => window.location.reload()}>
                  atualizar agora
                </button>
                .
              </>
            )}
          </>
        }
      />
      <div className="grid max-w-3xl gap-4">
        {RELEASES.map((r) => (
          <Card key={r.version}>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-ink">Versão {r.version}</h2>
              {r.version === APP_VERSION && <Pill tone="accent">em uso</Pill>}
              <span className="text-sm text-muted">{formatDate(r.date)}</span>
            </div>
            <p className="mb-2 font-semibold text-ink-2">{r.title}</p>
            <ul className="grid list-disc gap-1.5 pl-5 text-sm text-ink-2">
              {r.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}
