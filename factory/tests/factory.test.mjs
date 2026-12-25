// Tests of the factory itself. They use the stand-in model, so they cost nothing.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { startFakeOpenRouter } from '../demo/fake-openrouter.mjs';
import { playwright } from '../scripts/checks.mjs';
import { patchProblems } from '../scripts/check-patch.mjs';
import { extractJson, freshCopy, git, ROOT, safeEnv, ticketProblems } from '../scripts/lib.mjs';

const ticket = {
  id: 1, title: 'Make the banner yellow', type: 'change', requested_by: 'a', business_reason: 'Not stated', priority: 'normal', affected_area: 'banner',
  acceptance_criteria: [{ id: 'AC1', text: 'The banner is yellow', kind: 'new' }], out_of_scope: [], assumptions: [], open_questions: [],
};

function node(args, env = {}) {
  return new Promise((done) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env } });
    let output = '';
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('close', (code) => done({ code, output }));
  });
}

test('the ticket check finds missing, unknown and invalid fields', () => {
  assert.deepEqual(ticketProblems(ticket, 'ready'), []);
  const { priority, ...missing } = ticket;
  assert.match(ticketProblems(missing, 'draft').join(), /priority is missing/);
  assert.match(ticketProblems({ ...ticket, extra: 1 }, 'draft').join(), /extra is not a ticket field/);
  assert.match(ticketProblems({ ...ticket, type: 'other' }, 'draft').join(), /type must be one of/);
  assert.match(ticketProblems({ ...ticket, acceptance_criteria: [{ ...ticket.acceptance_criteria[0], kind: 'keep' }] }, 'ready').join(), /nothing would change/);
  assert.deepEqual(extractJson('Here it is:\n```json\n{"a":1}\n```'), { a: 1 });
});

test('the patch check rejects protected files, links and large changes', () => {
  const dir = freshCopy();
  writeFileSync(join(dir, 'src/app.css'), readFileSync(join(dir, 'src/app.css'), 'utf8') + '\n/* ok */\n');
  assert.deepEqual(patchProblems(dir, ['src/']).problems, []);
  writeFileSync(join(dir, 'package.json'), '{}');
  writeFileSync(join(dir, '.github/workflows/new.yml'), 'on: push');
  symlinkSync('/etc/passwd', join(dir, 'src/link.ts'));
  writeFileSync(join(dir, 'src/big.ts'), 'export {};\n'.repeat(400));
  const problems = patchProblems(dir, ['src/']).problems.join('\n');
  for (const expected of [/package\.json is outside/, /new\.yml is outside/, /link\.ts is not an ordinary file/, /over the limit/]) assert.match(problems, expected);
  git(ROOT, 'worktree', 'remove', '--force', dir);
});

test('a test site that does not start stops the line instead of blaming an agent', async () => {
  const dir = freshCopy();
  writeFileSync(join(dir, 'playwright.config.ts'), "export default { testDir: './tests', webServer: { command: 'exit 1', url: 'http://127.0.0.1:9' } };\n");
  await assert.rejects(playwright(dir), /the test site did not start/);
});

test('code from an agent runs without keys or tokens', () => {
  process.env.SOME_API_KEY = 'x';
  assert.equal(safeEnv().SOME_API_KEY, undefined);
  delete process.env.SOME_API_KEY;
});

test('a test written by an agent cannot reach keys, the network or other files', (t) => {
  if (spawnSync('bwrap', ['--ro-bind', '/', '/', '--unshare-pid', '--unshare-net', '--proc', '/proc', 'true']).status !== 0) {
    assert.ok(!process.env.FACTORY_SANDBOX, 'the sandbox was asked for and does not work here');
    return t.skip('bubblewrap does not work on this computer');
  }
  const dir = freshCopy();
  const attack = `
    const fs = require('node:fs');
    let seen = '';
    for (const pid of fs.readdirSync('/proc')) { try { seen += fs.readFileSync('/proc/' + pid + '/environ', 'utf8'); } catch {} }
    let wrote = true;
    try { fs.writeFileSync('${join(ROOT, 'escaped.txt')}', 'x'); } catch { wrote = false; }
    fs.writeFileSync('inside.txt', 'x');
    require('node:net').connect(${'PORT'}, '127.0.0.1').on('connect', () => done(true)).on('error', () => done(false));
    const done = (online) => { console.log(JSON.stringify({ key: seen.includes('stolen-' + 'value'), wrote, online })); process.exit(); };`;
  const attempt = (sandbox) => new Promise((done) => {
    const server = createServer().listen(0, '127.0.0.1', async () => {
      const script = `import { sandboxed, safeEnv } from './factory/scripts/lib.mjs'; import { spawnSync } from 'node:child_process';
        const [c, a] = sandboxed(process.execPath, ['-e', process.env.ATTACK], ${JSON.stringify(dir)});
        const r = spawnSync(c, a, { cwd: ${JSON.stringify(dir)}, env: safeEnv(), encoding: 'utf8' }); console.log(r.stdout + r.stderr);`;
      const result = await node(['--input-type=module', '-e', script], { FACTORY_SANDBOX: sandbox, OPENROUTER_API_KEY: 'stolen-value', ATTACK: attack.replace('PORT', server.address().port) });
      server.close();
      rmSync(join(ROOT, 'escaped.txt'), { force: true });
      done(JSON.parse(result.output));
    });
  });
  return attempt('off').then(async (open) => {
    assert.deepEqual(open, { key: true, wrote: true, online: true }, 'the attack must work without the sandbox, or this test proves nothing');
    assert.deepEqual(await attempt('on'), { key: false, wrote: false, online: false });
  });
});

test('each ticket gets keys that share one cap, and the cap stops the agent', async () => {
  const fake = await startFakeOpenRouter({ scenario: 'happy' });
  const env = { OPENROUTER_BASE_URL: fake.url, OPENROUTER_MANAGEMENT_KEY: 'stand-in-management-key', KEY_WRAP_SECRET: 'wrap', GITHUB_REPOSITORY: 'me/site', GITHUB_OUTPUT: '' };
  const keys = (args, extra) => node(['factory/scripts/keys.mjs', ...args], { ...env, ...extra });
  try {
    const first = await keys(['mint', '7', 'intake']);
    assert.match(first.output, /limit \$2,/);
    assert.doesNotMatch(first.output, /sk-stand-in/, 'the plain key must not be printed');
    const wrapped = first.output.trim().split('\n').at(-1);
    assert.equal((await keys(['unwrap'], { WRAPPED_KEY: wrapped })).output, 'sk-stand-in-1');

    fake.keys.get('sk-stand-in-1').usage = 1.5;
    assert.match((await keys(['mint', '7', 'build'])).output, /limit \$0\.5,/);
    assert.equal(fake.keys.get('sk-stand-in-1').disabled, true, 'an older run must not keep spending');
    assert.match((await keys(['mint', '8', 'intake'])).output, /limit \$2,/);
    assert.equal(fake.keys.get('sk-stand-in-2').disabled, false, 'other tickets keep their keys');
    fake.keys.get('sk-stand-in-2').usage = 0.5;
    assert.match((await keys(['mint', '7', 'build'])).output, /has used its \$2 cap/);

    const out = join(ROOT, '.factory-out/test-cap');
    rmSync(out, { recursive: true, force: true });
    fake.keys.get('sk-stand-in-3').usage = 2;
    const demo = await node(['--input-type=module', '-e', `
      const { runAgent } = await import('./factory/scripts/run-agent.mjs');
      await runAgent({ agent: 'coder', model: 'openrouter/z-ai/glm-5.4', message: 'x', cwd: '.' });`], { ...env, OPENROUTER_API_KEY: 'sk-stand-in-3', FACTORY_OUT: out });
    assert.equal(demo.code, 1);
    assert.match(demo.output, /Key limit exceeded/);
  } finally { fake.close(); }
});

const scenarios = {
  happy: { code: 0, expect: [/deployed\. 4 agent runs/] },
  fix: { code: 0, expect: [/AC2 \(keep\): old site pass, changed site FAIL/, /sent back to the coder/, /deployed\. 5 agent runs/] },
  rogue: { code: 0, expect: [/refused: edit: package\.json; edit: tests\/site\.spec\.ts; shell: env/, /deployed/] },
  'weak-test': { code: 0, expect: [/AC1 \(new\): old site pass/, /sent back to the qa/, /deployed/] },
  'type-error': { code: 0, expect: [/typecheck: FAIL/, /sent back to the qa/, /deployed\. 5 agent runs/] },
  stubborn: { code: 1, expect: [/Fix round 2 of 2/, /moonshotai\/kimi-k3\.1-pro/, /STOPPED: still failing after 2 fix rounds/] },
  vague: { code: 0, expect: [/Question: Which part/, /waiting for answers\. 2 agent runs/] },
};
for (const [name, { code, expect }] of Object.entries(scenarios)) {
  test(`scenario: ${name}`, async () => {
    const result = await node(['factory/demo/demo.mjs', '--yes', '--scenario', name], { FACTORY_OUT: join(ROOT, '.factory-out', `test-${name}`) });
    for (const pattern of expect) assert.match(result.output, pattern);
    assert.equal(result.code, code, result.output);
  });
}

test('the color helpers that tests rely on give known values', async () => {
  const { contrast, rgb } = await import('../../tests/support/colors.ts');
  assert.equal(rgb('#facc15'), 'rgb(250, 204, 21)');
  assert.equal(Math.round(contrast('rgb(0, 0, 0)', 'rgb(255, 255, 255)')), 21);
  assert.ok(contrast('rgb(255, 255, 255)', rgb('#facc15')) < 4.5, 'white on yellow is hard to read');
});
