/**
 * Libera um aparelho cujo dono não consegue desvincular pelo app (ex.: imóvel
 * vendido, conta perdida). Apaga histórico, alertas e config, como o
 * desvínculo pelo app. Confirme a identidade de quem pede antes de rodar.
 *
 *   npm run device:release -- <device_id> --yes
 *
 * Requer DATABASE_URL, MQTT_URL, MQTT_USERNAME e MQTT_PASSWORD.
 */
import { MqttBroker } from '../broker/mqtt.js';
import { createPool } from '../db/pool.js';
import { releaseDevice } from '../services/devices.js';

const [deviceId, confirm] = process.argv.slice(2);
const { DATABASE_URL, MQTT_URL = 'mqtt://localhost:1883', MQTT_USERNAME, MQTT_PASSWORD } = process.env;
if (!deviceId || confirm !== '--yes' || !DATABASE_URL) {
  console.error('uso: npm run device:release -- <device_id> --yes   (apaga o histórico; requer DATABASE_URL e MQTT_*)');
  process.exit(1);
}
const log = { info: () => {}, warn: console.warn, error: console.error };
const db = createPool(DATABASE_URL);
const broker = new MqttBroker(MQTT_URL, { username: MQTT_USERNAME, password: MQTT_PASSWORD, clientId: `nivel-release-${process.pid}` }, log);
try {
  await broker.connect();
  await releaseDevice({ db, broker, log }, deviceId);
  console.log(`${deviceId} liberado`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await broker.close();
  await db.end();
}
