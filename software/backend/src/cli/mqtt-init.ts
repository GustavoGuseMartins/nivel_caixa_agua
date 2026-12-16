/**
 * Cria o arquivo inicial do plugin dynamic security do Mosquitto.
 *
 *   MQTT_PASSWORD=... npm run mqtt:init -- <caminho/dynamic-security.json> [usuario]
 *   (produção: node dist/cli/mqtt-init.js ...)
 *
 * Não sobrescreve um arquivo existente (ele contém as credenciais de todos
 * os dispositivos). Rode uma vez, antes do primeiro start do broker.
 */
import { existsSync, writeFileSync } from 'node:fs';

import { buildDynsecConfig } from '../broker/dynsecFile.js';

const [file, username = 'nivel-backend'] = process.argv.slice(2);
const password = process.env.MQTT_PASSWORD;
if (!file || !password) {
  console.error('uso: MQTT_PASSWORD=... npm run mqtt:init -- <arquivo.json> [usuario]');
  process.exit(1);
}
if (password.length < 16) {
  console.error('MQTT_PASSWORD deve ter ao menos 16 caracteres');
  process.exit(1);
}
if (existsSync(file)) {
  console.error(`${file} já existe; nada feito`);
  process.exit(1);
}
writeFileSync(file, JSON.stringify(buildDynsecConfig({ username, password }), null, 2), { mode: 0o600 });
console.log(`criado ${file} com o usuário "${username}"`);
