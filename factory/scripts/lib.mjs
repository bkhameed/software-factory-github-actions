// Small helpers shared by the factory scripts. No packages needed.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const OUT = resolve(process.env.FACTORY_OUT ?? join(ROOT, '.factory-out'));
export const config = JSON.parse(readFileSync(join(ROOT, 'factory/config.json'), 'utf8'));
const schema = JSON.parse(readFileSync(join(ROOT, 'factory/ticket.schema.json'), 'utf8'));

export const isMain = (url) => url === pathToFileURL(process.argv[1] ?? '').href;
export const log = (text) => console.log(text);
export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

// Code written by an agent does not inherit a key or token. On its own this is not
// enough: such code could still read them from the parent process. See sandboxed().
export function safeEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const name of Object.keys(env)) {
    if (/KEY|TOKEN|SECRET|PASS|^ACTIONS_|^GIT_CONFIG_/i.test(name)) delete env[name];
  }
  return env;
}

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64e6, env: safeEnv(), ...options });
  return { ok: result.status === 0, output: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim(), stdout: result.stdout ?? '' };
}

export function git(cwd, ...args) {
  const result = run('git', args, { cwd, env: process.env });
  if (!result.ok) throw new Error(`git ${args[0]} failed: ${result.output}`);
  return result.stdout;
}

// Runs a command where it cannot see other processes, the network, or write outside
// dir. The workflows turn this on. It needs Linux and bubblewrap, so on your own
// computer it is off unless you set FACTORY_SANDBOX=on.
export function sandboxed(command, args, dir) {
  if (process.env.FACTORY_SANDBOX !== 'on') return [command, args];
  // Vite writes a small file here each time it starts.
  const viteTemp = join(ROOT, 'node_modules/.vite-temp');
  mkdirSync(viteTemp, { recursive: true });
  return ['bwrap', [
    '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
    '--ro-bind', ROOT, ROOT, '--tmpfs', viteTemp, '--bind', dir, dir, '--chdir', dir,
    '--unshare-pid', '--unshare-net', '--unshare-ipc', '--die-with-parent', '--new-session',
    '--', command, ...args,
  ]];
}

// A clean copy of the current commit, sharing node_modules with the main folder. The
// folder name says nothing about its content, so a test cannot pass by reading it.
export function freshCopy() {
  const dir = join(OUT, 'copies', randomBytes(6).toString('hex'));
  git(ROOT, 'worktree', 'prune');
  mkdirSync(dirname(dir), { recursive: true });
  git(ROOT, 'worktree', 'add', '--detach', dir, 'HEAD');
  if (!existsSync(join(dir, 'node_modules'))) symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
  return dir;
}

// The site as it is now, for an agent's first message. It saves a round of file reads,
// which cost money on a large model and confuse a small one.
export function siteFiles(dir) {
  const paths = git(dir, 'ls-files', '--cached', '--others', '--exclude-standard', 'STANDARDS.md', 'src', 'tests').split('\n').filter((p) => p && existsSync(join(dir, p)));
  const files = paths.map((path) => ({ path, text: readFileSync(join(dir, path), 'utf8') }));
  if (files.reduce((n, f) => n + f.text.length, 0) > 20_000) return `Files you may want to read:\n${paths.join('\n')}`;
  return `The files as they are now, so you do not need to read them again:\n\n${files.map((f) => `=== ${f.path} ===\n${f.text}`).join('\n')}`;
}

export function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('the reply holds no JSON object');
  return JSON.parse(text.slice(start, end + 1));
}

// Checks the parts of JSON Schema that ticket.schema.json uses.
function check(value, rule, path, problems) {
  if (rule.enum) {
    if (!rule.enum.includes(value)) problems.push(`${path} must be one of ${rule.enum.join(', ')}`);
    return;
  }
  const type = Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : value === null ? 'null' : typeof value;
  if (type !== rule.type) return void problems.push(`${path} must be ${rule.type}, not ${type}`);
  if (type === 'string') {
    if (value.length < (rule.minLength ?? 0)) problems.push(`${path} is too short`);
    if (value.length > (rule.maxLength ?? Infinity)) problems.push(`${path} is too long`);
    if (rule.pattern && !new RegExp(rule.pattern).test(value)) problems.push(`${path} does not match ${rule.pattern}`);
  }
  if (type === 'array') value.forEach((item, i) => check(item, rule.items, `${path}[${i}]`, problems));
  if (type === 'object') {
    for (const key of rule.required ?? []) if (!(key in value)) problems.push(`${path}.${key} is missing`);
    for (const key of Object.keys(value)) {
      if (rule.properties[key]) check(value[key], rule.properties[key], `${path}.${key}`, problems);
      else problems.push(`${path}.${key} is not a ticket field`);
    }
  }
}

// stage "draft": the ticket agent's output. stage "ready": what a person may approve.
export function ticketProblems(ticket, stage) {
  const problems = [];
  check(ticket, schema, 'ticket', problems);
  if (problems.length || stage === 'draft') return problems;
  const ids = ticket.acceptance_criteria.map((c) => c.id);
  if (new Set(ids).size !== ids.length) problems.push('acceptance criteria share an ID');
  if (ticket.open_questions.length === 0 && !ticket.acceptance_criteria.some((c) => c.kind === 'new')) {
    problems.push('no acceptance criterion is marked "new", so nothing would change');
  }
  return problems;
}
