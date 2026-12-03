import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { Member } from '@familia/shared';
import { Button, Card, Field, Input, Loading, Notice, PageHeader, Pill, Select, apiFetch, errorMessage } from '@familia/ui';
import { BIZ_ROLE_LABEL } from '../../shared';
import { businessesQuery } from '../active';
import { useBiz } from '../context';

/** Exclusão da loja inteira (só a dona). Pede o nome da loja para não excluir por engano. */
function DeleteBusinessCard() {
  const { api, key, business } = useBiz();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState('');
  const del = useMutation({
    mutationFn: () => api.deleteBusiness(confirm),
    onSuccess: async () => {
      qc.removeQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: businessesQuery.queryKey });
      navigate('/loja', { replace: true }); // abre outra loja da pessoa, ou a tela de criar loja
    },
  });
  const matches = confirm.trim() === business.name.trim();
  return (
    <Card title="Excluir loja" className="mt-5 border-danger/40">
      <p className="text-sm text-muted">
        Apaga a loja <b className="text-ink">{business.name}</b> e tudo dela: produtos e kits, clientes, vendas, fiado e recebimentos, estoque, boletos e os
        acessos de quem ajuda. <b className="text-danger">Não dá para desfazer.</b>
      </p>
      {del.isError && (
        <div className="mt-4">
          <Notice tone="error">{errorMessage(del.error)}</Notice>
        </div>
      )}
      <form
        className="mt-4 grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (matches) del.mutate();
        }}
      >
        <Field label={`Para confirmar, digite o nome da loja: ${business.name}`}>
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
        </Field>
        <div>
          <Button type="submit" variant="danger" disabled={!matches} loading={del.isPending}>
            Excluir loja e todos os dados
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Quem tem acesso à loja. Dentro de Configurações vem sem cabeçalho próprio (`embedded`). */
export function Access({ embedded = false }: { embedded?: boolean }) {
  const { api, key, business } = useBiz();
  const qc = useQueryClient();
  const owner = business.role === 'owner';
  const members = useQuery({ queryKey: [...key, 'members'], queryFn: api.members });
  const family = useQuery({ queryKey: ['household'], queryFn: () => apiFetch<{ members: Member[] }>('/api/household'), enabled: owner });
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<'editor' | 'viewer'>('viewer');
  const refresh = () => qc.invalidateQueries({ queryKey: [...key, 'members'] });
  const add = useMutation({ mutationFn: () => api.setMember(userId, role), onSuccess: () => (setUserId(''), refresh()) });
  const remove = useMutation({ mutationFn: api.removeMember, onSuccess: refresh });
  const candidates = (family.data?.members ?? []).filter((m) => !members.data?.some((x) => x.userId === m.userId));

  return (
    <>
      {embedded ? (
        <h2 className="mt-8 mb-1 text-lg font-bold text-ink">Acesso à loja</h2>
      ) : (
        <PageHeader eyebrow={business.name} title="Acesso à loja" />
      )}
      <p className="mb-4 text-sm text-muted">Os dados da loja são privados. Só as pessoas abaixo veem; a família não vê por padrão.</p>
      {(members.isError || add.isError || remove.isError) && <Notice tone="error">{errorMessage(members.error ?? add.error ?? remove.error)}</Notice>}
      <Card title="Quem tem acesso" className="mb-5">
        {members.isLoading ? (
          <Loading />
        ) : (
          <ul className="grid gap-2">
            {members.data?.map((m) => (
              <li key={m.userId} className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-sm">
                <span>
                  <span className="text-ink">{m.name}</span> <span className="text-xs text-muted">{m.email}</span>
                </span>
                <span className="flex items-center gap-2">
                  <Pill tone={m.role === 'owner' ? 'accent' : 'neutral'}>{BIZ_ROLE_LABEL[m.role]}</Pill>
                  {owner && m.role !== 'owner' && (
                    <Button size="sm" variant="ghost" onClick={() => remove.mutate(m.userId)}>
                      Remover
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {owner && (
        <Card title="Dar acesso a alguém da família">
          {candidates.length ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (userId) add.mutate();
              }}
            >
              <Select value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Pessoa">
                <option value="">Escolha…</option>
                {candidates.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </Select>
              <Select value={role} onChange={(e) => setRole(e.target.value as typeof role)} aria-label="Permissão">
                <option value="viewer">Só visualiza</option>
                <option value="editor">Pode editar (vender, cadastrar)</option>
              </Select>
              <Button type="submit" loading={add.isPending}>
                Dar acesso
              </Button>
            </form>
          ) : (
            <p className="text-sm text-muted">Todo mundo da família já tem acesso, ou a família só tem você.</p>
          )}
        </Card>
      )}
      {owner && <DeleteBusinessCard />}
    </>
  );
}
