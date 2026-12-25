# Software factory on GitHub Actions

A request to change a website banner from blue to yellow goes in as a GitHub issue. A tested pull request comes out, with its cost, and a person approves at three points.

- **GitHub Actions** runs the line and gives the agents a hosted machine.
- **OpenCode** runs four agents: ticket, product owner, coding and QA.
- **OpenRouter** supplies a different model for each agent and caps the cost per ticket.
- **Scripts, not agents,** decide whether work passes.

> **It has run for real, on a small free model.** On 25 December 2026, [ticket 2](https://github.com/bkhameed/software-factory-github-actions/issues/2) went from an issue to a tested change on GitHub, with qwen3.5:4b doing all the agent work. **No paid model has run yet,** and nothing has been deployed. [What was tested](#what-was-tested) has the details.

## Try it in two minutes

You need Node 22, Git and nothing else. There is no account to create and no cost.

```bash
git init -b main && git add -A && git commit -m "Start"   # only if you copied the folder
npm ci
npx playwright install chromium
npm run demo
```

The demo asks for your approval three times. Afterwards, open `.factory-out/before.png` and `after.png`. Your own files are not changed.

Pick another scenario with `npm run demo -- --scenario rogue`:

| Scenario | What happens |
| --- | --- |
| `fix` (default) | The first attempt leaves white text on yellow. QA catches it and the second attempt passes |
| `happy` | Everything passes the first time |
| `rogue` | The coding agent tries to edit `package.json` and a test, and to read the environment. All three are refused |
| `weak-test` | QA writes a test that also passes on the blue banner. The script rejects the test |
| `type-error` | QA writes a test with a type error. QA has to fix it, not the coding agent |
| `stubborn` | The problem is never fixed, so the line stops for a person after two fix rounds |
| `vague` | The request is unclear, so the line asks questions and writes no code |

### With a real model, free

A small model runs on your own computer. Install [Ollama](https://ollama.com), then:

```bash
ollama pull qwen3.5:4b
OLLAMA_CONTEXT_LENGTH=32768 ollama serve
npm run demo -- --free "Change the home page banner from blue to yellow"
```

Expect it to take from several minutes to over an hour, depending on the computer.

### With paid models

```bash
export OPENROUTER_API_KEY=...        # use a key with a small limit, such as $2
npm run demo -- --real "Change the home page banner from blue to yellow"
```

## How it works

| Step | Started by | What runs | Ends with |
| --- | --- | --- | --- |
| 1. Intake (`intake.yml`) | You add the label `factory:go` | Ticket agent, then product owner agent | A comment with testable criteria |
| **Checkpoint 1** | | **You add `factory:approved`** | |
| 2. Build (`build.yml`) | That label | Coding agent, checks, QA agent, up to two fix rounds, then every check again on a clean machine | A pull request with results and cost |
| **Checkpoint 2** | | **You review and merge** | |
| 3. Deploy (`deploy.yml`) | The merge, or by hand | Build and tests | A deploy that waits |
| **Checkpoint 3** | | **You approve the deploy** | The live site |

**The check that matters most:** each criterion is marked `new` or `keep`. A test for a `new` criterion must fail on the old site and pass on the changed one. A test for a `keep` criterion must pass on both. So a test that proves nothing is rejected.

**Keys and write access:** the job with the agents can only read from GitHub. The job that opens the pull request can write, but never runs code from the patch, and checks again that it is the patch that was tested. The checks run in between, on a machine with no key.

**Tests written by an agent** run in a sandbox ([bubblewrap](https://github.com/containers/bubblewrap)). They cannot see other processes, reach the network or write outside their own copy of the site, so they cannot read a model key. On your own computer the sandbox is off unless you use Linux, install bubblewrap and set `FACTORY_SANDBOX=on`.

**A label is not proof that a person approved.** GitHub records whose account added `factory:approved`. Any tool that is signed in as you, including an AI assistant, can add it too. In a team, give the factory's approvers accounts that no tool can use.

## Set it up on GitHub

Use a **public** repository in a personal account. In an organization nothing starts, because the workflows only listen to the repository's owner. On the Free plan, GitHub Pages and deploy approval work only there. Keep company code, names and templates out of it.

Steps 1 and 2 are enough to try it. The rest adds convenience, a live site and better models.

1. Push this folder to a new repository, with `main` as the default branch.
2. Create these labels: `factory:go`, `factory:approved`, `factory:dry-run`, `factory:free-model`, `factory:needs-approval`, `factory:needs-answers`, `factory:in-review`, `factory:stopped`.
3. **Settings, Actions, General:** turn on "Allow GitHub Actions to create and approve pull requests". Until then, the factory pushes a branch and comments with a link to open the pull request yourself.
4. **Settings, Pages:** set the source to "GitHub Actions". Until then, a merge builds and tests the site but the deploy is skipped.
5. **Settings, Environments, `github-pages`:** add yourself as a required reviewer. Leave "Prevent self-review" off. Without a reviewer the workflow refuses to deploy, because the deploy would not wait for you.
6. **To use paid models,** add these *secrets* under Settings, Secrets and variables, Actions.

| Secret | What it is |
| --- | --- |
| `KEY_WRAP_SECRET` | Any long random text, such as the output of `openssl rand -hex 32` |
| `OPENROUTER_MANAGEMENT_KEY` | An OpenRouter management key. It makes one capped key per run, so the $2 limit per ticket is enforced |
| `OPENROUTER_API_KEY` | Simpler alternative: one ordinary key for everything. There is then **no** limit per ticket |

7. After your first pull request, add a ruleset for `main` that requires one approval and the status `factory/qa`. Your own hand-made pull requests will not have that status, so let repository admins bypass the rule for pull requests.

### Choose the model for each ticket

Open an issue, add one of these labels if you want it, then add `factory:go`.

| Label | What runs the agents | Cost |
| --- | --- | --- |
| `factory:dry-run` | Scripted replies. Shows the line working, not a model | Free |
| `factory:free-model` | A small model on GitHub's own machine. Slow and less capable | Free |
| Neither | The paid models in `factory/config.json`, or the free model if no key is set | Paid |

**Manual deploy or rollback:** Actions, "3 Deploy", "Run workflow", and enter the commit. If GitHub Actions is unavailable, run `npm ci && npm run build` and upload the `dist` folder to any web host.

## What is where

| Path | What it does |
| --- | --- |
| `src/`, `tests/`, `STANDARDS.md` | The sample site, its tests and the rules every agent reads |
| `.opencode/agents/` | One file per agent: instructions, model and permissions |
| `.github/actions/start-model/` | Starts the scripted replies or the free model on GitHub's machine |
| `opencode.jsonc` | Price and privacy limits for each model |
| `factory/config.json` | Models per step, cost cap, fix rounds and size limit. **Change models here** |
| `factory/ticket.schema.json` | The ticket template |
| `factory/scripts/` | `intake` and `build` run the agents. `check-patch`, `checks` and `verify` decide. `keys` handles cost caps. `github` talks to GitHub |
| `factory/demo/` | The local demo and the stand-in for OpenRouter |
| `factory/tests/` | Tests of the factory itself: `npm run test:factory` |

The ledger of every agent run is `ledger.csv` on the `ledger` branch.

## What was tested

Tested on 24 and 25 December 2026.

| Part | With | Result |
| --- | --- | --- |
| [Ticket 2](https://github.com/bkhameed/software-factory-github-actions/issues/2) on GitHub, from issue to checked branch | **A real model:** qwen3.5:4b, on GitHub's own machine | Passed. It asked two questions first. Its first tests were all wrong, the checks sent them back, and the second attempt passed |
| [Ticket 4](https://github.com/bkhameed/software-factory-github-actions/issues/4) on GitHub, from issue to checked branch | Scripted replies | Passed, with one fix round |
| [Ticket 8](https://github.com/bkhameed/software-factory-github-actions/issues/8) on GitHub, requirements only | qwen3.5:4b | Not approved. It called the text contrast "not yet true", and it is already fine today |
| All seven scenarios and the other factory tests, on every pull request | Scripted replies | Pass on GitHub |
| A ticket with no key and no free model | Nothing to run | Stopped cleanly and said so on the ticket |
| Theft of a model key by a test, a swapped patch, an edited ticket | Tests that try it | Refused |
| Paid models through OpenRouter, and the capped keys | | **Not run.** There is no key. The key code is tested against a stand-in |
| The factory opening a pull request by itself | | **Not run on GitHub.** The repository setting is off, so it left a link instead |
| The deploy, its approval and the check for a reviewer | | **Not run.** GitHub Pages is off. The build before it ran |

The answers and approvals on tickets 2 and 4 were given by Claude as part of the test, through the owner's account.

## Known limits

- The paid model choices come from published prices and vendor benchmarks, not from results on this job.
- The free model is slow and makes basic mistakes. The checks catch bad tests, but bad requirements are yours to catch at checkpoint 1.
- If a new ticket makes an old test wrong, the QA agent must notice and update it. If it does not, the line stops. Any existing test it changes is listed on the pull request.
- The agents' machine has internet access. OpenCode's rules limit what an agent may do, but no firewall does. The most a leaked ticket key can spend is what that ticket has left.
- A second `factory:go` while intake is running waits its turn, and then runs again.

## Scorecard

The same headings are used for every factory example, so they can be compared.

| Measure | This example |
| --- | --- |
| **Stages run** | Request, ticket, requirements, questions, code, QA, a fix round and a checked branch ran on GitHub with a small real model. Opening the pull request and the deploy have not run there |
| **Human touchpoints** | 3 to finish: approve requirements, merge, approve deploy. 1 to start: add a label. Questions add one more |
| **Wall time** | 45 minutes of machine time for ticket 2 with the free model: 24 for the ticket, because it asked questions and was written twice, and 21 for the build. The same line with scripted replies takes about 4 minutes, which is the overhead. Paid models: **not measured** |
| **Tokens and cost** | Ticket 2: about 96,000 input tokens, of which 75,000 cached, and 10,000 output tokens. $0, because the model ran on GitHub's machine. Paid models: **not measured**. The design document's guess is $0.34 |
| **Enforced by the system** | A sandbox for tests written by agents, which files each agent may edit, which commands it may run, ticket fields, token-only colors, no new packages, change size, old-and-new test check, clean re-check, two fix rounds, time limits, only the owner can start it, read-only GitHub access for agents. No deploy without a required reviewer. With a management key, also the $2 cap. With the settings above, also review before merge |
| **Only instructed** | Smallest possible change, good criteria, sensible assumptions, contrast (unless a criterion covers it), staying in scope within the allowed files |
| **Missing** | A paid model run, a deploy, Slack and Jira, more than one repository, back-end code, a security scan, a network firewall, a record of what people changed after review |
