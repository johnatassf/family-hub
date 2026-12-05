-- Fiado parcelado (#28): as parcelas combinadas na venda, cada uma com a sua data.
-- Só acrescenta: vendas antigas continuam com a data única em biz_sales.due_date,
-- que passa a guardar a data da próxima parcela em aberto.
CREATE TABLE biz_sale_installments (
  sale_id      TEXT NOT NULL REFERENCES biz_sales(id) ON DELETE CASCADE,
  number       INTEGER NOT NULL CHECK (number > 0),
  due_date     TEXT NOT NULL,                       -- AAAA-MM-DD
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  PRIMARY KEY (sale_id, number)
);
