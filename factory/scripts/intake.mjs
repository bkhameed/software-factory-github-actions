// Request in, ticket with requirements out. Used by intake.yml and by the demo.
import { join } from 'node:path';
import { config, extractJson, isMain, log, OUT, readJson, ROOT, siteFiles, ticketProblems, writeJson } from './lib.mjs';
import { runAgent, usageRows } from './run-agent.mjs';

// One retry when a reply does not match the template.
async function ask(agent, model, message, accept) {
  let problems;
  for (let attempt = 0; attempt < 2; attempt++) {
    const extra = problems ? `\n\nYour last reply was rejected:\n- ${problems.join('\n- ')}\nReply with the corrected JSON only.` : '';
    const reply = await runAgent({ agent, model, message: message + extra, cwd: ROOT, round: attempt });
    try {
      const value = extractJson(reply.text);
      problems = accept(value);
      if (problems.length === 0) return value;
    } catch (error) {
      problems = [error.message];
    }
  }
  throw new Error(`the ${agent} agent did not produce a valid ticket: ${problems.join('; ')}`);
}

export async function intake(request) {
  const answers = request.answers?.length ? `\n\nAnswers from the approver:\n${request.answers.map((a) => `- ${a}`).join('\n')}` : '';
  const quoted = `<request>\nFrom: ${request.author}\nTitle: ${request.title}\n\n${request.body}${answers}\n</request>`;

  log('Ticket agent');
  const draft = await ask('ticket', config.models.ticket, `Ticket number: ${request.id}\n\n${quoted}`, (t) => ticketProblems(t, 'draft'));
  // Facts the script already knows are never left to a model.
  Object.assign(draft, { id: request.id, requested_by: request.author });

  log('Product owner agent');
  const fixed = ['id', 'type', 'requested_by', 'business_reason', 'priority'];
  const ticket = await ask('owner', config.models.owner, `Ticket:\n${JSON.stringify(draft, null, 2)}\n\n${quoted}\n\n${siteFiles(ROOT)}`, (t) => [
    ...ticketProblems(t, 'ready'),
    ...fixed.filter((f) => t[f] !== draft[f]).map((f) => `ticket.${f} was changed`),
  ]);
  return ticket;
}

if (isMain(import.meta.url)) {
  try {
    writeJson(join(OUT, 'ticket.json'), await intake(readJson(join(OUT, 'request.json'))));
  } catch (error) {
    writeJson(join(OUT, 'stopped.json'), { stage: 'intake', reason: error.message });
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    writeJson(join(OUT, 'usage.json'), usageRows());
  }
}
