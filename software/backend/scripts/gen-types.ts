/**
 * Gera tipos TypeScript a partir dos JSON Schemas de /contracts.
 * Saídas: src/generated/*.ts e software/mobile/src/contracts/*.ts (versionados).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compile } from 'json-schema-to-typescript';

const here = dirname(fileURLToPath(import.meta.url));
const contracts = join(here, '..', '..', '..', 'contracts');
// Saídas: backend e app mobile (mesmos tipos nos dois lados).
const outs = [join(here, '..', 'src', 'generated'), join(here, '..', '..', 'mobile', 'src', 'contracts')];

const files: Array<[string, string]> = [
  ['telemetry.schema.json', 'telemetry.ts'],
  ['device_config.schema.json', 'device_config.ts'],
];

for (const out of outs) await mkdir(out, { recursive: true });
for (const [schemaFile, outFile] of files) {
  const schema = JSON.parse(await readFile(join(contracts, schemaFile), 'utf8'));
  const ts = await compile(schema, schema.title, {
    bannerComment: `/* Gerado de contracts/${schemaFile} por scripts/gen-types.ts — não editar. */`,
    additionalProperties: false,
    style: { singleQuote: true },
  });
  for (const out of outs) {
    await writeFile(join(out, outFile), ts);
    console.log(`gerado ${join(out, outFile)}`);
  }
}
