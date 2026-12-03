import { Card, PageHeader, Segmented } from '@familia/ui';
import { useBiz } from '../context';
import { THEME_LABEL, type ThemeMode, setThemeMode, useThemeMode } from '../theme';
import { Access } from './Access';

/** Configurações da loja: aparência (neste aparelho) e quem tem acesso. */
export function Config() {
  const { business } = useBiz();
  const mode = useThemeMode();
  return (
    <>
      <PageHeader eyebrow={business.name} title="Configurações" />
      <Card title="Aparência">
        <p className="mb-3 text-sm text-muted">Vale só neste aparelho. “Automático” segue o modo claro ou escuro do celular ou do computador.</p>
        <Segmented<ThemeMode>
          label="Tema"
          value={mode}
          onChange={setThemeMode}
          options={(Object.keys(THEME_LABEL) as ThemeMode[]).map((m) => ({ value: m, label: THEME_LABEL[m] }))}
        />
      </Card>
      <Access embedded />
    </>
  );
}
