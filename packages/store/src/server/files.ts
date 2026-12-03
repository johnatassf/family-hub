// Arquivos da loja (PDF das revistas, fotos dos produtos). Chave sempre `biz/<business_id>/...`, para dar para
// copiar tudo junto com a loja. Usa o bucket R2 `FILES` quando ele existe; sem ele (R2 ainda não ligado na conta),
// guarda no KV, que aceita até 25 MB por arquivo. A leitura procura nos dois, então dá para ligar o R2 depois.

export type FilesEnv = { FILES?: R2Bucket; KV: KVNamespace };

/** Maior arquivo aceito (limite do KV; no R2 seria bem maior). */
export const MAX_FILE_BYTES = 24 * 1024 * 1024;

const kvKey = (key: string) => `files:${key}`;
export const bizPrefix = (businessId: string) => `biz/${businessId}/`;

export async function putFile(env: FilesEnv, key: string, body: ArrayBuffer, contentType: string) {
  if (env.FILES) {
    await env.FILES.put(key, body, { httpMetadata: { contentType } });
    return;
  }
  await env.KV.put(kvKey(key), body, { metadata: { contentType } });
}

export async function getFile(env: FilesEnv, key: string): Promise<{ body: ReadableStream | ArrayBuffer; contentType: string } | null> {
  if (env.FILES) {
    const obj = await env.FILES.get(key);
    if (obj) return { body: obj.body, contentType: obj.httpMetadata?.contentType ?? 'application/octet-stream' };
  }
  const v = await env.KV.getWithMetadata<{ contentType?: string }>(kvKey(key), 'arrayBuffer');
  return v.value ? { body: v.value, contentType: v.metadata?.contentType ?? 'application/octet-stream' } : null;
}

export async function getFileBytes(env: FilesEnv, key: string): Promise<ArrayBuffer | null> {
  const f = await getFile(env, key);
  if (!f) return null;
  return f.body instanceof ArrayBuffer ? f.body : new Response(f.body).arrayBuffer();
}

export async function deleteFiles(env: FilesEnv, keys: string[]) {
  if (!keys.length) return;
  if (env.FILES) await env.FILES.delete(keys);
  await Promise.all(keys.map((k) => env.KV.delete(kvKey(k))));
}

/** Apaga todos os arquivos de uma loja (quando a loja é excluída). */
export async function deleteBusinessFiles(env: FilesEnv, businessId: string) {
  const prefix = bizPrefix(businessId);
  if (env.FILES) {
    let cursor: string | undefined;
    do {
      const page = await env.FILES.list({ prefix, cursor });
      if (page.objects.length) await env.FILES.delete(page.objects.map((o) => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  let cursor: string | undefined;
  do {
    const page = await env.KV.list({ prefix: kvKey(prefix), cursor });
    await Promise.all(page.keys.map((k) => env.KV.delete(k.name)));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
}

/** ArrayBuffer → base64 (para mandar o PDF à IA). */
export function toBase64(buf: ArrayBuffer) {
  const bytes = new Uint8Array(buf);
  // Com nodejs_compat o Buffer nativo é bem mais rápido (menos CPU no Worker).
  const NodeBuffer = (globalThis as { Buffer?: { from(b: Uint8Array): { toString(enc: 'base64'): string } } }).Buffer;
  if (NodeBuffer) return NodeBuffer.from(bytes).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
