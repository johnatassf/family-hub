// Novidades de cada publicação (aparecem em /novidades). A mais nova fica em cima e dá a versão do app.
// Toda publicação acrescenta uma entrada aqui (veja a skill /publicar em .claude/skills/publicar).

export interface Release {
  /** 1.0, 1.1, 1.2… sobe a cada publicação; muda o primeiro número numa mudança grande. */
  version: string;
  /** Dia da publicação (AAAA-MM-DD). */
  date: string;
  title: string;
  /** O que mudou, em frases curtas para quem usa o app. */
  items: string[];
}

export const RELEASES: Release[] = [
  {
    version: '1.2',
    date: '2026-12-04',
    title: 'Editar venda e menu com visual novo',
    items: [
      'Loja · Vendas: venda lançada errado agora se edita, sem cancelar e lançar de novo. Dá para trocar produtos, quantidades, preços, desconto, forma de pagamento, cliente e data, com uma observação opcional. Fica em Vendas (⋯ → Editar venda ou no recibo) e na ficha da cliente.',
      'Loja · Vendas: ao editar, o estoque é acertado pela diferença; a venda paga na hora passa a valer o total e a forma novos; no fiado, o que a cliente já pagou continua lançado. A venda mostra “editada em”.',
      'App: menu com visual novo e ícones modernos, no computador e no celular. Item ativo em destaque, seletor de ambiente mais claro e cartão com a pessoa e o botão de sair.',
      'Loja · Celular: barra de baixo com o item ativo em destaque e o ➕ maior; as ações rápidas e os blocos do “Mais” ganharam ícones.',
    ],
  },
  {
    version: '1.1',
    date: '2026-12-04',
    title: 'Revista no ciclo, venda com encomenda e histórico da cliente',
    items: [
      'Loja · Revistas: a IA lê na capa o ciclo e até quando a revista vale. Se não der para ler, a tela pede a data, com uma sugestão pela duração de sempre das revistas da marca.',
      'Loja · Ciclos: a duração dos ciclos de cada marca é aprendida pelas revistas e usada para sugerir o próximo ciclo.',
      'Loja · Nova venda: a busca mostra primeiro o que tem no estoque, depois os itens da revista em vigor. Em cada item dá para escolher “Do estoque” ou “Pedir à marca”: o que é do estoque vira venda; o que é pedido vira encomenda da cliente em Pedidos, cobrada na entrega.',
      'Loja · Novo pedido: a busca também mostra os itens da revista em vigor (com o preço da revista) e quanto tem de cada produto no estoque.',
      'Loja · Clientes: a ficha abre numa janela grande. Novo histórico por mês: cada compra com os produtos e o total, os pagamentos do fiado no dia em que entraram, os pedidos em aberto e o resumo financeiro (comprou, pagou, deve).',
      'Loja · Produtos: “Cadastrar pela nota” lê o PDF da conferência da compra ou a foto da nota e cadastra os produtos com código, custo e preço, com entrada no estoque.',
      'App: versão no menu e esta tela de Novidades.',
    ],
  },
  {
    version: '1.0',
    date: '2026-12-03',
    title: 'Tudo o que já estava no ar',
    items: [
      'Finanças: contas e cartões pela Pluggy, visão geral como no banco, cartões no mês da fatura, categorização rápida, listas ordenáveis e gastos fixos pela média.',
      'App instalável no celular, verificação em duas etapas por e-mail e família com papéis.',
      'Loja: visual claro com tema escuro opcional, menu do celular, ficha da cliente e nova venda.',
      'Loja: pedidos das clientes, pedido à marca com boleto, chegada da mercadoria com leitura da nota por IA e entrega.',
      'Loja: marcas e ciclos, outros nomes dos produtos, juntar duplicados, revista do ciclo lida por IA, reposição das clientes, painel por período e relatórios.',
    ],
  },
];

export const APP_VERSION = RELEASES[0]!.version;
