// Moldura da loja: tema, menu inferior do celular (Início · Clientes · ➕ · Pedidos · Mais) e a folha de ações do ➕.
// No computador quem navega é o menu lateral do app (a lista `nav` do módulo); aqui só entra o que é do celular.
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { cx } from '@familia/ui';
import { useStoreTheme } from './theme';

/** Envolve todas as rotas da loja (inclusive criar loja) para ligar o tema. */
export function StoreFrame() {
  useStoreTheme();
  return <Outlet />;
}

const BASE = '/loja';

const ICON: Record<string, ReactNode> = {
  inicio: <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  clientes: (
    <>
      <circle cx="9" cy="8" r="4" />
      <path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3" />
    </>
  ),
  vendas: <path d="M3 3v18h18M7 15l4-4 3 3 5-6" />,
  pedidos: <path d="M6 2h12l2 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7zM4 7h16M9 11a3 3 0 0 0 6 0" />,
  mais: <path d="M4 6h16M4 12h16M4 18h16" />,
};

export const Icon = ({ name, size = 22 }: { name: keyof typeof ICON | string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {ICON[name]}
  </svg>
);

/** Páginas que ficam no "Mais": o item Mais acende nelas. */
const UNDER_MORE = ['mais', 'vendas', 'receber', 'produtos', 'revistas', 'relatorios', 'boletos', 'config', 'acesso'];

function Tab({ to, label, icon, end, active }: { to: string; label: string; icon: string; end?: boolean; active?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cx('flex min-h-12 flex-col items-center justify-center gap-0.5 text-[11px]', isActive || active ? 'font-bold text-accent' : 'font-medium text-muted')
      }
    >
      <Icon name={icon} />
      {label}
    </NavLink>
  );
}

const ACTIONS = [
  { to: `${BASE}/vender`, label: 'Nova venda', hint: 'Vendeu na hora: escolhe os produtos e cobra' },
  { to: `${BASE}/pedidos?novo=1`, label: 'Novo pedido', hint: 'Alguém encomendou algo que você vai pedir à marca' },
  { to: `${BASE}/pedidos?aba=marca`, label: 'Chegou mercadoria', hint: 'Confere a caixa (foto da nota) e põe no estoque' },
  { to: `${BASE}/receber`, label: 'Receber pagamento', hint: 'Alguém pagou o fiado, inteiro ou uma parte' },
  { to: `${BASE}/clientes?novo=1`, label: 'Novo cliente', hint: 'Nome, WhatsApp e aniversário' },
  { to: `${BASE}/produtos?novo=1`, label: 'Novo produto', hint: 'Produto, kit ou insumo' },
  { to: `${BASE}/produtos?nota=1`, label: 'Cadastrar pela nota', hint: 'PDF da conferência ou foto: a IA lê produtos e códigos' },
  { to: `${BASE}/revistas`, label: 'Revista do ciclo', hint: 'Sobe o PDF e vê as promoções ligadas aos produtos' },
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
      <button type="button" aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-black/40" />
      <section role="dialog" aria-modal="true" aria-label="O que você quer fazer?" className="relative rounded-t-3xl bg-card px-5 pt-3 pb-8 shadow-2xl">
        <span aria-hidden className="mx-auto mb-3 block h-1 w-10 rounded-full bg-line-strong" />
        <h2 className="mb-3 text-lg font-bold text-ink">O que você quer fazer?</h2>
        <ul className="grid gap-2">
          {ACTIONS.map((a, i) => (
            <li key={a.to}>
              <Link
                ref={i === 0 ? first : undefined}
                to={a.to}
                onClick={onClose}
                className="flex min-h-14 flex-col justify-center rounded-2xl border border-line bg-page px-4 py-2.5 hover:border-accent"
              >
                <span className="text-[15px] font-semibold text-ink">{a.label}</span>
                <span className="text-xs text-muted">{a.hint}</span>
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
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 items-center border-t border-line bg-side px-2 pt-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden"
      >
        <Tab to={BASE} end label="Início" icon="inicio" />
        <Tab to={`${BASE}/clientes`} label="Clientes" icon="clientes" />
        {canWrite ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Ações rápidas"
            aria-expanded={open}
            className="-mt-5 size-14 justify-self-center rounded-full bg-accent text-accent-ink shadow-lg shadow-accent/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden className="mx-auto">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        ) : (
          <span />
        )}
        <Tab to={`${BASE}/pedidos`} label="Pedidos" icon="pedidos" />
        <Tab to={`${BASE}/mais`} label="Mais" icon="mais" active={UNDER_MORE.includes(section)} />
      </nav>
      {open && <ActionSheet onClose={close} />}
    </>
  );
}
