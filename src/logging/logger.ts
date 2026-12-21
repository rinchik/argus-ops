import { redactValue } from './redact.js';

/**
 * Minimal structured JSON logger.
 *
 * Emits one JSON object per line to stdout (captured by docker compose
 * logs). Every string value is always passed through secret redaction.
 * Kept intentionally small: structured logging with redaction is the only
 * requirement, and a bespoke logger avoids dependency surface for it.
 */

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

const LEVEL_RANK: Record<LogLevel, number> = {
  fatal: 60,
  error: 50,
  warn: 40,
  info: 30,
  debug: 20,
  trace: 10,
};

export interface LogRecord {
  readonly time: string;
  readonly level: LogLevel;
  readonly service: string;
  readonly msg?: string;
  [key: string]: unknown;
}

export interface Logger {
  fatal(fields: object, msg?: string): void;
  error(fields: object, msg?: string): void;
  warn(fields: object, msg?: string): void;
  info(fields: object, msg?: string): void;
  debug(fields: object, msg?: string): void;
  trace(fields: object, msg?: string): void;
  /** Child logger whose fields are merged into every record. */
  child(defaults: object): Logger;
}

export interface LoggerOptions {
  readonly level: LogLevel;
  readonly service: string;
  /** Sink override used by tests; defaults to stdout (docker compose logs). */
  readonly sink?: (line: string) => void;
  readonly now?: () => Date;
}

export function createLogger(options: LoggerOptions): Logger {
  const minRank = LEVEL_RANK[options.level];
  const now = options.now ?? (() => new Date());
  const sink = options.sink ?? defaultSink;

  const emit = (rank: number, level: LogLevel, fields: object, msg?: string): void => {
    if (rank < minRank) return;
    const record: Record<string, unknown> = {
      time: now().toISOString(),
      level,
      service: options.service,
      ...fields,
    };
    if (msg !== undefined) record['msg'] = msg;
    sink(JSON.stringify(redactValue(record)));
  };

  const make = (base: object): Logger => {
    const withBase = (rank: number, level: LogLevel, fields: object, msg?: string): void =>
      emit(rank, level, { ...base, ...fields }, msg);
    return {
      fatal: (fields, msg) => withBase(LEVEL_RANK.fatal, 'fatal', fields, msg),
      error: (fields, msg) => withBase(LEVEL_RANK.error, 'error', fields, msg),
      warn: (fields, msg) => withBase(LEVEL_RANK.warn, 'warn', fields, msg),
      info: (fields, msg) => withBase(LEVEL_RANK.info, 'info', fields, msg),
      debug: (fields, msg) => withBase(LEVEL_RANK.debug, 'debug', fields, msg),
      trace: (fields, msg) => withBase(LEVEL_RANK.trace, 'trace', fields, msg),
      child: (defaults) => make({ ...base, ...defaults }),
    };
  };

  return make({});
}

function defaultSink(line: string): void {
  process.stdout.write(line + '\n');
}
