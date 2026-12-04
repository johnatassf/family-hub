import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { APP_VERSION, type HouseholdSummary, type Me, ROLE_LABEL } from '@familia/shared';
import {
  ApiError,
  ChevronRight,
  ChevronsUpDown,
  Gem,
  Loading,
  LogOut,
  Menu,
  SessionContext,
  ShieldCheck,
  Sparkles,
  UsersRound,
  type WebModule,
  type Workspace,
  X,
  apiFetch,
  cx,
  getActiveHousehold,
  onApiError,
  setActiveHousehold,
} from '@familia/ui';
import { signOut } from './lib/auth';
import { usePublicConfig } from './lib/config';
import { InstallBanner } from './lib/install';
import { webModules } from './modules';
import { AuthShell } from './pages/AuthShell';

const fetchMe = () =>
  apiFetch<Me>('/api/me').catch((e) => {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  });

// Item do menu: ícone de traço fino; o ativo ganha fundo suave, cor de destaque e um filete na borda do menu.
const linkClass = ({ isActive }: { isActive: boolean }) =>
  cx(
    'group relative flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors',
    "before:absolute before:top-1/2 before:-left-3 before:h-5 before:w-1 before:-translate-y-1/2 before:rounded-r-full before:bg-accent before:transition-opacity before:content-['']",
    isActive ? 'active bg-accent-soft text-accent before:opacity-100' : 'text-ink-2 before:opacity-0 hover:bg-card-2 hover:text-ink',
  );

/** Marca do app: quadradinho com degradê na cor de destaque. */
function BrandMark({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cx('grid shrink-0 place-items-center rounded-xl bg-linear-to-br from-accent to-accent/60 text-accent-ink shadow-md shadow-accent/25', className ?? 'size-9')}>
      <Gem className="size-[55%]" strokeWidth={2} />
    </span>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');

interface NavEntry {
  to: string;
  label: string;
  icon: ReactNode;
  /** Só fica ativo no caminho exato (a página inicial de cada área). */
  end?: boolean;
}

interface NavGroup {
  id: string;
  title: string;
  items: NavEntry[];
}

// ---------- Ambientes: "Pessoal" (módulos sem ambientes próprios) e um por loja ----------

const PERSONAL = 'pessoal';
const ENV_KEY = 'familia:ambiente';

/** Módulos que formam o ambiente "Pessoal" (hoje: Finanças da família). */
const personalModules = webModules.filter((m) => !m.useWorkspaces);
/** Módulos com vários ambientes (hoje: Empresa, uma entrada por loja). */
const workspaceModules = webModules.filter((m) => m.useWorkspaces);

const isUnder = (m: WebModule, path: string) => path === `/${m.basePath}` || path.startsWith(`/${m.basePath}/`);

function readEnv() {
  try {
    return localStorage.getItem(ENV_KEY) ?? PERSONAL;
  } catch {
    return PERSONAL;
  }
}

function saveEnv(env: string) {
  try {
    localStorage.setItem(ENV_KEY, env);
  } catch {
    // sem armazenamento: só não lembra na próxima visita
  }
}

const moduleGroup = (m: WebModule, title = m.title): NavGroup => ({
  id: m.id,
  title,
  items: m.nav.map((n) => ({ to: `/${m.basePath}${n.to ? `/${n.to}` : ''}`, label: n.label, icon: n.icon, end: n.to === '' })),
});

const matches = (item: NavEntry, path: string) => path === item.to || (!item.end && path.startsWith(`${item.to}/`));
const inGroup = (g: NavGroup, path: string) => g.items.some((i) => path === i.to || path.startsWith(`${i.to}/`));

/** Item do menu da página atual (o caminho mais específico), para o título da barra do celular. */
function currentItem(groups: NavGroup[], path: string) {
  return groups
    .flatMap((g) => g.items)
    .filter((i) => matches(i, path))
    .sort((a, b) => b.to.length - a.to.length)[0];
}

/** Menu agrupado: cada área abre e fecha; a área da página atual abre sozinha. */
function SidebarNav({ groups }: { groups: NavGroup[] }) {
  const { pathname } = useLocation();
  const active = groups.find((g) => inGroup(g, pathname))?.id;
  const [open, setOpen] = useState<Set<string>>(() => new Set(active ? [active] : []));

  useEffect(() => {
    if (active) setOpen((prev) => (prev.has(active) ? prev : new Set(prev).add(active)));
  }, [active]);

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <nav aria-label="Menu principal" className="grid gap-1">
      {groups.map((g) => {
        const expanded = groups.length === 1 || open.has(g.id);
        return (
          <div key={g.id}>
            <button
              type="button"
              onClick={() => toggle(g.id)}
              aria-expanded={expanded}
              aria-controls={`menu-${g.id}`}
              className={cx(
                'flex w-full items-center justify-between gap-2 rounded-lg px-3 pt-3 pb-1.5 text-left text-[11px] font-semibold tracking-wider uppercase transition-colors hover:text-ink',
                g.id === active ? 'text-ink-2' : 'text-muted',
              )}
            >
              <span className="truncate">{g.title}</span>
              <ChevronRight aria-hidden className={cx('size-3.5 transition-transform duration-200', expanded && 'rotate-90')} strokeWidth={2.25} />
            </button>
            {expanded && (
              <div id={`menu-${g.id}`} className="mb-1 grid gap-0.5">
                {g.items.map((i) => (
                  <NavLink key={i.to} to={i.to} end={i.end} className={linkClass}>
                    <span aria-hidden className="grid size-5 shrink-0 place-items-center text-muted transition-colors group-hover:text-ink group-[.active]:text-accent [&>svg]:size-[18px] [&>svg]:stroke-[1.75]">
                      {i.icon}
                    </span>
                    <span className="truncate">{i.label}</span>
                  </NavLink>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

/** Seletor de ambiente: Pessoal | cada loja (com o papel da pessoa) | + Criar nova loja. */
function EnvSwitcher(props: { value: string; spaces: { module: WebModule; items: Workspace[] }[]; onChange: (value: string) => void }) {
  return (
    <label className="relative mt-4 block">
      <span className="sr-only">Ambiente</span>
      <span aria-hidden className="pointer-events-none absolute top-2 left-3 text-[10px] leading-none font-semibold tracking-wider text-muted uppercase">
        Ambiente
      </span>
      <select
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        className="w-full cursor-pointer appearance-none truncate rounded-xl border border-line bg-card pt-5.5 pr-9 pb-2 pl-3 text-sm font-semibold text-ink shadow-sm transition-colors hover:border-line-strong focus:border-accent focus:outline-none"
      >
        <option value={PERSONAL}>Pessoal</option>
        {props.spaces.map(({ module, items }) => (
          <optgroup key={module.id} label={module.workspaceGroup ?? module.title}>
            {items.map((ws) => (
              <option key={ws.id} value={`${module.id}:${ws.id}`}>
                {ws.label}
                {ws.hint ? ` · ${ws.hint}` : ''}
              </option>
            ))}
            {module.newWorkspace && <option value={`new:${module.id}`}>{module.newWorkspace.label}</option>}
          </optgroup>
        ))}
      </select>
      <ChevronsUpDown aria-hidden className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted" />
    </label>
  );
}

/** Versão que está rodando e o link para as novidades; avisa quando já tem uma mais nova publicada. */
function VersionLink({ onNavigate }: { onNavigate?: () => void }) {
  const config = usePublicConfig();
  const outdated = Boolean(config.data?.version && config.data.version !== APP_VERSION);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-muted">
      <Link to="/novidades" onClick={onNavigate} className="inline-flex items-center gap-1.5 rounded-md hover:text-ink">
        <Sparkles aria-hidden className="size-3.5" />
        Versão {APP_VERSION} · Novidades
      </Link>
      {outdated && (
        <button type="button" onClick={() => window.location.reload()} className="rounded-full bg-accent px-2.5 py-0.5 font-semibold text-accent-ink shadow-sm">
          Atualizar para {config.data!.version}
        </button>
      )}
    </div>
  );
}

/** Conteúdo do menu lateral: igual no computador (fixo) e no celular (gaveta). */
function Sidebar(props: {
  me: Me;
  household: HouseholdSummary;
  groups: NavGroup[];
  switcher: ReactNode;
  onSwitchHousehold: (id: string) => void;
  onLogout: () => void;
  onClose?: () => void;
}) {
  const { me, household, groups, switcher, onSwitchHousehold, onLogout, onClose } = props;
  const config = usePublicConfig();
  return (
    <>
      <div className="px-4 pt-5 pb-3">
        <div className="flex items-center gap-3">
          <BrandMark />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] leading-tight font-bold text-ink">{config.data?.appName ?? 'Família'}</div>
            {me.households.length > 1 ? (
              <select
                aria-label="Família ativa"
                value={household.id}
                onChange={(e) => onSwitchHousehold(e.target.value)}
                className="-ml-1 max-w-full cursor-pointer truncate rounded-md bg-transparent px-1 text-xs text-muted hover:text-ink"
              >
                {me.households.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="truncate text-xs text-muted">{household.name}</div>
            )}
          </div>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Fechar menu" className="-mr-1 grid size-9 place-items-center rounded-xl text-muted hover:bg-card-2 hover:text-ink">
              <X className="size-5" />
            </button>
          )}
        </div>
        {switcher}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <SidebarNav groups={groups} />
      </div>
      <div className="m-3 rounded-2xl border border-line bg-card/60 p-3 text-xs">
        <div className="flex items-center gap-3">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-soft text-[13px] font-bold text-accent">
            {initials(me.user.name) || '?'}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-ink">{me.user.name}</div>
            <div className="truncate text-muted">{ROLE_LABEL[household.role]}</div>
          </div>
          <button type="button" onClick={onLogout} aria-label="Sair" title="Sair" className="grid size-9 place-items-center rounded-xl text-muted hover:bg-card-2 hover:text-danger">
            <LogOut className="size-[18px]" strokeWidth={1.75} />
          </button>
        </div>
        <VersionLink onNavigate={onClose} />
      </div>
    </>
  );
}

/** Área autenticada: exige sessão, família e (para dono/admin) 2FA ativo. */
export function Layout() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe, staleTime: 60_000 });

  useEffect(
    () =>
      onApiError((e) => {
        if (e.status === 401) qc.setQueryData(['me'], null);
        if (e.code === 'TWO_FACTOR_REQUIRED') {
          qc.invalidateQueries({ queryKey: ['me'] });
          navigate('/seguranca');
        }
        if (e.code === 'NO_HOUSEHOLD') {
          setActiveHousehold(null);
          qc.invalidateQueries({ queryKey: ['me'] });
        }
      }),
    [qc, navigate],
  );

  if (me.isLoading) return <Loading label="Abrindo…" />;
  if (me.isError) return <AuthShell title="Não foi possível carregar">Tente recarregar a página.</AuthShell>;
  if (!me.data) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;

  const data = me.data;
  const logout = async () => {
    await signOut().catch(() => undefined);
    setActiveHousehold(null);
    qc.clear();
    navigate('/login', { replace: true });
  };

  if (!data.households.length) {
    return (
      <AuthShell title="Aguardando convite" subtitle={`Você entrou como ${data.user.email}.`}>
        <p className="text-sm text-ink-2">Sua conta ainda não participa de nenhuma família. Peça para alguém da família enviar um convite para este e-mail.</p>
        <button onClick={logout} className="mt-6 text-sm text-accent hover:underline">
          Sair
        </button>
      </AuthShell>
    );
  }

  const stored = getActiveHousehold();
  const household = data.households.find((h) => h.id === stored) ?? data.households[0]!;
  if (household.id !== stored) setActiveHousehold(household.id);

  if (data.twoFactorRequired && location.pathname !== '/seguranca') return <Navigate to="/seguranca" replace />;

  return <AppShell me={data} household={household} onLogout={logout} />;
}

/** Moldura do app logado: menu (com ambientes), barra do celular e conteúdo. */
function AppShell({ me, household, onLogout }: { me: Me; household: HouseholdSummary; onLogout: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const config = usePublicConfig();
  const unlocked = !me.twoFactorRequired;
  // Menu lateral do celular (gaveta). No computador o menu fica sempre visível.
  const [menuOpen, setMenuOpen] = useState(false);

  // Ambientes de cada módulo (ex.: as lojas). A lista de módulos é fixa, então a ordem dos hooks não muda.
  const spaces = workspaceModules.map((module) => ({ module, items: module.useWorkspaces!(unlocked) }));

  // Ambiente atual: o da página aberta; nas páginas da Conta (Família, Segurança), o último usado.
  const routeEnv = workspaceModules.find((m) => isUnder(m, pathname))?.id ?? (personalModules.some((m) => isUnder(m, pathname)) ? PERSONAL : null);
  const [lastEnv, setLastEnv] = useState(readEnv);
  useEffect(() => {
    if (routeEnv && routeEnv !== lastEnv) {
      setLastEnv(routeEnv);
      saveEnv(routeEnv);
    }
  }, [routeEnv, lastEnv]);
  const env = routeEnv ?? lastEnv;
  const envSpace = spaces.find((s) => s.module.id === env);
  // Na página de criar ambiente (ex.: /loja/nova) nenhuma loja está aberta.
  const creating = Boolean(envSpace?.module.newWorkspace && pathname === `/${envSpace.module.basePath}/${envSpace.module.newWorkspace.to}`);
  const activeWorkspace = creating ? undefined : envSpace?.items.find((w) => w.active);

  // Escolheu uma página: fecha a gaveta.
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // Gaveta aberta: trava a rolagem da página por trás e fecha com Esc.
  useEffect(() => {
    if (!menuOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const switchHousehold = (id: string) => {
    setActiveHousehold(id);
    qc.resetQueries();
    setMenuOpen(false);
    navigate('/');
  };

  const switchEnv = (value: string) => {
    setMenuOpen(false);
    if (value === PERSONAL) {
      navigate(`/${personalModules[0]!.basePath}`);
      return;
    }
    // Valores: "new:<módulo>" (criar ambiente) ou "<módulo>:<id do ambiente>".
    const sep = value.indexOf(':');
    const head = value.slice(0, sep);
    const tail = value.slice(sep + 1);
    if (head === 'new') {
      const m = workspaceModules.find((x) => x.id === tail);
      if (m?.newWorkspace) navigate(`/${m.basePath}/${m.newWorkspace.to}`);
      return;
    }
    const space = spaces.find((s) => s.module.id === head);
    const ws = space?.items.find((w) => w.id === tail);
    if (!space || !ws) return;
    ws.activate();
    navigate(`/${space.module.basePath}`);
  };

  // Menu do ambiente atual + Conta. Com 2FA pendente, só a Segurança.
  const groups: NavGroup[] = [];
  if (unlocked) {
    if (env === PERSONAL || !envSpace) groups.push(...personalModules.map((m) => moduleGroup(m)));
    else if (activeWorkspace) groups.push(moduleGroup(envSpace.module, activeWorkspace.label));
  }
  groups.push({
    id: 'conta',
    title: 'Conta',
    items: [...(unlocked ? [{ to: '/familia', label: 'Família', icon: <UsersRound /> }] : []), { to: '/seguranca', label: 'Segurança', icon: <ShieldCheck /> }],
  });

  const switcherValue =
    env === PERSONAL || !envSpace ? PERSONAL : activeWorkspace ? `${envSpace.module.id}:${activeWorkspace.id}` : `new:${envSpace.module.id}`;
  const switcher = unlocked && spaces.length > 0 ? <EnvSwitcher value={switcherValue} spaces={spaces} onChange={switchEnv} /> : null;
  const envLabel = env === PERSONAL || !envSpace ? 'Pessoal' : (activeWorkspace?.label ?? envSpace.module.title);
  const current = currentItem(groups, pathname);
  const sidebarProps = { me, household, groups, switcher, onSwitchHousehold: switchHousehold, onLogout };

  return (
    <SessionContext.Provider value={{ me, household }}>
      <div className="min-h-screen bg-page">
        {/* Computador: menu lateral fixo. */}
        <aside className="hidden border-r border-line bg-side lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:w-64 lg:flex-col">
          <Sidebar {...sidebarProps} />
        </aside>

        {/* Celular: barra no topo com o botão do menu, que abre a gaveta lateral. */}
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-side/85 px-2 py-2 backdrop-blur-md lg:hidden">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Abrir menu"
            aria-expanded={menuOpen}
            aria-controls="menu-celular"
            className="grid size-11 place-items-center rounded-xl text-ink hover:bg-card-2"
          >
            <Menu className="size-[22px]" strokeWidth={1.9} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold text-ink">{current?.label ?? config.data?.appName ?? 'Família'}</div>
            <div className="truncate text-xs text-muted">{envLabel}</div>
          </div>
          <BrandMark className="mr-2 size-8" />
        </header>
        <div
          aria-hidden
          onClick={() => setMenuOpen(false)}
          className={cx('fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] transition-opacity lg:hidden', menuOpen ? 'opacity-100' : 'pointer-events-none opacity-0')}
        />
        <aside
          id="menu-celular"
          aria-label="Menu"
          inert={!menuOpen}
          className={cx(
            'fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col rounded-r-3xl bg-side shadow-2xl transition-transform duration-300 ease-out lg:hidden',
            menuOpen ? 'translate-x-0' : '-translate-x-full',
          )}
        >
          <Sidebar {...sidebarProps} onClose={() => setMenuOpen(false)} />
        </aside>

        <main className="min-w-0 px-4 py-6 sm:px-8 lg:ml-64 lg:py-10">
          <div className="mx-auto max-w-[1500px]">
            <InstallBanner className="mb-6" />
            <Outlet />
          </div>
          <footer className="mx-auto mt-10 max-w-[1500px] text-xs text-muted">Dados protegidos · acesso por convite</footer>
        </main>
      </div>
    </SessionContext.Provider>
  );
}
