# Conector do WhatsApp

Programa que roda no computador da loja (Windows, Mac ou Linux) e liga o WhatsApp da dona à plataforma. Ele usa o [Baileys](https://baileys.wiki), que entra como um "aparelho conectado", igual ao WhatsApp Web.

- **Recebe:** grava na plataforma só as conversas com **clientes cadastradas** (comparando o telefone da ficha) dos últimos 30 dias. As outras conversas não saem do computador.
- **Envia:** só as mensagens que alguém escreveu na ficha da cliente. Nada é automático.
- **Sempre chama a plataforma:** não precisa abrir porta nem ter IP fixo.

## Ligar

1. Node.js 22.13 ou mais novo, e `npm install` na raiz do projeto.
2. No app: Loja → Configurações → WhatsApp → **Gerar chave do conector**.
3. Copie `.env.example` para `.env` nesta pasta e preencha `FAMILIA_KEY`.
4. Na raiz do projeto, rode `npm run whatsapp`.
5. No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho, e leia o QR do terminal. Para conectar sem QR, preencha `PAIR_PHONE` e digite o código que aparecer.

A sessão fica em `data/` (SQLite), fora do git. **Não compartilhe essa pasta:** quem tiver ela tem acesso ao WhatsApp. Para desconectar, use "Aparelhos conectados" no celular ou o botão Desconectar em Configurações.

## Para não parecer robô

O WhatsApp não tem uma lista pública do que ele vigia, e **não há garantia** contra bloqueio: o Baileys não é oficial e automatizar a conta vai contra os termos do WhatsApp. O conector reduz o risco imitando uma pessoa:

| Cuidado | Como |
|---|---|
| Só envio manual | Sai só o que foi escrito na ficha. Não existe envio em massa nem disparo automático. |
| Uma de cada vez | Fila única, com 15 a 40 s de pausa ao trocar de conversa e 3 a 8 s na mesma conversa. |
| "Digitando…" | Mostra "digitando" por um tempo proporcional ao texto (2 a 9 s) antes de enviar. |
| Limites | No máximo 20 por hora e 60 por dia, contados no computador e também na plataforma. |
| Presença discreta | Não fica "online" ao conectar (o celular continua recebendo notificações), só durante o envio. |
| Sem confirmação de leitura | O conector nunca marca mensagens como lidas. |
| Aviso do WhatsApp | Se o WhatsApp avisar de limite de contato novo (`reachoutTimeLock`), os envios param até liberar. |

Se um dia a loja migrar para a API oficial (WhatsApp Cloud API), a plataforma já separa o tipo de conexão (`provider`) e guarda as mensagens do mesmo jeito.
