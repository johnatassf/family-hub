// Regras puras da loja (marcas, ciclos, catálogo, recompra, períodos, relatórios e revista).
import { describe, expect, it } from 'vitest';
import {
  bestMatch,
  changePct,
  cycleAt,
  inferBrand,
  learnedDuration,
  matchProduct,
  monthPeriod,
  normalizeCatalogItem,
  parseSettings,
  previousPeriod,
  purchaseIntervals,
  reportMargin,
  repurchaseEstimate,
  splitPages,
  suggestNextCycle,
  toCsv,
  allocateInstallments,
  monthlyDates,
  pendingParts,
  splitInstallments,
  installmentAmounts,
  installmentAmountsError,
  customerAccount,
  accountMessage,
  scheduleDates,
  defaultBillEvery,
  fullCatalogName,
  isGenericName,
} from '@familia/store/shared';
import type { OrderItem, Sale } from '@familia/store/shared';

describe('marcas', () => {
  it('acha a marca pelas palavras cadastradas antes da lista fixa', () => {
    const brands = [
      { name: 'O Boticário', keywords: 'malbec, lily, egeo' },
      { name: 'Natura', keywords: 'kaiak, ekos' },
    ];
    expect(inferBrand('Egeo Dolce Colônia 90ml', brands)).toBe('O Boticário');
    expect(inferBrand('KAIAK Aventura', brands)).toBe('Natura');
    expect(inferBrand('Produto sem pista', brands)).toBeNull();
  });
});

describe('ciclos', () => {
  const cycles = [
    { brandId: 'n', startDate: '2026-11-10', endDate: '2026-11-30', name: '16' },
    { brandId: 'n', startDate: '2026-12-01', endDate: '2026-12-21', name: '17' },
    { brandId: 'a', startDate: '2026-12-01', endDate: '2026-12-21', name: 'A17' },
  ];
  it('acha o ciclo vigente da marca na data', () => {
    expect(cycleAt(cycles, 'n', '2026-12-03')?.name).toBe('17');
    expect(cycleAt(cycles, 'n', '2026-11-30')?.name).toBe('16');
    expect(cycleAt(cycles, 'n', '2026-12-22')).toBeNull();
  });
  it('sugere o próximo ciclo somando 1 ao número e emendando as datas', () => {
    expect(suggestNextCycle({ name: 'Ciclo 17/2026', endDate: '2026-12-21' }, 21, '2026-12-03')).toEqual({
      name: 'Ciclo 18/2026',
      startDate: '2026-12-22',
      endDate: '2027-01-11',
      orderDeadline: '2027-01-09',
    });
    expect(suggestNextCycle(null, null, '2026-12-03').startDate).toBe('2026-12-03');
  });
});

describe('busca do produto (código, apelido, nome)', () => {
  const products = [
    { id: 'k', name: 'Kaiak Desodorante Colônia Masculino 100 ml', brand: 'Natura', sku: '171117', aliases: ['KAIAK DES COL MASC'] },
    { id: 'e', name: 'Essencial Exclusivo Feminino', brand: 'Natura', sku: null },
    { id: 'm', name: 'Malbec Desodorante Colônia', brand: 'O Boticário', sku: '171117' },
  ];
  it('código vence tudo e respeita a marca', () => {
    expect(matchProduct('qualquer coisa', products, { code: '171117', brand: 'Natura' })[0]).toMatchObject({ productId: 'k', reason: 'code' });
    expect(matchProduct('qualquer coisa', products, { code: '171117', brand: 'O Boticário' })[0]).toMatchObject({ productId: 'm' });
  });
  it('apelido exato e nome parecido', () => {
    expect(bestMatch('kaiak des col masc', products)).toMatchObject({ productId: 'k', reason: 'alias' });
    expect(bestMatch('Essencial Exclusivo Feminino 100ml', products, { brand: 'Natura' })).toMatchObject({ productId: 'e' });
    expect(bestMatch('Batom Matte Vermelho', products)).toBeNull();
  });
});

describe('recompra', () => {
  it('intervalos e duração aprendida (mediana, com pelo menos 3)', () => {
    expect(purchaseIntervals(['2026-01-01', '2026-01-31', '2026-01-31', '2026-03-02'])).toEqual([30, 30]);
    expect(learnedDuration([30, 28])).toBeNull();
    expect(learnedDuration([30, 28, 35, 1])).toBe(30);
  });
  it('usa o intervalo dela; sem histórico, a duração do produto × quantidade; depois a categoria', () => {
    const own = repurchaseEstimate(
      [
        { date: '2026-09-01', qty: 1 },
        { date: '2026-10-01', qty: 1 },
        { date: '2026-10-31', qty: 1 },
      ],
      { product: 90 },
    );
    expect(own).toMatchObject({ source: 'history', intervalDays: 30, dueDate: '2026-11-30', purchases: 3 });
    expect(repurchaseEstimate([{ date: '2026-11-01', qty: 2 }], { product: 30 })).toMatchObject({ source: 'product', intervalDays: 60, dueDate: '2026-12-31' });
    expect(repurchaseEstimate([{ date: '2026-11-01', qty: 1 }], { category: 45 })).toMatchObject({ source: 'category', intervalDays: 45 });
    expect(repurchaseEstimate([{ date: '2026-11-01', qty: 1 }], {})).toBeNull();
  });
  it('configurações completam o que falta com o padrão', () => {
    const s = parseSettings('{"goneDays":90,"categoryDays":{"Rosto":20}}');
    expect(s.goneDays).toBe(90);
    expect(s.leadDays).toBe(5);
    expect(s.categoryDays.Rosto).toBe(20);
    expect(s.categoryDays.Perfumaria).toBe(90);
    expect(parseSettings('lixo').goneDays).toBe(60);
  });
});

describe('períodos e relatórios', () => {
  it('mês e período anterior', () => {
    expect(monthPeriod('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(previousPeriod(monthPeriod('2026-03'))).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(previousPeriod({ from: '2026-12-01', to: '2026-12-21' })).toEqual({ from: '2026-11-10', to: '2026-11-30' });
  });
  it('variação e margem', () => {
    expect(changePct(150, 100)).toBe(50);
    expect(changePct(100, 0)).toBeNull();
    expect(reportMargin({ profitCents: 300, costedRevenueCents: 1000 })).toBe(30);
    expect(reportMargin({ profitCents: 0, costedRevenueCents: 0 })).toBeNull();
  });
  it('CSV com ; e vírgula decimal', () => {
    expect(toCsv(['a', 'b'], [['x;y', 12.5], [null, 'ok']])).toBe('a;b\r\n"x;y";12,5\r\n;ok');
  });
});

describe('revista', () => {
  it('divide as páginas em partes', () => {
    expect(splitPages(30, 12)).toEqual([
      { firstPage: 1, lastPage: 12 },
      { firstPage: 13, lastPage: 24 },
      { firstPage: 25, lastPage: 30 },
    ]);
  });
  it('acerta a promoção: preço "de" maior, % de desconto e texto', () => {
    const base = { page: 1, code: null, name: 'X', size: null, promoText: null, isPromo: false };
    expect(normalizeCatalogItem({ ...base, priceCents: 8000, regularPriceCents: 10000, discountPct: null })).toMatchObject({ discountPct: 20, isPromo: true });
    expect(normalizeCatalogItem({ ...base, priceCents: 8000, regularPriceCents: 8000, discountPct: null })).toMatchObject({ regularPriceCents: null, isPromo: false });
    expect(normalizeCatalogItem({ ...base, priceCents: 8000, regularPriceCents: null, discountPct: null, promoText: ' leve 3 pague 2 ' })).toMatchObject({ promoText: 'leve 3 pague 2', isPromo: true });
  });
});

describe('fiado parcelado', () => {
  it('as parcelas caem no mesmo dia de cada mês, com o fim do mês e a virada do ano', () => {
    expect(monthlyDates('2026-12-20', 2)).toEqual(['2026-12-20', '2027-01-20']);
    expect(monthlyDates('2027-01-31', 3)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
  });

  it('divide o total igual; os centavos que sobram vão na 1ª', () => {
    expect(splitInstallments(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitInstallments(9000, 1)).toEqual([9000]);
  });

  it('valor à mão: a parcela digitada fica e o que falta é dividido entre as outras', () => {
    const d = (manual: (number | null)[]) => manual.map((manualCents, k) => ({ dueDate: `2027-0${k + 1}-10`, manualCents }));
    // R$ 350 em 3x: automático divide igual
    expect(installmentAmounts(d([null, null, null]), 35000)).toEqual([11668, 11666, 11666]);
    // a 1ª em R$ 100 → as outras dividem os R$ 250
    expect(installmentAmounts(d([10000, null, null]), 35000)).toEqual([10000, 12500, 12500]);
    // a 1ª e a 2ª em R$ 100 → a 3ª fica com R$ 150; qualquer parcela pode ser a digitada
    expect(installmentAmounts(d([10000, 10000, null]), 35000)).toEqual([10000, 10000, 15000]);
    expect(installmentAmounts(d([null, null, 5000]), 35000)).toEqual([15000, 15000, 5000]);
    expect(installmentAmountsError(d([10000, 10000, null]), 35000)).toBeNull();
    // tudo à mão: a soma tem de bater
    expect(installmentAmountsError(d([10000, 10000, 5000]), 35000)).toMatch(/faltam R\$\s100,00/);
    expect(installmentAmountsError(d([10000, 10000, 15000]), 35000)).toBeNull();
    // digitou mais que o total: a que sobrou ficaria zerada ou negativa
    expect(installmentAmountsError(d([20000, 20000, null]), 35000)).toMatch(/Diminua/);
    expect(installmentAmountsError(d([0, null, null]), 35000)).toMatch(/maior que zero/);
    // 1 vez: sempre o total
    expect(installmentAmounts(d([5000]), 35000)).toEqual([35000]);
  });

  it('os recebimentos quitam as parcelas em ordem; o que falta sai por data', () => {
    const rows = [
      { number: 1, dueDate: '2026-12-20', amountCents: 5000 },
      { number: 2, dueDate: '2027-01-15', amountCents: 5000 },
    ];
    const inst = allocateInstallments(rows, 7000);
    expect(inst.map((i) => [i.status, i.paidCents])).toEqual([
      ['paid', 5000],
      ['partial', 2000],
    ]);
    expect(pendingParts({ installments: inst, dueDate: '2027-01-15', balanceCents: 3000 })).toEqual([{ dueDate: '2027-01-15', amountCents: 3000 }]);
    // venda antiga, de uma data só
    expect(pendingParts({ installments: [], dueDate: '2026-12-20', balanceCents: 4000 })).toEqual([{ dueDate: '2026-12-20', amountCents: 4000 }]);
  });
});

describe('nome da revista (#29)', () => {
  it('reconhece nome genérico: só variação, tamanho ou palavras vazias', () => {
    for (const n of ['Refil', 'REFIL 400 ml', 'Kit', 'Regular', 'Embalagem promocional', '75g', '']) expect(isGenericName(n), n).toBe(true);
    for (const n of ['Kaiak Colônia', 'Ekos Castanha Refil', 'Una Batom Nude', 'Luna']) expect(isGenericName(n), n).toBe(false);
  });
  it('junta o título do bloco ao nome genérico, sem repetir', () => {
    expect(fullCatalogName('Refil', 'Tododia Algodão Hidratante')).toBe('Tododia Algodão Hidratante Refil');
    expect(fullCatalogName('Refil', 'Tododia Algodão Hidratante Refil')).toBe('Tododia Algodão Hidratante Refil');
    expect(fullCatalogName('Kaiak Colônia', 'Kaiak')).toBe('Kaiak Colônia');
    expect(fullCatalogName('Refil', null)).toBe('Refil');
    expect(fullCatalogName('Refil', 'Kit')).toBe('Refil');
  });
});

describe('conta da cliente e resumo no WhatsApp (#43, #44)', () => {
  const item = (description: string, status: OrderItem['status'], unitPriceCents: number | null, qty = 1): OrderItem => ({
    id: description,
    customerId: 'c1',
    customerName: 'Ana Souza',
    customerPhone: null,
    productId: null,
    brand: 'Natura',
    code: null,
    description,
    qty,
    unitPriceCents,
    unitCostCents: null,
    cycle: null,
    status,
    brandOrderId: null,
    saleId: null,
    notes: null,
    createdAt: '2026-12-01T10:00:00Z',
  });
  const sale = (over: Partial<Sale>): Sale => ({ status: 'open', balanceCents: 0, installments: [], dueDate: null, date: '2026-12-01', ...over }) as Sale;
  const orders = [
    item('Kaiak', 'arrived', 12490, 2),
    item('Tododia', 'arrived', 5990),
    item('Essencial', 'ordered', 19990),
    item('Batom Una', 'unavailable', 3990),
    item('Ekos', 'pending', null),
    item('Velho', 'delivered', 1000),
  ];
  const sales = [
    sale({ balanceCents: 10000, installments: [
      { number: 1, dueDate: '2026-12-05', amountCents: 5000, paidCents: 0, status: 'open' },
      { number: 2, dueDate: '2027-01-05', amountCents: 5000, paidCents: 0, status: 'open' },
    ] }),
    sale({ status: 'canceled', balanceCents: 9999 }),
    sale({ status: 'paid', balanceCents: 0 }),
  ];

  it('separa as encomendas por situação e soma deve + o que cobra na entrega', () => {
    const a = customerAccount(orders, sales, '2026-12-11');
    expect([a.arrived.items.length, a.ordered.items.length, a.toOrder.items.length, a.missing.items.length]).toEqual([2, 1, 1, 1]);
    expect(a.arrived.cents).toBe(2 * 12490 + 5990);
    expect(a.toOrder).toMatchObject({ cents: 0, noPrice: 1 });
    // em falta não cobra; entregue não aparece
    expect(a.onDeliveryCents).toBe(2 * 12490 + 5990 + 19990);
    expect(a.owedCents).toBe(10000);
    expect(a.overdueCents).toBe(5000);
    expect(a.nextDue).toEqual({ dueDate: '2027-01-05', amountCents: 5000 }); // a vencida fica em overdueCents
    expect(a.totalCents).toBe(10000 + a.onDeliveryCents);
  });

  it('a mensagem traz cada grupo, o que faltou e o total da conta', () => {
    const a = customerAccount(orders, sales, '2026-12-11');
    const msg = accountMessage({ name: 'Ana Souza', businessName: 'Lari Presentes', account: a, today: '2026-12-11' });
    expect(msg).toContain('Oi, Ana!');
    expect(msg).toMatch(/Chegou, pronto para entregar\*\n• 2x Kaiak — R\$\s249,80\n• 1x Tododia — R\$\s59,90/);
    expect(msg).toMatch(/Aguardando a marca\*\n• 1x Essencial — R\$\s199,90/);
    expect(msg).toMatch(/Ficou em falta\* \(a marca não enviou\)\n• 1x Batom Una/);
    expect(msg).toContain('• 1x Ekos\n'); // sem preço: sem valor
    expect(msg).toMatch(/Em aberto: R\$\s100,00 · próximo pagamento R\$\s50,00 em 05\/01/);
    expect(msg).toMatch(/Vencido: R\$\s50,00/);
    expect(msg).toMatch(/\*Total da sua conta: R\$\s/);
    expect(msg).not.toContain('Velho');
  });

  it('logo depois da entrega: o que foi entregue vem primeiro; sem nada em aberto, agradece', () => {
    const a = customerAccount([], [], '2026-12-11');
    const msg = accountMessage({
      name: 'Bia',
      businessName: 'Lari Presentes',
      account: a,
      today: '2026-12-11',
      delivered: { items: [{ qty: 1, description: 'Kaiak', totalCents: 12490 }], totalCents: 12490, payment: 'Pix' },
    });
    expect(msg).toMatch(/Entregue hoje \(11\/12\)\*\n• 1x Kaiak — R\$\s124,90\nTotal desta entrega: R\$\s124,90\nPagamento: Pix/);
    expect(msg).toContain('*Tudo pago, obrigada!*');
    expect(msg).not.toContain('Ficou em falta');
  });
});

describe('boletos a cada N dias (#42)', () => {
  it('Natura: 5 boletos a cada 27 dias a partir de 03/01/2027, como no site da marca', () => {
    expect(scheduleDates('2027-01-03', 5, 27)).toEqual(['2027-01-03', '2027-01-30', '2027-02-26', '2027-03-25', '2027-04-21']);
  });
  it('1 mês mantém o mesmo dia; o padrão é 27 dias só para a Natura', () => {
    expect(scheduleDates('2027-01-31', 3, 'month')).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    expect(scheduleDates('2027-01-03', 1, 27)).toEqual(['2027-01-03']);
    expect(defaultBillEvery('Natura')).toBe(27);
    expect(defaultBillEvery('O Boticário')).toBe('month');
  });
});
