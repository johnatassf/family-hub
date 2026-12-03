-- Loja, Fases 1 e 3: marcas cadastráveis (#3), catálogo com apelidos (#4), ciclos (#5), configurações da loja,
-- duração dos produtos (#18) e revista do ciclo lida por IA (#17).
-- Só acrescenta: nenhuma tabela ou coluna existente muda; a coluna biz_products.brand (texto) continua valendo.

-- ---------- Marcas (#3) ----------
CREATE TABLE biz_brands (
  id               TEXT PRIMARY KEY,
  business_id      TEXT NOT NULL REFERENCES biz_businesses(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  color            TEXT,
  active           INTEGER NOT NULL DEFAULT 1,
  cycle_days       INTEGER,            -- duração do ciclo/campanha
  bill_days        INTEGER,            -- prazo do boleto (dias após o pedido)
  margin_pct       INTEGER,            -- margem padrão da revendedora (%)
  min_order_cents  INTEGER,            -- pedido mínimo em R$
  min_order_points INTEGER,            -- ou em pontos
  keywords         TEXT,               -- linhas da marca, separadas por vírgula (para reconhecer a marca pelo nome)
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  UNIQUE (business_id, name)
);

-- Toda loja começa com Natura, Avon e Jequiti, mais as marcas que já aparecem nos produtos e pedidos.
INSERT INTO biz_brands (id, business_id, name, created_at, updated_at)
SELECT lower(hex(randomblob(16))), b.id, n.name, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM biz_businesses b
  JOIN (
    SELECT 'Natura' AS name UNION SELECT 'Avon' UNION SELECT 'Jequiti'
  ) n;

INSERT OR IGNORE INTO biz_brands (id, business_id, name, created_at, updated_at)
SELECT lower(hex(randomblob(16))), x.business_id, x.brand, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM (
    SELECT business_id, trim(brand) AS brand FROM biz_products WHERE brand IS NOT NULL AND trim(brand) <> ''
    UNION SELECT business_id, trim(brand) FROM biz_order_items WHERE brand IS NOT NULL AND trim(brand) <> ''
    UNION SELECT business_id, trim(brand) FROM biz_brand_orders WHERE trim(brand) <> ''
  ) x;

-- Cor, regras e palavras-chave das marcas conhecidas.
UPDATE biz_brands SET color = '#d9822b', cycle_days = 21, keywords = 'natura, luna, kaiak, ekos, humor, essencial, tododia, chronos, una, mamae e bebe, andiroba, faces, lumina, homem' WHERE name = 'Natura';
UPDATE biz_brands SET color = '#c2185b', cycle_days = 21, keywords = 'avon, renew, far away, attraction, musk' WHERE name = 'Avon';
UPDATE biz_brands SET color = '#1f6fb2', cycle_days = 21, keywords = 'jequiti' WHERE name = 'Jequiti';
UPDATE biz_brands SET color = '#2e7d5b', keywords = 'boticario, egeo, botika, malbec, lily, floratta, quasar, zaad, nativa spa, cuide-se bem, match, make b, intense, coffee' WHERE name = 'O Boticário';
UPDATE biz_brands SET color = '#7b3fa0', keywords = 'eudora, siage' WHERE name = 'Eudora';
UPDATE biz_brands SET color = '#b4566c' WHERE name = 'Própria';

-- Produto aponta para a marca (o texto antigo continua igual ao nome da marca).
ALTER TABLE biz_products ADD COLUMN brand_id TEXT REFERENCES biz_brands(id) ON DELETE SET NULL;
UPDATE biz_products
   SET brand_id = (SELECT m.id FROM biz_brands m WHERE m.business_id = biz_products.business_id AND m.name = trim(biz_products.brand))
 WHERE brand IS NOT NULL AND trim(brand) <> '';

-- ---------- Catálogo (#4) e duração (#18) ----------
-- O código da marca continua em biz_products.sku (o campo "Código da marca" da tela); o preço de venda é o preço de catálogo.
ALTER TABLE biz_products ADD COLUMN size TEXT;                                   -- ex.: 100 ml
ALTER TABLE biz_products ADD COLUMN photo_key TEXT;                              -- foto no armazenamento de arquivos
ALTER TABLE biz_products ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0;     -- criado pela IA/texto livre: conferir
ALTER TABLE biz_products ADD COLUMN duration_days INTEGER;                       -- quanto tempo o produto dura (recompra)

UPDATE biz_products SET needs_review = 1
 WHERE notes LIKE 'Cadastrado ao receber%' OR notes LIKE 'Importado da planilha%';

CREATE INDEX biz_products_code_idx ON biz_products(business_id, sku);

-- Outros nomes do produto (como aparece em notas, revistas e mensagens).
CREATE TABLE biz_product_aliases (
  id          TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES biz_businesses(id) ON DELETE CASCADE,
  product_id  TEXT NOT NULL REFERENCES biz_products(id) ON DELETE CASCADE,
  alias       TEXT NOT NULL,
  alias_key   TEXT NOT NULL,           -- sem acento, minúsculo, espaços simples
  source      TEXT NOT NULL DEFAULT 'manual',
  created_at  TEXT NOT NULL,
  UNIQUE (product_id, alias_key)
);
CREATE INDEX biz_product_aliases_key_idx ON biz_product_aliases(business_id, alias_key);

-- ---------- Ciclos e campanhas (#5) ----------
CREATE TABLE biz_cycles (
  id             TEXT PRIMARY KEY,
  business_id    TEXT NOT NULL REFERENCES biz_businesses(id) ON DELETE CASCADE,
  brand_id       TEXT NOT NULL REFERENCES biz_brands(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,        -- ex.: "Ciclo 17/2026", "Campanha 18"
  start_date     TEXT NOT NULL,        -- AAAA-MM-DD
  end_date       TEXT NOT NULL,
  order_deadline TEXT,                 -- data limite para fazer o pedido à marca
  notes          TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX biz_cycles_brand_idx ON biz_cycles(business_id, brand_id, start_date);

-- ---------- Configurações da loja (JSON: dias para "sumida", duração padrão por categoria...) ----------
ALTER TABLE biz_businesses ADD COLUMN settings TEXT;

-- ---------- Revista do ciclo (#17) ----------
CREATE TABLE biz_catalogs (
  id           TEXT PRIMARY KEY,
  business_id  TEXT NOT NULL REFERENCES biz_businesses(id) ON DELETE CASCADE,
  brand_id     TEXT REFERENCES biz_brands(id) ON DELETE SET NULL,
  brand        TEXT NOT NULL,
  cycle_id     TEXT REFERENCES biz_cycles(id) ON DELETE SET NULL,
  title        TEXT NOT NULL,
  file_name    TEXT,
  pages        INTEGER NOT NULL,
  files_kept   INTEGER NOT NULL DEFAULT 1, -- 0 = o PDF já saiu do armazenamento (ficou só o extraído)
  created_by   TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX biz_catalogs_business_idx ON biz_catalogs(business_id, created_at);

-- Partes do PDF (lidas uma a uma pela IA).
CREATE TABLE biz_catalog_parts (
  catalog_id    TEXT NOT NULL REFERENCES biz_catalogs(id) ON DELETE CASCADE,
  part          INTEGER NOT NULL,
  first_page    INTEGER NOT NULL,
  last_page     INTEGER NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('pending', 'done', 'error')),
  file_key      TEXT,
  items         INTEGER NOT NULL DEFAULT 0,
  error         TEXT,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (catalog_id, part)
);

CREATE TABLE biz_catalog_items (
  id                  TEXT PRIMARY KEY,
  business_id         TEXT NOT NULL REFERENCES biz_businesses(id) ON DELETE CASCADE,
  catalog_id          TEXT NOT NULL REFERENCES biz_catalogs(id) ON DELETE CASCADE,
  part                INTEGER NOT NULL,
  page                INTEGER,
  code                TEXT,
  name                TEXT NOT NULL,
  size                TEXT,
  price_cents         INTEGER,           -- preço "por" (o que a cliente paga)
  regular_price_cents INTEGER,           -- preço "de" (sem promoção)
  discount_pct        INTEGER,
  promo_text          TEXT,
  is_promo            INTEGER NOT NULL DEFAULT 0,
  product_id          TEXT REFERENCES biz_products(id) ON DELETE SET NULL,
  created_at          TEXT NOT NULL
);
CREATE INDEX biz_catalog_items_catalog_idx ON biz_catalog_items(catalog_id, part);
CREATE INDEX biz_catalog_items_product_idx ON biz_catalog_items(product_id);
