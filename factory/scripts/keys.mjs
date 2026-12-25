// Makes one OpenRouter key per workflow run, limited to what the ticket has left.
//   mint <ticket> <stage>   prints the new key, encrypted, for the next job
//   unwrap                  decrypts WRAPPED_KEY and prints it (used inside the agent job)
//   spent <ticket>          prints what OpenRouter says this ticket has cost
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { config, isMain } from './lib.mjs';

const API = process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1';

function openssl(input, decrypt) {
  if (!process.env.KEY_WRAP_SECRET) throw new Error('the KEY_WRAP_SECRET secret is not set');
  const args = ['enc', '-aes-256-cbc', '-pbkdf2', '-a', '-A', '-pass', 'env:KEY_WRAP_SECRET', ...(decrypt ? ['-d'] : [])];
  return execFileSync('openssl', args, { input, encoding: 'utf8' });
}

async function call(path, options = {}) {
  const response = await fetch(API + path, {
    ...options,
    headers: { authorization: `Bearer ${process.env.OPENROUTER_MANAGEMENT_KEY}`, 'content-type': 'application/json' },
  });
  if (!response.ok) throw new Error(`OpenRouter ${path} answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return response.json();
}

export const prefix = (ticket) => `factory/${process.env.GITHUB_REPOSITORY ?? 'local'}/t${ticket}-`;

async function ticketKeys(ticket) {
  const all = [];
  for (let offset = 0; ; offset += 100) {
    const { data } = await call(`/keys?include_disabled=true&offset=${offset}`);
    all.push(...data.filter((k) => k.name.startsWith(prefix(ticket))));
    if (data.length < 100) return all;
  }
}

export const spent = async (ticket) => (await ticketKeys(ticket)).reduce((sum, k) => sum + k.usage, 0);

export async function mint(ticket, stage) {
  if (!process.env.OPENROUTER_MANAGEMENT_KEY) {
    if (!process.env.OPENROUTER_API_KEY) throw new Error('set OPENROUTER_MANAGEMENT_KEY, or OPENROUTER_API_KEY to share one key');
    console.error('No management key, so this run uses the shared key. The cap per ticket is NOT enforced.');
    return process.env.OPENROUTER_API_KEY;
  }
  // An older run of the same ticket must not spend the money this run is given.
  for (const key of await ticketKeys(ticket)) {
    if (!key.disabled) await call(`/keys/${key.hash}`, { method: 'PATCH', body: JSON.stringify({ disabled: true }) });
  }
  const left = Math.round((config.capPerTicketUsd - await spent(ticket)) * 1e4) / 1e4;
  if (left < 0.01) throw new Error(`ticket ${ticket} has used its $${config.capPerTicketUsd} cap`);
  const expires = new Date(Date.now() + config.keyLifetimeMinutes * 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
  const { key } = await call('/keys', {
    method: 'POST',
    body: JSON.stringify({ name: `${prefix(ticket)}${stage}-${process.env.GITHUB_RUN_ID ?? Date.now()}`, limit: left, expires_at: expires }),
  });
  console.error(`New key for ticket ${ticket}: limit $${left}, expires ${expires}`);
  return key;
}

if (isMain(import.meta.url)) {
  const [command, ticket, stage] = process.argv.slice(2);
  try {
    if (command === 'mint') {
      const wrapped = openssl(await mint(Number(ticket), stage));
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `wrapped=${wrapped}\n`);
      else console.log(wrapped);
    } else if (command === 'unwrap') process.stdout.write(openssl(process.env.WRAPPED_KEY, true));
    else if (command === 'spent') console.log((await spent(Number(ticket))).toFixed(4));
    else throw new Error(`unknown command: ${command}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
