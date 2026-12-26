/* Gerado de contracts/telemetry.schema.json por scripts/gen-types.ts — não editar. */

/**
 * Mensagem de telemetria dispositivo -> backend (MQTT v1/devices/{device_id}/telemetry). Campos além do núcleo da especificação são opcionais; propriedades desconhecidas são aceitas e ignoradas pelo backend para permitir evolução do firmware sem quebrar a ingestão.
 */
export type Telemetry = {
  /**
   * Prefixo do tipo de placa + MAC completo (12 dígitos hex, minúsculos).
   */
  device_id: string;
  /**
   * Unix epoch em segundos (UTC), após SNTP. null se o relógio ainda não foi sincronizado; o backend usa então received_at.
   */
  timestamp: number | null;
  /**
   * Distância filtrada sensor -> superfície. null quando sensor_status != OK.
   */
  distance_mm: number | null;
  /**
   * Nível calculado pelo dispositivo com a calibração local. Informativo: o backend recalcula a partir de distance_mm. null quando sensor_status != OK (nunca reportar 0 % por falha).
   */
  level_pct: number | null;
  /**
   * RSSI do Wi-Fi em dBm.
   */
  rssi: number;
  /**
   * OUT_OF_RANGE: fora do alcance do sensor, além do fundo da caixa (d_empty_mm + margem) ou rajada dividida entre ecos diferentes.
   */
  sensor_status: 'OK' | 'SENSOR_TIMEOUT' | 'CHECKSUM_ERROR' | 'OUT_OF_RANGE';
  fw_version: string;
  /**
   * Motivo do envio.
   */
  event?: 'periodic' | 'critical' | 'boot' | 'shutdown';
  /**
   * Presente quando event == critical.
   */
  critical_reasons?: ('LOW_LEVEL' | 'LOW_LEVEL_CLEARED' | 'RAPID_DROP')[];
  /**
   * Contador de mensagens desde o boot (detecta perda e duplicata).
   */
  seq?: number;
  boot_count?: number;
  /**
   * esp_reset_reason() do último boot, ex.: POWERON, BROWNOUT, TASK_WDT, PANIC, SW, DEEPSLEEP.
   */
  reset_reason?: string;
  uptime_s?: number;
  /**
   * Bytes livres (soak test).
   */
  free_heap?: number;
  min_free_heap?: number;
  valid_samples?: number;
  stddev_mm?: number | null;
  /**
   * Temperatura interna do ESP32-C3 em °C (sensor do chip). Fica alguns graus acima do ambiente com o Wi-Fi ligado; serve para correlacionar a deriva da medida com o calor, não como termômetro. Ausente se a leitura falhar.
   */
  chip_temp_c?: number;
};
