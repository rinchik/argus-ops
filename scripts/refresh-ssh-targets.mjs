#!/usr/bin/env node
/**
 * Refresh Argus SSH targets from the operator's host SSH config.
 *
 * Read-only with respect to the host: it runs `ssh -G <alias>`
 * (config expansion only — no connection, no hooks, no
 * LocalCommand execution) and reads the existing targets file
 * for prior declarations. It writes a new targets.json
 * atomically (mode 0400) and, with --env-file, updates only
 * the ARGUS_EGRESS_SSH_HOSTS line there. Both files are
 * prepared and validated before either is replaced; a failed
 * env update rolls the targets file back.
 *
 * Identities are never copied: a target is emitted only when
 * the identity file's basename already exists in the credential
 * directory (keys/<basename>, mode 0400) and a known_hosts file
 * is provisioned. Hosts needing ProxyJump, a keychain/agent,
 * certificates or Match blocks are reported as unsupported and
 * skipped. Prior diagnostics/approvedCommands are preserved
 * ONLY when host, address, port, user and identity are all
 * unchanged — authorization never carries to a new destination.
 *
 * Selection:
 *   --alias A --alias B   explicit set (removals = omit them)
 *   --all                 every Host block in the config
 *   (default)             every Host block in the config,
 *                         including files pulled in by Include;
 *                         aliases present only in the previous
 *                         targets file are dropped
 *   --remove A            exclude A from the selected set
 *
 * Usage:
 *   node scripts/refresh-ssh-targets.mjs \
 *     [--config ~/.ssh/config] [--credential-dir DIR] \
 *     [--output DIR/targets.json] [--env-file .env] \
 *     [--alias dell --alias m2server] [--all] [--remove old] \
 *     [--dry-run]
 *
 * The script uses only stock ssh and node. After a successful
 * refresh, recreate the worker and egress gateway so both pick
 * up the new mapping:
 *   docker compose --env-file docker/native.env -f compose.yaml \
 *     -f compose.native.yaml --profile bridge up -d pi-worker pi-egress
 * (The worker reloads targets on every probe; recreation
 * verifies the mounts and the new egress allowlist.)
 */
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const ALIAS_RE = /^[a-z][a-z0-9-]{1,31}$/;
const USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/;

function parseArgs(argv) {
  const args = {
    config: join(homedir(), '.ssh', 'config'),
    credentialDir: null,
    output: null,
    envFile: null,
    aliases: [],
    removes: [],
    all: false,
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
    else if (arg === '--remove') args.removes.push(value());
    else if (arg === '--all') args.all = true;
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

function globToRegExp(pattern) {
  let source = '^';
  for (const char of pattern) {
    if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`${source}$`);
}

function resolveInclude(pattern) {
  // OpenSSH resolves relative Include paths against the user's
  // home directory, not the including file's directory.
  const expanded = expandHome(pattern);
  const absolute = resolve(expanded.startsWith('/') ? expanded : join(homedir(), expanded));
  if (!/[*?[]/.test(absolute)) {
    if (!existsSync(absolute)) throw new Error(`included SSH config not found: ${absolute}`);
    return [absolute];
  }
  const dir = dirname(absolute);
  const regex = globToRegExp(basename(absolute));
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => regex.test(name))
    .sort()
    .map((name) => join(dir, name));
}

/** Host aliases from a config file, following Include
 *  directives recursively (depth-limited, cycle-guarded).
 *  Host lines inside a Match block are not top-level aliases. */
function listHostAliases(configFile, { depth = 0, seen = new Set() } = {}) {
  const absolute = resolve(configFile);
  if (depth > 5 || seen.has(absolute)) return [];
  seen.add(absolute);
  const text = readFileSync(absolute, 'utf8');
  const aliases = [];
  let inMatch = false;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const includeMatch = /^Include\s+(.+)$/i.exec(line);
    if (includeMatch && !inMatch) {
      for (const token of includeMatch[1].split(/\s+/)) {
        for (const included of resolveInclude(token)) {
          aliases.push(...listHostAliases(included, { depth: depth + 1, seen }));
        }
      }
      continue;
    }
    if (/^Match\s/i.test(line)) {
      inMatch = true;
      continue;
    }
    const hostMatch = /^Host\s+(.+)$/i.exec(line);
    if (hostMatch && !inMatch) {
      for (const token of hostMatch[1].trim().split(/\s+/)) {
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

  // Validate the env file before resolving or writing anything,
  // so a bad env target can never leave targets.json replaced
  // while the egress allowlist still names the old destinations.
  let priorEnvContent = null;
  let newEnvContent = null;
  if (args.envFile) {
    if (!existsSync(args.envFile)) throw new Error(`env file not found: ${args.envFile}`);
    priorEnvContent = readFileSync(args.envFile, 'utf8');
    if (!/^ARGUS_EGRESS_SSH_HOSTS=/m.test(priorEnvContent)) {
      throw new Error('ARGUS_EGRESS_SSH_HOSTS not present in env file');
    }
  }

  let priorByAlias = new Map();
  if (existsSync(args.output)) {
    try {
      const prior = JSON.parse(readFileSync(args.output, 'utf8')).targets ?? [];
      priorByAlias = new Map(prior.map((t) => [t.alias, t]));
    } catch {
      throw new Error('existing targets file is not valid JSON');
    }
  }

  const discovered = listHostAliases(args.config);
  let selected;
  let dropped = [];
  if (args.aliases.length > 0) {
    selected = [...args.aliases];
  } else {
    // Default and --all: the config is authoritative. Additions
    // appear, removals disappear, included files count.
    selected = [...discovered];
    dropped = [...priorByAlias.keys()].filter((alias) => !discovered.includes(alias));
  }
  const removeSet = new Set(args.removes);
  selected = [...new Set(selected)].filter((alias) => !removeSet.has(alias));
  if (selected.length === 0) throw new Error('no aliases selected; nothing written');

  const targets = [];
  const egress = [];
  const skipped = [];
  const changed = [];
  const seen = new Set();
  const destinationIdentity = new Map();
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
    let fields;
    try {
      fields = resolveAlias(args.config, alias);
    } catch (error) {
      skipped.push(`${alias}: ${error.message}`);
      continue;
    }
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
    const identityRef = `keys/${basename(provisioned)}`;
    // Same destination with a different identity is a collision:
    // the refresh cannot decide which key is authoritative.
    const destinationKey = `${hostname}:${port}:${user}`;
    const priorIdentity = destinationIdentity.get(destinationKey);
    if (priorIdentity && priorIdentity !== identityRef) {
      skipped.push(`${alias}: identity collision for ${destinationKey} (already mapped)`);
      continue;
    }
    destinationIdentity.set(destinationKey, identityRef);
    const target = {
      alias,
      host: hostname,
      address: hostname,
      port,
      username: user,
      identityRef,
      knownHostsRef: 'keys/known_hosts',
    };
    // Preserve operator declarations only when the resolved
    // destination is byte-for-byte the prior one.
    const prior = priorByAlias.get(alias);
    if (prior) {
      const unchanged =
        prior.host === target.host &&
        prior.address === target.address &&
        prior.port === target.port &&
        prior.username === target.username &&
        prior.identityRef === target.identityRef;
      if (unchanged) {
        if (prior.diagnostics) target.diagnostics = prior.diagnostics;
        if (prior.approvedCommands) target.approvedCommands = prior.approvedCommands;
      } else {
        changed.push(
          `${alias}: destination changed; prior diagnostics/approvedCommands not carried over`,
        );
      }
    }
    targets.push(target);
    egress.push(`${hostname}:${port}`);
  }

  if (targets.length === 0) throw new Error('no targets could be refreshed; nothing written');
  const doc = { targets };
  const egressValue = [...new Set(egress)].join(',');
  if (args.envFile) {
    newEnvContent = priorEnvContent.replace(
      /^ARGUS_EGRESS_SSH_HOSTS=.*$/m,
      `ARGUS_EGRESS_SSH_HOSTS=${egressValue}`,
    );
  }
  const report = () => {
    for (const entry of skipped) process.stderr.write(`skipped ${entry}\n`);
    for (const entry of changed) process.stderr.write(`changed ${entry}\n`);
    for (const alias of dropped) process.stderr.write(`dropped ${alias}: no longer in config\n`);
  };
  if (args.dryRun) {
    process.stdout.write(
      JSON.stringify(doc, null, 2) + `\nARGUS_EGRESS_SSH_HOSTS=${egressValue}\n`,
    );
    report();
    return;
  }
  const targetsTmp = `${args.output}.tmp-${process.pid}`;
  const previousTargets = existsSync(args.output) ? readFileSync(args.output, 'utf8') : null;
  writeFileSync(targetsTmp, JSON.stringify(doc, null, 2) + '\n', { mode: 0o400 });
  chmodSync(targetsTmp, 0o400);
  renameSync(targetsTmp, args.output);
  if (args.envFile) {
    const envTmp = `${args.envFile}.tmp-${process.pid}`;
    try {
      writeFileSync(envTmp, newEnvContent, { mode: 0o600 });
      chmodSync(envTmp, 0o600);
      renameSync(envTmp, args.envFile);
    } catch (error) {
      // Roll targets back so both files keep naming the same set.
      try {
        if (previousTargets === null) rmSync(args.output, { force: true });
        else {
          writeFileSync(targetsTmp, previousTargets, { mode: 0o400 });
          chmodSync(targetsTmp, 0o400);
          renameSync(targetsTmp, args.output);
        }
      } catch {
        // Best effort; the original error is the actionable one.
      }
      throw error;
    }
  }
  process.stdout.write(
    `wrote ${targets.length} target(s) to ${args.output}; ARGUS_EGRESS_SSH_HOSTS=${egressValue}\n`,
  );
  report();
}

main();
