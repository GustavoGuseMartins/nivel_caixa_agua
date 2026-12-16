-- Coredumps enviados pelo firmware após um crash (formato bruto da partição
-- "coredump"; decodificar com esp-coredump e o .elf da mesma versão).
CREATE TABLE device_coredumps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id   text NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
  received_at timestamptz NOT NULL DEFAULT now(),
  fw_version  text,
  summary     jsonb,
  size        integer NOT NULL,
  data        bytea NOT NULL
);
CREATE INDEX device_coredumps_device_idx ON device_coredumps (device_id, received_at DESC);
