import { useQuery } from '@tanstack/react-query';
import { Card, PageHeader, Pill, Segmented } from '@familia/ui';
import { useBiz } from '../context';
import { THEME_LABEL, type ThemeMode, setThemeMode, useThemeMode } from '../theme';
import { Access } from './Access';
import { BrandsCard, CyclesCard, RulesCard } from './StoreSetup';
import { WhatsAppCard } from './WhatsAppSetup';

/** Leitura da nota por IA: se está ligada e quanto custou no mês. */
function AiCard() {
  const { api, key } = useBiz();
  const usage = useQuery({
    queryKey: [...key, 'ai-usage'],
    queryFn: api.aiUsage,
  }).data;
  if (!usage) return null;
  return (
    <Card title="Leitura por IA (nota e revista)" actions={<Pill tone={usage.enabled ? 'accent' : 'neutral'}>{usage.enabled ? 'Ligada' : 'Desligada'}</Pill>}>
      {usage.enabled ? (
        <p className="text-sm text-ink-2">
          Este mês: <b className="text-ink">{usage.readings}</b> nota(s) e <b className="text-ink">{usage.catalogParts}</b> parte(s) de revista lidas, cerca de <b className="text-ink">US$ {usage.usd.toFixed(2)}</b>.
        </p>
      ) : (
        <p className="text-sm text-muted">Sem a chave da IA, a conferência do pedido que chegou é feita marcando os itens à mão e a revista não é lida.</p>
      )}
    </Card>
  );
}

/** Configurações da loja: marcas, ciclos, regras de clientes, aparência (neste aparelho), WhatsApp, IA e quem tem acesso. */
export function Config() {
  const { business } = useBiz();
  const mode = useThemeMode();
  return (
    <>
      <PageHeader title="Configurações" description={business.name} />
      <div className="grid gap-4">
        <BrandsCard />
        <CyclesCard />
        <RulesCard />
        <Card title="Aparência">
          <p className="mb-3 text-sm text-muted">Vale só neste aparelho. “Automático” segue o modo claro ou escuro do celular ou do computador.</p>
          <Segmented<ThemeMode>
            label="Tema"
            value={mode}
            onChange={setThemeMode}
            options={(Object.keys(THEME_LABEL) as ThemeMode[]).map((m) => ({
              value: m,
              label: THEME_LABEL[m],
            }))}
          />
        </Card>
        <WhatsAppCard />
        <AiCard />
      </div>
      <Access embedded />
    </>
  );
}
