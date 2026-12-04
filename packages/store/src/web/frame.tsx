// Moldura da loja: tema, menu inferior do celular (Início · Clientes · ➕ · Pedidos · Mais) e a folha de ações do ➕.
// No computador quem navega é o menu lateral do app (a lista `nav` do módulo); aqui só entra o que é do celular.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import {
  BookOpen,
  HandCoins,
  House,
  LayoutGrid,
  type LucideIcon,
  PackagePlus,
  Plus,
  ScanText,
  ShoppingBag,
  ShoppingCart,
  Truck,
  UserPlus,
  Users,
  cx,
} from '@familia/ui';
import { useStoreTheme } from './theme';

/** Envolve todas as rotas da loja (inclusive criar loja) para ligar o tema. */
export function StoreFrame() {
  useStoreTheme();
  return <Outlet />;
}

const BASE = '/loja';


/** Páginas que ficam no "Mais": o item Mais acende nelas. */
const UNDER_MORE = ['mais', 'vendas', 'receber', 'produtos', 'revistas', 'relatorios', 'boletos', 'config', 'acesso'];

/** Aba do menu inferior: o ícone da aba ativa fica dentro de uma pílula na cor de destaque. */
function Tab({ to, label, icon: I, end, active }: { to: string; label: string; icon: LucideIcon; end?: boolean; active?: boolean }) {
  return (
    <NavLink to={to} end={end} className="group flex min-h-13 flex-col items-center justify-center gap-1 text-[11px]">
      {({ isActive }) => {
        const on = isActive || active;
        return (
          <>
            <span className={cx('grid h-8 w-14 place-items-center rounded-full transition-all duration-200', on ? 'bg-accent-soft text-accent' : 'text-muted group-hover:text-ink')}>
              <I aria-hidden className="size-[22px]" strokeWidth={on ? 2.1 : 1.75} />
            </span>
            <span className={cx('leading-none', on ? 'font-semibold text-accent' : 'font-medium text-muted')}>{label}</span>
          </>
        );
      }}
    </NavLink>
  );
}

const ACTIONS: { to: string; label: string; hint: string; icon: LucideIcon }[] = [
  { to: `${BASE}/vender`, label: 'Nova venda', hint: 'Vendeu na hora: escolhe os produtos e cobra', icon: ShoppingCart },
  { to: `${BASE}/pedidos?novo=1`, label: 'Novo pedido', hint: 'Alguém encomendou algo que você vai pedir à marca', icon: ShoppingBag },
  { to: `${BASE}/pedidos?aba=marca`, label: 'Chegou mercadoria', hint: 'Confere a caixa (foto da nota) e põe no estoque', icon: Truck },
  { to: `${BASE}/receber`, label: 'Receber pagamento', hint: 'Alguém pagou o fiado, inteiro ou uma parte', icon: HandCoins },
  { to: `${BASE}/clientes?novo=1`, label: 'Novo cliente', hint: 'Nome, WhatsApp e aniversário', icon: UserPlus },
  { to: `${BASE}/produtos?novo=1`, label: 'Novo produto', hint: 'Produto, kit ou insumo', icon: PackagePlus },
  { to: `${BASE}/produtos?nota=1`, label: 'Cadastrar pela nota', hint: 'PDF da conferência ou foto: a IA lê produtos e códigos', icon: ScanText },
  { to: `${BASE}/revistas`, label: 'Revista do ciclo', hint: 'Sobe o PDF e vê as promoções ligadas aos produtos', icon: BookOpen },
];

/** Folha que sobe do ➕ com as ações rápidas. */
function ActionSheet({ onClose }: { onClose: () => void }) {
  const first = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end lg:hidden">
      <button type="button" aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="O que você quer fazer?"
        className="relative max-h-[88vh] overflow-y-auto rounded-t-3xl bg-card px-4 pt-3 pb-[max(2rem,env(safe-area-inset-bottom))] shadow-2xl"
      >
        <span aria-hidden className="mx-auto mb-3 block h-1 w-10 rounded-full bg-line-strong" />
        <h2 className="mb-3 px-1 text-lg font-bold text-ink">O que você quer fazer?</h2>
        <ul className="grid gap-1.5">
          {ACTIONS.map(({ icon: I, ...a }, i) => (
            <li key={a.to}>
              <Link
                ref={i === 0 ? first : undefined}
                to={a.to}
                onClick={onClose}
                className="flex min-h-15 items-center gap-3.5 rounded-2xl px-2 py-2 transition-colors hover:bg-card-2 active:bg-card-2"
              >
                <span aria-hidden className={cx('grid size-11 shrink-0 place-items-center rounded-2xl', i === 0 ? 'bg-accent text-accent-ink shadow-md shadow-accent/25' : 'bg-accent-soft text-accent')}>
                  <I className="size-[22px]" strokeWidth={1.9} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold text-ink">{a.label}</span>
                  <span className="block text-xs text-muted">{a.hint}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Menu inferior do celular. Some no computador (lg) e na tela de venda, que tem a barra de cobrar no lugar. */
export function BottomNav({ canWrite }: { canWrite: boolean }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useEffect(close, [pathname, close]);
  const section = pathname.slice(BASE.length + 1).split('/')[0] ?? '';
  if (section === 'vender') return null;
  return (
    <>
      <nav
        aria-label="Menu da loja"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 items-center border-t border-line bg-side/90 px-1 pt-1.5 pb-[max(0.6rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.18)] backdrop-blur-md lg:hidden"
      >
        <Tab to={BASE} end label="Início" icon={House} />
        <Tab to={`${BASE}/clientes`} label="Clientes" icon={Users} />
        {canWrite ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Ações rápidas"
            aria-expanded={open}
            className={cx(
              '-mt-6 grid size-14 place-items-center justify-self-center rounded-2xl bg-linear-to-br from-accent to-accent/75 text-accent-ink shadow-lg shadow-accent/35 ring-4 ring-page transition-transform duration-200 active:scale-95',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
              open && 'rotate-45',
            )}
          >
            <Plus aria-hidden className="size-7" strokeWidth={2.4} />
          </button>
        ) : (
          <span />
        )}
        <Tab to={`${BASE}/pedidos`} label="Pedidos" icon={ShoppingBag} />
        <Tab to={`${BASE}/mais`} label="Mais" icon={LayoutGrid} active={UNDER_MORE.includes(section)} />
      </nav>
      {open && <ActionSheet onClose={close} />}
    </>
  );
}
