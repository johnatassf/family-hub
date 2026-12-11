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
    version: '1.9',
    date: '2026-12-11',
    title: 'Conta da cliente clara, resumo no WhatsApp e boletos a cada 27 dias',
    items: [
      'Loja · Ficha da cliente: o Resumo abre com quanto ela deve agora, quanto vai pagar na entrega das encomendas e o total da conta, mais o próximo pagamento (e o que já venceu).',
      'Loja · Ficha da cliente: as encomendas aparecem separadas em “Chegou, pronto para entregar”, “Pedido à marca”, “A pedir” e “Em falta”, com itens e valores, e com os botões Entregar e Receber.',
      'Loja · Clientes: selo “para entregar” na lista e os filtros “Para entregar” e “Com encomenda”.',
      'Loja · Resumo da conta no WhatsApp: o que chegou, o que ainda está na marca, o que ficou em falta e o total da conta, numa mensagem só. Dá para mudar o texto antes de mandar. Fica na ficha, em Pedidos (Avisar no WhatsApp) e aparece logo depois de cada entrega.',
      'Loja · Pedidos: o item que a marca não mandou fica “em falta” (antes voltava sem aviso para “a pedir”) e continua podendo ser pedido de novo.',
      'Loja · Entregar no fiado: agora dá para parcelar, igual à venda (data e valor de cada parcela).',
      'Loja · Boletos: escolha “a cada” quantos dias vencem as parcelas: 27 dias (já vem assim para a Natura), 28, 30, 1 mês ou outro. As datas e os valores aparecem antes de salvar, e dá para mudar qualquer um. Vale também para o boleto do “Fiz o pedido”.',
    ],
  },
  {
    version: '1.8',
    date: '2026-12-08',
    title: 'Fiado com o valor de cada parcela do jeito que a cliente combinar',
    items: [
      'Loja · Fiado parcelado: além da data, agora dá para mudar o valor de qualquer parcela, na venda e ao editar a venda. Ex.: R$ 350 em 100 + 100 + 150.',
      'Loja · Fiado parcelado: ao mudar o valor de uma parcela e sair do campo, o que falta é dividido sozinho entre as outras parcelas.',
      'Loja · Fiado parcelado: se as parcelas não somarem o total da venda, aparece quanto falta ou quanto passou. “Dividir igual de novo” volta tudo para partes iguais.',
      'Loja · O recibo no WhatsApp mostra o valor de cada parcela quando elas são diferentes.',
    ],
  },
  {
    version: '1.7',
    date: '2026-12-07',
    title: 'Vender produto sem estoque sem bagunçar o estoque',
    items: [
      'Loja · Venda: quando o produto não tem estoque para a quantidade vendida, a venda pergunta como lançar. “Só esta venda” baixa o que tem e o estoque não fica negativo.',
      'Loja · Venda: “Dar entrada no estoque” registra a mercadoria que chegou (quantas unidades e o custo) e a venda já baixa dela; o que sobrar fica no estoque, com o custo médio atualizado.',
      'Loja · Venda: produto que nunca teve estoque lançado vende como sempre, com a opção de dar entrada na hora. O custo informado na venda passa a ser o custo do produto que não tinha custo, para o lucro entrar no relatório.',
      'Loja · Venda: item com preço zerado mostra um aviso para conferir o valor.',
      'Loja · Produtos: o filtro “Acabando” também mostra os produtos com estoque negativo.',
    ],
  },
  {
    version: '1.6',
    date: '2026-12-05',
    title: 'Fiado parcelado e revista lida em segundo plano',
    items: [
      'Loja · Fiado parcelado: na venda (e ao editar a venda), escolha em quantas vezes a cliente vai pagar, de 1 a 12. As parcelas caem no mesmo dia de cada mês, e dá para trocar a data de qualquer uma (ex.: a 2ª no dia 15).',
      'Loja · O que a cliente paga quita as parcelas em ordem; o “vence” passa a ser a data da próxima parcela e o “Receber” já sugere o valor dela. Vencido conta só as parcelas vencidas.',
      'Loja · A receber e ficha da cliente: “Previsão de recebimento” mostra quanto entra em cada mês, e cada venda mostra as parcelas (paga, pagou parte ou em aberto). O recibo no WhatsApp leva as datas das parcelas.',
      'Loja · Revistas: o envio do PDF leva só alguns segundos; quem lê a revista é o servidor. Dá para fechar a tela e continuar usando o app.',
      'Loja · Revistas: quando a IA falha por um motivo passageiro (sobrecarga, limite por minuto, conexão), o servidor tenta de novo sozinho mais 3 vezes (depois de 1, 3 e 10 minutos), sem você precisar clicar.',
      'Loja · Revistas: quando a revista termina, aparece um aviso “Revista pronta” em qualquer tela da loja; com o app em segundo plano, vira notificação do aparelho (se você permitir).',
      'Loja · Revistas: produtos com nome genérico na revista (“Refil”, “Regular”, “Kit”) agora entram com o nome completo (ex.: “Tododia Algodão Hidratante Corporal Refil”), para achar na busca. Revista antiga com nomes incompletos mostra um aviso e o botão “Ler de novo”.',
    ],
  },
  {
    version: '1.5',
    date: '2026-12-05',
    title: 'Editar pedido e janelas de tamanho fixo',
    items: [
      'Loja · Pedidos: dá para editar o pedido da cliente: mudar item, quantidade (com − e +), preço e observação, tirar um item ou acrescentar outro produto. Funciona em todas as abas (pelo menu ⋯ de cada item) e na cliente aberta em “Por cliente”, com os botões “Editar pedido” e “Adicionar item”.',
      'Loja · Ficha da cliente: na aba Pedidos, tocar num item abre a edição já nele; o botão “Pedido” acrescenta ao pedido que ela já tem em andamento.',
      'Loja · Pedidos: item que já foi pedido à marca muda só o preço e a observação; para trocar o item, desfaça o pedido à marca.',
      'Loja · Todas as janelas: tamanho fixo para cada tela (celular e computador). Elas não crescem nem encolhem quando muda a aba ou a busca; o conteúdo rola por dentro. Na ficha, as abas ficam presas no alto.',
      'Loja · Menu ⋯: não fica mais cortado no fim da lista e abre para cima quando está no pé da tela.',
      'Loja · Início no celular: “Mais vendidos” e as outras listas não passam mais da largura da tela com nome de produto comprido.',
    ],
  },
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
