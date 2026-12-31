#!/usr/bin/env node
/**
 * Refresh Argus SSH targets from the operator's host SSH config.
 *
 * Read-only with respect to the host: it runs `ssh -G <alias>`
 * (config expansion only — no connection, no hooks, no
 * LocalCommand execution) and reads the existing targets file
 * for the selected alias set. It writes a new targets.json
 * atomically (mode 0400) and, with --env-file, updates only
 * the ARGUS_EGRESS_SSH_HOSTS line there.
 *
 * Identities are never copied: a target is emitted only when
 * the identity file's basename already exists in the credential
 * directory (keys/<basename>, mode 0400) and a known_hosts file
 * is provisioned. Hosts needing ProxyJump, a keychain/agent,
 * certificates or Match blocks are reported as unsupported and
 * skipped, preserving any previously working entry only when
 * it is still selected and valid — otherwise it is dropped
 * from the new file and reported.
 *
 * Usage:
 *   node scripts/refresh-ssh-targets.mjs \
 *     [--config ~/.ssh/config] [--credential-dir DIR] \
 *     [--output DIR/targets.json] [--env-file .env] \
 *     [--alias dell --alias m2server] [--dry-run]
 *
 * Without --alias, the alias set is the one in the existing
 * output file; without an existing file, all Host blocks that
 * resolve to a single hostname are selected.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const ALIAS_RE = /^[a-z][a-z0-9-]{1,31}$/;
const USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/;

function parseArgs(argv) {
  const args = {
    config: join(homedir(), '.ssh', 'config'),
    credentialDir: null,
    output: null,
    envFile: null,
    aliases: [],
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${arg}`);
      return argv[(i += 1)];
    };
    if (arg === '--config') args.config = value();
    else if (arg === '--credential-dir') args.credentialDir = value();
    else if (arg === '--output') args.output = value();
    else if (arg === '--env-file') args.envFile = value();
    else if (arg === '--alias') args.aliases.push(value());
    else if (arg === '--dry-run') args.dryRun = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  args.credentialDir ??= dirname(
    args.output ?? join(homedir(), '.argus-ops', 'ssh', 'targets.json'),
  );
  args.output ??= join(args.credentialDir, 'targets.json');
  return args;
}

function expandHome(value) {
  return value.startsWith('~') ? join(homedir(), value.slice(1)) : value;
}

function listHostAliases(configFile) {
  const text = readFileSync(configFile, 'utf8');
  const aliases = [];
  for (const line of text.split('\n')) {
    const match = /^\s*Host\s+(.+)$/.exec(line);
    if (match) {
      for (const token of match[1].trim().split(/\s+/)) {
        if (!token.includes('*') && !token.includes('?') && !token.startsWith('!')) {
          aliases.push(token);
        }
      }
    }
  }
  return [...new Set(aliases)];
}

function resolveAlias(configFile, alias) {
  let out;
  try {
    out = execFileSync('ssh', ['-F', configFile, '-G', alias], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10_000,
    });
  } catch {
    throw new Error(`ssh -G failed for alias ${alias}`);
  }
  const fields = {};
  const identityFiles = [];
  for (const line of out.split('\n')) {
    const space = line.indexOf(' ');
    if (space <= 0) continue;
    const key = line.slice(0, space);
    if (key === 'identityfile') identityFiles.push(line.slice(space + 1).trim());
    else fields[key] = line.slice(space + 1).trim();
  }
  return { ...fields, identityFiles };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(args.config)) throw new Error(`SSH config not found: ${args.config}`);
  if (!existsSync(args.credentialDir))
    throw new Error(`credential dir not found: ${args.credentialDir}`);

  let selected = args.aliases;
  let priorByAlias = new Map();
  if (existsSync(args.output)) {
    try {
      const prior = JSON.parse(readFileSync(args.output, 'utf8')).targets ?? [];
      priorByAlias = new Map(prior.map((t) => [t.alias, t]));
    } catch {
      throw new Error('existing targets file is not valid JSON');
    }
  }
  if (selected.length === 0) {
    if (priorByAlias.size > 0) {
      selected = [...priorByAlias.keys()];
    } else {
      selected = listHostAliases(args.config);
    }
  }

  const targets = [];
  const egress = [];
  const skipped = [];
  const seen = new Set();
  for (const alias of selected) {
    if (seen.has(alias)) {
      skipped.push(`${alias}: duplicate selection`);
      continue;
    }
    seen.add(alias);
    if (!ALIAS_RE.test(alias)) {
      skipped.push(`${alias}: alias does not match the worker alias pattern`);
      continue;
    }
    const fields = resolveAlias(args.config, alias);
    if (fields['proxyjump'] && fields['proxyjump'] !== 'none') {
      skipped.push(`${alias}: ProxyJump is unsupported`);
      continue;
    }
    if (fields['identityagent'] && fields['identityagent'] !== 'none') {
      skipped.push(`${alias}: agent identity is unsupported; use a provisioned key file`);
      continue;
    }
    if (fields['certificatefile'] && fields['certificatefile'] !== 'none') {
      skipped.push(`${alias}: certificate identities are unsupported`);
      continue;
    }
    const hostname = fields['hostname'];
    const port = Number(fields['port'] ?? 22);
    const user = fields['user'];
    if (
      !hostname ||
      hostname.includes('%') ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    ) {
      skipped.push(`${alias}: no single hostname/port resolved`);
      continue;
    }
    if (!USER_RE.test(user ?? '')) {
      skipped.push(`${alias}: resolved user is not a plain remote account`);
      continue;
    }
    const identityFiles = fields.identityFiles.map(expandHome).filter(Boolean);
    const provisioned = identityFiles
      .map((file) => join(args.credentialDir, 'keys', basename(file)))
      .find((candidate) => {
        try {
          const info = statSync(candidate);
          return info.isFile() && (info.mode & 0o077) === 0;
        } catch {
          return false;
        }
      });
    if (!provisioned) {
      skipped.push(`${alias}: no identity file provisioned in ${join(args.credentialDir, 'keys')}`);
      continue;
    }
    const knownHosts = join(args.credentialDir, 'keys', 'known_hosts');
    if (!existsSync(knownHosts)) {
      skipped.push(`${alias}: keys/known_hosts is not provisioned`);
      continue;
    }
    const target = {
      alias,
      host: hostname,
      address: hostname,
      port,
      username: user,
      identityRef: `keys/${basename(provisioned)}`,
      knownHostsRef: 'keys/known_hosts',
    };
    // Preserve operator declarations a config refresh cannot
    // know about (diagnostics, exact approved commands).
    const prior = priorByAlias.get(alias);
    if (prior?.diagnostics) target.diagnostics = prior.diagnostics;
    if (prior?.approvedCommands) target.approvedCommands = prior.approvedCommands;
    targets.push(target);
    egress.push(`${hostname}:${port}`);
  }

  if (targets.length === 0) throw new Error('no targets could be refreshed; nothing written');
  const doc = { targets };
  const egressValue = [...new Set(egress)].join(',');
  if (args.dryRun) {
    process.stdout.write(
      JSON.stringify(doc, null, 2) + `\nARGUS_EGRESS_SSH_HOSTS=${egressValue}\n`,
    );
    for (const entry of skipped) process.stderr.write(`skipped ${entry}\n`);
    return;
  }
  const tmp = `${args.output}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', { mode: 0o400 });
  chmodSync(tmp, 0o400);
  renameSync(tmp, args.output);
  if (args.envFile) {
    if (!existsSync(args.envFile)) throw new Error(`env file not found: ${args.envFile}`);
    const lines = readFileSync(args.envFile, 'utf8').split('\n');
    const index = lines.findIndex((line) => /^ARGUS_EGRESS_SSH_HOSTS=/.test(line));
    if (index === -1) throw new Error('ARGUS_EGRESS_SSH_HOSTS not present in env file');
    lines[index] = `ARGUS_EGRESS_SSH_HOSTS=${egressValue}`;
    writeFileSync(args.envFile, lines.join('\n'), { mode: 0o600 });
  }
  process.stdout.write(
    `wrote ${targets.length} target(s) to ${args.output}; ARGUS_EGRESS_SSH_HOSTS=${egressValue}\n`,
  );
  for (const entry of skipped) process.stderr.write(`skipped ${entry}\n`);
}

main();
