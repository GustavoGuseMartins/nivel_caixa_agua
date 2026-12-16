/**
 * Gera tipos TypeScript a partir dos JSON Schemas de /contracts.
 * Saída: src/generated/*.ts (versionado; o app mobile pode reutilizar).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compile } from 'json-schema-to-typescript';

const here = dirname(fileURLToPath(import.meta.url));
const contracts = join(here, '..', '..', '..', 'contracts');
const out = join(here, '..', 'src', 'generated');

const files: Array<[string, string]> = [
  ['telemetry.schema.json', 'telemetry.ts'],
  ['device_config.schema.json', 'device_config.ts'],
];

await mkdir(out, { recursive: true });
for (const [schemaFile, outFile] of files) {
  const schema = JSON.parse(await readFile(join(contracts, schemaFile), 'utf8'));
  const ts = await compile(schema, schema.title, {
    bannerComment: `/* Gerado de contracts/${schemaFile} por scripts/gen-types.ts — não editar. */`,
    additionalProperties: false,
    style: { singleQuote: true },
  });
  await writeFile(join(out, outFile), ts);
  console.log(`gerado src/generated/${outFile}`);
}
