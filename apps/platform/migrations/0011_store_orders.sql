-- Loja, Fase 2: pedidos de clientes, pedido à marca, recebimento da mercadoria e entrega.
-- Só acrescenta: nenhuma tabela ou coluna existente muda.

-- Pedido à marca (Natura, Avon...): junta os itens pedidos de uma vez no site da marca.
CREATE TABLE biz_brand_orders (
  id            TEXT PRIMARY KEY,
  business_id   TEXT NOT NULL REFERENCES biz_businesses(id) ON DELETE CASCADE,
  brand         TEXT NOT NULL,
  cycle         TEXT,                  -- ciclo/campanha da marca (ex.: "17")
  status        TEXT NOT NULL CHECK (status IN ('placed', 'received')),
  placed_date   TEXT NOT NULL,         -- AAAA-MM-DD: quando fez o pedido no site
  received_date TEXT,                  -- quando a caixa chegou e foi conferida
  notes         TEXT,
  created_by    TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX biz_brand_orders_business_idx ON biz_brand_orders(business_id, status, placed_date);

-- Item encomendado: de uma cliente ou para o estoque da loja (customer_id NULL).
-- Caminho: a pedir (pending) → pedido à marca (ordered) → chegou (arrived) → entregue (delivered).
-- Também: em falta na marca (unavailable) e cancelado (canceled).
-- Item da loja que chega vai direto para o estoque e fica como entregue.
CREATE TABLE biz_order_items (
  id               TEXT PRIMARY KEY,
  business_id      TEXT NOT NULL REFERENCES biz_businesses(id) ON DELETE CASCADE,
  customer_id      TEXT REFERENCES biz_customers(id) ON DELETE SET NULL,
  product_id       TEXT REFERENCES biz_products(id) ON DELETE SET NULL,
  brand            TEXT,
  code             TEXT,               -- código do folheto/site da marca
  description      TEXT NOT NULL,
  qty              INTEGER NOT NULL CHECK (qty > 0),
  unit_price_cents INTEGER,            -- preço para a cliente (NULL = a confirmar)
  unit_cost_cents  INTEGER,            -- quanto a loja paga à marca
  cycle            TEXT,
  status           TEXT NOT NULL CHECK (status IN ('pending', 'ordered', 'arrived', 'delivered', 'unavailable', 'canceled')),
  brand_order_id   TEXT REFERENCES biz_brand_orders(id) ON DELETE SET NULL,
  sale_id          TEXT REFERENCES biz_sales(id) ON DELETE SET NULL,
  notes            TEXT,
  created_by       TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX biz_order_items_business_idx ON biz_order_items(business_id, status);
CREATE INDEX biz_order_items_customer_idx ON biz_order_items(customer_id);
CREATE INDEX biz_order_items_brand_order_idx ON biz_order_items(brand_order_id);

-- Boleto ligado ao pedido à marca que o gerou (opcional).
ALTER TABLE biz_payables ADD COLUMN brand_order_id TEXT REFERENCES biz_brand_orders(id) ON DELETE SET NULL;

-- Uso da IA (leitura de nota/foto), para mostrar o gasto do mês.
CREATE TABLE biz_ai_usage (
  id            TEXT PRIMARY KEY,
  business_id   TEXT NOT NULL REFERENCES biz_businesses(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  input_tokens  INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX biz_ai_usage_business_idx ON biz_ai_usage(business_id, created_at);
