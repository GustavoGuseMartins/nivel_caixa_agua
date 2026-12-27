/* Gerado de contracts/device_config.schema.json por scripts/gen-types.ts — não editar. */

/**
 * Configuração por dispositivo. Fonte da verdade: backend. Publicada (retida) em v1/devices/{device_id}/config e editada pelo app via PUT /v1/devices/{id}/config. O firmware aplica apenas os campos que usa e confirma com config_version.
 */
export interface DeviceConfig {
  /**
   * Incrementado pelo backend a cada alteração.
   */
  config_version: number;
  /**
   * Regra adicional (validada em código): d_empty_mm - d_full_mm >= 100 (altura útil mínima).
   */
  calibration: {
    d_empty_mm: number;
    d_full_mm: number;
  };
  /**
   * Perfil opcional para estimar volume. a_mm/b_mm conforme o tipo: cylinder(a=diâmetro), rectangular(a=largura, b=comprimento), frustum(a=diâmetro do fundo, b=diâmetro no nível 100 %).
   */
  geometry?: null | {
    type: 'cylinder' | 'rectangular' | 'frustum';
    a_mm: number;
    b_mm?: number;
    /**
     * Capacidade de catálogo, só para exibição.
     */
    nominal_liters?: number;
  };
  /**
   * Intervalo de transmissão (5 a 15 min).
   */
  report_interval_s: number;
  /**
   * Intervalo de medição local (mais frequente que o envio).
   */
  measure_interval_s: number;
  /**
   * Se > 0, envios periódicos só ocorrem quando o nível mudou mais que isso desde o último envio, respeitando heartbeat_interval_s.
   */
  report_deadband_pct?: number;
  heartbeat_interval_s?: number;
  /**
   * Regra adicional (validada em código): low_level_threshold_pct + hysteresis_pct <= 95, senão o alerta quase nunca rearma.
   */
  low_level_threshold_pct: number;
  hysteresis_pct: number;
  /**
   * Gatilho local de envio imediato. 0 = desativado (padrão até validação térmica em campo).
   */
  rapid_drop_threshold_pct?: number;
  rapid_drop_window_s?: number;
  /**
   * Regra do backend ('alerta de queda anormal de nível'). Não é enviada ao firmware.
   */
  abnormal_drop?: {
    enabled?: boolean;
    threshold_pct?: number;
    night_window_start?: string;
    night_window_end?: string;
  };
  /**
   * IANA timezone para a janela noturna.
   */
  timezone?: string;
  ota_channel?: 'stable' | 'beta';
}
