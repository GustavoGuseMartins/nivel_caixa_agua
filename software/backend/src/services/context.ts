import type { FastifyBaseLogger } from 'fastify';

import type { BrokerPort } from '../broker/port.js';
import type { AppConfig } from '../config.js';
import type { Db } from '../db/pool.js';
import type { PushSender } from '../push/sender.js';

/** Dependências compartilhadas pelos serviços (injetáveis nos testes). */
export interface Ctx {
  db: Db;
  config: AppConfig;
  broker: BrokerPort;
  push: PushSender;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error' | 'debug'>;
  now: () => number;
}

/** Erro de domínio que as rotas convertem em resposta HTTP. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message?: string,
    readonly details?: unknown,
  ) {
    super(message ?? code);
  }
}
