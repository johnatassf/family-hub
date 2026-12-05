// Leitura por IA da nota, foto ou PDF do pedido que chegou (Claude Haiku 5.5: o mais barato que lê imagem e PDF bem).
// Sem a chave ANTHROPIC_API_KEY o app continua funcionando: a conferência é feita à mão.
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { fail, isLocalUrl, newId, nowIso } from '@familia/core';
import { type CatalogReadingItem, type CycleHint, type ReceiptReading, fullCatalogName, normalizeCatalogItem } from '../shared';
import { type BizCtx, canWrite } from './access';
import { toBase64 } from './files';

async function recordUsage(db: D1Database, biz: BizCtx, kind: 'receipt' | 'catalog' | 'chat_order', usage: { input_tokens: number; output_tokens: number }) {
  await db
    .prepare(`INSERT INTO biz_ai_usage (id, business_id, kind, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(newId(), biz.businessId, kind, usage.input_tokens, usage.output_tokens, nowIso())
    .run();
}

/**
 * Motivo da falha da IA em palavras da loja (sem crédito, chave recusada, limite, sobrecarga), ou null se não der
 * para saber. Vai na resposta e fica gravado na parte da revista, para a dona ver o que aconteceu.
 */
export function aiFailureReason(e: unknown): string | null {
  if (!(e instanceof Anthropic.APIError)) return null;
  const body = e.error as { error?: { message?: unknown } } | undefined;
  const detail = typeof body?.error?.message === 'string' ? body.error.message : '';
  if (/credit balance/i.test(detail)) return 'A conta da IA está sem crédito. Coloque crédito no Anthropic Console (Billing) e tente de novo.';
  if (e.status === undefined) return 'Não consegui falar com a IA (conexão caiu ou demorou demais). Tente de novo.';
  if (e.status === 401) return 'A chave da IA não foi aceita (errada, apagada ou desativada). Cadastre uma chave nova.';
  if (e.status === 403) return 'A chave da IA não tem permissão para isso. Confira a conta no Anthropic Console.';
  if (e.status === 413) return 'O arquivo é grande demais para a IA ler de uma vez.';
  if (e.status === 429) return 'A IA recebeu pedidos demais em pouco tempo (limite da conta). Espere um minuto e tente de novo.';
  if (e.status >= 500) return 'A IA está sobrecarregada ou fora do ar agora. Tente de novo em alguns minutos.';
  return `A IA recusou o pedido (${e.status}${detail ? `: ${detail.slice(0, 160)}` : ''}).`;
}

/** Falha que passa sozinha (conexão, limite por minuto, IA sobrecarregada): vale tentar de novo daqui a pouco. */
export const aiRetryable = (e: unknown) => e instanceof Anthropic.APIError && (e.status === undefined || e.status === 408 || e.status === 429 || e.status >= 500);

/** Falha na leitura de uma parte da revista; `retry` diz se o servidor deve tentar de novo sozinho. */
export class CatalogReadError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
  ) {
    super(message);
  }
}

export const AI_MODEL = 'claude-haiku-5-5';
/** Preço do Haiku 5.5 por milhão de tokens (até 100 mil tokens por pedido), em dólares. */
const USD_PER_MTOK = { input: 0.1, output: 0.5 };

const ReadingSchema = z.object({
  brand: z.string().nullable(),
  items: z.array(
    z.object({
      code: z.string().nullable(),
      description: z.string(),
      qty: z.number().int(),
      unit_cost: z.number().nullable(),
      unit_price: z.number().nullable(),
    }),
  ),
  total: z.number().nullable(),
});

const PROMPT = `Esta é a nota, foto da caixa ou PDF de um pedido de revenda de cosméticos (Natura, Avon, Jequiti, O Boticário etc.).
Liste cada produto que veio, na ordem do documento:
- code: o código do produto (só os dígitos), ou null se não aparecer;
- description: o nome do produto como está escrito;
- qty: a quantidade (inteiro);
- unit_cost: o valor unitário pago pela revendedora, em reais (número com ponto decimal), ou null se não aparecer;
- unit_price: o preço de venda ao cliente (preço da revista/catálogo/sugerido), em reais, ou null se não aparecer.
brand: a marca do pedido, se der para saber. total: o valor total do pedido em reais, ou null.
Não invente itens: se algo estiver ilegível, deixe de fora.`;

export type AiEnv = { ANTHROPIC_API_KEY?: string };

export async function readReceipt(env: AiEnv, db: D1Database, biz: BizCtx, file: { mediaType: string; data: string }): Promise<ReceiptReading> {
  canWrite(biz);
  if (!env.ANTHROPIC_API_KEY) fail(503, 'AI_NOT_CONFIGURED', 'A leitura por IA ainda não foi ligada. Confira os itens à mão.');
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const doc =
    file.mediaType === 'application/pdf'
      ? ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.data } } as const)
      : ({ type: 'image', source: { type: 'base64', media_type: file.mediaType as 'image/jpeg' | 'image/png' | 'image/webp', data: file.data } } as const);
  let res;
  try {
    res = await client.messages.parse({
      model: AI_MODEL,
      max_tokens: 8000,
      output_config: { effort: 'low', format: zodOutputFormat(ReadingSchema) },
      messages: [{ role: 'user', content: [doc, { type: 'text', text: PROMPT }] }],
    });
  } catch (e) {
    console.error('[ia] leitura falhou', e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
    return fail(502, 'UPSTREAM', aiFailureReason(e) ?? 'Não consegui ler o arquivo agora. Tente de novo ou confira à mão.');
  }
  await recordUsage(db, biz, 'receipt', res.usage);
  const out = res.parsed_output;
  if (res.stop_reason === 'refusal' || !out) fail(422, 'VALIDATION', 'Não consegui ler esse arquivo. Tente uma foto mais nítida ou confira à mão.');
  const cents = (v: number | null) => (v === null || !Number.isFinite(v) || v < 0 ? null : Math.round(v * 100));
  return {
    brand: out!.brand,
    items: out!.items
      .filter((i) => i.description.trim() && i.qty > 0)
      .map((i) => ({ code: i.code?.replace(/\D/g, '') || null, description: i.description.trim(), qty: Math.min(i.qty, 1000), unitCostCents: cents(i.unit_cost), unitPriceCents: cents(i.unit_price) })),
    totalCents: cents(out!.total),
  };
}

/** Uso da IA no mês (para Configurações): quantas leituras e o custo aproximado em dólares. */
export async function aiUsage(env: AiEnv, db: D1Database, biz: BizCtx, month: string) {
  const r = await db
    .prepare(
      `SELECT COUNT(CASE WHEN kind = 'receipt' THEN 1 END) AS n, COUNT(CASE WHEN kind = 'catalog' THEN 1 END) AS parts,
              COALESCE(SUM(input_tokens), 0) AS inp, COALESCE(SUM(output_tokens), 0) AS outp
         FROM biz_ai_usage WHERE business_id = ? AND substr(created_at, 1, 7) = ?`,
    )
    .bind(biz.businessId, month)
    .first<{ n: number; parts: number; inp: number; outp: number }>();
  const usd = ((r?.inp ?? 0) * USD_PER_MTOK.input + (r?.outp ?? 0) * USD_PER_MTOK.output) / 1_000_000;
  return { enabled: Boolean(env.ANTHROPIC_API_KEY), model: AI_MODEL, readings: r?.n ?? 0, catalogParts: r?.parts ?? 0, usd: Math.round(usd * 10000) / 10000 };
}

// ---------- Revista do ciclo (#17) ----------

const CatalogSchema = z.object({
  items: z.array(
    z.object({
      page: z.number().int().nullable(),
      code: z.string().nullable(),
      /** Título do bloco a que o código pertence (o nome costuma estar só nele). */
      line: z.string().nullable(),
      name: z.string(),
      size: z.string().nullable(),
      price: z.number().nullable(),
      regular_price: z.number().nullable(),
      discount_pct: z.number().nullable(),
      promo: z.string().nullable(),
      is_promo: z.boolean(),
    }),
  ),
  /** Ciclo/campanha e validade impressos na capa (só na parte que começa na página 1). */
  cycle: z
    .object({
      name: z.string().nullable(),
      start: z.string().nullable(),
      end: z.string().nullable(),
    })
    .nullable(),
});

const catalogPrompt = (brand: string, pages: number, cover: boolean, year: string) => `Estas são ${pages} página(s) da revista de vendas da ${brand} (cosméticos, venda direta).
Liste TODOS os produtos à venda nessas páginas, na ordem em que aparecem. Para cada um:
- page: o número da página DENTRO deste arquivo (1 a ${pages});
- code: o código do produto (só os dígitos), ou null;
- line: o título do bloco a que esse código pertence, como impresso (o texto maior, acima ou ao lado, ex.: "Tododia Algodão Hidratante Corporal"), ou null se o código não estiver num bloco com título;
- name: o nome COMPLETO do produto, que permita achá-lo numa busca sem olhar a revista: linha + tipo de produto + fragrância, cor ou variação + "Refil" quando for refil (ex.: "Kaiak Desodorante Colônia Masculino", "Tododia Algodão Hidratante Corporal Refil", "Una Batom Matte Nude 30").
  Na revista o nome muitas vezes fica só no título do bloco e, junto do código e do preço, aparece só a variação ("Refil", "Regular", "Kit", uma cor, um tamanho). Nesse caso junte o título com a variação. Nunca use como nome só "Refil", "Regular", "Kit", "Embalagem", uma cor ou um tamanho.
  Quando um título tem vários códigos (regular e refil, várias cores ou tamanhos), cada código é um item, cada um com o nome completo;
- size: volume ou tamanho (ex.: "100 ml", "75 g"), ou null;
- price: o preço que a cliente paga AGORA (o "por"), em reais (número com ponto decimal), ou null;
- regular_price: o preço antigo/riscado (o "de"), ou null se não houver;
- discount_pct: o percentual de desconto impresso (só o número), ou null;
- promo: o texto da oferta ("leve 3 pague 2", "2º item 50%", "kit com 3 itens", "exclusivo"), ou null;
- is_promo: true se o produto está em promoção ou oferta especial.
Dê atenção especial às promoções: preços riscados, selos de desconto, "leve X pague Y", kits e brindes.
Não invente: se o preço ou o código estiver ilegível, use null. Ignore páginas sem produtos (capa, índice, propaganda institucional).
${
  cover
    ? `Estas são as primeiras páginas: procure também o ciclo ou campanha da revista e a validade. cycle.name: como está impresso (ex.: "Ciclo 17/2026", "Campanha 18"); cycle.start e cycle.end: o primeiro e o último dia de validade no formato AAAA-MM-DD (se o ano não aparecer, use ${year}). Use null no que não aparecer; cycle = null se nada disso estiver impresso.`
    : 'cycle: null.'
}`;

/** Modo de teste local: em vez de chamar a IA, lê os itens escritos em JSON no próprio arquivo enviado. */
export const fakeAi = (env: AiEnv & { STORE_AI_FAKE?: string; APP_URL?: string }) => env.STORE_AI_FAKE === 'true' && isLocalUrl(env.APP_URL ?? '');

export type CatalogAiEnv = AiEnv & { STORE_AI_FAKE?: string; APP_URL?: string };

/**
 * Lê uma parte da revista (PDF de até ~12 páginas). As páginas voltam já na numeração da revista inteira.
 * Usa streaming: a resposta pode ter muitos itens. Falha com CatalogReadError (dizendo se vale tentar de novo).
 */
export async function readCatalogPart(env: CatalogAiEnv, db: D1Database, biz: BizCtx, part: { pdf: ArrayBuffer; brand: string; firstPage: number; lastPage: number }): Promise<{ items: CatalogReadingItem[]; cycle: CycleHint | null }> {
  const pages = part.lastPage - part.firstPage + 1;
  let items: z.infer<typeof CatalogSchema>['items'];
  let cycle: z.infer<typeof CatalogSchema>['cycle'] = null;
  const cover = part.firstPage === 1;
  if (fakeAi(env)) {
    const text = new TextDecoder().decode(part.pdf);
    const raw = JSON.parse(text.slice(text.indexOf('{'))) as { fail?: string; items?: object[] };
    // Para testar as novas tentativas: {"fail":"retry"} falha como a IA sobrecarregada; {"fail":"stop"}, como sem crédito.
    if (raw.fail) throw new CatalogReadError(raw.fail === 'retry' ? 'A IA está sobrecarregada ou fora do ar agora.' : 'A conta da IA está sem crédito.', raw.fail === 'retry');
    const out = CatalogSchema.partial({ cycle: true }).parse({ ...raw, items: raw.items?.map((i) => ({ line: null, ...i })) });
    items = out.items;
    cycle = out.cycle ?? null;
  } else {
    if (!env.ANTHROPIC_API_KEY) fail(503, 'AI_NOT_CONFIGURED', 'A leitura por IA ainda não foi ligada.');
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    let res;
    try {
      res = await client.messages
        .stream({
          model: AI_MODEL,
          max_tokens: 32000,
          output_config: { effort: 'low', format: zodOutputFormat(CatalogSchema) },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: toBase64(part.pdf) } },
                { type: 'text', text: catalogPrompt(part.brand, pages, cover, new Date().toISOString().slice(0, 4)) },
              ],
            },
          ],
        })
        .finalMessage();
    } catch (e) {
      console.error('[ia] revista falhou', e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
      throw new CatalogReadError(aiFailureReason(e) ?? 'A IA não conseguiu ler essa parte agora.', aiRetryable(e));
    }
    await recordUsage(db, biz, 'catalog', res.usage);
    if (res.stop_reason === 'max_tokens') throw new CatalogReadError('Essa parte tem produtos demais para uma leitura. Avise para ajustar o tamanho das partes.', false);
    if (res.stop_reason === 'refusal') throw new CatalogReadError('A IA se recusou a ler essa parte da revista.', false);
    if (!res.parsed_output) throw new CatalogReadError('A resposta da IA veio incompleta.', true);
    items = res.parsed_output!.items;
    cycle = res.parsed_output!.cycle;
  }
  const cents = (v: number | null) => (v === null || !Number.isFinite(v) || v <= 0 ? null : Math.round(v * 100));
  const isoDay = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
  const hint: CycleHint | null =
    cover && cycle ? { name: cycle.name?.trim().slice(0, 40) || null, startDate: isoDay(cycle.start), endDate: isoDay(cycle.end) } : null;
  const list = items
    .filter((i) => i.name.trim())
    .map((i) =>
      normalizeCatalogItem({
        page: i.page !== null && i.page >= 1 && i.page <= pages ? part.firstPage + i.page - 1 : null,
        code: i.code?.replace(/\D/g, '') || null,
        name: fullCatalogName(i.name.trim(), i.line).slice(0, 200),
        size: i.size?.trim().slice(0, 40) || null,
        priceCents: cents(i.price),
        regularPriceCents: cents(i.regular_price),
        discountPct: i.discount_pct === null ? null : Math.round(i.discount_pct),
        promoText: i.promo?.trim().slice(0, 200) || null,
        isPromo: i.is_promo,
      }),
    );
  return { items: list, cycle: hint && (hint.name || hint.endDate) ? hint : null };
}

// ---------- Pedido pela conversa do WhatsApp (#25) ----------
// Só roda quando a dona clica em "Registrar pedido": vai só o trecho escolhido da conversa (nada de catálogo),
// e a IA devolve os itens pedidos. O de-para com produtos e revista é feito depois, no nosso banco.

const ChatOrderSchema = z.object({
  items: z.array(
    z.object({
      description: z.string(),
      code: z.string().nullable(),
      brand: z.string().nullable(),
      qty: z.number().int(),
      unit_price: z.number().nullable(),
    }),
  ),
});

const CHAT_PROMPT = `Abaixo está um trecho de conversa de WhatsApp entre uma revendedora de cosméticos (Loja) e uma cliente.
Liste os produtos que a cliente PEDIU e que ficaram combinados (se ela desistiu ou trocou um item, vale a última decisão):
- description: o produto como foi escrito (linha + produto, cor ou fragrância, tamanho), sem saudações;
- code: o código do produto, se aparecer (só os dígitos), ou null;
- brand: a marca, se der para saber (Natura, O Boticário, Avon, Jequiti, Eudora…), ou null;
- qty: a quantidade (inteiro, 1 se não disser);
- unit_price: o preço unitário combinado em reais (número com ponto decimal), ou null.
Não invente itens e não inclua o que foi só perguntado ou oferecido sem a cliente confirmar.`;

export type ChatOrderItem = { description: string; code: string | null; brand: string | null; qty: number; unitPriceCents: number | null };

/** Lê os itens pedidos num trecho de conversa. No modo de teste, lê o JSON escrito na própria conversa. */
export async function readChatOrder(env: CatalogAiEnv, db: D1Database, biz: BizCtx, transcript: string): Promise<ChatOrderItem[]> {
  canWrite(biz);
  let out: z.infer<typeof ChatOrderSchema>;
  if (fakeAi(env)) {
    out = ChatOrderSchema.parse(JSON.parse(transcript.slice(transcript.indexOf('{'), transcript.lastIndexOf('}') + 1)));
  } else {
    if (!env.ANTHROPIC_API_KEY) fail(503, 'AI_NOT_CONFIGURED', 'A leitura por IA ainda não foi ligada. Monte o pedido à mão.');
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    let res;
    try {
      res = await client.messages.parse({
        model: AI_MODEL,
        max_tokens: 4000,
        output_config: { effort: 'low', format: zodOutputFormat(ChatOrderSchema) },
        messages: [{ role: 'user', content: `${CHAT_PROMPT}\n\n<conversa>\n${transcript}\n</conversa>` }],
      });
    } catch (e) {
      console.error('[ia] pedido pela conversa falhou', e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : e);
      return fail(502, 'UPSTREAM', aiFailureReason(e) ?? 'Não consegui ler a conversa agora. Tente de novo ou monte o pedido à mão.');
    }
    await recordUsage(db, biz, 'chat_order', res.usage);
    if (res.stop_reason === 'refusal' || !res.parsed_output) fail(422, 'VALIDATION', 'Não consegui entender o pedido nessa conversa. Monte à mão.');
    out = res.parsed_output!;
  }
  const cents = (v: number | null) => (v === null || !Number.isFinite(v) || v < 0 ? null : Math.round(v * 100));
  return out.items
    .filter((i) => i.description.trim() && i.qty > 0)
    .slice(0, 60)
    .map((i) => ({
      description: i.description.trim().slice(0, 200),
      code: i.code?.replace(/\D/g, '') || null,
      brand: i.brand?.trim() || null,
      qty: Math.min(i.qty, 1000),
      unitPriceCents: cents(i.unit_price),
    }));
}
