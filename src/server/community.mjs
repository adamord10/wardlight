const themes = [
  { id: 'pharmacy', theme: 'Pharmacy hours', action: 'Evaluate later pharmacy hours.',
    question: 'In the last 30 days, did pharmacy opening hours make it difficult to pick up a prescription?' },
  { id: 'transport', theme: 'Transportation', action: 'Evaluate transportation assistance for appointments.',
    question: 'In the last 30 days, did transportation make it difficult to reach an appointment?' },
  { id: 'food', theme: 'Food access', action: 'Evaluate a referral service for local food support.',
    question: 'In the last 30 days, did you have difficulty getting the food you needed?' },
  { id: 'housing', theme: 'Housing conditions', action: 'Evaluate housing support referrals.',
    question: 'In the last 30 days, did housing conditions affect your day-to-day activities?' },
  { id: 'appointments', theme: 'Appointment access', action: 'Evaluate appointment availability.',
    question: 'In the last 30 days, were you able to get a healthcare appointment when you needed one?' },
  { id: 'safety', theme: 'Community safety', action: 'Evaluate community safety concerns with local partners.',
    question: 'In the last 30 days, did a safety concern affect where you could go in your community?' },
  { id: 'environment', theme: 'Environmental concerns', action: 'Evaluate reported local environmental conditions.',
    question: 'In the last 30 days, did a local environmental condition affect your daily activities?' },
];

// Every fixture person is counted at most once per theme. Only the city total is published.
// Borough totals are intentionally absent, so sparse cells cannot be reconstructed from their complements.
export function getSignals(people, threshold = 10, source = 'all') {
  const eligible = people.filter(person => person.consent);
  return {
    threshold,eligible:eligible.length,
    signals: themes.flatMap(theme => {
      const contributors = eligible.filter(person => person.barriers?.includes(theme.id)).length;
      if (contributors < threshold || eligible.length - contributors < threshold) return [];
      const period={seeded:'Nov 4 – Dec 3, 2026',entered:'Current entered profiles',all:'Seeded snapshot and current entered profiles'}[source];
      return [{ ...theme, period, area: 'Hospital research pool',
        contributors, denominator: eligible.length, source:source==='entered'?'Entered synthetic profiles':'Fictional volunteered mentions', basis:'volunteered' }];
    }),
  };
}
