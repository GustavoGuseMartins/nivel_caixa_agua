/** Tipos das respostas da API (contracts/openapi.yaml). */
export type { DeviceConfig } from '@/contracts/device_config';

export type SensorStatus = 'OK' | 'SENSOR_TIMEOUT' | 'CHECKSUM_ERROR' | 'OUT_OF_RANGE';

export interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export interface Me {
  id: string;
  email: string;
  name: string;
}

export interface DeviceSummary {
  device_id: string;
  name: string;
  fw_version?: string;
  online: boolean;
  connection_state: 'unknown' | 'online' | 'offline' | 'shutdown';
  last_seen_at: string | null;
  last_reading_at: string | null;
  rssi: number | null;
  sensor_status: SensorStatus | null;
  level_pct: number | null;
  volume_l: number | null;
  config_version: number | null;
  config_acked_version: number | null;
  config_error: string | null;
}

export type AlertType = 'LOW_LEVEL' | 'ABNORMAL_DROP' | 'SENSOR_FAILURE' | 'DEVICE_OFFLINE' | 'DEVICE_BACK_ONLINE';

export interface Alert {
  id: string;
  type: AlertType;
  title: string;
  message: string;
  level_pct: number | null;
  created_at: string;
}

export type Resolution = 'raw' | '15m' | '1h' | '1d';

export interface TelemetryPoint {
  t: string;
  level_pct: number | null;
  level_min_pct: number | null;
  level_max_pct: number | null;
  volume_l: number | null;
  sensor_status: string;
}

export interface TelemetryResponse {
  resolution: Resolution;
  points: TelemetryPoint[];
}

export type Command = 'reboot' | 'measure_now' | 'ota_check';
