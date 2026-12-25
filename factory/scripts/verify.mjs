// Repeats every check on a clean copy, on a machine no agent has touched and with
// no model key. This result, not the agents' own, goes on the pull request.
import { join } from 'node:path';
import { freshCopy, git, log, OUT, readJson, writeJson } from './lib.mjs';
import { patchProblems } from './check-patch.mjs';
import { oldNewCheck, screenshot, staticChecks } from './checks.mjs';

export async function verify(ticket, patchFile) {
  const old = freshCopy('verify-old');
  const changed = freshCopy('verify-new');
  git(changed, 'apply', '--index', patchFile);
  const { problems, files, lines } = patchProblems(changed, ['src/', 'tests/']);
  if (problems.length) throw new Error(`patch check: ${problems.join('; ')}`);
  log(`  patch check: pass, ${files.length} files, ${lines} lines`);
  const error = staticChecks(old) ?? staticChecks(changed);
  if (error) throw new Error(error);
  await Promise.all([screenshot(old, join(OUT, 'before.png')), screenshot(changed, join(OUT, 'after.png'))]);
  const result = await oldNewCheck(ticket, old, changed);
  if (!result.ok) throw new Error(result.problems.join('\n'));
  const editedTests = files.filter((f) => f.path.startsWith('tests/') && f.status !== 'A').map((f) => f.path);
  return { criteria: result.criteria, suite: result.suite, files: files.map((f) => f.path), lines, editedTests };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    writeJson(join(OUT, 'verify.json'), await verify(readJson(join(OUT, 'ticket.json')), join(OUT, 'change.patch')));
  } catch (error) {
    writeJson(join(OUT, 'stopped.json'), { stage: 'verify', reason: error.message });
    console.error(error.message);
    process.exitCode = 1;
  }
}
