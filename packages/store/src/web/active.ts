// Loja ativa (quem tem acesso a mais de uma escolhe no seletor de ambiente do menu).
// Fica no aparelho; se o armazenamento estiver bloqueado, vale só enquanto a aba estiver aberta.
import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import type { Workspace } from '@familia/ui';
import { BIZ_ROLE_LABEL, type Business } from '../shared';
import { listBusinesses } from './api';

const KEY = 'familia:loja-ativa';
const listeners = new Set<() => void>();
let memory: string | null = null;

export function getActiveBusinessId(): string | null {
  try {
    return localStorage.getItem(KEY) ?? memory;
  } catch {
    return memory;
  }
}

export function setActiveBusinessId(id: string) {
  memory = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // sem armazenamento: fica só na memória
  }
  listeners.forEach((l) => l());
}

export function useActiveBusinessId() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getActiveBusinessId,
    () => null,
  );
}

/** A loja escolhida; se ela não existir mais (ou nunca escolheu), a primeira da lista. */
export const pickBusiness = (list: Business[], activeId: string | null) => list.find((b) => b.id === activeId) ?? list[0];

export const businessesQuery = { queryKey: ['store', 'businesses'], queryFn: listBusinesses } as const;

/** Cada loja da pessoa vira um ambiente no seletor do menu. */
export function useStoreWorkspaces(enabled: boolean): Workspace[] {
  const businesses = useQuery({ ...businessesQuery, enabled });
  const activeId = useActiveBusinessId();
  const list = businesses.data ?? [];
  const current = pickBusiness(list, activeId);
  return list.map((b) => ({
    id: b.id,
    label: b.name,
    hint: BIZ_ROLE_LABEL[b.role],
    active: b.id === current?.id,
    activate: () => setActiveBusinessId(b.id),
  }));
}
