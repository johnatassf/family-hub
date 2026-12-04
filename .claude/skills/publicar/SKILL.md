---
name: publicar
description: Publica uma nova versão do app Família (produção na Cloudflare) com release. Sobe a versão (1.1 → 1.2), escreve as Novidades, testa, faz commit e push, aplica as migrações, publica e fecha as issues. Use quando pedirem para publicar, subir, fazer deploy ou soltar uma release.
---

# Publicar uma versão

Toda publicação vira uma **release**: um número de versão novo e uma entrada em Novidades (`/novidades`). A versão que está rodando aparece no rodapé do menu, e o app avisa "Atualizar para X" quando o servidor já tem uma mais nova.

## Numeração

- `1.0, 1.1, 1.2…`: sobe o segundo número a cada publicação.
- Muda o primeiro número (`2.0`) só numa mudança grande, combinada com o dono.
- Uma correção pequena no mesmo dia também ganha número novo. Não reaproveite uma versão já publicada.

## Passos

1. **O que vai sair.** `git status` e `git log --oneline <última tag>..HEAD` (as tags são `v1.0`, `v1.1`…; sem tag, compare com o último commit da release anterior). Liste as issues do GitHub resolvidas (`gh issue list`); as issues ficam no GitHub, nunca no Jira.
2. **Novidades.** Acrescente a entrada **no topo** de `packages/shared/src/releases.ts`:
   - `version`: a próxima; `date`: hoje (AAAA-MM-DD); `title`: uma frase.
   - `items`: o que mudou, para quem usa o app. Comece por `Loja ·`, `Finanças ·` ou `App:`. Diga o que a pessoa consegue fazer agora, sem nomes de arquivo, rota ou função.
   - `APP_VERSION` sai sozinho da primeira entrada. Suba também `"version"` em `apps/platform/package.json` (`1.2` → `"1.2.0"`).
3. **README.** Se entrou tela, migração, segredo ou binding novo, atualize o README (tabelas de migrações, segredos e telas).
4. **Conferir.** Na raiz: `npm run typecheck`, `npm test` e `npm run build`. Se algo falhar, pare e conte o erro, com a saída.
5. **Commit e push.** Mensagem em português, começando pela área (`Loja: …`), com `Closes #N` das issues resolvidas e a versão (`Versão 1.2`). **Nunca** ponha o Claude como autor ou coautor: sem `Co-Authored-By`, sem "Generated with Claude Code". Depois `git push origin main`.
6. **Migrações.** Se houver arquivo novo em `apps/platform/migrations/`, aplique antes de publicar o código (só migrações que acrescentam, nunca apagar ou renomear colunas em uso):
   `cd apps/platform && npx wrangler d1 migrations apply DB --config wrangler.jsonc --env production --remote`
7. **Publicar.** `cd apps/platform && npm run deploy:production`. Confira que o site abre (200) e que `/api/public-config` devolve a versão nova.
8. **Tag e release no GitHub.** `git tag v1.2 && git push origin v1.2`, depois `gh release create v1.2 --title "Versão 1.2 — <título>" --notes-file <arquivo com os itens>`. O `gh` fica em `"/c/Program Files/GitHub CLI/gh.exe"` no bash do Windows.
9. **Issues.** Comente em cada issue o que entrou e em qual versão; feche as que o `Closes` não fechou.
10. **Contar.** Versão publicada, o que entrou, migrações aplicadas e o que ficou pendente (por exemplo, algo para a dona conferir no app).

## Cuidados

- A loja está em uso de verdade: nada pode quebrar o fluxo nem os dados que existem.
- Publicar e aplicar migração mexem em produção. Se a permissão for negada, pare e diga ao dono o comando exato para rodar. Não tente contornar.
- Não publique com teste falhando.
