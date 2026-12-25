# Software factory on GitHub Actions

A request to change a website banner from blue to yellow goes in as a GitHub issue. A tested pull request comes out, with its cost, and a person approves at three points.

- **GitHub Actions** runs the line and gives the agents a hosted machine.
- **OpenCode** runs four agents: ticket, product owner, coding and QA.
- **OpenRouter** supplies a different model for each agent and caps the cost per ticket.
- **Scripts, not agents,** decide whether work passes.

> **No real model has run yet.** Everything below was tested with scripted stand-in replies, because no OpenRouter account was available. [What was tested](#what-was-tested) has the details.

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
| `stubborn` | The problem is never fixed, so the line stops for a person after two fix rounds |
| `vague` | The request is unclear, so the line asks questions and writes no code |

### With real models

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

**Keys and write access:** the job with the agents can only read from GitHub. The job that opens the pull request can write, but never runs code from the patch. The checks run in between, on a machine with no key.

## Set it up on GitHub

Use a **public** repository. On the Free plan, GitHub Pages and deploy approval work only there. Keep company code, names and templates out of it.

1. Push this folder to a new repository, with `main` as the default branch.
2. **Settings, Actions, General:** turn on "Allow GitHub Actions to create and approve pull requests".
3. **Settings, Pages:** set the source to "GitHub Actions".
4. **Settings, Environments, `github-pages`:** add yourself as a required reviewer. Leave "Prevent self-review" off.
5. Create these labels: `factory:go`, `factory:approved`, `factory:needs-approval`, `factory:needs-answers`, `factory:in-review`, `factory:stopped`.
6. **To try it without OpenRouter:** under Settings, Secrets and variables, Actions, add the *variable* `FACTORY_STAND_IN` with the value `fix`. Open an issue and add the label `factory:go`.
7. **To use real models:** delete that variable and add these *secrets*.

| Secret | What it is |
| --- | --- |
| `KEY_WRAP_SECRET` | Any long random text, such as the output of `openssl rand -hex 32` |
| `OPENROUTER_MANAGEMENT_KEY` | An OpenRouter management key. It makes one capped key per run, so the $2 limit per ticket is enforced |
| `OPENROUTER_API_KEY` | Simpler alternative: one ordinary key for everything. There is then **no** limit per ticket |

8. After your first pull request, add a ruleset for `main` that requires one approval and the status `factory/qa`. Your own hand-made pull requests will not have that status, so let repository admins bypass the rule for pull requests.

**Manual deploy or rollback:** Actions, "3 Deploy", "Run workflow", and enter the commit. If GitHub Actions is unavailable, run `npm ci && npm run build` and upload the `dist` folder to any web host.

## What is where

| Path | What it does |
| --- | --- |
| `src/`, `tests/`, `STANDARDS.md` | The sample site, its tests and the rules every agent reads |
| `.opencode/agents/` | One file per agent: instructions, model and permissions |
| `opencode.jsonc` | Price and privacy limits for each model |
| `factory/config.json` | Models per step, cost cap, fix rounds and size limit. **Change models here** |
| `factory/ticket.schema.json` | The ticket template |
| `factory/scripts/` | `intake` and `build` run the agents. `check-patch`, `checks` and `verify` decide. `keys` handles cost caps. `github` talks to GitHub |
| `factory/demo/` | The local demo and the stand-in for OpenRouter |
| `factory/tests/` | Tests of the factory itself: `npm run test:factory` |

The ledger of every agent run is `ledger.csv` on the `ledger` branch.

## What was tested

Tested on 24 December 2026, in a cloud sandbox.

| Part | Result |
| --- | --- |
| Agents on a real model | **Not run.** There was no OpenRouter key |
| OpenCode 2.6.7: permissions, tool calls, cost reporting, stopping at a spent key | Ran for real, with scripted replies from the stand-in |
| All six scenarios, and the tests of the scripts | Ran for real and passed |
| Site build, browser tests, screenshots | Ran for real, in Chromium |
| `intake.yml` and `build.yml`, from label to pull request, plus the stop path | Ran on this machine with [`act`](https://github.com/nektos/act), against stand-ins for the GitHub API and OpenRouter. `act` could not take the newest artifact actions, so those runs used version 4 of them. After those runs, one check changed: a test site that does not start now stops the line. The scenarios were run again with it, the workflows were not |
| An issue labeled by a stranger | Nothing ran, as intended |
| All four workflow files | Pass `actionlint` |
| Any workflow on GitHub itself, including `selftest.yml` | **Not run** |
| `deploy.yml` | Its build and test commands ran by hand. The approval and the Pages deploy did **not** run |
| Making capped keys on the real OpenRouter | **Not run.** Tested against the stand-in, following OpenRouter's documentation |

## Known limits

- The model choices come from published prices and vendor benchmarks, not from results on this job.
- If a new ticket makes an old test wrong, the QA agent must notice and update it. If it does not, the line stops. Any existing test it changes is listed on the pull request.
- The agents' machine has internet access. OpenCode's rules limit what an agent may do, but no firewall does. The most a leaked ticket key can spend is what that ticket has left.
- Tests written by the QA agent run with OpenCode's file permissions no longer in force. They run without keys, and on GitHub in a throwaway machine.
- A second `factory:go` while intake is running waits its turn, and then runs again.

## Scorecard

The same headings are used for every factory example, so they can be compared.

| Measure | This example |
| --- | --- |
| **Stages run** | Request, ticket, requirements, code, QA, fix round and pull request ran with stand-ins. Deploy was copied to a local folder, not to GitHub Pages |
| **Human touchpoints** | 3 to finish: approve requirements, merge, approve deploy. 1 to start: add a label |
| **Wall time** | 23 seconds for the whole demo with one fix round, not counting approvals. Scripted replies are instant, so real models will take minutes. **Not measured** |
| **Tokens and cost** | Simulated: about 60,000 tokens and $0.017 with one fix round. Token counts are estimated from the real prompts OpenCode sent, at list prices. Real agents explore more, and the design document's guess is $0.34 |
| **Enforced by the system** | Which files each agent may edit, which commands it may run, ticket fields, token-only colors, no new packages, change size, old-and-new test check, clean re-check, two fix rounds, time limits, only the owner can start it, read-only GitHub access for agents. With a management key, also the $2 cap. With the settings above, also review before merge and approval before deploy |
| **Only instructed** | Smallest possible change, good criteria, sensible assumptions, contrast (unless a criterion covers it), staying in scope within the allowed files |
| **Missing** | A real model run, a run on GitHub, Slack and Jira, more than one repository, back-end code, a security scan, a network firewall, a record of what people changed after review |
