// Tests of the step that opens the pull request, against a pretend GitHub.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';

async function openPr({ mayOpen, mode }) {
  const calls = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    calls.push({ method: request.method, path: request.url, body: body && JSON.parse(body) });
    const reply = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
    if (request.method === 'GET' && request.url.includes('/pulls')) return reply(200, []);
    if (request.method === 'POST' && request.url.endsWith('/pulls')) {
      return mayOpen ? reply(201, { number: 9 }) : reply(403, { message: 'GitHub Actions is not permitted to create or approve pull requests.' });
    }
    if (request.method === 'GET' && request.url.includes('/contents/')) return reply(404, {});
    return reply(200, {});
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const out = mkdtempSync(join(tmpdir(), 'publish-'));
  const files = {
    'ticket.json': { id: 3, title: 'Make the banner yellow' },
    'verify.json': { criteria: [{ id: 'AC1', text: 'Yellow', old: false, new: true }], suite: [{}], files: ['src/app.css'], lines: 2, editedTests: [] },
    'rounds.json': [{ round: 0, failed: null }],
    'usage.json': [{ agent: 'coder', model: 'some/model', round: 0, input: 1, cached: 0, output: 1, cost: 0, seconds: 1, error: null }],
    'event.json': { issue: { number: 3 } },
  };
  for (const [name, value] of Object.entries(files)) writeFileSync(join(out, name), JSON.stringify(value));
  const child = spawn(process.execPath, ['factory/scripts/github.mjs', 'open-pr'], {
    cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      PATH: process.env.PATH, MODE: mode, FACTORY_OUT: out, GITHUB_EVENT_PATH: join(out, 'event.json'), GITHUB_TOKEN: 'x', FACTORY_SHA: 'abc',
      FACTORY_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_REPOSITORY: 'me/site', GITHUB_REPOSITORY_OWNER: 'me', GITHUB_RUN_ID: '1', FACTORY_BRANCH: 'factory/ticket-3', DEFAULT_BRANCH: 'main',
    },
  });
  const code = await new Promise((done) => child.on('close', done));
  server.close();
  const comment = calls.find((c) => c.path.endsWith('/issues/3/comments'))?.body.body;
  return { code, calls, comment, pull: calls.find((c) => c.method === 'POST' && c.path.endsWith('/pulls'))?.body };
}

test('the pull request says when a small free model did the work', async () => {
  const { code, comment, pull } = await openPr({ mayOpen: true, mode: 'free-model' });
  assert.equal(code, 0);
  assert.match(comment, /ready for review: #9/);
  assert.match(pull.body, /Free model run/);
});

test('a repository that forbids Actions to open pull requests still gets a link to the change', async () => {
  const { code, calls, comment } = await openPr({ mayOpen: false, mode: 'dry-run' });
  assert.equal(code, 0);
  assert.match(comment, /compare\/main\.\.\.factory\/ticket-3/);
  assert.match(comment, /Closes #3/);
  const row = Buffer.from(calls.find((c) => c.method === 'PUT').body.content, 'base64').toString();
  assert.match(row, /scripted:some\/model/, 'the ledger must not credit a real model with a dry run');
  assert.ok(calls.some((c) => c.path.endsWith('/statuses/abc')), 'the check is still recorded');
  assert.ok(calls.some((c) => c.path.endsWith('/issues/3/labels') && c.body.labels[0] === 'factory:in-review'));
});
