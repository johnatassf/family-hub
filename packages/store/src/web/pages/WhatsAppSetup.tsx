// Configurações → WhatsApp (#25): estado do conector que roda no computador, a chave dele (só a dona gera)
// e como ligar. A chave aparece uma vez só; a plataforma guarda apenas o resumo (hash) dela.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Card, Copy, KeyRound, Notice, Pill, Unplug, errorMessage } from '@familia/ui';
import type { WaLink } from '../../shared';
import { useBiz } from '../context';

const when = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

function statusPill(l: WaLink) {
  if (!l.configured) return <Pill tone="neutral">Não conectado</Pill>;
  if (l.status === 'logged_out') return <Pill tone="danger">Desconectado no celular</Pill>;
  if (!l.online) return <Pill tone="warn">Conector desligado</Pill>;
  if (l.status === 'qr') return <Pill tone="warn">Esperando ler o QR</Pill>;
  if (l.status === 'online') return <Pill tone="accent">Ligado</Pill>;
  return <Pill tone="neutral">Conectando…</Pill>;
}

export function WhatsAppCard() {
  const { api, key, business } = useBiz();
  const qc = useQueryClient();
  const owner = business.role === 'owner';
  const link = useQuery({ queryKey: [...key, 'whatsapp'], queryFn: api.whatsapp, refetchInterval: 20_000 });
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: [...key, 'whatsapp'] });
  const gen = useMutation({ mutationFn: api.whatsappKey, onSuccess: (r) => (setSecret(r.key), setCopied(false), refresh()) });
  const remove = useMutation({ mutationFn: api.removeWhatsapp, onSuccess: () => (setSecret(null), refresh()) });
  const l = link.data;
  if (!l) return null;

  return (
    <Card title="WhatsApp" actions={statusPill(l)}>
      <div className="grid gap-3 text-sm">
        <p className="text-ink-2">
          Liga o seu WhatsApp à loja: as conversas com as <b className="text-ink">clientes cadastradas</b> (últimos {l.historyDays} dias) aparecem na ficha de cada uma, dá para responder daqui e
          transformar a conversa em pedido. Quem faz a ponte é um programinha que fica rodando no seu computador.
        </p>
        {l.configured && (
          <p className="text-muted">
            {l.phone && (
              <>
                Número: <b className="text-ink">+{l.phone}</b> ·{' '}
              </>
            )}
            {l.lastSeenAt ? `Último sinal do conector: ${when(l.lastSeenAt)}` : 'O conector ainda não deu sinal.'}
          </p>
        )}

        {secret && (
          <Notice tone="info">
            <span className="block font-semibold">Chave do conector (aparece só agora):</span>
            <span className="mt-1 flex flex-wrap items-center gap-2">
              <code className="rounded bg-card px-2 py-1 font-mono text-xs break-all text-ink">{secret}</code>
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigator.clipboard?.writeText(secret).then(() => setCopied(true))}
              >
                <Copy aria-hidden className="mr-1.5 size-3.5" />
                {copied ? 'Copiada' : 'Copiar'}
              </Button>
            </span>
          </Notice>
        )}

        <details className="rounded-xl border border-line p-3" open={!l.configured || Boolean(secret)}>
          <summary className="cursor-pointer font-semibold text-ink">Como ligar no computador</summary>
          <ol className="mt-2 grid list-decimal gap-1.5 pl-5 text-ink-2">
            <li>Precisa do Node.js 22.13 ou mais novo (Windows, Mac ou Linux) e da pasta do projeto.</li>
            <li>
              Gere a chave aqui embaixo e crie o arquivo <code className="font-mono text-xs">apps/whatsapp-bridge/.env</code> com <code className="font-mono text-xs">FAMILIA_KEY=a-chave</code>.
            </li>
            <li>
              No terminal, na pasta do projeto: <code className="font-mono text-xs">npm run whatsapp</code>.
            </li>
            <li>No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho, e leia o QR que aparece no terminal.</li>
            <li>Deixe o programa aberto. Desligado, as mensagens enviadas daqui ficam na fila e saem quando ele voltar.</li>
          </ol>
        </details>

        <p className="text-xs text-muted">
          Para não parecer robô: só sai mensagem que alguém escreveu aqui, uma de cada vez, com pausa entre elas e “digitando…”, no máximo 20 por hora e 60 por dia. O conector não marca
          mensagens como lidas nem deixa você “online”. Conversas com quem não é cliente cadastrada ficam só no seu computador. Este não é o WhatsApp oficial para empresas: use com moderação.
        </p>

        {owner ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={l.configured ? 'outline' : 'primary'} loading={gen.isPending} onClick={() => gen.mutate()}>
              <KeyRound aria-hidden className="mr-1.5 size-4" />
              {l.configured ? 'Gerar nova chave' : 'Gerar chave do conector'}
            </Button>
            {l.configured && (
              <Button
                size="sm"
                variant="ghost"
                loading={remove.isPending}
                onClick={() => {
                  if (confirm('Desconectar o WhatsApp da loja? A chave atual para de valer. As mensagens já gravadas continuam nas fichas.')) remove.mutate();
                }}
              >
                <Unplug aria-hidden className="mr-1.5 size-4" />
                Desconectar
              </Button>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted">Só a dona da loja gera a chave do conector.</p>
        )}
        {l.configured && owner && <p className="text-xs text-muted">Gerar uma chave nova invalida a anterior: atualize o arquivo .env do computador.</p>}
        {(gen.isError || remove.isError) && <p className="text-danger">{errorMessage(gen.error ?? remove.error)}</p>}
      </div>
    </Card>
  );
}
