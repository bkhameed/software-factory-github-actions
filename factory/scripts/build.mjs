// Approved ticket in, patch out. Loops between the coding and QA agents at most
// maxFixRounds times. Used by build.yml and by the demo.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config, freshCopy, git, isMain, log, OUT, readJson, siteFiles, writeJson } from './lib.mjs';
import { patchProblems } from './check-patch.mjs';
import { oldNewCheck, specPath, staticChecks } from './checks.mjs';
import { runAgent, usageRows } from './run-agent.mjs';

export async function build(ticket) {
  const work = freshCopy();
  const old = freshCopy();
  const oldError = staticChecks(old);
  if (oldError) throw new Error(`the current site does not pass its own checks: ${oldError}`);

  const ticketText = `Approved ticket:\n${JSON.stringify(ticket, null, 2)}`;
  const rounds = [];
  let next = 'coder';
  let feedback = '';

  for (let round = 0; round <= config.maxFixRounds; round++) {
    log(round === 0 ? 'First attempt' : `Fix round ${round} of ${config.maxFixRounds}`);
    const again = feedback ? `\n\nFix round ${round}. The last attempt failed these checks:\n${feedback}` : '';

    if (next === 'coder') {
      await runAgent({ agent: 'coder', model: config.models.coder[round], message: `${ticketText}${again}\n\n${siteFiles(work)}`, cwd: work, round });
      const { problems, files } = patchProblems(work, existsSync(join(work, specPath(ticket))) ? ['src/', 'tests/'] : ['src/']);
      if (files.length === 0) problems.push('no file was changed');
      feedback = problems.length ? `Patch check:\n- ${problems.join('\n- ')}` : staticChecks(work);
      if (feedback) { rounds.push({ round, failed: 'coder', feedback }); continue; }
    }
    if (next === 'qa' || !existsSync(join(work, specPath(ticket)))) {
      const message = `${ticketText}\n\nWrite the tests in \`${specPath(ticket)}\`.${next === 'qa' ? again : ''}\n\n${siteFiles(work)}`;
      await runAgent({ agent: 'qa', model: config.models.qa, message, cwd: work, round });
      const { problems } = patchProblems(work, ['src/', 'tests/']);
      // The coder's work passed these checks just before, so a failure now is QA's to fix.
      feedback = problems.length ? problems.join('\n') : staticChecks(work);
      if (feedback) { next = 'qa'; rounds.push({ round, failed: 'qa', feedback }); log('  sent back to the qa agent'); continue; }
    }
    const result = await oldNewCheck(ticket, old, work);
    if (result.ok) {
      rounds.push({ round, failed: null });
      git(work, 'add', '-A');
      return { patch: git(work, 'diff', '--cached', '--binary', 'HEAD'), rounds };
    }
    next = result.blame;
    feedback = `- ${result.problems.join('\n- ')}`;
    rounds.push({ round, failed: next, feedback });
    log(`  sent back to the ${next} agent`);
  }
  throw Object.assign(new Error(`still failing after ${config.maxFixRounds} fix rounds. Last failure:\n${feedback}`), { rounds });
}

if (isMain(import.meta.url)) {
  let rounds = [];
  try {
    const result = await build(readJson(join(OUT, 'ticket.json')));
    rounds = result.rounds;
    writeFileSync(join(OUT, 'change.patch'), result.patch);
  } catch (error) {
    rounds = error.rounds ?? rounds;
    writeJson(join(OUT, 'stopped.json'), { stage: 'build', reason: error.message });
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    writeJson(join(OUT, 'usage.json'), usageRows());
    writeJson(join(OUT, 'rounds.json'), rounds);
  }
}
