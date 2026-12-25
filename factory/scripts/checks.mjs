// The checks that decide whether work passes. No model is involved.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { log, run, safeEnv, sandboxed } from './lib.mjs';

export const specPath = (ticket) => `tests/acceptance/ticket-${ticket.id}.spec.ts`;

export function staticChecks(dir) {
  for (const name of ['lint', 'typecheck', 'build']) {
    const result = run('npm', ['run', '-s', name], { cwd: dir });
    log(`  ${name}: ${result.ok ? 'pass' : 'FAIL'}`);
    if (!result.ok) return `npm run ${name} failed:\n${result.output.slice(-3000)}`;
  }
  return null;
}

const freePort = () => new Promise((done) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => done(port));
  });
});

// A site that does not start is a fault of the machine, not of an agent. Try once
// more, then stop for a person, so no agent is paid to fix it.
export async function playwright(dir, file) {
  for (let attempt = 1; ; attempt++) {
    const result = await playwrightOnce(dir, file);
    if (!result.serverFailed) return result;
    if (attempt === 2) throw new Error(`the test site did not start, so nothing was checked: ${result.error}`);
    log('  the test site did not start, trying once more');
  }
}

// Runs Playwright on an already built folder and returns one row per test.
async function playwrightOnce(dir, file) {
  const args = ['playwright', 'test', '--reporter=json', '--workers=2', ...(file ? [file] : [])];
  const result = run(...sandboxed('npx', args, dir), { cwd: dir, env: safeEnv({ SITE_PORT: String(await freePort()) }) });
  let report;
  try { report = JSON.parse(result.stdout.slice(result.stdout.indexOf('{'))); } catch { return { rows: [], error: result.output.slice(-1500) }; }
  const rows = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const last = spec.tests[0]?.results.at(-1);
      rows.push({
        file: spec.file, title: spec.title, id: /^(AC\d+)\b/.exec(spec.title)?.[1] ?? null,
        // Only a real pass counts: skipped tests and test.fail() do not.
        passed: last?.status === 'passed',
        message: (last?.error?.message ?? last?.status ?? 'did not run').replace(/\u001b\[[0-9;]*m/g, '').slice(0, 600),
      });
    }
    (suite.suites ?? []).forEach(walk);
  };
  report.suites.forEach(walk);
  const error = report.errors?.length ? report.errors.map((e) => e.message).join('\n').replace(/\u001b\[[0-9;]*m/g, '').slice(0, 1500) : null;
  return { rows, error, serverFailed: rows.every((r) => !r.passed) && /config\.webServer/.test(error ?? '') };
}

// The heart of QA. Tests of "new" criteria must fail on the old site and pass on
// the new one. Tests of "keep" criteria must pass on both. Every test must pass
// on the new site. "blame" says which agent should fix a failure.
export async function oldNewCheck(ticket, oldDir, newDir) {
  const spec = specPath(ticket);
  if (!existsSync(join(newDir, spec))) return { ok: false, blame: 'qa', problems: [`${spec} does not exist`], criteria: [], suite: [] };
  rmSync(join(oldDir, 'tests'), { recursive: true });
  cpSync(join(newDir, 'tests'), join(oldDir, 'tests'), { recursive: true });

  const [before, after] = await Promise.all([playwright(oldDir, spec), playwright(newDir)]);
  const qa = [before.error, after.error].filter(Boolean).map((e) => `the tests did not load: ${e}`);
  const code = [];
  const mine = after.rows.filter((r) => spec.endsWith(r.file));
  const criteria = ticket.acceptance_criteria.map(({ id, text, kind }) => {
    const oldRows = before.rows.filter((r) => r.id === id);
    const newRows = mine.filter((r) => r.id === id);
    const onOld = oldRows.length > 0 && oldRows.every((r) => r.passed);
    const onNew = newRows.length > 0 && newRows.every((r) => r.passed);
    if (newRows.length === 0) qa.push(`${id} has no test whose name starts with "${id}"`);
    else if (kind === 'new' && onOld) qa.push(`${id} is marked new, but its test also passes on the old site, so it proves nothing`);
    else if (kind === 'keep' && !onOld) qa.push(`${id} is marked keep, but its test fails on the old site: ${oldRows.find((r) => !r.passed)?.message}`);
    return { id, text, kind, old: onOld, new: onNew };
  });
  for (const row of after.rows.filter((r) => !r.passed)) code.push(`"${row.title}" fails on the changed site: ${row.message}`);
  for (const c of criteria) log(`  ${c.id} (${c.kind}): old site ${c.old ? 'pass' : 'fail'}, changed site ${c.new ? 'pass' : 'FAIL'}`);

  const problems = qa.length ? qa : code;
  return { ok: problems.length === 0, blame: qa.length ? 'qa' : 'coder', problems, criteria, suite: after.rows.map(({ title, passed }) => ({ title, passed })) };
}

export async function screenshot(dir, file) {
  const port = await freePort();
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--strictPort', '--port', String(port)], { cwd: dir, env: safeEnv(), stdio: 'ignore' });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 320 } });
    for (let i = 0; ; i++) {
      try { await page.goto(`http://127.0.0.1:${port}/`); break; } catch (error) {
        if (i > 40) throw error;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    await page.screenshot({ path: file });
  } finally {
    await browser.close();
    server.kill();
  }
}
