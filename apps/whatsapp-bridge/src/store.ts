// Tudo o que o conector guarda fica num arquivo SQLite no próprio computador (pasta data/, fora do git):
// a sessão do WhatsApp (chaves de criptografia), as mensagens que ele enviou (para reenvio, se o WhatsApp pedir)
// e o registro dos envios (para respeitar os limites por hora e por dia mesmo depois de reiniciar).
// A documentação do Baileys não recomenda a sessão em arquivos soltos para uso contínuo; por isso o SQLite.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type AuthenticationCreds, type AuthenticationState, BufferJSON, type SignalDataTypeMap, type WAMessage, initAuthCreds, proto } from '@whiskeysockets/baileys';

export class LocalStore {
  private db: DatabaseSync;

  constructor(file: string) {
    mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS auth (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sent (id TEXT PRIMARY KEY, message TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sends (at INTEGER NOT NULL);
    `);
  }

  private read(k: string) {
    const r = this.db.prepare('SELECT v FROM auth WHERE k = ?').get(k) as { v: string } | undefined;
    return r ? JSON.parse(r.v, BufferJSON.reviver) : null;
  }

  private write(k: string, v: unknown) {
    this.db.prepare('INSERT INTO auth (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, JSON.stringify(v, BufferJSON.replacer));
  }

  /** Sessão do WhatsApp (mesmo formato do useMultiFileAuthState do Baileys, mas num banco com transação). */
  authState(): { state: AuthenticationState; saveCreds: () => Promise<void> } {
    const creds: AuthenticationCreds = this.read('creds') ?? initAuthCreds();
    return {
      state: {
        creds,
        keys: {
          get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
            const data: { [id: string]: SignalDataTypeMap[T] } = {};
            for (const id of ids) {
              let value = this.read(`${type}-${id}`);
              if (type === 'app-state-sync-key' && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
              data[id] = value;
            }
            return data;
          },
          set: async (data) => {
            this.db.exec('BEGIN');
            try {
              for (const category in data) {
                const entries = data[category as keyof SignalDataTypeMap] ?? {};
                for (const id in entries) {
                  const value = entries[id];
                  if (value) this.write(`${category}-${id}`, value);
                  else this.db.prepare('DELETE FROM auth WHERE k = ?').run(`${category}-${id}`);
                }
              }
              this.db.exec('COMMIT');
            } catch (e) {
              this.db.exec('ROLLBACK');
              throw e;
            }
          },
        },
      },
      saveCreds: async () => this.write('creds', creds),
    };
  }

  /** Sessão encerrada no celular: apaga tudo para conectar de novo com QR. */
  clearAuth() {
    this.db.exec('DELETE FROM auth; DELETE FROM sent;');
  }

  /** Guarda o que foi enviado (o WhatsApp pode pedir para reenviar a quem não conseguiu decifrar). */
  saveSent(msg: WAMessage) {
    if (!msg.key.id || !msg.message) return;
    this.db.prepare('INSERT OR REPLACE INTO sent (id, message, at) VALUES (?, ?, ?)').run(msg.key.id, JSON.stringify(proto.Message.toObject(proto.Message.fromObject(msg.message))), Date.now());
    this.db.prepare('DELETE FROM sent WHERE at < ?').run(Date.now() - 7 * 86400_000);
  }

  getSent(id: string | null | undefined): proto.IMessage | undefined {
    if (!id) return undefined;
    const r = this.db.prepare('SELECT message FROM sent WHERE id = ?').get(id) as { message: string } | undefined;
    return r ? proto.Message.fromObject(JSON.parse(r.message)) : undefined;
  }

  /** Envios feitos pela plataforma: conta para os limites por hora e por dia. */
  recordSend() {
    this.db.prepare('INSERT INTO sends (at) VALUES (?)').run(Date.now());
    this.db.prepare('DELETE FROM sends WHERE at < ?').run(Date.now() - 2 * 86400_000);
  }

  sendsSince(ms: number) {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM sends WHERE at >= ?').get(Date.now() - ms) as { n: number }).n;
  }

  lastSendAt() {
    return (this.db.prepare('SELECT MAX(at) AS at FROM sends').get() as { at: number | null }).at ?? 0;
  }
}
