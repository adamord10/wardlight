import { createHash } from 'node:crypto';
import { demand, id } from './core.mjs';

const now = () => new Date().toISOString();
const rating = (text) => createHash('sha256').update(text).digest().readUInt32BE(0);
const choices = ['Yes', 'No', 'Prefer not to answer'];
const channels = ['email', 'sms', 'call'];
export const neutralInvitation = 'Wardlight invites you to a short community survey. Taking part is optional.';

export function cleanText(value, max = 300) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function newWave(panel, body) {
  const question = cleanText(body.question ?? body.wording);
  demand(question.length >= 4, 422, 'Enter a poll question with at least four characters.');
  const type = body.type ?? 'single';
  demand(['single', 'multi', 'numeric', 'text'].includes(type), 422, 'Choose a supported question type.');
  const needsOptions = type === 'single' || type === 'multi';
  const options = needsOptions ? [...new Set((Array.isArray(body.options) ? body.options : choices)
    .map(item => cleanText(item, 120)).filter(Boolean))] : [];
  demand(!needsOptions || (options.length >= 2 && options.length <= 12), 422, 'Provide between two and twelve distinct answer options.');
  const opens = body.opensAt ? Date.parse(body.opensAt) : Date.now() - 1000;
  const closes = body.closesAt ? Date.parse(body.closesAt) : Date.now() + 86_400_000;
  demand(Number.isFinite(opens) && Number.isFinite(closes) && opens < closes && closes > Date.now(),
    422, 'Set a closing time after the opening time and in the future.');
  const preferredChannel = body.preferredChannel ?? null;
  demand(!preferredChannel || channels.includes(preferredChannel), 422, 'Choose email, SMS or a phone call.');
  return { id: id(), panelId: panel.id, panelName: panel.name, question, questionVersion: id(),
    options, type, recallPeriod: cleanText(body.recallPeriod || 'Last 30 days', 80), preferredChannel,
    opensAt: new Date(opens).toISOString(), closesAt: new Date(closes).toISOString(),
    status: 'draft', createdAt: now(), invitations: [], simulationRun: false };
}

export function waveView(wave, outreach = false) {
  const { invitations, panelName, ...view } = wave;
  const counts = { invited: invitations.length, reached: 0, responded: 0, declined: 0, failed: 0,
    pending: 0, blocked: 0, simulated: 0, recorded: 0 };
  const cells = new Map();
  const answers = Object.create(null);
  const scenarioAnswers = Object.create(null);
  for (const invitation of invitations) {
    const cell = cells.get(invitation.area) ?? { label: invitation.area, invited: 0, reached: 0, responded: 0, simulated: 0 };
    cell.invited++;
    if (invitation.reached) { counts.reached++; cell.reached++; }
    if (invitation.activeAnswer) {
      counts.responded++; cell.responded++; counts.recorded++;
      if (['single', 'multi'].includes(wave.type)) {
        for (const answer of [].concat(invitation.activeAnswer.value)) {
          answers[answer] = (answers[answer] ?? 0) + 1;
        }
      }
    }
    if (invitation.scenarioAnswer) {
      counts.simulated++; cell.simulated++;
      if (['single', 'multi'].includes(wave.type)) {
        for (const answer of [].concat(invitation.scenarioAnswer.value)) scenarioAnswers[answer] = (scenarioAnswers[answer] ?? 0) + 1;
      }
    }
    if (invitation.status === 'queued') counts.pending++;
    if (invitation.status === 'failed') counts.failed++;
    if (invitation.status === 'declined') counts.declined++;
    if (invitation.status === 'opted_out') counts.blocked++;
    cells.set(invitation.area, cell);
  }
  const groups = outreach ? [] : [...cells.values()].sort((a, b) => a.label.localeCompare(b.label));
  const { panelId, ...rest } = view;
  return { ...rest, ...(outreach ? {} : { panelId, panelName }), counts, groups,
    answers: outreach ? {} : answers, scenarioAnswers: outreach ? {} : scenarioAnswers };
}

function allowed(person, state) {
  return person?.consent && person.channels?.length > 0 && !state.withdrawn.includes(person.id);
}

export function releaseWave(wave, panel, people, state, issueLink) {
  if (wave.status !== 'draft') return;
  demand(Date.parse(wave.closesAt) > Date.now(), 410, 'This poll has closed.');
  for (const personId of panel.memberIds) {
    const person = people.get(personId);
    const available = person?.channels ?? [];
    const channel = available.includes(wave.preferredChannel) ? wave.preferredChannel : available[0];
    const invitation = { id: id(), personId, area: person?.area ?? 'Unknown', channel,
      status: allowed(person, state) ? 'queued' : 'opted_out', reached: false, history: [], attempts: [] };
    // Only the coordinator can read this private synthetic inbox. Public APIs never expose this token list.
    invitation.token = issueLink(invitation.id, Date.parse(wave.closesAt));
    wave.invitations.push(invitation);
  }
  wave.status = 'released';
  wave.releasedAt = now();
}

export function dispatchWave(wave, people, state) {
  demand(wave.status === 'released', 409, 'Release the wave before dispatch.');
  demand(Date.parse(wave.opensAt) <= Date.now(), 409, 'The wave has not opened yet.');
  demand(Date.parse(wave.closesAt) > Date.now(), 410, 'This poll has closed.');
  for (const invitation of wave.invitations.filter(item => item.status === 'queued')) {
    const person = people.get(invitation.personId);
    if (!allowed(person, state) || !person.channels.includes(invitation.channel)) {
      invitation.status = 'opted_out';
      continue;
    }
    const failed = rating(wave.questionVersion + invitation.personId) % 19 === 0;
    invitation.attempts.push({ key: [wave.id, invitation.personId, invitation.channel, 'initial'].join('/'), at: now(), simulated: true });
    invitation.reached = !failed;
    invitation.status = failed ? 'failed' : 'delivered';
  }
}

function validateAnswer(wave, answer) {
  if (wave.type === 'numeric') demand(typeof answer === 'number' && Number.isFinite(answer), 422, 'Enter a finite number.');
  if (wave.type === 'text') demand(typeof answer === 'string' && answer.trim() && answer.length <= 1000, 422, 'Enter an answer of up to 1,000 characters.');
  if (wave.type === 'single') demand(wave.options.includes(answer), 422, 'Select one of the listed options.');
  if (wave.type === 'multi') {
    demand(Array.isArray(answer) && answer.length > 0 && answer.length <= wave.options.length &&
      answer.every(item => wave.options.includes(item)), 422, 'Select one or more listed options.');
    return wave.options.filter(item => answer.includes(item));
  }
  return typeof answer === 'string' ? answer.trim() : answer;
}

export function recordAnswer(wave, invitation, value, source) {
  demand(Date.parse(wave.opensAt) <= Date.now() && Date.parse(wave.closesAt) > Date.now(), 410, 'This poll is closed.');
  demand(wave.status === 'released' && !['queued', 'opted_out', 'declined'].includes(invitation.status),
    409, 'This invitation is unavailable.');
  const answer = validateAnswer(wave, value);
  const prior = invitation.activeAnswer;
  if (prior && JSON.stringify(answer) === JSON.stringify(prior.value) && prior.source === source) return;
  if (prior) invitation.history.push(prior);
  invitation.activeAnswer = { value: answer, source, at: now(), version: wave.questionVersion };
  invitation.reached = true;
  invitation.status = 'completed';
}

export function simulateWave(wave, people, state) {
  dispatchWave(wave, people, state);
  if (wave.simulationRun) return;
  for (const invitation of wave.invitations.filter(item => item.status === 'delivered')) {
    const sample = rating(wave.question + invitation.personId);
    const areaRate = 30 + rating(invitation.area) % 48;
    if (sample % 100 >= areaRate) continue;
    const option = wave.options[sample % Math.max(1, wave.options.length)];
    const value = { single: option, multi: [option], numeric: sample % 10, text: 'Fictional participant response.' }[wave.type];
    invitation.scenarioAnswer = { value, source: 'simulator', version: wave.questionVersion };
  }
  wave.simulationRun = true;
}

export function withdraw(state, personId) {
  if (!state.withdrawn.includes(personId)) state.withdrawn.push(personId);
  for (const wave of state.waves) {
    for (const invitation of wave.invitations.filter(item => item.personId === personId)) {
      invitation.status = 'opted_out';
    }
  }
}

export function surveyView(wave, invitation) {
  return { question: wave.question, options: wave.options, type: wave.type, recallPeriod: wave.recallPeriod,
    questionVersion: wave.questionVersion, closesAt: wave.closesAt, status: invitation.status,
    answer: invitation.activeAnswer?.value ?? null, channel: invitation.channel, invitation: neutralInvitation };
}
