-- Forma de pagamento (Pix, transferência, boleto, débito…): separa os gastos da conta das faturas de cartão.
-- Os lançamentos novos usam o operationType da Pluggy e, sem ele, estas mesmas regras de texto (classify.ts).
-- LIKE '_' casa um caractere qualquer: cobre DEBITO, Débito e DÉBITO (upper() do SQLite não mexe em acento).
ALTER TABLE fin_transactions ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'other';

UPDATE fin_transactions SET payment_method = CASE
  WHEN account_type = 'CREDIT' THEN 'card'
  WHEN upper(description) LIKE '%PIX%' THEN 'pix'
  WHEN upper(description) LIKE '%TRANSFER%'
    OR (' ' || replace(replace(upper(description), '|', ' '), '-', ' ') || ' ') LIKE '% TED %'
    OR (' ' || replace(replace(upper(description), '|', ' '), '-', ' ') || ' ') LIKE '% DOC %' THEN 'transfer'
  WHEN upper(description) LIKE '%D_BITO AUTOM%' OR upper(description) LIKE '%BOLETO%' OR upper(description) LIKE '%PAGAMENTO%'
    OR upper(description) LIKE '%PAGTO%' OR upper(description) LIKE '%CONV_NIO%' THEN 'bill'
  WHEN upper(description) LIKE '%D_BITO%' THEN 'debit'
  WHEN upper(description) LIKE '%SAQUE%' THEN 'cash'
  WHEN upper(description) LIKE '%TARIFA%' OR upper(description) LIKE '%ANUIDADE%' OR upper(description) LIKE '%JUROS%'
    OR upper(description) LIKE '%ENCARGO%'
    OR (' ' || replace(replace(upper(description), '|', ' '), '-', ' ') || ' ') LIKE '% IOF %' THEN 'fees'
  ELSE 'other'
END;
