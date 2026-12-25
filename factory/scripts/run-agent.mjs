// Runs one OpenCode agent and returns its reply, tokens and cost.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config, log, OUT, ROOT, safeEnv } from './lib.mjs';

export const usage = [];

export async function runAgent({ agent, model, message, cwd, round = 0 }) {
  const label = `${agent}-${usage.length + 1}`;
  const home = join(OUT, 'opencode-home');
  const logs = join(OUT, 'logs');
  mkdirSync(join(home, 'config/opencode'), { recursive: true });
  mkdirSync(logs, { recursive: true });
  // OPENROUTER_BASE_URL points the factory at the stand-in model during a demo.
  // FACTORY_MODE=free-model swaps every model for one small model served on this machine by Ollama.
  const free = process.env.FACTORY_MODE === 'free-model';
  const minutes = free ? config.freeModel.agentTimeoutMinutes : config.agentTimeoutMinutes;
  if (free) model = `openrouter/${config.freeModel.name}`;
  const settings = process.env.OPENROUTER_BASE_URL
    ? { providers: { openrouter: { settings: { baseURL: process.env.OPENROUTER_BASE_URL }, ...(free && { models: { [config.freeModel.name]: {} } }) } } }
    : {};
  writeFileSync(join(home, 'config/opencode/opencode.jsonc'), JSON.stringify(settings));

  const env = {
    ...safeEnv(),
    XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data'),
    XDG_STATE_HOME: join(home, 'state'), XDG_CACHE_HOME: join(home, 'cache'),
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  };
  const args = ['run', '--standalone', '--auto', '--format', 'json', '--agent', agent, '--model', model, '--title', label, message];
  const started = Date.now();
  const result = { agent, model: model.replace('openrouter/', ''), round, input: 0, cached: 0, output: 0, cost: 0, seconds: 0, denied: [], text: '', error: null };

  await new Promise((done) => {
    const child = spawn(join(ROOT, 'node_modules/.bin/opencode'), args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    // OpenCode retries for ever when a host is unreachable, so a time limit is needed.
    const timer = setTimeout(() => {
      result.error = `no result after ${minutes} minutes`;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    }, minutes * 60_000);
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        appendFileSync(join(logs, `${label}.jsonl`), line + '\n');
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event.type === 'step_finish') {
          result.cost += event.part.cost ?? 0;
          result.input += event.part.tokens?.input ?? 0;
          result.cached += event.part.tokens?.cache?.read ?? 0;
          result.output += (event.part.tokens?.output ?? 0) + (event.part.tokens?.reasoning ?? 0);
        } else if (event.type === 'text') result.text = event.part.text;
        else if (event.type === 'error') result.error = event.error?.message ?? 'unknown error';
        else if (event.type === 'tool_use' && /^Permission denied/.test(event.part.state?.error ?? '')) {
          const { command, path, filePath } = event.part.state.input ?? {};
          result.denied.push(`${event.part.tool}: ${command ?? path ?? filePath}`);
        }
      }
    });
    child.stderr.on('data', (chunk) => appendFileSync(join(logs, `${label}.err`), chunk));
    child.on('error', (error) => { result.error = error.message; clearTimeout(timer); done(); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) result.error ??= `OpenCode stopped with exit code ${code}`;
      done();
    });
  });

  result.seconds = Math.round((Date.now() - started) / 100) / 10;
  usage.push(result);
  log(`  ${agent} agent, ${result.model}: $${result.cost.toFixed(4)}, ${result.seconds}s${result.denied.length ? `, refused: ${result.denied.join('; ')}` : ''}`);
  if (result.error) throw new Error(`the ${agent} agent failed: ${result.error}`);
  return result;
}

// What the ledger and the pull request need, without the full replies.
export const usageRows = () => usage.map(({ text, ...row }) => row);
