import { asOf, tenantId } from './catalog.mjs';

// Reproducible fictional records; no ambient date, model, provider or account is involved.
export function seedPeople(count = 1600, scope = tenantId) {
  let state = 45319;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const choose = values => values[Math.floor(random() * values.length)];
  const daysAgo = days => new Date(Date.parse(asOf) - days * 86400000).toISOString();
  const areas = ['bronx', 'bronx', 'brooklyn', 'brooklyn', 'brooklyn', 'manhattan', 'manhattan', 'manhattan', 'queens', 'queens', 'staten-island'];
  return Array.from({ length: count }, (_, i) => {
    const id = 'syn-' + String(i + 1).padStart(5, '0');
    const area = choose(areas);
    const income = choose(['lower', 'lower', 'middle', 'middle', 'higher', null]);
    const student = random() < 0.34 ? 'yes' : 'no';
    const shift = choose(['day', 'day', 'night', 'rotating']);
    const age = 18 + Math.floor(random() * 74);
    const consent = random() < 0.88;
    const channels = ['email', 'sms', 'call'].filter(() => random() < 0.51);
    const barriers = ['transport', 'pharmacy', 'food'].filter(() => random() < 0.12);
    const visitReason = [{ code: choose(['headache', 'cough', 'routine']), date: daysAgo(Math.floor(random() * 115)) }];
    const date = daysAgo(Math.floor(random() * 50) + 2);
    const labResult = [{
      id: id + '-flu', code: 'influenza-a', result: random() < 0.30 ? 'positive' : 'negative',
      status: 'final', source: 'chart', date, issued: date, revision: 1,
    }];
    if (i % 7 === 0) labResult.push({ ...labResult[0], result: 'negative', revision: 2, status: 'corrected', issued: daysAgo(1) });
    if (i % 17 === 0) labResult.push({ ...labResult.at(-1), revision: 3, status: 'entered-in-error', issued: daysAgo(0) });
    return { id, tenantId: scope, area, income, age, student, shift, barriers, consent, channels, visitReason, labResult };
  });
}
