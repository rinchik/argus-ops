#!/usr/bin/env node
/**
 * Owner credential bootstrap (task 02.1).
 *
 * Run only through the private Compose command documented in
 * docs/configuration.md:
 *
 *   printf '%s' "$OWNER_PASSWORD" | docker compose exec -T argus npm run auth:bootstrap
 *
 * Reads the password from stdin (never argv or a file), hashes
 * it with scrypt, and stores only the hash in owner_credentials.
 * Requires ARGUS_AUTH_MODE=v2. Exits non-zero without changing
 * state on any failure.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './config/index.js';
import { openDatabase } from './db/connection.js';
import { runMigrations } from './db/migrations.js';
import { Store } from './db/store.js';
import { hashPassword } from './api/auth/password.js';

function fail(message: string): never {
  console.error(`auth:bootstrap: ${message}`);
  process.exit(1);
}

function main(): void {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    fail(error instanceof Error ? error.message : 'invalid configuration');
  }
  if (config.auth.mode !== 'v2') {
    fail('ARGUS_AUTH_MODE must be v2 to bootstrap the owner credential');
  }
  const password = readFileSync(0, 'utf8').trim();
  if (password.length < 8) {
    fail('password must be at least 8 characters');
  }
  const { db, fts5 } = openDatabase(config.db.path);
  runMigrations(db, fts5);
  const store = new Store(db, fts5);
  store.setOwnerCredentialHash(hashPassword(password));
  store.recordAuthAudit('owner_credential_set');
  db.close();
  console.log('auth:bootstrap: owner credential stored (hash only)');
}

main();
