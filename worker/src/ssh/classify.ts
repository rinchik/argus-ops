/**
 * Read-only remote command classification (R.23). A remote
 * command runs without an approval only when it is a bare
 * read-only program with no shell metacharacters and no
 * credential-path operands. Anything else — mutations,
 * privilege changes, opaque shell, pipelines — needs the
 * existing exact-action approval. The classifier never
 * executes anything; it only decides the authorization
 * lane. The remote command still travels as a single argv
 * element to `ssh` (never a local shell), and the remote
 * shell only ever sees the validated, metacharacter-free
 * string for the automatic lane.
 */
const READ_ONLY_PROGRAMS = new Set([
  'uptime',
  'hostname',
  'whoami',
  'id',
  'uname',
  'pwd',
  'date',
  'df',
  'free',
  'ls',
  'cat',
  'head',
  'tail',
  'grep',
  'wc',
  'ps',
  'ss',
  'ip',
  'systemctl',
  'journalctl',
]);

/** Shell metacharacters that would let one "read-only"
 *  command chain, substitute or redirect into anything
 *  else on the remote host. */
const SHELL_METACHARACTERS = /[;&|<>`$\\\n\r*?~]/;

/** Operand tokens that could exfiltrate remote credentials. */
const SECRET_OPERAND =
  /(^|\/)\.ssh(\/|$)|(^|\/)\.gnupg(\/|$)|id_(rsa|dsa|ecdsa|ed25519)|known_hosts|(\.aws\/credentials|\.aws\/config)|(^|\/)\.env($|\/)|(^|\/)shadow$|\/proc\/[^/]+\/environ$/;

export function isReadOnlyRemoteCommand(command: string): boolean {
  if (!command || command.length > 500) return false;
  if (SHELL_METACHARACTERS.test(command)) return false;
  const tokens = command.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  const program = tokens[0]!;
  // Bare program name only: no paths (prevents /tmp/evil
  // masquerading as a diagnostic) and no leading dash.
  if (!READ_ONLY_PROGRAMS.has(program)) return false;
  for (const token of tokens.slice(1)) {
    if (SECRET_OPERAND.test(token)) return false;
    // `..` path segments could walk out of an intended root.
    if (token.split('/').includes('..')) return false;
  }
  if (program === 'systemctl') {
    // Read-only subcommands only; start/stop/enable/restart
    // and friends require approval.
    const subcommand = tokens.slice(1).find((token) => !token.startsWith('-'));
    if (
      !subcommand ||
      !['status', 'is-active', 'is-enabled', 'show', 'list-units'].includes(subcommand)
    ) {
      return false;
    }
  }
  if (program === 'journalctl') {
    // No file writes, no follow (long-lived stream), no
    // output redirection (already excluded by metachars).
    // `--output=file` / `-o file` would write a remote file
    // and `--file`/`--directory`/`--root` read arbitrary
    // locations, so they need approval like any other effect.
    if (tokens.includes('-f') || tokens.includes('--follow')) return false;
    // Any -o/--output form can write a remote file (`file`,
    // `export`); --file/--directory/--root read arbitrary
    // locations. All need approval.
    if (
      tokens.some(
        (token) =>
          token === '-o' ||
          token === '--output' ||
          token.startsWith('--output=') ||
          token === '-F' ||
          token === '--file' ||
          token.startsWith('--file=') ||
          token === '--directory' ||
          token.startsWith('--directory=') ||
          token === '--root' ||
          token.startsWith('--root='),
      )
    ) {
      return false;
    }
  }
  if (program === 'ip') {
    // `ip` has mutating subcommands (`ip link set`, `ip addr add`);
    // only the read-only show/list family runs automatically.
    const subcommand = tokens.slice(1).find((token) => !token.startsWith('-'));
    if (
      !subcommand ||
      !['addr', 'link', 'route', 'neigh', 'rule', 'policy', 'dev'].includes(subcommand)
    )
      return false;
    if (
      tokens.some((token) =>
        ['set', 'add', 'del', 'change', 'replace', 'flush', 'monitor'].includes(token),
      )
    )
      return false;
  }
  if (program === 'grep') {
    // Recursive scans of whole filesystems are noise, not
    // diagnostics; targeted grep stays automatic.
    if (tokens.includes('-r') || tokens.includes('-R') || tokens.includes('--recursive'))
      return false;
  }
  return true;
}
