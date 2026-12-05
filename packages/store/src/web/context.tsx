import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useMemo, useState } from 'react';
import { Outlet, useNavigate } from 'react-router';
import { Button, Card, Field, Input, Loading, Notice, PageHeader, errorMessage, useSession } from '@familia/ui';
import type { Business } from '../shared';
import { businessesQuery, pickBusiness, setActiveBusinessId, useActiveBusinessId } from './active';
import { type StoreApi, createBusiness, storeApi } from './api';
import { CatalogNewsBanner } from './catalogNews';
import { BottomNav } from './frame';

interface BizValue {
  business: Business;
  api: StoreApi;
  canWrite: boolean;
  /** Chave base das queries desta empresa. */
  key: (string | undefined)[];
}

const BizContext = createContext<BizValue | null>(null);

export function useBiz(): BizValue {
  const v = useContext(BizContext);
  if (!v) throw new Error('useBiz fora da loja');
  return v;
}

/** Criação de loja: a primeira (ninguém tem loja ainda) ou mais uma (quem já tem ou já ajuda em outra). */
function Setup({ another = false }: { another?: boolean }) {
  const { me } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState(`${me.user.name.split(' ')[0]} — Loja de presentes`);
  const create = useMutation({
    mutationFn: () => createBusiness(name.trim()),
    onSuccess: async ({ id }) => {
      setActiveBusinessId(id); // a loja nova vira o ambiente aberto
      await qc.invalidateQueries({ queryKey: businessesQuery.queryKey });
      navigate('/loja');
    },
  });
  return (
    <>
      <PageHeader
        eyebrow="Empresa"
        title={another ? 'Nova loja' : 'Loja de presentes'}
        description="Controle da loja: vendas (inclusive fiado), clientes, produtos, kits e cestas, estoque e boletos."
      />
      <Card title={another ? 'Criar outra loja' : 'Ativar o controle da loja'} className="max-w-xl">
        <p className="mb-4 text-sm text-muted">
          Os dados da loja são só seus: ninguém da família vê, a não ser quem você adicionar depois (como ajudante ou só para visualizar).
          {another && ' Para trocar entre suas lojas e o pessoal, use o seletor no topo do menu.'}
        </p>
        {create.isError && <Notice tone="error">{errorMessage(create.error)}</Notice>}
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Nome da loja">
            <Input value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={80} required />
          </Field>
          <div>
            <Button type="submit" loading={create.isPending}>
              {another ? 'Criar loja' : 'Ativar loja'}
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}

/** Rota /loja/nova: cria mais uma loja mesmo para quem já tem ou já ajuda em outra. */
export function NewBusiness() {
  return <Setup another />;
}

/** Carrega a loja ativa (escolhida no seletor de ambiente); sem nenhuma loja, mostra a ativação. */
export function StoreGate() {
  const businesses = useQuery(businessesQuery);
  const activeId = useActiveBusinessId();
  const business = businesses.data ? pickBusiness(businesses.data, activeId) : undefined;
  const value = useMemo<BizValue | null>(
    () => (business ? { business, api: storeApi(business.id), canWrite: business.role !== 'viewer', key: ['store', business.id] } : null),
    [business],
  );
  if (businesses.isLoading) return <Loading />;
  if (businesses.isError) return <Notice tone="error">{errorMessage(businesses.error)}</Notice>;
  if (!value) return <Setup />;
  return (
    <BizContext.Provider value={value}>
      {/* Espaço para o menu inferior do celular não cobrir o fim da página. */}
      <div className="pb-24 lg:pb-0">
        <Outlet />
      </div>
      <BottomNav canWrite={value.canWrite} />
      <CatalogNewsBanner />
    </BizContext.Provider>
  );
}
