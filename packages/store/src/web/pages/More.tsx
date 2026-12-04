import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { APP_VERSION } from '@familia/shared';
import { BookOpen, ChartColumn, FileText, HandCoins, type LucideIcon, Package, PageHeader, Pill, Receipt, Settings, Sparkles } from '@familia/ui';
import { formatBRL } from '../../shared';
import { todayBR } from '../api';
import { useBiz } from '../context';

function Tile({ to, title, sub, badge, icon: I }: { to: string; title: string; sub: ReactNode; badge?: ReactNode; icon: LucideIcon }) {
  return (
    <Link to={to} className="group flex min-h-32 flex-col gap-3 rounded-2xl border border-line bg-card p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-accent hover:shadow-md">
      <span className="flex items-start justify-between gap-2">
        <span aria-hidden className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent transition-colors group-hover:bg-accent group-hover:text-accent-ink">
          <I className="size-5" strokeWidth={1.9} />
        </span>
        {badge}
      </span>
      <span className="grid gap-0.5">
        <strong className="text-[15px] text-ink">{title}</strong>
        <span className="text-xs text-muted">{sub}</span>
      </span>
    </Link>
  );
}

/** Celular: tudo que não cabe no menu inferior, com um resumo de cada área. */
export function More() {
  const { api, key, business } = useBiz();
  const month = todayBR().slice(0, 7);
  // Mesma chave do Início: aproveita os dados que já vieram.
  const d = useQuery({ queryKey: [...key, 'dashboard', month], queryFn: () => api.dashboard(month) }).data;
  return (
    <>
      <PageHeader eyebrow={business.name} title="Mais" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Tile icon={Receipt} to="/loja/vendas" title="Vendas" sub={d ? `${d.sales.count} no mês · ${formatBRL(d.sales.revenueCents)}` : 'Lista por dia, recibo e cancelamento'} />
        <Tile
          icon={HandCoins}
          to="/loja/receber"
          title="A receber"
          sub={d ? `${formatBRL(d.receivable.totalCents)} de ${d.receivable.customers} cliente(s)` : 'Fiado e recebimentos'}
          badge={d && d.receivable.overdueCents > 0 ? <Pill tone="danger">vencido</Pill> : undefined}
        />
        <Tile
          icon={Package}
          to="/loja/produtos"
          title="Produtos e kits"
          sub="Estoque, custo, margem e kits"
          badge={d && d.lowStock.length > 0 ? <Pill tone="warn">{d.lowStock.length} acabando</Pill> : undefined}
        />
        <Tile
          icon={FileText}
          to="/loja/boletos"
          title="Boletos"
          sub={d ? `${formatBRL(d.payable.next30Cents)} nos próximos 30 dias` : 'O que pagar para as marcas'}
          badge={d && d.payable.overdueCents > 0 ? <Pill tone="danger">vencido</Pill> : undefined}
        />
        <Tile icon={BookOpen} to="/loja/revistas" title="Revistas" sub="PDF do ciclo lido pela IA: promoções e preços" />
        <Tile icon={ChartColumn} to="/loja/relatorios" title="Relatórios" sub="Por produto, marca, cliente e estoque parado" />
        <Tile icon={Settings} to="/loja/config" title="Configurações" sub="Marcas, ciclos, reposição, tema e acesso" />
        <Tile icon={Sparkles} to="/novidades" title="Novidades" sub={`Versão ${APP_VERSION}: o que mudou em cada publicação`} />
      </div>
    </>
  );
}
