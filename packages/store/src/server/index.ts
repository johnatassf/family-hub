import { CRON, type CoreEnv, type ModuleHooks } from '@familia/core';
import type { StoreBindings } from './access';
import { processCatalogQueue } from './catalogs';
import { storeConnectRoutes, storeRoutes } from './routes';

export * as storeService from './service';
export type { BizCtx, StoreBindings, StoreEnv } from './access';

const hooks: ModuleHooks = {
  id: 'store',
  /** Quem sai da família leva as empresas dela; e perde o acesso às empresas de outras pessoas da família. */
  async onMemberRemoved(env: CoreEnv, householdId, userId) {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM biz_businesses WHERE household_id = ? AND owner_user_id = ?`).bind(householdId, userId),
      env.DB.prepare(
        `DELETE FROM biz_members WHERE user_id = ? AND business_id IN (SELECT id FROM biz_businesses WHERE household_id = ?)`,
      ).bind(userId, householdId),
    ]);
  },
};

export const storeModule = {
  id: 'store',
  basePath: '/store',
  routes: storeRoutes,
  /** Rotas sem login (chave própria), montadas em /api/connect/store: o conector do WhatsApp. */
  connectRoutes: storeConnectRoutes,
  hooks,
  /** A cada minuto: lê as partes de revista que estão na fila (#29). */
  async scheduled(env: StoreBindings, cron: string) {
    if (cron === CRON.everyMinute) await processCatalogQueue(env);
  },
};
