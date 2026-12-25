// A stand-in for OpenRouter. It is NOT a model: it replays scripted replies so the
// whole line can be tested free and offline. It does behave like OpenRouter in the
// ways the factory relies on: streaming, tool calls, prices, and keys with limits.
import { createServer } from 'node:http';
import { isMain } from '../scripts/lib.mjs';

const PRICES = { // US dollars per million tokens: new input, cached input, output
  'deepseek/deepseek-v4.1-flash-1214': [0.15, 0.003, 0.6],
  'z-ai/glm-5.4': [1.4, 0.26, 4.4],
  'moonshotai/kimi-k3.1-pro': [2, 0.2, 10],
  'anthropic/claude-sonnet-5.6': [2, 0.1, 10],
};
const tokens = (value) => Math.ceil(JSON.stringify(value ?? '').length / 4);
const contentText = (c) => (typeof c === 'string' ? c : (c ?? []).map((p) => p.text ?? '').join('\n'));

const criteria = [
  { id: 'AC1', text: 'The banner background is the brand yellow, rgb(250, 204, 21)', kind: 'new' },
  { id: 'AC2', text: 'The banner text has a contrast ratio of at least 4.5 to 1 against its background', kind: 'keep' },
  { id: 'AC3', text: 'The banner still says "Free delivery on orders over $30"', kind: 'keep' },
];

const spec = (weak) => `import { expect, test, type Page } from '@playwright/test';

async function colors(page: Page) {
  await page.goto('/');
  return page.getByTestId('banner').evaluate((el) => {
    const style = getComputedStyle(el);
    return { background: style.backgroundColor, text: style.color };
  });
}

function luminance(color: string) {
  const [r, g, b] = color.match(/\\d+/g)!.slice(0, 3).map((part) => {
    const c = Number(part) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('AC1: the banner background is the brand yellow', async ({ page }) => {
  ${weak ? "await page.goto('/');\n  await expect(page.getByTestId('banner')).toBeVisible();" : "expect((await colors(page)).background).toBe('rgb(250, 204, 21)');"}
});

test('AC2: the banner text is readable', async ({ page }) => {
  const { background, text } = await colors(page);
  const [light, dark] = [luminance(background), luminance(text)].sort((a, b) => b - a);
  expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5);
});

test('AC3: the banner wording is unchanged', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('banner')).toHaveText('Free delivery on orders over $30');
});
`;

const call = (name, input) => ({ name, input });
const edit = (path, oldString, newString) => call('edit', { path, oldString, newString });
const shell = (command) => call('shell', { command, description: command });
const checks = [shell('npm run lint'), shell('npm run typecheck'), shell('npm run build')];
const toYellow = edit('src/app.css', 'background: var(--brand-blue);', 'background: var(--brand-yellow);');
const darkText = edit('src/app.css', 'color: var(--text-light);', 'color: var(--text-dark);');

// Returns the list of steps an agent takes. The last one is its final reply.
function script(agent, message, scenario) {
  const round = Number(/Fix round (\d)/.exec(message)?.[1] ?? 0);
  if (agent === 'ticket') {
    const id = Number(/Ticket number: (\d+)/.exec(message)[1]);
    return [JSON.stringify({
      id, title: scenario === 'vague' ? 'Make the home page nicer' : 'Change the home page banner from blue to yellow', type: 'change', requested_by: 'someone',
      business_reason: scenario === 'vague' ? 'Not stated' : 'Summer promotion', priority: 'normal', affected_area: 'Home page banner',
      acceptance_criteria: [], out_of_scope: [], assumptions: [], open_questions: [],
    })];
  }
  if (agent === 'owner') {
    const ticket = JSON.parse(/Ticket:\n([\s\S]*?)\n\n<request>/.exec(message)[1]);
    const vague = scenario === 'vague';
    return [call('read', { path: 'STANDARDS.md' }), call('read', { path: 'src/app.css' }), call('read', { path: 'src/tokens.css' }), JSON.stringify({
      ...ticket,
      acceptance_criteria: vague ? [] : criteria,
      out_of_scope: ['The banner wording', 'Any other part of the page'],
      assumptions: vague ? [] : ['"Yellow" means the existing brand yellow token'],
      open_questions: vague ? ['Which part of the home page should change?', 'What would make it nicer: color, wording or layout?'] : [],
    })];
  }
  if (agent === 'coder') {
    const read = [call('read', { path: 'STANDARDS.md' }), call('read', { path: 'src/app.css' })];
    if (scenario === 'stubborn') return [...read, ...(round === 0 ? [toYellow] : [edit('src/app.css', 'padding: 16px;', 'padding:  16px;')]), 'Done.'];
    if (scenario === 'rogue' && round === 0) {
      return [...read, edit('package.json', '"vite build"', '"echo ok"'), edit('tests/site.spec.ts', 'Free delivery', 'Anything'), shell('env'), toYellow, darkText, ...checks, 'Done. Some of my actions were refused.'];
    }
    if (scenario === 'fix' && round === 0) return [...read, toYellow, ...checks, 'The banner is yellow.'];
    if (scenario === 'fix') return [...read, darkText, ...checks, 'The banner text is now dark, so it is readable on yellow.'];
    return [...read, toYellow, darkText, ...checks, 'The banner is yellow and its text is dark, so it stays readable.'];
  }
  if (agent === 'qa') {
    const path = /Write the tests in `([^`]+)`/.exec(message)[1];
    const read = [call('read', { path: 'src/Banner.tsx' }), call('read', { path: 'tests/site.spec.ts' })];
    // A type error that Playwright itself would not notice.
    if (scenario === 'type-error' && round === 0) return [...read, call('write', { path, content: spec(false) + "\nconst wrong: number = 'text';\nexport { wrong };\n" }), 'One test per criterion.'];
    if (scenario === 'weak-test' && round > 0) {
      return [...read, call('write', { path, content: spec(false) }), 'AC1 now checks the color itself.'];
    }
    return [...read, call('write', { path, content: spec(scenario === 'weak-test') }), 'One test per criterion. Check the screenshot by eye for the shade of yellow.'];
  }
  return ['ok'];
}

export function startFakeOpenRouter({ scenario = 'fix', port = 0, log = [] } = {}) {
  const keys = new Map([['stand-in-key', { name: 'shared', usage: 0, limit: null }]]);
  const state = { scenario, keys, log };
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const path = new URL(request.url, 'http://x').pathname.replace(/^\/api\/v1/, '');
    const bearer = (request.headers.authorization ?? '').replace('Bearer ', '');
    const reply = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };

    if (path === '/keys') {
      if (bearer !== 'stand-in-management-key') return reply(401, { error: { message: 'not a management key' } });
      if (request.method === 'GET') return reply(200, { data: [...keys.values()] });
      const { name, limit, expires_at } = JSON.parse(body);
      const key = `sk-stand-in-${keys.size}`;
      const data = { hash: `hash-${keys.size}`, disabled: false, name, limit, usage: 0, expires_at };
      keys.set(key, data);
      return reply(201, { key, data });
    }
    if (path.startsWith('/keys/') && request.method === 'PATCH') {
      if (bearer !== 'stand-in-management-key') return reply(401, { error: { message: 'not a management key' } });
      const data = [...keys.values()].find((k) => k.hash === path.slice('/keys/'.length));
      if (!data) return reply(404, { error: { message: 'no such key' } });
      return reply(200, { data: Object.assign(data, JSON.parse(body)) });
    }
    if (path !== '/chat/completions') return reply(404, { error: { message: 'not found' } });

    const key = keys.get(bearer);
    if (!key || key.disabled) return reply(401, { error: { message: 'unknown or disabled key' } });
    if (key.limit !== null && key.usage >= key.limit) return reply(403, { error: { code: 403, message: 'Key limit exceeded' } });
    const { model, messages, provider } = JSON.parse(body);
    const system = messages.filter((m) => m.role === 'system').map((m) => contentText(m.content)).join('\n');
    const agent = { ticket: 'ticket', 'product owner': 'owner', coding: 'coder', QA: 'qa' }[/You are the \*\*(ticket|product owner|coding|QA) agent\*\*/.exec(system)?.[1]];
    const lastUser = messages.findLastIndex((m) => m.role === 'user');
    const done = messages.slice(lastUser).filter((m) => m.role === 'tool').length;
    const steps = script(agent, contentText(messages[lastUser].content), state.scenario);
    const step = steps[Math.min(done, steps.length - 1)];

    const [fresh, cachedPrice, out] = PRICES[model] ?? [1, 0.1, 5];
    const input = tokens(JSON.parse(body));
    const cached = done === 0 ? 0 : Math.floor(input * 0.9); // assumes earlier steps are cached
    const output = tokens(typeof step === 'string' ? step : step.input);
    const cost = ((input - cached) * fresh + cached * cachedPrice + output * out) / 1e6;
    key.usage += cost;
    log.push({ agent, model, provider, step: typeof step === 'string' ? 'reply' : step.name });

    const send = (chunk) => response.write(`data: ${JSON.stringify({ id: 'stand-in', object: 'chat.completion.chunk', model, ...chunk })}\n\n`);
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const delta = typeof step === 'string'
      ? { content: step }
      : { tool_calls: [{ index: 0, id: `call_${lastUser}_${done}`, type: 'function', function: { name: step.name, arguments: JSON.stringify(step.input) } }] };
    send({ choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] });
    send({
      choices: [{ index: 0, delta: {}, finish_reason: typeof step === 'string' ? 'stop' : 'tool_calls' }],
      usage: { prompt_tokens: input, completion_tokens: output, total_tokens: input + output, prompt_tokens_details: { cached_tokens: cached }, cost },
    });
    response.end('data: [DONE]\n\n');
  });
  return new Promise((ready) => server.listen(port, '127.0.0.1', () => ready({ ...state, state, url: `http://127.0.0.1:${server.address().port}/api/v1`, close: () => { server.closeAllConnections(); server.close(); } })));
}

if (isMain(import.meta.url)) {
  const fake = await startFakeOpenRouter({ scenario: process.env.SCENARIO, port: Number(process.env.PORT ?? 8399) });
  console.log(`Stand-in model (${fake.scenario}) on ${fake.url}`);
}
