/**
 * Prova de posse do aparelho no vínculo. Cada aparelho sai de fábrica com uma
 * chave de 32 bytes (partição fctry) que o backend também conhece; o MAC, que
 * é público, deixa de bastar para vincular.
 *
 *   proof = hex(HMAC-SHA256(claim_key, "nivel-claim-v1\n" + device_id + "\n" + claim_token))
 *
 * A chave nunca trafega, e a prova só vale para aquele claim_token.
 */
import { createHmac } from 'node:crypto';

export const CLAIM_KEY_BYTES = 32;

export function claimProof(key: Buffer, deviceId: string, claimToken: string): string {
  return createHmac('sha256', key).update(`nivel-claim-v1\n${deviceId}\n${claimToken}`).digest('hex');
}
