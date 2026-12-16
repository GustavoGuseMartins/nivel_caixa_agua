-- Esquema inicial do Monitor de Nível V0.

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  name          text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE push_tokens (
  token       text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform    text NOT NULL CHECK (platform IN ('android', 'ios')),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE claim_tokens (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

CREATE TABLE devices (
  device_id          text PRIMARY KEY,
  owner_id           uuid REFERENCES users(id) ON DELETE SET NULL,
  name               text NOT NULL DEFAULT 'Caixa d''água',
  secret_hash        text,
  fw_version         text,
  claimed_at         timestamptz,
  -- conexão MQTT: online | offline | shutdown (status retido / Last Will)
  connection_state   text NOT NULL DEFAULT 'unknown',
  last_seen_at       timestamptz,
  -- última leitura (desnormalizada para o dashboard)
  last_reading_at    timestamptz,
  last_level_pct     real,
  last_distance_mm   real,
  last_sensor_status text,
  last_rssi          smallint,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX devices_owner_idx ON devices (owner_id);

CREATE TABLE device_configs (
  device_id     text PRIMARY KEY REFERENCES devices(device_id) ON DELETE CASCADE,
  version       integer NOT NULL,
  config        jsonb NOT NULL,
  acked_version integer,
  ack_error     text,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Série temporal. O nível é recalculado pelo backend a partir de distance_mm
-- com a calibração vigente; device_level_pct guarda o que o aparelho enviou.
CREATE TABLE telemetry (
  device_id         text NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
  ts                timestamptz NOT NULL,
  received_at       timestamptz NOT NULL DEFAULT now(),
  distance_mm       real,
  level_pct         real,
  device_level_pct  real,
  rssi              smallint,
  sensor_status     text NOT NULL,
  fw_version        text,
  event             text,
  seq               integer,
  boot_count        integer,
  extra             jsonb
);
CREATE INDEX telemetry_device_ts_idx ON telemetry (device_id, ts DESC);
-- Deduplicação de reentregas QoS 1.
CREATE UNIQUE INDEX telemetry_dedupe_idx
  ON telemetry (device_id, ts, coalesce(boot_count, -1), coalesce(seq, -1));

CREATE TABLE alert_state (
  device_id  text PRIMARY KEY REFERENCES devices(device_id) ON DELETE CASCADE,
  state      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE alerts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id   text NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
  type        text NOT NULL,
  title       text NOT NULL,
  message     text NOT NULL,
  level_pct   real,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alerts_device_idx ON alerts (device_id, created_at DESC);

CREATE TABLE firmware_releases (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version     text NOT NULL,
  channel     text NOT NULL CHECK (channel IN ('stable', 'beta')),
  url         text NOT NULL,
  sha256      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  size        integer NOT NULL CHECK (size > 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (version, channel)
);
