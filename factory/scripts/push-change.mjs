// Pushes the checked patch to the ticket's branch. It runs with write access, so it
// repeats the path check itself, runs nothing from the patch, and leaves this
// checkout, whose scripts run next, untouched.
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { patchProblems } from './check-patch.mjs';
import { freshCopy, git, isMain, log, OUT, ROOT } from './lib.mjs';

export function commitChange(patchFile, checkedHash, message) {
  const hash = createHash('sha256').update(readFileSync(patchFile)).digest('hex');
  if (hash !== checkedHash) throw new Error('the patch is not the one that was checked');
  const dir = freshCopy();
  git(dir, 'apply', '--index', patchFile);
  const { problems } = patchProblems(dir, ['src/', 'tests/']);
  if (problems.length) throw new Error(`patch check: ${problems.join('; ')}`);
  const author = ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com'];
  git(dir, ...author, 'commit', '--no-verify', '-m', message);
  return git(dir, 'rev-parse', 'HEAD').trim();
}

if (isMain(import.meta.url)) {
  try {
    const { TICKET, FACTORY_BRANCH, CHECKED_PATCH, GITHUB_ENV } = process.env;
    const sha = commitChange(join(OUT, 'change.patch'), CHECKED_PATCH, `Ticket ${TICKET}: change made by the factory`);
    git(ROOT, 'push', '--force', 'origin', `${sha}:refs/heads/${FACTORY_BRANCH}`);
    appendFileSync(GITHUB_ENV, `FACTORY_SHA=${sha}\n`);
    log(`Pushed ${sha} to ${FACTORY_BRANCH}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
