-- TimescaleDB é opcional: usado em produção (imagem timescale/timescaledb),
-- ignorado em um PostgreSQL comum (desenvolvimento/CI).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') THEN
    CREATE EXTENSION IF NOT EXISTS timescaledb;
    PERFORM create_hypertable('telemetry', 'ts', migrate_data => true, if_not_exists => true);
    -- Compressão após 7 dias e retenção do dado bruto por 400 dias.
    ALTER TABLE telemetry SET (timescaledb.compress, timescaledb.compress_segmentby = 'device_id');
    PERFORM add_compression_policy('telemetry', INTERVAL '7 days', if_not_exists => true);
    PERFORM add_retention_policy('telemetry', INTERVAL '400 days', if_not_exists => true);
    RAISE NOTICE 'TimescaleDB habilitado para telemetry';
  ELSE
    RAISE NOTICE 'TimescaleDB indisponível: telemetry fica como tabela comum';
  END IF;
END
$$;
