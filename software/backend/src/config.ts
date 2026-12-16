/** Configuração via variáveis de ambiente (ver .env.example). */
export interface AppConfig {
  port: number;
  publicBaseUrl: string;
  databaseUrl: string;
  jwtSecret: string;
  accessTokenTtlS: number;
  refreshTokenTtlDays: number;
  claimTokenTtlMin: number;
  mqttUrl: string;
  mqttUsername?: string;
  mqttPassword?: string;
  deviceMqttUri: string;
  firmwareDir: string;
  adminToken?: string;
  fcmServiceAccountFile?: string;
  offlineAfterMin: number;
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(`variável de ambiente obrigatória ausente: ${name}`);
  }
  return v;
}

export function loadConfig(): AppConfig {
  const jwtSecret = required('JWT_SECRET');
  if (jwtSecret.length < 32 && process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET muito curto (mínimo 32 caracteres em produção)');
  }
  return {
    port: Number(process.env.PORT ?? 3000),
    publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    databaseUrl: required('DATABASE_URL'),
    jwtSecret,
    accessTokenTtlS: 15 * 60,
    refreshTokenTtlDays: 60,
    claimTokenTtlMin: 15,
    mqttUrl: process.env.MQTT_URL ?? 'mqtt://localhost:1883',
    mqttUsername: process.env.MQTT_USERNAME || undefined,
    mqttPassword: process.env.MQTT_PASSWORD || undefined,
    deviceMqttUri: required('DEVICE_MQTT_URI'),
    firmwareDir: process.env.FIRMWARE_DIR ?? './firmware-store',
    adminToken: process.env.ADMIN_TOKEN || undefined,
    fcmServiceAccountFile: process.env.FCM_SERVICE_ACCOUNT_FILE || undefined,
    offlineAfterMin: Number(process.env.OFFLINE_AFTER_MIN ?? 60),
  };
}
