-- Identidade de fábrica: prova de posse no vínculo (ver docs/architecture.md,
-- "Vínculo"). Separada de `devices` porque sobrevive ao desvínculo.
-- claim_key é segredo: o backend precisa dela em claro para conferir o HMAC.
CREATE TABLE device_identities (
  device_id     text PRIMARY KEY,
  claim_key     bytea NOT NULL CHECK (octet_length(claim_key) = 32),
  registered_at timestamptz NOT NULL DEFAULT now()
);

-- Aparelho que consumiu o token: só ele pode repetir o pedido (resposta perdida).
ALTER TABLE claim_tokens ADD COLUMN used_by_device text;

-- Última versão da config entregue ao broker; diferente de `version` = o job reenvia.
ALTER TABLE device_configs ADD COLUMN published_version integer;

-- Release retirada: deixa de ser oferecida aos aparelhos.
ALTER TABLE firmware_releases ADD COLUMN withdrawn_at timestamptz;
