// Everything that talks to GitHub. Only the jobs without a model can write.
//   read-request | publish-ticket | read-ticket | open-pr | report-stop
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config, log, OUT, readJson, ticketProblems, writeJson } from './lib.mjs';
import { spent } from './keys.mjs';

const API = process.env.FACTORY_API_URL ?? process.env.GITHUB_API_URL ?? 'https://api.github.com';
const REPO = process.env.GITHUB_REPOSITORY;
const OWNER = process.env.GITHUB_REPOSITORY_OWNER;
const BOT = 'github-actions[bot]';
const MARK = '<!-- factory-ticket';
const RUN_URL = `${process.env.GITHUB_SERVER_URL}/${REPO}/actions/runs/${process.env.GITHUB_RUN_ID}`;
const issue = () => readJson(process.env.GITHUB_EVENT_PATH).issue;

async function api(method, path, body, allow = []) {
  const response = await fetch(`${API}/repos/${REPO}${path}`, {
    method, body: body && JSON.stringify(body),
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
  });
  if (!response.ok && !allow.includes(response.status)) throw new Error(`GitHub ${method} ${path} answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null };
}

async function comments(number) {
  const all = [];
  for (let page = 1; ; page++) {
    const { data } = await api('GET', `/issues/${number}/comments?per_page=100&page=${page}`);
    all.push(...data);
    if (data.length < 100) return all;
  }
}

const say = (number, body) => api('POST', `/issues/${number}/comments`, { body });
async function relabel(number, remove, add) {
  for (const name of remove) await api('DELETE', `/issues/${number}/labels/${encodeURIComponent(name)}`, undefined, [404]);
  if (add) await api('POST', `/issues/${number}/labels`, { labels: [add] });
}
const sha = (text) => createHash('sha256').update(text).digest('hex');
// Text from a model goes into comments, so it must not close a block or notify people.
const plain = (text) => String(text).replace(/[<>`|]/g, ' ').replace(/@/g, '@\u200b').replace(/\s+/g, ' ').trim();
const list = (items) => (items.length ? items.map((i) => `- ${plain(i)}`).join('\n') : '- None');
const usage = () => (existsSync(join(OUT, 'usage.json')) ? readJson(join(OUT, 'usage.json')) : []);
const MODE_NOTES = {
  'dry-run': '> **Dry run.** The replies were scripted, no model ran, and the costs are simulated.\n\n',
  'free-model': `> **Free model run.** Every agent used ${config.freeModel.name}, a small model on GitHub's machine, so check the result closely.\n\n`,
};
const modeNote = MODE_NOTES[process.env.MODE] ?? '';
const total = (rows) => rows.reduce((sum, r) => sum + r.cost, 0);

// One row per agent run, on the "ledger" branch so that main stays clean.
async function ledger(number, result) {
  const rows = usage();
  if (rows.length === 0) return;
  const { data: branch } = await api('GET', '/git/ref/heads/ledger', undefined, [404]).then((r) => (r.status === 404 ? { data: null } : r));
  if (!branch) {
    const head = await api('GET', `/git/ref/heads/${process.env.DEFAULT_BRANCH ?? 'main'}`);
    await api('POST', '/git/refs', { ref: 'refs/heads/ledger', sha: head.data.object.sha });
  }
  // Scripted replies must not look like results from the model they stand in for.
  const name = (r) => (process.env.MODE === 'dry-run' ? `scripted:${r.model}` : r.model);
  const lines = rows.map((r) => [new Date().toISOString(), number, process.env.GITHUB_RUN_ID, r.agent, name(r), r.round, r.input, r.cached, r.output, r.cost.toFixed(6), r.seconds, r.error ? 'error' : result].join(','));
  for (let attempt = 0; attempt < 5; attempt++) {
    const file = await api('GET', '/contents/ledger.csv?ref=ledger', undefined, [404]);
    const old = file.status === 404 ? 'time,ticket,run,agent,model,round,input_tokens,cached_tokens,output_tokens,cost_usd,seconds,result\n' : Buffer.from(file.data.content, 'base64').toString();
    const saved = await api('PUT', '/contents/ledger.csv', {
      branch: 'ledger', message: `Ticket ${number}: ${result}`, sha: file.data?.sha,
      content: Buffer.from(`${old}${lines.join('\n')}\n`).toString('base64'),
    }, [409, 422]);
    if (saved.status < 300) return;
  }
  throw new Error('could not update the ledger');
}

const commands = {
  // The request is the issue, plus comments by the owner. Other people's comments are ignored.
  async 'read-request'() {
    const { number } = issue();
    const { data } = await api('GET', `/issues/${number}`);
    const answers = (await comments(number)).filter((c) => c.user.login === OWNER).map((c) => c.body);
    writeJson(join(OUT, 'request.json'), { id: number, author: data.user.login, title: data.title, body: data.body ?? '', answers });
  },

  async 'publish-ticket'() {
    const { number } = issue();
    const ticket = readJson(join(OUT, 'ticket.json'));
    const problems = ticketProblems(ticket, 'ready');
    if (problems.length) throw new Error(problems.join('; '));
    const json = JSON.stringify(ticket, null, 2).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
    const waiting = ticket.open_questions.length > 0;
    await say(number, `${MARK} ${sha(json)} -->
## ${plain(ticket.title)}

${modeNote}| Criterion | What must be true | Today |
| --- | --- | --- |
${ticket.acceptance_criteria.map((c) => `| ${c.id} | ${plain(c.text)} | ${c.kind === 'new' ? 'Not yet true' : 'Already true, must stay true'} |`).join('\n')}

**Out of scope**
${list(ticket.out_of_scope)}

**Assumptions**
${list(ticket.assumptions)}

**Open questions**
${list(ticket.open_questions)}

${waiting ? '**Answer the questions in a comment, then add the label `factory:go` again.**' : '**To approve, add the label `factory:approved`.** To change something, comment and add `factory:go` again.'}

Model cost so far: $${total(usage()).toFixed(4)}

<details><summary>The full ticket</summary>

\`\`\`json
${json}
\`\`\`

</details>`);
    await relabel(number, ['factory:go', 'factory:stopped', 'factory:needs-answers', 'factory:needs-approval', 'factory:in-review'], waiting ? 'factory:needs-answers' : 'factory:needs-approval');
    await ledger(number, waiting ? 'questions' : 'ticket ready');
  },

  // Reads the ticket the owner approved, from the factory's own latest comment.
  async 'read-ticket'() {
    const { number } = issue();
    const comment = (await comments(number)).filter((c) => c.user.login === BOT && c.body.startsWith(MARK)).at(-1);
    if (!comment) throw new Error('there is no ticket to build. Add factory:go first');
    const [, expected] = /^<!-- factory-ticket ([0-9a-f]{64}) -->/.exec(comment.body) ?? [];
    const [, json] = /```json\n([\s\S]*?)\n```/.exec(comment.body) ?? [];
    if (!json || sha(json) !== expected) throw new Error('the ticket comment was edited after it was written. Add factory:go to write it again');
    const ticket = JSON.parse(json);
    const problems = ticketProblems(ticket, 'ready');
    if (ticket.id !== number) problems.push('the ticket belongs to another issue');
    if (ticket.open_questions.length) problems.push('the ticket still has open questions');
    if (problems.length) throw new Error(problems.join('; '));
    writeJson(join(OUT, 'ticket.json'), ticket);
  },

  async 'open-pr'() {
    const { number } = issue();
    const ticket = readJson(join(OUT, 'ticket.json'));
    const report = readJson(join(OUT, 'verify.json'));
    const rounds = readJson(join(OUT, 'rounds.json'));
    const rows = usage();
    const billed = process.env.OPENROUTER_MANAGEMENT_KEY ? await spent(number) : null;
    const branch = process.env.FACTORY_BRANCH;
    const body = `Closes #${number}

${modeNote}## Checks
Run on a clean machine with no model and no key. [Run, screenshots and patch](${RUN_URL})

| Criterion | What must be true | Old site | This change |
| --- | --- | --- | --- |
${report.criteria.map((c) => `| ${c.id} | ${plain(c.text)} | ${c.old ? 'pass' : 'fails, as expected'} | ${c.new ? 'pass' : 'FAIL'} |`).join('\n')}

All ${report.suite.length} browser tests pass. ${report.files.length} files and ${report.lines} lines changed.
${report.editedTests.length ? `\n**Existing tests were changed. Check these closely:**\n${list(report.editedTests)}\n` : ''}
## Cost
| Agent | Model | Round | Cost |
| --- | --- | --- | --- |
${rows.map((r) => `| ${r.agent} | ${r.model} | ${r.round} | $${r.cost.toFixed(4)} |`).join('\n')}

This build cost $${total(rows).toFixed(4)} with ${rounds.length - 1} fix rounds.${billed === null ? (MODE_NOTES[process.env.MODE] ? '' : ' The cap per ticket is off because no management key is set.') : ` OpenRouter reports $${billed.toFixed(4)} for the whole ticket, with a cap of $${config.capPerTicketUsd}.`}

## For the reviewer
- [ ] The change does what the ticket asks and nothing more
- [ ] The before and after screenshots look right
- [ ] Each test in \`tests/acceptance/\` checks what a visitor sees

After the merge, the deploy waits for your approval. Nothing is deployed until GitHub Pages is on and has a required reviewer.`;
    const head = `${OWNER}:${branch}`;
    const open = await api('GET', `/pulls?state=open&head=${encodeURIComponent(head)}`);
    const title = `Ticket ${number}: ${plain(ticket.title)}`;
    const base = process.env.DEFAULT_BRANCH ?? 'main';
    const pr = open.data[0]
      ? await api('PATCH', `/pulls/${open.data[0].number}`, { title, body })
      : await api('POST', '/pulls', { title, body, head: branch, base }, [403]);
    await api('POST', `/statuses/${process.env.FACTORY_SHA}`, { state: 'success', context: 'factory/qa', description: `${report.criteria.length} criteria checked on the old and new site`, target_url: RUN_URL });
    if (pr.status === 403) {
      // The repository setting that lets Actions open pull requests is off. The work is done, so hand it over.
      const link = `${process.env.GITHUB_SERVER_URL}/${REPO}/compare/${base}...${branch}?expand=1&title=${encodeURIComponent(title)}`;
      await say(number, `**The change is ready, but this repository does not let the factory open pull requests.** [Open it yourself](${link}) and paste in the text below, or turn on "Allow GitHub Actions to create and approve pull requests" under Settings, Actions, General.\n\n<details><summary>Pull request text</summary>\n\n${body}\n\n</details>`);
    } else await say(number, `The change is ready for review: #${pr.data.number}`);
    await relabel(number, ['factory:approved', 'factory:needs-approval', 'factory:stopped'], 'factory:in-review');
    await ledger(number, 'pull request');
    log(pr.status === 403 ? 'Branch pushed, no pull request' : `Pull request ${pr.data.number}`);
  },

  async 'report-stop'() {
    const { number } = issue();
    const stop = existsSync(join(OUT, 'stopped.json')) ? readJson(join(OUT, 'stopped.json')) : { stage: 'workflow', reason: 'A job failed before the agents ran. See the run log.' };
    await say(number, `**The factory stopped at the ${stop.stage} step and needs a person.** [Open the run](${RUN_URL})

~~~text
${stop.reason.replace(/~~~/g, '').slice(0, 3000)}
~~~

Model cost of this run: $${total(usage()).toFixed(4)}`);
    await relabel(number, ['factory:go', 'factory:approved', 'factory:needs-approval', 'factory:in-review'], 'factory:stopped');
    await ledger(number, 'stopped');
  },
};

try {
  await commands[process.argv[2]]();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
