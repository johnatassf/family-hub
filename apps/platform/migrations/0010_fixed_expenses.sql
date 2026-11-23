-- Gastos fixos com valor pela média (luz, água, gás…) e ligação com as transações.

-- 'fixed' = usa amount_cents; 'average' = média das últimas contas encontradas (amount_cents fica como estimativa sem histórico).
ALTER TABLE plan_entries ADD COLUMN amount_mode TEXT NOT NULL DEFAULT 'fixed' CHECK (amount_mode IN ('fixed', 'average'));
-- Texto procurado na descrição das transações (ex.: "ENEL"): acha os pagamentos para a média e para saber se o mês já foi pago.
ALTER TABLE plan_entries ADD COLUMN match_text TEXT;
-- Quantos meses fechados entram na média.
ALTER TABLE plan_entries ADD COLUMN avg_months INTEGER NOT NULL DEFAULT 3 CHECK (avg_months BETWEEN 1 AND 12);
-- Dia do vencimento (opcional): avisa quando passou do dia e o pagamento não apareceu.
ALTER TABLE plan_entries ADD COLUMN due_day INTEGER CHECK (due_day BETWEEN 1 AND 31);
