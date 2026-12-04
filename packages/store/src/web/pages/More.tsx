import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { APP_VERSION } from '@familia/shared';
import { PageHeader, Pill } from '@familia/ui';
import { formatBRL } from '../../shared';
import { todayBR } from '../api';
import { useBiz } from '../context';

function Tile({ to, title, sub, badge }: { to: string; title: string; sub: ReactNode; badge?: ReactNode }) {
  return (
    <Link to={to} className="flex min-h-28 flex-col justify-between gap-3 rounded-2xl border border-line bg-card p-4 transition hover:border-accent">
      <span className="flex items-start justify-between gap-2">
        <strong className="text-[15px] text-ink">{title}</strong>
        {badge}
      </span>
      <span className="text-xs text-muted">{sub}</span>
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
        <Tile to="/loja/vendas" title="Vendas" sub={d ? `${d.sales.count} no mês · ${formatBRL(d.sales.revenueCents)}` : 'Lista por dia, recibo e cancelamento'} />
        <Tile
          to="/loja/receber"
          title="A receber"
          sub={d ? `${formatBRL(d.receivable.totalCents)} de ${d.receivable.customers} cliente(s)` : 'Fiado e recebimentos'}
          badge={d && d.receivable.overdueCents > 0 ? <Pill tone="danger">vencido</Pill> : undefined}
        />
        <Tile
          to="/loja/produtos"
          title="Produtos e kits"
          sub="Estoque, custo, margem e kits"
          badge={d && d.lowStock.length > 0 ? <Pill tone="warn">{d.lowStock.length} acabando</Pill> : undefined}
        />
        <Tile
          to="/loja/boletos"
          title="Boletos"
          sub={d ? `${formatBRL(d.payable.next30Cents)} nos próximos 30 dias` : 'O que pagar para as marcas'}
          badge={d && d.payable.overdueCents > 0 ? <Pill tone="danger">vencido</Pill> : undefined}
        />
        <Tile to="/loja/revistas" title="Revistas" sub="PDF do ciclo lido pela IA: promoções e preços" />
        <Tile to="/loja/relatorios" title="Relatórios" sub="Por produto, marca, cliente e estoque parado" />
        <Tile to="/loja/config" title="Configurações" sub="Marcas, ciclos, reposição, tema e acesso" />
        <Tile to="/novidades" title="Novidades" sub={`Versão ${APP_VERSION}: o que mudou em cada publicação`} />
      </div>
    </>
  );
}
