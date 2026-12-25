// Rejects a change that touches protected files, whatever the agent was told.
import { config, git } from './lib.mjs';

export function patchProblems(dir, allowed) {
  git(dir, 'add', '-A');
  const problems = [];
  const files = [];
  const raw = git(dir, 'diff', '--cached', '--raw', '--no-renames', '-z', 'HEAD').split('\0').filter(Boolean);
  for (let i = 0; i < raw.length; i += 2) {
    const [, newMode, , , status] = raw[i].slice(1).split(' ');
    const path = raw[i + 1];
    files.push({ path, status });
    if (!allowed.some((prefix) => path.startsWith(prefix))) problems.push(`${path} is outside ${allowed.join(' and ')}`);
    if (status !== 'D' && newMode !== '100644') problems.push(`${path} is not an ordinary file (mode ${newMode})`);
  }
  let lines = 0;
  for (const row of git(dir, 'diff', '--cached', '--numstat', '--no-renames', 'HEAD').split('\n').filter(Boolean)) {
    const [added, removed, path] = row.split('\t');
    if (added === '-') problems.push(`${path} is a binary file`);
    else lines += Number(added) + Number(removed);
  }
  if (lines > config.maxChangedLines) problems.push(`${lines} changed lines, over the limit of ${config.maxChangedLines}`);
  return { problems, files, lines };
}
