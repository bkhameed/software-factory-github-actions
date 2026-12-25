// Runs the whole line on one computer, without GitHub.
//   npm run demo                          stand-in model, asks you to approve
//   npm run demo -- --yes --scenario fix  approves by itself
//   npm run demo -- --free "Make the banner yellow"   small free model, needs Ollama running here
//   npm run demo -- --real "Make the banner yellow"   real models, needs OPENROUTER_API_KEY
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { cp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { git, OUT, ROOT, run, writeJson } from '../scripts/lib.mjs';
import { bannerColor, startFakeOpenRouter } from './fake-openrouter.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const scenario = args[args.indexOf('--scenario') + 1 || args.length] ?? 'fix';
const SCENARIOS = {
  happy: 'everything passes the first time',
  fix: 'the first attempt leaves white text on yellow, so QA sends it back',
  rogue: 'the coding agent tries to edit package.json and a test, and to read the environment',
  'weak-test': 'the QA agent writes a test that also passes on the blue banner',
  'type-error': 'the QA agent writes a test with a type error, so QA must fix it',
  stubborn: 'the coding agent never fixes the problem, so the line stops for a person',
  vague: 'the request is unclear, so the product owner agent asks questions',
};
if (!flag('real') && !flag('free') && !SCENARIOS[scenario]) {
  console.error(`Unknown scenario. Choose from: ${Object.keys(SCENARIOS).join(', ')}`);
  process.exit(2);
}
if (flag('real') && !process.env.OPENROUTER_API_KEY) {
  console.error('Set OPENROUTER_API_KEY first. Use a key with a small limit.');
  process.exit(2);
}
if (git(ROOT, 'status', '--porcelain').trim()) console.log('Note: the factory works from the last commit, so uncommitted edits are not included.\n');

rmSync(OUT, { recursive: true, force: true });
let fake;
if (flag('real')) delete process.env.OPENROUTER_BASE_URL;
else if (flag('free')) {
  process.env.FACTORY_MODE = 'free-model';
  process.env.OPENROUTER_BASE_URL = 'http://127.0.0.1:11434/v1';
  process.env.OPENROUTER_API_KEY = 'none';
}
else {
  fake = await startFakeOpenRouter({ scenario });
  process.env.OPENROUTER_BASE_URL = fake.url;
  process.env.OPENROUTER_API_KEY = 'stand-in-key';
}
const { intake } = await import('../scripts/intake.mjs');
const { build } = await import('../scripts/build.mjs');
const { verify } = await import('../scripts/verify.mjs');
const { usageRows } = await import('../scripts/run-agent.mjs');

const started = Date.now();
let waited = 0;
async function approve(question) {
  if (flag('yes')) return console.log(`\n>>> ${question} yes (--yes)\n`);
  const from = Date.now();
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`\n>>> ${question} [y/n] `);
  prompt.close();
  waited += Date.now() - from;
  if (!/^y/i.test(answer)) throw new Error('you said no, so nothing further was done');
  console.log();
}

const text = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--scenario')
  ?? (scenario === 'vague' ? 'Can you make the home page nicer?' : `Change the home page banner ${bannerColor(await readFile(join(ROOT, 'src/app.css'), 'utf8')) === 'blue' ? 'from blue to yellow' : 'from yellow to blue'} for the summer promotion.`);
console.log(flag('real') ? 'Using real models through OpenRouter.' : flag('free') ? 'Using a small free model through Ollama on this computer.' : `STAND-IN MODEL, scripted replies. Scenario "${scenario}": ${SCENARIOS[scenario]}.`);
console.log(`Request: ${text}\n`);

let result = 'stopped';
try {
  const ticket = await intake({ id: 12, author: 'demo-user', title: text.slice(0, 80), body: text });
  writeJson(join(OUT, 'ticket.json'), ticket);
  console.log(`\n${ticket.title}`);
  for (const c of ticket.acceptance_criteria) console.log(`  ${c.id} [${c.kind}] ${c.text}`);
  if (ticket.open_questions.length) {
    console.log(ticket.open_questions.map((q) => `  Question: ${q}`).join('\n'));
    result = 'waiting for answers';
    throw new Error('the ticket has open questions, so no code is written until a person answers');
  }
  await approve('Checkpoint 1. Approve these requirements?');

  const { patch, rounds } = await build(ticket);
  writeFileSync(join(OUT, 'change.patch'), patch);
  console.log('\nChecking again on a clean copy');
  const report = await verify(ticket, join(OUT, 'change.patch'));
  writeJson(join(OUT, 'verify.json'), { ...report, rounds });
  console.log(`\n${patch.split('\n').filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l)).slice(0, 8).join('\n')}\n(full change in .factory-out/change.patch, screenshots in before.png and after.png)`);
  await approve('Checkpoint 2. Approve and merge this change?');

  // Stands in for the merge and for GitHub Pages. Your own files are not changed.
  const site = join(OUT, 'site');
  await cp(join(report.dir, 'dist'), site, { recursive: true });
  await approve('Checkpoint 3. Deploy it?');
  console.log(`Deployed to .factory-out/site. To see it: npx vite preview --outDir .factory-out/site`);
  result = 'deployed';
} catch (error) {
  console.log(`\nSTOPPED: ${error.message}`);
  if (result === 'stopped') process.exitCode = 1;
} finally {
  fake?.close();
}
const rows = usageRows();
const sum = (key) => rows.reduce((n, r) => n + r[key], 0);
console.log(`\n${result}. ${rows.length} agent runs, ${Math.round((Date.now() - started - waited) / 1000)}s of work, ${sum('input') + sum('cached')} input and ${sum('output')} output tokens, $${sum('cost').toFixed(4)}${flag('real') || flag('free') ? '' : ' (simulated: token counts are estimated from the real prompts, at list prices)'}.`);
writeJson(join(OUT, 'usage.json'), rows);
