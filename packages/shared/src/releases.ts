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
    version: '1.4',
    date: '2026-12-04',
    title: 'Revista mostra por que a leitura falhou',
    items: [
      'Loja · Revistas: quando a leitura de uma parte falha, a tela diz o motivo (conta da IA sem crédito, chave recusada, pedidos demais de uma vez, IA sobrecarregada ou conexão caída), no envio e na página da revista, ao lado de “Continuar leitura”.',
      'Loja · Revistas: a revista enviada à noite sugere o ciclo a partir do dia certo.',
      'Loja · Nota e pedido pela conversa: quando a IA não consegue ler, a mensagem também diz o motivo.',
    ],
  },
  {
    version: '1.3',
    date: '2026-12-04',
    title: 'Telas mais enxutas e conversa do WhatsApp na ficha da cliente',
    items: [
      'Loja · Todas as telas: topo compacto, com o título, o resumo e o botão principal numa linha só, e os filtros num bloco único (busca, período e situação). No celular o título não se repete e a ação principal fica no ➕.',
      'Loja · Período: o botão de período tem atalhos (este mês, mês passado, últimos 90 dias, ciclos de cada marca) e “de tal data a tal data”.',
      'Loja · Vendas: abre no que está em aberto, de qualquer época, com quanto está vencido e o que vence em 7 dias. Os chips mostram todas, pagas ou canceladas, de qualquer período.',
      'Loja · A receber: uma linha por cliente com quanto falta; clique para ver as vendas dela, receber e cobrar no WhatsApp.',
      'Loja · Início: “Para hoje” junta as pendências do mesmo tipo (por exemplo, “8 boletos para pagar”) e abre a lista num clique. “Para hoje” e “Vendas por marca” rolam por dentro, sem empurrar o resto da tela.',
      'Loja · Cliente: no pedido, na venda e ao editar a venda, é só digitar o nome ou o telefone para achar a cliente.',
      'Loja · Nova venda e Novo pedido: a janela e a lista de produtos têm tamanho fixo; só a lista rola enquanto você busca. As abas não mostram mais a barrinha de rolagem.',
      'Loja · Clientes: nova aba WhatsApp na ficha, com a conversa da cliente e envio de mensagens pelo conector instalado no computador da loja (Configurações → WhatsApp). Só as conversas de clientes cadastradas saem do computador.',
      'Loja · Clientes: “Registrar pedido” lê as mensagens escolhidas da conversa e monta o pedido para você conferir antes de salvar.',
    ],
  },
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
