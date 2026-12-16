/**
 * Leitura do esp_app_desc_t de uma imagem de aplicação ESP-IDF:
 * cabeçalho da imagem (24 B) + cabeçalho do 1º segmento (8 B) e então
 * magic 0xABCD5432, secure_version, reservado[2], version[32], project_name[32].
 */
export interface EspAppInfo {
  version: string;
  projectName: string;
}

const APP_DESC_OFFSET = 32;
const APP_DESC_MAGIC = 0xabcd5432;

export function readEspAppInfo(bin: Buffer): EspAppInfo | null {
  if (bin.length < APP_DESC_OFFSET + 80 || bin[0] !== 0xe9) return null;
  if (bin.readUInt32LE(APP_DESC_OFFSET) !== APP_DESC_MAGIC) return null;
  const str = (off: number) => {
    const raw = bin.subarray(off, off + 32);
    const end = raw.indexOf(0);
    return raw.subarray(0, end < 0 ? 32 : end).toString('utf8');
  };
  return { version: str(APP_DESC_OFFSET + 16), projectName: str(APP_DESC_OFFSET + 48) };
}
