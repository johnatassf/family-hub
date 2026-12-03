// Leitura por IA da nota, foto ou PDF do pedido que chegou (Claude Haiku 5.5: o mais barato que lê imagem e PDF bem).
// Sem a chave ANTHROPIC_API_KEY o app continua funcionando: a conferência é feita à mão.
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { fail, newId, nowIso } from '@familia/core';
import type { ReceiptReading } from '../shared';
import { type BizCtx, canWrite } from './access';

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
    }),
  ),
  total: z.number().nullable(),
});

const PROMPT = `Esta é a nota, foto da caixa ou PDF de um pedido de revenda de cosméticos (Natura, Avon, Jequiti, O Boticário etc.).
Liste cada produto que veio, na ordem do documento:
- code: o código do produto (só os dígitos), ou null se não aparecer;
- description: o nome do produto como está escrito;
- qty: a quantidade (inteiro);
- unit_cost: o valor unitário pago pela revendedora, em reais (número com ponto decimal), ou null se não aparecer.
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
    return fail(502, 'UPSTREAM', 'Não consegui ler o arquivo agora. Tente de novo ou confira à mão.');
  }
  await db
    .prepare(`INSERT INTO biz_ai_usage (id, business_id, kind, input_tokens, output_tokens, created_at) VALUES (?, ?, 'receipt', ?, ?, ?)`)
    .bind(newId(), biz.businessId, res.usage.input_tokens, res.usage.output_tokens, nowIso())
    .run();
  const out = res.parsed_output;
  if (res.stop_reason === 'refusal' || !out) fail(422, 'VALIDATION', 'Não consegui ler esse arquivo. Tente uma foto mais nítida ou confira à mão.');
  const cents = (v: number | null) => (v === null || !Number.isFinite(v) || v < 0 ? null : Math.round(v * 100));
  return {
    brand: out!.brand,
    items: out!.items
      .filter((i) => i.description.trim() && i.qty > 0)
      .map((i) => ({ code: i.code?.replace(/\D/g, '') || null, description: i.description.trim(), qty: Math.min(i.qty, 1000), unitCostCents: cents(i.unit_cost) })),
    totalCents: cents(out!.total),
  };
}

/** Uso da IA no mês (para Configurações): quantas leituras e o custo aproximado em dólares. */
export async function aiUsage(env: AiEnv, db: D1Database, biz: BizCtx, month: string) {
  const r = await db
    .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(input_tokens), 0) AS inp, COALESCE(SUM(output_tokens), 0) AS outp FROM biz_ai_usage WHERE business_id = ? AND substr(created_at, 1, 7) = ?`)
    .bind(biz.businessId, month)
    .first<{ n: number; inp: number; outp: number }>();
  const usd = ((r?.inp ?? 0) * USD_PER_MTOK.input + (r?.outp ?? 0) * USD_PER_MTOK.output) / 1_000_000;
  return { enabled: Boolean(env.ANTHROPIC_API_KEY), model: AI_MODEL, readings: r?.n ?? 0, usd: Math.round(usd * 10000) / 10000 };
}
