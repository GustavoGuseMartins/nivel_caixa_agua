/**
 * Onboarding BLE (docs/ble_protocol.md) como funções sobre portas:
 * `ProvDevice` (BLE/protocomm) e a API. A implementação real da porta fica
 * em espPort.ts; os testes usam um dispositivo simulado.
 *
 * Ordem: dev-info -> scan Wi-Fi -> calib set -> claim -> prov-config ->
 * status (polling) até CLOUD_BOUND -> config/nome no backend.
 */
import type { ApiClient } from '../api/client';
import type { DeviceConfig } from '../api/types';

export const DEVICE_NAME_PREFIX = 'NIVEL-';
export const SRP_USERNAME = 'wifiprov';
/** Código com que a biblioteca de BLE rejeita pedidos quando a conexão cai. */
export const DEVICE_DISCONNECTED = 'E_DEVICE_DISCONNECTED';
const MAX_STATUS_FAILURES = 3;
export const CALIB_MIN_FULL_MM = 50;
export const CALIB_MAX_EMPTY_MM = 4500;
/** Altura útil mínima (vazia - cheia), igual no firmware e no backend. */
export const CALIB_MIN_SPAN_MM = 100;

export interface WifiNetwork {
  ssid: string;
  rssi: number;
  /** 0 = aberta (sem senha). */
  auth: number;
}

/** Sessão BLE já autenticada (Security 2) com um aparelho. */
export interface ProvDevice {
  readonly name: string;
  /** JSON nos endpoints customizados (dev-info, calib, claim, status, wifi-reset). */
  request(endpoint: 'dev-info' | 'calib' | 'claim' | 'status' | 'wifi-reset', body: object): Promise<unknown>;
  scanWifi(): Promise<WifiNetwork[]>;
  /** Envia SSID/senha; rejeita se o Wi-Fi falhar. */
  provision(ssid: string, password: string): Promise<void>;
  disconnect(): void;
}

export interface DevInfo {
  device_id: string;
  fw_version: string;
  wifi_state: string;
  claimed: boolean;
}

export type ProvState =
  | 'IDLE'
  | 'CONNECTING_WIFI'
  | 'WIFI_OK'
  | 'WIFI_AUTH_FAIL'
  | 'WIFI_NOT_FOUND'
  | 'CLOUD_BOUND'
  | 'ERROR';

export interface Calibration {
  d_empty_mm: number;
  d_full_mm: number;
}

export type OnboardingErrorCode =
  | 'INVALID_QR'
  | 'BAD_RESPONSE'
  | 'INVALID_CALIBRATION'
  | 'NO_MEASUREMENT_YET'
  | 'SENSOR_ERROR'
  | 'WIFI_AUTH_FAIL'
  | 'WIFI_NOT_FOUND'
  | 'WIFI_FAILED'
  | 'CLAIM_REJECTED'
  | 'ALREADY_CLAIMED'
  | 'DEVICE_NOT_VERIFIED'
  | 'NO_INTERNET'
  | 'DEVICE_ERROR'
  | 'TIMEOUT'
  | 'SERVER_SYNC_FAILED'
  | 'WRONG_DEVICE'
  | 'NOT_LINKED';

const MESSAGES: Record<OnboardingErrorCode, string> = {
  INVALID_QR: 'QR code não reconhecido. Use o QR da etiqueta do monitor ou digite o código.',
  BAD_RESPONSE: 'O monitor respondeu algo inesperado. Atualize o app ou o firmware.',
  INVALID_CALIBRATION: 'Medidas inválidas: a distância "vazia" deve passar da "cheia" em pelo menos 10 cm (mín. 5 cm, máx. 450 cm).',
  NO_MEASUREMENT_YET: 'O sensor ainda não fez uma leitura. Aguarde alguns segundos e tente de novo.',
  SENSOR_ERROR: 'O sensor não conseguiu medir. Verifique se ele está apontado para a água, sem obstáculos.',
  WIFI_AUTH_FAIL: 'Senha do Wi-Fi incorreta.',
  WIFI_NOT_FOUND: 'O monitor não encontrou essa rede. Ele só funciona em redes de 2,4 GHz.',
  WIFI_FAILED: 'O monitor não conseguiu conectar ao Wi-Fi.',
  CLAIM_REJECTED: 'O servidor recusou o vínculo. Tente novamente.',
  ALREADY_CLAIMED: 'Este monitor já pertence a outra conta. Peça ao dono atual para removê-lo no app dele e tente de novo.',
  DEVICE_NOT_VERIFIED: 'O servidor não reconheceu este monitor como original. Fale com quem forneceu o aparelho.',
  NO_INTERNET: 'O monitor conectou ao Wi-Fi, mas não alcançou o servidor. Verifique a internet da rede.',
  DEVICE_ERROR: 'O monitor relatou um erro.',
  TIMEOUT: 'O monitor demorou demais para responder.',
  SERVER_SYNC_FAILED: 'O monitor foi vinculado, mas as medidas da caixa ainda não foram salvas. Sem elas, a porcentagem fica errada.',
  WRONG_DEVICE: 'Este não é o monitor desta caixa. Confira a etiqueta e tente de novo.',
  NOT_LINKED: 'Este monitor foi reiniciado de fábrica. Remova-o e adicione de novo pelo assistente.',
};

export class OnboardingError extends Error {
  constructor(
    readonly code: OnboardingErrorCode,
    readonly detail?: string,
  ) {
    super(MESSAGES[code] + (code === 'DEVICE_ERROR' && detail ? ` (${detail})` : ''));
    this.name = 'OnboardingError';
  }
}

// ---------------------------------------------------------------------------
// QR da etiqueta (formato padrão das apps de provisionamento da Espressif):
// {"ver":"v1","name":"NIVEL-1A2B","pop":"abcd1234","transport":"ble"}

export interface LabelInfo {
  name?: string;
  pop: string;
}

export function parseLabelQr(text: string): LabelInfo {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new OnboardingError('INVALID_QR');
  }
  const o = j as { name?: unknown; pop?: unknown; transport?: unknown };
  if (typeof o.pop !== 'string' || o.pop.length < 4 || o.pop.length > 64) throw new OnboardingError('INVALID_QR');
  if (o.transport !== undefined && o.transport !== 'ble') throw new OnboardingError('INVALID_QR');
  const name = typeof o.name === 'string' && o.name.startsWith(DEVICE_NAME_PREFIX) ? o.name : undefined;
  return { name, pop: o.pop };
}

// ---------------------------------------------------------------------------
// Endpoints

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export async function readDevInfo(dev: ProvDevice): Promise<DevInfo> {
  const r = await dev.request('dev-info', {});
  if (!isObj(r) || typeof r.device_id !== 'string' || typeof r.fw_version !== 'string') {
    throw new OnboardingError('BAD_RESPONSE');
  }
  return {
    device_id: r.device_id,
    fw_version: r.fw_version,
    wifi_state: String(r.wifi_state ?? 'UNKNOWN'),
    claimed: r.claimed === true,
  };
}

export function validateCalibration(c: Calibration): boolean {
  return (
    Number.isFinite(c.d_empty_mm) &&
    Number.isFinite(c.d_full_mm) &&
    c.d_full_mm >= CALIB_MIN_FULL_MM &&
    Math.round(c.d_empty_mm) - Math.round(c.d_full_mm) >= CALIB_MIN_SPAN_MM &&
    c.d_empty_mm <= CALIB_MAX_EMPTY_MM
  );
}

export async function setCalibration(dev: ProvDevice, c: Calibration): Promise<void> {
  if (!validateCalibration(c)) throw new OnboardingError('INVALID_CALIBRATION');
  const r = await dev.request('calib', {
    op: 'set',
    d_empty_mm: Math.round(c.d_empty_mm),
    d_full_mm: Math.round(c.d_full_mm),
  });
  if (!isObj(r)) throw new OnboardingError('BAD_RESPONSE');
  if (r.ok !== true) {
    throw new OnboardingError(r.error === 'INVALID_CALIBRATION' ? 'INVALID_CALIBRATION' : 'DEVICE_ERROR', String(r.error ?? ''));
  }
}

export interface LiveMeasure {
  distance_mm: number;
  stddev_mm: number | null;
  age_ms: number;
}

/** Leitura ao vivo para o assistente "usar leitura atual". */
export async function measureNow(dev: ProvDevice): Promise<LiveMeasure> {
  const r = await dev.request('calib', { op: 'measure' });
  if (!isObj(r)) throw new OnboardingError('BAD_RESPONSE');
  if (r.ok !== true) {
    throw new OnboardingError(r.error === 'NO_MEASUREMENT_YET' ? 'NO_MEASUREMENT_YET' : 'DEVICE_ERROR', String(r.error ?? ''));
  }
  if (r.sensor_status !== 'OK' || typeof r.distance_mm !== 'number') throw new OnboardingError('SENSOR_ERROR');
  return {
    distance_mm: r.distance_mm,
    stddev_mm: typeof r.stddev_mm === 'number' ? r.stddev_mm : null,
    age_ms: typeof r.age_ms === 'number' ? r.age_ms : 0,
  };
}

export async function readStatus(dev: ProvDevice): Promise<{ state: ProvState; detail: string | null }> {
  const r = await dev.request('status', {});
  if (!isObj(r) || typeof r.state !== 'string') throw new OnboardingError('BAD_RESPONSE');
  return { state: r.state as ProvState, detail: typeof r.detail === 'string' ? r.detail : null };
}

async function sendClaim(dev: ProvDevice, token: string, apiBase: string | undefined): Promise<void> {
  // O firmware só aceita api_base HTTPS; sem ele usa o padrão gravado no build.
  const body: Record<string, string> = { claim_token: token };
  if (apiBase?.startsWith('https://')) body.api_base = apiBase.replace(/\/$/, '');
  const r = await dev.request('claim', body);
  if (!isObj(r) || r.ok !== true) throw new OnboardingError('DEVICE_ERROR', isObj(r) ? String(r.error ?? '') : '');
}

/** Redes únicas por SSID (a mais forte), ordenadas por sinal, sem SSID vazio. */
export function dedupeNetworks(list: WifiNetwork[]): WifiNetwork[] {
  const best = new Map<string, WifiNetwork>();
  for (const n of list) {
    if (!n.ssid) continue;
    const cur = best.get(n.ssid);
    if (!cur || n.rssi > cur.rssi) best.set(n.ssid, n);
  }
  return [...best.values()].sort((a, b) => b.rssi - a.rssi);
}

// ---------------------------------------------------------------------------
// Vínculo + Wi-Fi

export type BindPhase = 'claim' | 'wifi' | 'cloud' | 'done';

export interface BindDeps {
  dev: ProvDevice;
  api: Pick<ApiClient, 'createClaimToken'>;
  apiBase?: string;
  ssid: string;
  password: string;
  onPhase?: (p: BindPhase) => void;
  /**
   * Pergunta ao servidor se o aparelho entrou na conta. Usada quando o BLE cai
   * ou o prazo acaba depois do vínculo ter começado: ele pode ter dado certo.
   */
  isBoundOnServer?: () => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  pollMs?: number;
  timeoutMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function stateError(state: ProvState, detail: string | null): OnboardingError | null {
  switch (state) {
    case 'WIFI_AUTH_FAIL':
      return new OnboardingError('WIFI_AUTH_FAIL');
    case 'WIFI_NOT_FOUND':
      return new OnboardingError('WIFI_NOT_FOUND');
    case 'ERROR':
      if (detail === 'NO_INTERNET') return new OnboardingError('NO_INTERNET');
      if (detail === 'CLAIM_REJECTED' || detail === 'CLAIM_EXPIRED') return new OnboardingError('CLAIM_REJECTED');
      if (detail === 'ALREADY_CLAIMED' || detail === 'DEVICE_NOT_VERIFIED') return new OnboardingError(detail);
      return new OnboardingError('DEVICE_ERROR', detail ?? undefined);
    default:
      return null;
  }
}

/** Rede que o aparelho já aceitou nesta sessão BLE. */
const acceptedWifi = new WeakMap<ProvDevice, string>();
const wifiKey = (ssid: string, password: string) => JSON.stringify([ssid, password]);

/**
 * Deixa o aparelho pronto para receber uma rede. O firmware recusa um segundo
 * envio depois que uma rede conectou, então: mesma rede, nada a fazer (true);
 * outra rede, pede para esquecer a atual (false = falta enviar).
 */
async function prepareWifi(dev: ProvDevice, ssid: string, password: string): Promise<boolean> {
  const { wifi_state } = await readDevInfo(dev);
  if (wifi_state !== 'CONNECTED') {
    acceptedWifi.delete(dev);
    return false;
  }
  if (acceptedWifi.get(dev) === wifiKey(ssid, password)) return true;
  acceptedWifi.delete(dev);
  const r = await dev.request('wifi-reset', {});
  if (!isObj(r) || r.ok !== true) throw new OnboardingError('WIFI_FAILED', isObj(r) ? String(r.error ?? '') : '');
  return false;
}

async function provisionWifi(dev: ProvDevice, ssid: string, password: string): Promise<void> {
  try {
    await dev.provision(ssid, password);
  } catch (err) {
    // A lib nativa só diz "falhou"; o endpoint status diz o motivo.
    const st = await readStatus(dev).catch(() => null);
    throw (st && stateError(st.state, st.detail)) ?? new OnboardingError('WIFI_FAILED', (err as Error)?.message);
  }
  acceptedWifi.set(dev, wifiKey(ssid, password));
}

const isDisconnect = (err: unknown) => (err as { code?: string })?.code === DEVICE_DISCONNECTED;

/** Lê o status tolerando falhas isoladas: o rádio é dividido entre BLE e Wi-Fi. */
function statusReader(dev: ProvDevice) {
  let failures = 0;
  return async () => {
    try {
      const st = await readStatus(dev);
      failures = 0;
      return st;
    } catch (err) {
      if (isDisconnect(err) || ++failures >= MAX_STATUS_FAILURES) throw err;
      return null;
    }
  };
}

/**
 * Envia o claim token e as credenciais Wi-Fi e acompanha o `status` até o
 * aparelho confirmar o vínculo com a nuvem. Se o token for recusado, pede um
 * novo e tenta mais uma vez na mesma sessão. Pode ser chamado de novo (senha
 * errada, sem internet, outra rede) com a mesma sessão BLE.
 */
export async function bindDevice(d: BindDeps): Promise<void> {
  const sleep = d.sleep ?? defaultSleep;
  const now = d.now ?? Date.now;
  const pollMs = d.pollMs ?? 1000;
  const deadline = now() + (d.timeoutMs ?? 90_000);

  d.onPhase?.('claim');
  const { claim_token } = await d.api.createClaimToken();
  // Antes do claim: com uma rede já conectada, ele seria usado na hora.
  const wifiReady = await prepareWifi(d.dev, d.ssid, d.password);
  await sendClaim(d.dev, claim_token, d.apiBase);

  const nextStatus = statusReader(d.dev);
  let claimRetried = false;
  try {
    if (!wifiReady) {
      d.onPhase?.('wifi');
      await provisionWifi(d.dev, d.ssid, d.password);
    }
    d.onPhase?.('cloud');
    while (now() < deadline) {
      const st = await nextStatus();
      if (st?.state === 'CLOUD_BOUND') {
        d.onPhase?.('done');
        return;
      }
      const err = st && stateError(st.state, st.detail);
      if (err?.code === 'CLAIM_REJECTED' && !claimRetried) {
        claimRetried = true;
        const t = await d.api.createClaimToken();
        await sendClaim(d.dev, t.claim_token, d.apiBase);
      } else if (err) {
        throw err;
      }
      await sleep(pollMs);
    }
    throw new OnboardingError('TIMEOUT');
  } catch (err) {
    // O monitor respondeu o motivo da falha: não há dúvida a tirar no servidor.
    const answered = err instanceof OnboardingError && !['TIMEOUT', 'BAD_RESPONSE', 'WIFI_FAILED'].includes(err.code);
    if (!answered && d.isBoundOnServer && (await d.isBoundOnServer().catch(() => false))) {
      d.onPhase?.('done');
      return;
    }
    throw err;
  }
}

/**
 * Depois do CLOUD_BOUND: grava nome e calibração no backend (a config do
 * backend prevalece sobre a gravada via BLE). O aparelho pode levar um
 * instante para aparecer na conta.
 */
export async function finishOnServer(
  api: Pick<ApiClient, 'getDevice' | 'renameDevice' | 'getConfig' | 'putConfig'>,
  deviceId: string,
  input: { name: string; calibration: Calibration },
  opts: { sleep?: (ms: number) => Promise<void>; attempts?: number } = {},
): Promise<void> {
  const sleep = opts.sleep ?? defaultSleep;
  const attempts = opts.attempts ?? 10;
  for (let i = 0; ; i++) {
    try {
      await api.getDevice(deviceId);
      break;
    } catch (err) {
      if (i + 1 >= attempts) throw new OnboardingError('SERVER_SYNC_FAILED', (err as Error)?.message);
      await sleep(1000);
    }
  }
  try {
    const name = input.name.trim();
    if (name) await api.renameDevice(deviceId, name.slice(0, 60));
    for (let i = 0; i < 2; i++) {
      const cfg: DeviceConfig = await api.getConfig(deviceId);
      try {
        await api.putConfig(deviceId, {
          ...cfg,
          calibration: {
            d_empty_mm: Math.round(input.calibration.d_empty_mm),
            d_full_mm: Math.round(input.calibration.d_full_mm),
          },
        });
        return;
      } catch (err) {
        // 409: outra alteração no meio; relê e tenta uma vez mais.
        if ((err as { status?: number }).status !== 409 || i === 1) throw err;
      }
    }
  } catch (err) {
    if (err instanceof OnboardingError) throw err;
    throw new OnboardingError('SERVER_SYNC_FAILED', (err as Error)?.message);
  }
}

export interface ChangeWifiDeps {
  dev: ProvDevice;
  /** Aparelho da tela de onde o usuário veio: evita trocar o Wi-Fi do monitor errado. */
  deviceId: string;
  ssid: string;
  password: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  pollMs?: number;
  timeoutMs?: number;
}

/**
 * Troca o Wi-Fi de um aparelho já vinculado. Funciona no pareamento pelo
 * botão e no modo de recuperação (que o firmware abre sozinho depois de
 * muito tempo sem Wi-Fi e que só oferece dev-info, status e o Wi-Fi).
 * Termina quando o firmware conecta ao Wi-Fi novo; ele então reinicia e
 * volta a falar com o servidor com as credenciais que já tinha. Se falhar, o
 * firmware volta para a rede anterior ao sair do pareamento.
 */
export async function changeWifi(d: ChangeWifiDeps): Promise<void> {
  const sleep = d.sleep ?? defaultSleep;
  const now = d.now ?? Date.now;
  const pollMs = d.pollMs ?? 1000;
  const deadline = now() + (d.timeoutMs ?? 60_000);

  const info = await readDevInfo(d.dev);
  if (info.device_id !== d.deviceId) throw new OnboardingError('WRONG_DEVICE');
  if (!info.claimed) throw new OnboardingError('NOT_LINKED');

  if (!(await prepareWifi(d.dev, d.ssid, d.password))) await provisionWifi(d.dev, d.ssid, d.password);
  const nextStatus = statusReader(d.dev);
  while (now() < deadline) {
    const st = await nextStatus();
    // Já vinculado: o firmware passa de WIFI_OK a CLOUD_BOUND sem claim.
    if (st?.state === 'CLOUD_BOUND') return;
    const err = st && stateError(st.state, st.detail);
    if (err) throw err;
    await sleep(pollMs);
  }
  throw new OnboardingError('TIMEOUT');
}
