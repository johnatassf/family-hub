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
} from '@familia/store/shared';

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
