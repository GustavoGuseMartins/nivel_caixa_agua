/**
 * Gera o dynamic-security.json inicial do Mosquitto (equivale a
 * `mosquitto_ctrl dynsec init`, mais os papéis do projeto).
 *
 * Por que não criar o papel do backend em tempo de execução: no Mosquitto
 * 2.0.x, alterar um papel/cliente desconecta os clientes afetados — inclusive
 * o próprio cliente que enviou o comando — e o broker para de aceitar
 * conexões (verificado com 2.0.18). Então a conta do backend já nasce com
 * suas permissões; em execução o backend só administra o papel "device" e
 * os papéis e clientes dos dispositivos (que não afetam a própria sessão).
 */
import { pbkdf2Sync, randomBytes } from 'node:crypto';

import { BACKEND_ROLE, BACKEND_ROLE_ACLS } from './mqtt.js';

const ITERATIONS = 101; // padrão do mosquitto_ctrl 2.0

export function dynsecPassword(password: string): { password: string; salt: string; iterations: number } {
  const salt = randomBytes(12);
  const hash = pbkdf2Sync(password, salt, ITERATIONS, 64, 'sha512');
  return { password: hash.toString('base64'), salt: salt.toString('base64'), iterations: ITERATIONS };
}

export function buildDynsecConfig(opts: { username: string; password: string }) {
  const control = '$CONTROL/dynamic-security/#';
  return {
    defaultACLAccess: {
      publishClientSend: false,
      publishClientReceive: true,
      subscribe: false,
      unsubscribe: true,
    },
    clients: [
      {
        username: opts.username,
        textname: 'Backend do Monitor de Nível',
        roles: [{ rolename: BACKEND_ROLE }],
        ...dynsecPassword(opts.password),
      },
    ],
    groups: [],
    roles: [
      {
        rolename: BACKEND_ROLE,
        acls: [
          { acltype: 'publishClientSend', topic: control, priority: 0, allow: true },
          { acltype: 'publishClientReceive', topic: control, priority: 0, allow: true },
          { acltype: 'subscribePattern', topic: control, priority: 0, allow: true },
          { acltype: 'publishClientReceive', topic: '$SYS/#', priority: 0, allow: true },
          { acltype: 'subscribePattern', topic: '$SYS/#', priority: 0, allow: true },
          ...BACKEND_ROLE_ACLS.map((a) => ({ ...a, priority: 0 })),
        ],
      },
    ],
  };
}
