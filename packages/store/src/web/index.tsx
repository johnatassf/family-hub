import { Navigate } from 'react-router';
import type { WebModule } from '@familia/ui';
import { useStoreWorkspaces } from './active';
import { NewBusiness, StoreGate } from './context';
import { StoreFrame } from './frame';

/**
 * Loja (revenda multimarcas). Páginas sob demanda; o portão carrega a loja ativa.
 * Celular: menu inferior (Início · Clientes · ➕ · Pedidos · Mais). Computador: este menu lateral.
 * Nenhuma rota antiga some: /loja/acesso leva para Configurações.
 */
export const storeWebModule: WebModule = {
  id: 'store',
  title: 'Loja',
  basePath: 'loja',
  nav: [
    { to: '', label: 'Início', icon: '⌂' },
    { to: 'clientes', label: 'Clientes', icon: '☺' },
    { to: 'vender', label: 'Nova venda', icon: '＋' },
    { to: 'pedidos', label: 'Pedidos', icon: '☰' },
    { to: 'vendas', label: 'Vendas', icon: '≡' },
    { to: 'receber', label: 'A receber (fiado)', icon: '⇣' },
    { to: 'produtos', label: 'Produtos e kits', icon: '⬚' },
    { to: 'revistas', label: 'Revistas', icon: '▤' },
    { to: 'relatorios', label: 'Relatórios', icon: '▦' },
    { to: 'boletos', label: 'Boletos', icon: '⇡' },
    { to: 'config', label: 'Configurações', icon: '⚙' },
  ],
  // Cada loja da pessoa é um ambiente no seletor do menu (Pessoal | Loja A | Loja B | + nova).
  useWorkspaces: useStoreWorkspaces,
  workspaceGroup: 'Empresas',
  newWorkspace: { label: '+ Criar nova loja', to: 'nova' },
  routes: [
    {
      element: <StoreFrame />,
      children: [
        { path: 'nova', element: <NewBusiness /> },
        {
          element: <StoreGate />,
          children: [
            { index: true, lazy: async () => ({ Component: (await import('./pages/Dashboard')).Dashboard }) },
            { path: 'vender', lazy: async () => ({ Component: (await import('./pages/Pos')).Pos }) },
            { path: 'pedidos', lazy: async () => ({ Component: (await import('./pages/Orders')).Orders }) },
            { path: 'vendas', lazy: async () => ({ Component: (await import('./pages/Sales')).Sales }) },
            { path: 'receber', lazy: async () => ({ Component: (await import('./pages/Receivables')).Receivables }) },
            { path: 'clientes', lazy: async () => ({ Component: (await import('./pages/Customers')).Customers }) },
            { path: 'clientes/:cid', lazy: async () => ({ Component: (await import('./pages/Customers')).Customers }) },
            { path: 'produtos', lazy: async () => ({ Component: (await import('./pages/Products')).Products }) },
            { path: 'revistas', lazy: async () => ({ Component: (await import('./pages/Catalogs')).Catalogs }) },
            { path: 'revistas/:id', lazy: async () => ({ Component: (await import('./pages/Catalogs')).Catalogs }) },
            { path: 'relatorios', lazy: async () => ({ Component: (await import('./pages/Reports')).Reports }) },
            { path: 'boletos', lazy: async () => ({ Component: (await import('./pages/Payables')).Payables }) },
            { path: 'mais', lazy: async () => ({ Component: (await import('./pages/More')).More }) },
            { path: 'config', lazy: async () => ({ Component: (await import('./pages/Config')).Config }) },
            { path: 'acesso', element: <Navigate to="/loja/config" replace /> },
          ],
        },
      ],
    },
  ],
};
