-- WhatsApp da loja (#25). Só acrescenta.
-- O conector roda no computador da dona (Baileys) e fala com a plataforma por uma chave própria;
-- no futuro o mesmo lugar recebe a API oficial (provider = 'cloud').
CREATE TABLE biz_wa_links (
  business_id   TEXT PRIMARY KEY REFERENCES biz_businesses(id) ON DELETE CASCADE,
  provider      TEXT NOT NULL DEFAULT 'bridge' CHECK (provider IN ('bridge', 'cloud')),
  token_hash    TEXT,                 -- SHA-256 da chave do conector (a chave em si nunca fica gravada)
  status        TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('offline', 'qr', 'connecting', 'online', 'logged_out')),
  phone         TEXT,                 -- número conectado (só dígitos)
  last_seen_at  TEXT,                 -- último sinal do conector
  history_days  INTEGER NOT NULL DEFAULT 30,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- Mensagens das conversas com clientes cadastradas (as outras conversas nunca saem do computador).
-- Saída: nasce 'queued' na plataforma; o conector envia e informa 'sent' / 'delivered' / 'read' ou 'failed'.
CREATE TABLE biz_wa_messages (
  id           TEXT PRIMARY KEY,
  business_id  TEXT NOT NULL REFERENCES biz_businesses(id) ON DELETE CASCADE,
  customer_id  TEXT REFERENCES biz_customers(id) ON DELETE SET NULL,
  phone        TEXT NOT NULL,         -- número da cliente (só dígitos, com 55)
  wa_id        TEXT,                  -- id da mensagem no WhatsApp
  direction    TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  kind         TEXT NOT NULL DEFAULT 'text',
  body         TEXT,
  status       TEXT NOT NULL CHECK (status IN ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'received')),
  error        TEXT,
  sent_at      TEXT NOT NULL,         -- quando foi enviada ou recebida
  created_by   TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX biz_wa_messages_wa_idx ON biz_wa_messages(business_id, wa_id);
CREATE INDEX biz_wa_messages_customer_idx ON biz_wa_messages(business_id, customer_id, sent_at);
CREATE INDEX biz_wa_messages_status_idx ON biz_wa_messages(business_id, status);
