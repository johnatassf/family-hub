-- Revista lida em segundo plano (#29): o servidor lê as partes sozinho (rotina a cada minuto), tenta de novo quando
-- a IA falha e avisa quando a revista termina. Só acrescenta colunas; nada muda nas revistas que já existem.
ALTER TABLE biz_catalog_parts ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0; -- leituras já tentadas desde o envio
ALTER TABLE biz_catalog_parts ADD COLUMN next_try_at TEXT;                    -- depois de uma falha: quando tentar de novo
ALTER TABLE biz_catalog_parts ADD COLUMN locked_until TEXT;                   -- sendo lida agora (até essa hora)
ALTER TABLE biz_catalogs ADD COLUMN finished_at TEXT;                         -- quando a leitura terminou (para avisar)
ALTER TABLE biz_catalogs ADD COLUMN seen_at TEXT;                             -- quando o aviso foi visto
CREATE INDEX biz_catalog_parts_queue_idx ON biz_catalog_parts(status, next_try_at);
