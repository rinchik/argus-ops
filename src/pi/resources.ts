import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';

/**
 * Read-only inventory of Pi resources (skills, extensions, prompt templates,
 * packages) visible to the containerized Pi instance.
 *
 * Safety rules (see docs/pi-resources.md, ADR-0016):
 * - Only specific, known resource files are ever read: `SKILL.md`, prompt
 *   `*.md` files, extension `*.ts`/`*.js` entries, `package.json`, and
 *   `settings.json`. Credential / session / memory locations are never
 *   read: `auth.json`, `sessions/`, `memory/`, `models-store.json`, and
 *   any `*.json` outside `package.json`/`settings.json`.
 * - The host Pi configuration directory is never referenced; all paths
 *   come from the fixed agent dir and explicit `ARGUS_PI_*` resource
 *   configuration, i.e. inside the container / its volumes.
 * - Inventory is read-only: no installs, no writes, no `pi` CLI execution.
 */

export type ResourceKind = 'skill' | 'extension' | 'prompt-template';

export interface ResourceItem {
  readonly kind: ResourceKind;
  readonly name: string;
  readonly path: string;
  /** Where Pi would discover it from. */
  readonly source: 'agent-dir' | 'extra-dir' | 'package-dir' | 'cli' | 'settings';
  readonly description: string | null;
  readonly valid: boolean;
  readonly issues: readonly string[];
  readonly sizeBytes: number | null;
  readonly modifiedAt: string | null;
  readonly disableModelInvocation?: boolean;
  readonly argumentHint?: string | null;
}

export interface PackageInfo {
  readonly name: string;
  readonly version: string | null;
  readonly description: string | null;
  /** Raw declaration (settings.json entry) or on-disk directory. */
  readonly source: string;
  readonly path: string | null;
  readonly extensions: readonly string[];
  readonly skills: readonly string[];
  readonly prompts: readonly string[];
  readonly themes: readonly string[];
  readonly dependencies: Record<string, string>;
  readonly valid: boolean;
  readonly issues: readonly string[];
  /** 'declared' = only in settings.json; 'installed' = scanned on disk. */
  readonly resolution: 'declared' | 'installed';
}

export interface SettingsSummary {
  readonly available: boolean;
  readonly defaultProvider: string | null;
  readonly defaultModel: string | null;
  readonly packages: readonly PackageInfo[];
  readonly resourceLists: {
    readonly extensions: readonly string[];
    readonly skills: readonly string[];
    readonly prompts: readonly string[];
  };
  readonly issues: readonly string[];
}

export interface ResourceLiveInfo {
  readonly available: boolean;
  readonly error: string | null;
  readonly commands: readonly unknown[];
  readonly models: readonly unknown[];
  readonly state: unknown;
}

export interface ResourceInventory {
  readonly scannedAt: string;
  readonly agentDir: string;
  readonly pi: {
    readonly tools: readonly string[];
    readonly provider: string | null;
    readonly model: string | null;
    readonly noExtensions: boolean;
    readonly noSkills: boolean;
    readonly noPromptTemplates: boolean;
  };
  readonly configured: {
    readonly skillDirs: readonly string[];
    readonly extensionDirs: readonly string[];
    readonly promptDirs: readonly string[];
    readonly packageDirs: readonly string[];
    readonly extensions: readonly string[];
    readonly skills: readonly string[];
    readonly promptTemplates: readonly string[];
  };
  readonly skills: readonly ResourceItem[];
  readonly extensions: readonly ResourceItem[];
  readonly promptTemplates: readonly ResourceItem[];
  readonly packages: readonly PackageInfo[];
  readonly settings: SettingsSummary;
  readonly live: ResourceLiveInfo | null;
  readonly missingDirs: readonly string[];
  readonly diagnostics: readonly string[];
  readonly counts: {
    readonly skills: number;
    readonly extensions: number;
    readonly promptTemplates: number;
    readonly packages: number;
    readonly invalid: number;
  };
}

export interface CollectResourcesOptions {
  readonly agentDir: string;
  readonly tools: readonly string[];
  readonly provider?: string;
  readonly model?: string;
  readonly noExtensions?: boolean;
  readonly noSkills?: boolean;
  readonly noPromptTemplates?: boolean;
  readonly extraSkillDirs?: readonly string[];
  readonly extraExtensionDirs?: readonly string[];
  readonly extraPromptDirs?: readonly string[];
  readonly extraPackageDirs?: readonly string[];
  readonly extensions?: readonly string[];
  readonly skills?: readonly string[];
  readonly promptTemplates?: readonly string[];
  readonly live?: ResourceLiveInfo | null;
}

const MAX_DEPTH = 6;
const MAX_FILES = 500;
const SKIP_DIRS = new Set(['node_modules', '.git', 'sessions', 'memory', 'tmp', 'bin']);
const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

interface Frontmatter {
  readonly values: Record<string, string>;
  readonly body: string;
}

/** Minimal YAML-frontmatter reader (flat `key: value` pairs only). */
export function parseFrontmatter(text: string): Frontmatter {
  if (!text.startsWith('---')) return { values: {}, body: text };
  const end = text.indexOf('\n---', 3);
  if (end === -1) return { values: {}, body: text };
  const values: Record<string, string> = {};
  for (const line of text.slice(3, end).split('\n')) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const raw = (match[2] ?? '').trim();
    values[match[1] as string] = raw.replace(/^(['"])(.*)\1$/, '$2');
  }
  return { values, body: text.slice(end + 4) };
}

function safeStat(path: string): { size: number; mtime: string } | null {
  try {
    const s = statSync(path);
    if (!s.isFile()) return null;
    return { size: s.size, mtime: s.mtime.toISOString() };
  } catch {
    return null;
  }
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function walkFiles(
  root: string,
  predicate: (name: string) => boolean,
  maxDepth = MAX_DEPTH,
): string[] {
  const out: string[] = [];
  const visit = (dir: string, depth: number): void => {
    if (out.length >= MAX_FILES || depth > maxDepth) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries.sort()) {
      if (out.length >= MAX_FILES) return;
      const full = join(dir, entry);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(entry)) visit(full, depth + 1);
      } else if (st.isFile() && predicate(entry)) {
        out.push(full);
      }
    }
  };
  visit(root, 0);
  return out;
}

export function scanSkills(
  root: string,
  source: ResourceItem['source'] = 'agent-dir',
): ResourceItem[] {
  if (!existsSync(root)) return [];
  const items: ResourceItem[] = [];
  for (const file of walkFiles(root, (name) => name === 'SKILL.md')) {
    const text = readText(file) ?? '';
    const fm = parseFrontmatter(text);
    const stat = safeStat(file);
    const issues: string[] = [];
    const name = fm.values['name'] ?? basename(dirname(file));
    const description = fm.values['description'] ?? null;
    if (!SKILL_NAME.test(name)) issues.push(`skill name '${name}' is not a valid kebab-case name`);
    if (name.length > 64) issues.push('skill name exceeds 64 characters');
    if (!description) issues.push('missing description frontmatter');
    else if (description.length > 1024) issues.push('description exceeds 1024 characters');
    if (!fm.values['description'] && text.startsWith('---')) {
      // malformed frontmatter with no closing marker is handled above by body parse
    }
    items.push({
      kind: 'skill',
      name,
      path: file,
      source,
      description,
      valid: issues.length === 0,
      issues,
      sizeBytes: stat?.size ?? null,
      modifiedAt: stat?.mtime ?? null,
      disableModelInvocation: fm.values['disable-model-invocation'] === 'true',
    });
  }
  return items;
}

export function scanExtensions(
  root: string,
  source: ResourceItem['source'] = 'agent-dir',
): ResourceItem[] {
  if (!existsSync(root)) return [];
  const found = new Map<string, ResourceItem>();
  const consider = (file: string): void => {
    const stat = safeStat(file);
    const name = basename(file, extname(file));
    found.set(file, {
      kind: 'extension',
      name,
      path: file,
      source,
      description: null,
      valid: true,
      issues: [],
      sizeBytes: stat?.size ?? null,
      modifiedAt: stat?.mtime ?? null,
    });
  };
  // Conventional layouts: *.ts/*.js at top level and */index.ts|index.js.
  for (const file of walkFiles(root, (name) => /\.([tj]s)$/.test(name), 3)) {
    const rel = file.slice(root.length + 1);
    if (rel.split('/').length <= 2) consider(file);
  }
  // Explicit pi.extensions manifest entries in a package.json at the root.
  const manifest = readPackageJson(root);
  if (manifest?.pi?.extensions) {
    for (const rawPattern of manifest.pi.extensions) {
      if (typeof rawPattern !== 'string') continue;
      const pattern = rawPattern;
      if (pattern.startsWith('!') || pattern.startsWith('+') || pattern.startsWith('-')) continue;
      for (const file of expandPattern(root, pattern)) consider(file);
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function scanPromptTemplates(
  root: string,
  source: ResourceItem['source'] = 'agent-dir',
): ResourceItem[] {
  if (!existsSync(root)) return [];
  return walkFiles(root, (name) => name.toLowerCase().endsWith('.md'), 3).map((file) => {
    const text = readText(file) ?? '';
    const fm = parseFrontmatter(text);
    const stat = safeStat(file);
    const description =
      fm.values['description'] ??
      fm.body
        .split('\n')
        .find((line) => line.trim().length > 0)
        ?.trim() ??
      null;
    return {
      kind: 'prompt-template' as const,
      name: basename(file, '.md'),
      path: file,
      source,
      description,
      valid: true,
      issues: [],
      sizeBytes: stat?.size ?? null,
      modifiedAt: stat?.mtime ?? null,
      argumentHint: fm.values['argument-hint'] ?? null,
    };
  });
}

interface PackageJson {
  readonly name?: unknown;
  readonly version?: unknown;
  readonly description?: unknown;
  readonly dependencies?: Record<string, unknown>;
  readonly pi?: {
    readonly extensions?: readonly unknown[];
    readonly skills?: readonly unknown[];
    readonly prompts?: readonly unknown[];
    readonly themes?: readonly unknown[];
    readonly changelogPath?: unknown;
  };
}

export function readPackageJson(dir: string): PackageJson | null {
  const text = readText(join(dir, 'package.json'));
  if (!text) return null;
  try {
    return JSON.parse(text) as PackageJson;
  } catch {
    return null;
  }
}

/** Expand a simple glob: at most one `*` per path segment (no `**`). */
export function expandPattern(root: string, pattern: string): string[] {
  const clean = pattern.replace(/^\.\//, '');
  const segments = clean.split('/');
  const walk = (dir: string, index: number): string[] => {
    if (index >= segments.length) return [dir];
    const segment = segments[index] as string;
    if (!segment.includes('*')) {
      const next = join(dir, segment);
      return existsSync(next) ? walk(next, index + 1) : [];
    }
    const prefix = segment.slice(0, segment.indexOf('*'));
    const suffix = segment.slice(segment.indexOf('*') + 1);
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return [];
    }
    const out: string[] = [];
    for (const entry of entries.sort()) {
      if (entry.startsWith(prefix) && entry.endsWith(suffix)) {
        const next = join(dir, entry);
        if (existsSync(next)) out.push(...walk(next, index + 1));
      }
    }
    return out;
  };
  return walk(root, 0).filter((p) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  });
}

function manifestList(value: readonly unknown[] | undefined): string[] {
  if (!value) return [];
  return value.filter((v): v is string => typeof v === 'string');
}

export function scanPackageDir(dir: string, sourceLabel?: string): PackageInfo | null {
  const manifest = readPackageJson(dir);
  if (!manifest || typeof manifest.name !== 'string') return null;
  const issues: string[] = [];
  const pi = manifest.pi ?? {};
  const extensions = manifestList(pi.extensions);
  const skills = manifestList(pi.skills);
  const prompts = manifestList(pi.prompts);
  const themes = manifestList(pi.themes);
  // Conventional directories when no explicit manifest.
  if (!pi.extensions && !pi.skills && !pi.prompts && !pi.themes) {
    const conv = join(dir, 'extensions');
    if (existsSync(conv)) {
      extensions.push(
        ...walkFiles(conv, (n) => /\.[tj]s$/.test(n), 2).map((f) => `./${f.slice(dir.length + 1)}`),
      );
    }
    const convSkills = join(dir, 'skills');
    if (existsSync(convSkills)) {
      skills.push(
        ...walkFiles(convSkills, (n) => n === 'SKILL.md', 3).map(
          (f) => `./${dirname(f).slice(dir.length + 1)}`,
        ),
      );
    }
    const convPrompts = join(dir, 'prompts');
    if (existsSync(convPrompts)) {
      prompts.push(
        ...walkFiles(convPrompts, (n) => n.toLowerCase().endsWith('.md'), 2).map(
          (f) => `./${f.slice(dir.length + 1)}`,
        ),
      );
    }
  }
  for (const [kind, list] of [
    ['extension', extensions],
    ['skill', skills],
    ['prompt', prompts],
    ['theme', themes],
  ] as const) {
    for (const entry of list) {
      if (entry.includes('*')) continue;
      if (!existsSync(resolve(dir, entry.replace(/^\.\//, '')))) {
        issues.push(`${kind} manifest path missing: ${entry}`);
      }
    }
  }
  const deps: Record<string, string> = {};
  if (manifest.dependencies && typeof manifest.dependencies === 'object') {
    for (const [k, v] of Object.entries(manifest.dependencies)) {
      if (typeof v === 'string') deps[k] = v;
    }
  }
  return {
    name: manifest.name,
    version: typeof manifest.version === 'string' ? manifest.version : null,
    description: typeof manifest.description === 'string' ? manifest.description : null,
    source: sourceLabel ?? dir,
    path: dir,
    extensions,
    skills,
    prompts,
    themes,
    dependencies: deps,
    valid: issues.length === 0,
    issues,
    resolution: 'installed',
  };
}

function packageNameFromNpmSource(source: string): string | null {
  const rest = source.slice('npm:'.length);
  // Strip a trailing version (@x.y.z or @tag) from the last segment.
  const at = rest.lastIndexOf('@');
  if (at > 0) return rest.slice(0, at);
  return rest || null;
}

export function readSettingsSummary(agentDir: string): SettingsSummary {
  const empty: SettingsSummary = {
    available: false,
    defaultProvider: null,
    defaultModel: null,
    packages: [],
    resourceLists: { extensions: [], skills: [], prompts: [] },
    issues: [],
  };
  const text = readText(join(agentDir, 'settings.json'));
  if (!text) {
    return { ...empty, issues: ['settings.json not found in agent directory'] };
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { ...empty, issues: ['settings.json is not valid JSON'] };
  }
  const stringList = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  const packages: PackageInfo[] = [];
  for (const entry of Array.isArray(parsed['packages']) ? parsed['packages'] : []) {
    const raw = typeof entry === 'string' ? entry : (entry as { source?: unknown })?.source;
    if (typeof raw !== 'string') continue;
    // Try to resolve an installed npm package under agentDir/npm/node_modules.
    let resolved: PackageInfo | null = null;
    if (raw.startsWith('npm:')) {
      const name = packageNameFromNpmSource(raw);
      if (name) {
        const candidate = join(agentDir, 'npm', 'node_modules', ...name.split('/'));
        if (existsSync(candidate)) resolved = scanPackageDir(candidate, raw);
      }
    }
    packages.push(
      resolved ??
        ({
          name: raw,
          version: null,
          description: null,
          source: raw,
          path: null,
          extensions: [],
          skills: [],
          prompts: [],
          themes: [],
          dependencies: {},
          valid: true,
          issues: ['installed location not resolved on disk (declaration only)'],
          resolution: 'declared',
        } satisfies PackageInfo),
    );
  }
  return {
    available: true,
    defaultProvider:
      typeof parsed['defaultProvider'] === 'string' ? parsed['defaultProvider'] : null,
    defaultModel: typeof parsed['defaultModel'] === 'string' ? parsed['defaultModel'] : null,
    packages,
    resourceLists: {
      extensions: stringList(parsed['extensions']),
      skills: stringList(parsed['skills']),
      prompts: stringList(parsed['prompts']),
    },
    issues: [],
  };
}

function dedupe<T extends { kind: string; path: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = `${item.kind}\0${item.path}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function markDuplicates(items: ResourceItem[], kind: string): ResourceItem[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
  return items.map((item) =>
    (counts.get(item.name) ?? 0) > 1
      ? {
          ...item,
          valid: false,
          issues: [
            ...item.issues,
            `duplicate ${kind} name '${item.name}' (first discovery wins in Pi)`,
          ],
        }
      : item,
  );
}

/** Collect the full read-only inventory. Never throws on missing dirs. */
export function collectResourceInventory(opts: CollectResourcesOptions): ResourceInventory {
  const agentDir = opts.agentDir;
  const extraSkillDirs = opts.extraSkillDirs ?? [];
  const extraExtensionDirs = opts.extraExtensionDirs ?? [];
  const extraPromptDirs = opts.extraPromptDirs ?? [];
  const extraPackageDirs = opts.extraPackageDirs ?? [];
  const missingDirs: string[] = [];
  const check = (dir: string): void => {
    if (!existsSync(dir)) missingDirs.push(dir);
  };
  check(agentDir);
  for (const d of [
    ...extraSkillDirs,
    ...extraExtensionDirs,
    ...extraPromptDirs,
    ...extraPackageDirs,
    ...(opts.extensions ?? []),
    ...(opts.skills ?? []),
    ...(opts.promptTemplates ?? []),
  ])
    check(d);

  let skills = scanSkills(join(agentDir, 'skills'), 'agent-dir');
  let extensions = scanExtensions(join(agentDir, 'extensions'), 'agent-dir');
  let promptTemplates = scanPromptTemplates(join(agentDir, 'prompts'), 'agent-dir');

  for (const dir of extraSkillDirs) skills.push(...scanSkills(dir, 'extra-dir'));
  for (const dir of extraExtensionDirs) {
    extensions.push(...scanExtensions(dir, 'extra-dir'));
    // An extension dir may itself be a package.
  }
  for (const dir of extraPromptDirs) promptTemplates.push(...scanPromptTemplates(dir, 'extra-dir'));

  const packages: PackageInfo[] = [];
  for (const dir of extraPackageDirs) {
    const pkg = scanPackageDir(dir);
    if (pkg) {
      packages.push(pkg);
      // Surface the package's own resources too.
      skills.push(...scanSkills(join(dir, 'skills'), 'package-dir'));
      extensions.push(...scanExtensions(join(dir, 'extensions'), 'package-dir'));
      promptTemplates.push(...scanPromptTemplates(join(dir, 'prompts'), 'package-dir'));
    } else {
      packages.push({
        name: basename(dir),
        version: null,
        description: null,
        source: dir,
        path: dir,
        extensions: [],
        skills: [],
        prompts: [],
        themes: [],
        dependencies: {},
        valid: false,
        issues: ['no package.json with a name found in package directory'],
        resolution: 'installed',
      });
    }
  }
  // Packages declared in settings.json are inventoried (declared or resolved).
  const settings = readSettingsSummary(agentDir);
  for (const pkg of settings.packages) {
    if (pkg.resolution === 'installed' && pkg.path) packages.push(pkg);
  }

  // Explicit CLI paths.
  for (const path of opts.extensions ?? []) {
    const stat = safeStat(path);
    if (stat) {
      extensions.push({
        kind: 'extension',
        name: basename(path, extname(path)),
        path,
        source: 'cli',
        description: null,
        valid: true,
        issues: [],
        sizeBytes: stat.size,
        modifiedAt: stat.mtime,
      });
    } else if (existsSync(path)) {
      extensions.push(...scanExtensions(path, 'cli'));
    }
  }
  for (const path of opts.skills ?? []) {
    if (existsSync(path) && statSync(path).isFile()) {
      const text = readText(path) ?? '';
      const fm = parseFrontmatter(text);
      skills.push({
        kind: 'skill',
        name: fm.values['name'] ?? basename(path, '.md'),
        path,
        source: 'cli',
        description: fm.values['description'] ?? null,
        valid: Boolean(fm.values['description']),
        issues: fm.values['description'] ? [] : ['missing description frontmatter'],
        sizeBytes: safeStat(path)?.size ?? null,
        modifiedAt: safeStat(path)?.mtime ?? null,
      });
    } else {
      skills.push(...scanSkills(path, 'cli'));
    }
  }
  for (const path of opts.promptTemplates ?? []) {
    if (existsSync(path) && statSync(path).isFile()) {
      const fm = parseFrontmatter(readText(path) ?? '');
      promptTemplates.push({
        kind: 'prompt-template',
        name: basename(path, extname(path)),
        path,
        source: 'cli',
        description: fm.values['description'] ?? null,
        valid: true,
        issues: [],
        sizeBytes: safeStat(path)?.size ?? null,
        modifiedAt: safeStat(path)?.mtime ?? null,
        argumentHint: fm.values['argument-hint'] ?? null,
      });
    } else {
      promptTemplates.push(...scanPromptTemplates(path, 'cli'));
    }
  }

  skills = markDuplicates(dedupe(skills), 'skill');
  extensions = dedupe(extensions);
  promptTemplates = dedupe(promptTemplates);

  const diagnostics: string[] = [];
  for (const dir of missingDirs) diagnostics.push(`configured resource path missing: ${dir}`);
  for (const s of settings.issues) diagnostics.push(`settings: ${s}`);
  const invalidCount =
    skills.filter((i) => !i.valid).length +
    extensions.filter((i) => !i.valid).length +
    promptTemplates.filter((i) => !i.valid).length +
    packages.filter((p) => !p.valid).length;
  if (invalidCount > 0)
    diagnostics.push(`${invalidCount} resource(s) failed validation (see issues)`);
  if (opts.noExtensions) diagnostics.push('extensions disabled via ARGUS_PI_NO_EXTENSIONS');
  if (opts.noSkills) diagnostics.push('skills disabled via ARGUS_PI_NO_SKILLS');
  if (opts.noPromptTemplates)
    diagnostics.push('prompt templates disabled via ARGUS_PI_NO_PROMPT_TEMPLATES');

  return {
    scannedAt: new Date().toISOString(),
    agentDir,
    pi: {
      tools: [...opts.tools],
      provider: opts.provider ?? null,
      model: opts.model ?? null,
      noExtensions: Boolean(opts.noExtensions),
      noSkills: Boolean(opts.noSkills),
      noPromptTemplates: Boolean(opts.noPromptTemplates),
    },
    configured: {
      skillDirs: [...extraSkillDirs],
      extensionDirs: [...extraExtensionDirs],
      promptDirs: [...extraPromptDirs],
      packageDirs: [...extraPackageDirs],
      extensions: [...(opts.extensions ?? [])],
      skills: [...(opts.skills ?? [])],
      promptTemplates: [...(opts.promptTemplates ?? [])],
    },
    skills,
    extensions,
    promptTemplates,
    packages,
    settings,
    live: opts.live ?? null,
    missingDirs,
    diagnostics,
    counts: {
      skills: skills.length,
      extensions: extensions.length,
      promptTemplates: promptTemplates.length,
      packages: packages.length,
      invalid: invalidCount,
    },
  };
}
