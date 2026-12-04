-- Revista com ciclo: o que a IA leu da capa (nome e validade) fica guardado. Quando não deu para saber até quando
-- a revista vale, a tela pede essa data com uma sugestão. Só acrescenta.
ALTER TABLE biz_catalogs ADD COLUMN cycle_hint TEXT; -- JSON {"name","startDate","endDate"} lido da revista
