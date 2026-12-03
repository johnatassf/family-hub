import type { D1Migration } from '@cloudflare/vitest-plugin';
import type { Env as WorkerEnv } from '../src/worker/index';

declare global {
  // import.meta.glob do Vite (usado no teste de fronteira da loja).
  interface ImportMeta {
    glob(pattern: string | string[], options?: { query?: string; import?: string; eager?: boolean }): Record<string, unknown>;
  }
  namespace Cloudflare {
    interface Env extends WorkerEnv {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
