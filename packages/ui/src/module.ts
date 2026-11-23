import type { ReactNode } from 'react';
import type { RouteObject } from 'react-router';

export interface NavItem {
  /** Caminho relativo ao basePath do módulo ('' = página inicial do módulo). */
  to: string;
  label: string;
  icon: ReactNode;
}

/** Um ambiente do seletor do menu (ex.: cada loja da pessoa). */
export interface Workspace {
  id: string;
  label: string;
  /** Detalhe ao lado do nome, ex.: o papel da pessoa ("Dona(o)"). */
  hint?: string;
  /** true para o ambiente que este módulo está mostrando agora. */
  active: boolean;
  /** Torna este o ambiente ativo do módulo (chamado antes de navegar para ele). */
  activate: () => void;
}

/** Contrato de um módulo no frontend: menu + rotas montadas em /<basePath>. */
export interface WebModule {
  id: string;
  title: string;
  basePath: string;
  nav: NavItem[];
  routes: RouteObject[];
  /**
   * Módulo com vários ambientes (ex.: uma entrada por loja): aparece no seletor de ambiente do menu.
   * Sem isso, o módulo faz parte do ambiente "Pessoal". É um hook: chamado em todo render do menu.
   */
  useWorkspaces?: (enabled: boolean) => Workspace[];
  /** Nome do grupo no seletor, ex.: "Empresas". */
  workspaceGroup?: string;
  /** Opção para criar um ambiente novo: rota relativa ao basePath, ex.: { label: '+ Criar nova loja', to: 'nova' }. */
  newWorkspace?: { label: string; to: string };
}
