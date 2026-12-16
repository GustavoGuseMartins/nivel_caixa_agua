import { constants, createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { crc32 } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { checkSignature, hasSignatureSector } from '../src/domain/fwSignature.js';

/**
 * Monta uma imagem assinada no mesmo formato do `espsecure sign-data --version 2`
 * (o verificador também foi conferido contra uma imagem real do espsecure).
 */
function signImage(image: Buffer, privateKey: KeyObject, publicKey: KeyObject): Buffer {
  const padded = Buffer.alloc(Math.ceil(image.length / 4096) * 4096, 0xff);
  image.copy(padded);
  const block = Buffer.alloc(1216);
  block[0] = 0xe7;
  block[1] = 0x02;
  createHash('sha256').update(padded).digest().copy(block, 4);
  const jwk = publicKey.export({ format: 'jwk' });
  Buffer.from(jwk.n as string, 'base64url').reverse().copy(block, 36);
  block.writeUInt32LE(Buffer.from(jwk.e as string, 'base64url').readUIntBE(0, 3), 420);
  // rinv e mdash ficam zerados: o verificador do backend não os usa.
  const sig = sign('sha256', padded, { key: privateKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 });
  Buffer.from(sig).reverse().copy(block, 812);
  block.writeUInt32LE(crc32(block.subarray(0, 1196)), 1196);
  const sector = Buffer.alloc(4096, 0xff);
  block.copy(sector);
  return Buffer.concat([padded, sector]);
}

describe('assinatura de firmware (Secure Boot V2, RSA-3072)', () => {
  const prod = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const other = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const image = Buffer.concat([Buffer.from([0xe9]), randomBytes(10_000)]);
  const signed = signImage(image, prod.privateKey, prod.publicKey);

  it('aceita a imagem assinada pela chave de produção', () => {
    expect(hasSignatureSector(signed)).toBe(true);
    expect(checkSignature(signed, prod.publicKey)).toMatchObject({ status: 'valid' });
    expect(checkSignature(signed)).toMatchObject({ status: 'valid' });
  });

  it('imagem sem assinatura', () => {
    expect(checkSignature(image)).toEqual({ status: 'unsigned' });
  });

  it('recusa chave diferente, imagem alterada e bloco corrompido', () => {
    const otherKey = checkSignature(signed, other.publicKey);
    expect(otherKey).toMatchObject({ status: 'invalid' });
    expect((otherKey as { reason: string }).reason).toMatch(/outra chave/);

    const tampered = Buffer.from(signed);
    tampered[100] = tampered[100]! ^ 0xff;
    expect((checkSignature(tampered) as { reason: string }).reason).toMatch(/SHA-256/);

    const badCrc = Buffer.from(signed);
    badCrc[signed.length - 4096 + 500] = badCrc[signed.length - 4096 + 500]! ^ 0xff;
    expect((checkSignature(badCrc) as { reason: string }).reason).toMatch(/CRC/);

    // Assinatura forjada com outra chave mas com a chave de produção no bloco.
    const forged = signImage(image, other.privateKey, prod.publicKey);
    expect((checkSignature(forged, prod.publicKey) as { reason: string }).reason).toMatch(/RSA/);
  });
});
