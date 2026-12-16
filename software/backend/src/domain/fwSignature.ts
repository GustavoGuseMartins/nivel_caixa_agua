/**
 * Assinatura de imagem de aplicação no esquema do Secure Boot V2 (RSA-3072),
 * como a gerada por `espsecure sign-data --version 2`.
 *
 * Layout: imagem preenchida até múltiplo de 4096 B + setor de assinatura de
 * 4096 B com até 3 blocos de 1216 B:
 *   magic 0xE7 | versão 0x02 | 2 B reservados | SHA-256 da imagem (32 B) |
 *   chave pública RSA (n 384 B LE, e u32, rinv 384 B, mdash u32) |
 *   assinatura RSA-PSS (384 B LE) | CRC32 dos 1196 B anteriores | 16 B.
 *
 * O firmware só aceita um OTA assinado pela mesma chave da imagem que está
 * rodando; publicar uma imagem com outra chave faria todos os aparelhos
 * baixarem e rejeitarem a atualização para sempre.
 */
import { createHash, createPublicKey, verify, constants, type KeyObject } from 'node:crypto';
import { crc32 } from 'node:zlib';

const SECTOR = 4096;
const BLOCK = 1216;
const MAGIC = 0xe7;
const VERSION_RSA = 0x02;
const OFF_DIGEST = 4;
const OFF_N = 36;
const OFF_E = OFF_N + 384;
const OFF_SIG = OFF_E + 4 + 384 + 4; // após rinv e mdash
const OFF_CRC = OFF_SIG + 384; // 1196

export type SignatureCheck =
  | { status: 'unsigned' }
  | { status: 'invalid'; reason: string }
  | { status: 'valid'; keyFingerprint: string };

/** SHA-256 do módulo (big-endian): identifica a chave em logs e mensagens. */
function fingerprint(nBigEndian: Buffer): string {
  return createHash('sha256').update(nBigEndian).digest('hex').slice(0, 16);
}

function reversed(b: Buffer): Buffer {
  return Buffer.from(b).reverse();
}

export function hasSignatureSector(bin: Buffer): boolean {
  if (bin.length < 2 * SECTOR || bin.length % SECTOR !== 0) return false;
  const s = bin.length - SECTOR;
  return bin[s] === MAGIC && bin[s + 1] === VERSION_RSA;
}

/**
 * Confere o 1º bloco de assinatura: CRC, SHA-256 da imagem, assinatura
 * RSA-PSS e, se `expectedKey` for dado, que a chave embutida é essa.
 */
export function checkSignature(bin: Buffer, expectedKey?: KeyObject): SignatureCheck {
  if (!hasSignatureSector(bin)) return { status: 'unsigned' };
  const start = bin.length - SECTOR;
  const block = bin.subarray(start, start + BLOCK);

  if (block.readUInt32LE(OFF_CRC) !== crc32(block.subarray(0, OFF_CRC))) {
    return { status: 'invalid', reason: 'CRC do bloco de assinatura não confere' };
  }
  const image = bin.subarray(0, start);
  const digest = createHash('sha256').update(image).digest();
  if (!digest.equals(block.subarray(OFF_DIGEST, OFF_DIGEST + 32))) {
    return { status: 'invalid', reason: 'SHA-256 da imagem não confere com o bloco (imagem alterada depois de assinada?)' };
  }

  const n = reversed(block.subarray(OFF_N, OFF_N + 384));
  const e = block.readUInt32LE(OFF_E);
  let embedded: KeyObject;
  try {
    const eBuf = Buffer.alloc(4);
    eBuf.writeUInt32BE(e);
    embedded = createPublicKey({
      key: { kty: 'RSA', n: n.toString('base64url'), e: eBuf.subarray(eBuf.findIndex((x) => x !== 0)).toString('base64url') },
      format: 'jwk',
    });
  } catch {
    return { status: 'invalid', reason: 'chave pública do bloco ilegível' };
  }

  // RSA-PSS (MGF1-SHA256, sal de 32 B) sobre o SHA-256 da imagem.
  const sig = reversed(block.subarray(OFF_SIG, OFF_SIG + 384));
  const ok = verify('sha256', image, { key: embedded, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, sig);
  if (!ok) return { status: 'invalid', reason: 'assinatura RSA não confere' };

  if (expectedKey) {
    const want = Buffer.from(expectedKey.export({ format: 'jwk' }).n as string, 'base64url');
    if (!want.equals(n)) {
      return {
        status: 'invalid',
        reason: `assinada com outra chave (${fingerprint(n)}; esperada ${fingerprint(want)})`,
      };
    }
  }
  return { status: 'valid', keyFingerprint: fingerprint(n) };
}
