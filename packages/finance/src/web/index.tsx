import { ArrowLeftRight, CalendarClock, ChartPie, CreditCard, LayoutDashboard, ListChecks, Plug, Repeat, Target, type WebModule } from '@familia/ui';

/** Páginas carregadas sob demanda: o login não baixa a biblioteca de gráficos. */
export const financeWebModule: WebModule = {
  id: 'finance',
  title: 'Finanças da família',
  basePath: 'financeiro',
  nav: [
    { to: '', label: 'Visão geral', icon: <LayoutDashboard /> },
    { to: 'planejamento', label: 'Planejamento', icon: <ChartPie /> },
    { to: 'fixos', label: 'Gastos fixos', icon: <Repeat /> },
    { to: 'parcelas', label: 'Parcelas', icon: <CalendarClock /> },
    { to: 'metas', label: 'Metas', icon: <Target /> },
    { to: 'transacoes', label: 'Transações', icon: <ArrowLeftRight /> },
    { to: 'revisar', label: 'Revisar', icon: <ListChecks /> },
    { to: 'contas', label: 'Contas e cartões', icon: <CreditCard /> },
    { to: 'conexoes', label: 'Conexões', icon: <Plug /> },
  ],
  routes: [
    { index: true, lazy: async () => ({ Component: (await import('./pages/Overview')).Overview }) },
    { path: 'planejamento', lazy: async () => ({ Component: (await import('./pages/Planning')).Planning }) },
    { path: 'fixos', lazy: async () => ({ Component: (await import('./pages/Fixed')).Fixed }) },
    { path: 'parcelas', lazy: async () => ({ Component: (await import('./pages/Installments')).Installments }) },
    { path: 'metas', lazy: async () => ({ Component: (await import('./pages/Goals')).Goals }) },
    { path: 'transacoes', lazy: async () => ({ Component: (await import('./pages/Transactions')).Transactions }) },
    { path: 'revisar', lazy: async () => ({ Component: (await import('./pages/Transactions')).Review }) },
    { path: 'contas', lazy: async () => ({ Component: (await import('./pages/Accounts')).Accounts }) },
    { path: 'conexoes', lazy: async () => ({ Component: (await import('./pages/Connections')).Connections }) },
  ],
};
