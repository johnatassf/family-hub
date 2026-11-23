-- Categoria "Terceiros": contas que a família pagou e não são dela (ex.: a conta de um parente).
-- Fica fora dos gastos da família na Visão geral e aparece à parte. Famílias novas já nascem com ela
-- (DEFAULT_CATEGORIES); aqui entra no fim da lista das famílias que já existem.
INSERT OR IGNORE INTO fin_categories (household_id, name, sort_order)
SELECT household_id, 'Terceiros', MAX(sort_order) + 1 FROM fin_categories GROUP BY household_id;
