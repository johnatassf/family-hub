// Tema da loja: claro (padrão), escuro ou automático (segue o aparelho). Fica salvo no aparelho.
// Só vale enquanto a loja está aberta: as finanças continuam com o tema delas.
import { useEffect, useSyncExternalStore } from 'react';

export type ThemeMode = 'claro' | 'escuro' | 'auto';
export const THEME_LABEL: Record<ThemeMode, string> = { claro: 'Claro', escuro: 'Escuro', auto: 'Automático' };

const KEY = 'familia:loja-tema';
const listeners = new Set<() => void>();
let memory: ThemeMode = 'claro';

const isMode = (v: unknown): v is ThemeMode => v === 'claro' || v === 'escuro' || v === 'auto';

function readMode(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    return isMode(v) ? v : memory;
  } catch {
    return memory;
  }
}

export function setThemeMode(mode: ThemeMode) {
  memory = mode;
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // sem armazenamento: vale só enquanto a aba estiver aberta
  }
  listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useThemeMode = () => useSyncExternalStore(subscribe, readMode, () => 'claro' as ThemeMode);

const DARK_QUERY = '(prefers-color-scheme: dark)';
const subscribeDark = (listener: () => void) => {
  const mq = window.matchMedia?.(DARK_QUERY);
  mq?.addEventListener('change', listener);
  return () => mq?.removeEventListener('change', listener);
};
const prefersDark = () => window.matchMedia?.(DARK_QUERY).matches ?? false;

/** Liga o tema da loja em <html data-theme> enquanto o componente estiver na tela. */
export function useStoreTheme() {
  const mode = useThemeMode();
  const systemDark = useSyncExternalStore(subscribeDark, prefersDark, () => false);
  const theme = mode === 'escuro' || (mode === 'auto' && systemDark) ? 'loja-escuro' : 'loja-claro';
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const previousColor = meta?.content;
    if (meta) meta.content = theme === 'loja-claro' ? '#ffffff' : '#231d1e';
    return () => {
      delete root.dataset.theme;
      if (meta && previousColor !== undefined) meta.content = previousColor;
    };
  }, [theme]);
}
