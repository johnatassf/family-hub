// Conversa com a plataforma (o app da loja na Cloudflare). O conector sempre chama; a plataforma nunca chama o computador,
// então não precisa abrir porta nem ter IP fixo. A chave do conector diz de qual loja é.
import type { BridgeConfig, BridgeHello, BridgeInbound, BridgeOutgoing, BridgeReceipt } from '@familia/store/shared';

export class Platform {
  private base: string;
  private origin: string;

  constructor(
    url: string,
    private key: string,
  ) {
    this.origin = new URL(url).origin;
    this.base = `${this.origin}/api/connect/store/whatsapp`;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.key}`,
        // A API só aceita escrita vinda do próprio app (proteção contra sites de fora); o conector se apresenta como ele.
        Origin: this.origin,
        'Content-Type': 'application/json',
        'User-Agent': 'familia-whatsapp-bridge/1.0',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 401) throw new KeyError('A chave do conector não vale mais. Gere uma nova em Configurações → WhatsApp e ponha no arquivo .env.');
    if (res.status === 404) throw new KeyError('A plataforma ainda não tem o conector do WhatsApp (publique a versão nova) ou o endereço FAMILIA_URL está errado.');
    if (!res.ok) throw new Error(`plataforma ${method} ${path}: ${res.status} ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  }

  hello(h: BridgeHello) {
    return this.call<BridgeConfig>('POST', '/hello', h);
  }
  outbox() {
    return this.call<BridgeOutgoing[]>('GET', '/outbox');
  }
  report(id: string, r: { ok: boolean; waId?: string | null; error?: string | null; sentAt?: string | null }) {
    return this.call<{ ok: true }>('POST', `/outbox/${encodeURIComponent(id)}`, r);
  }
  messages(messages: BridgeInbound[]) {
    return this.call<{ saved: number; skipped: number }>('POST', '/messages', { messages });
  }
  receipts(updates: BridgeReceipt[]) {
    return this.call<{ ok: true }>('POST', '/receipts', { updates });
  }
}

export class KeyError extends Error {}
