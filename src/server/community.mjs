const themes = [
  { id: 'pharmacy', theme: 'Pharmacy hours', action: 'Evaluate later pharmacy hours.',
    question: 'In the last 30 days, did pharmacy opening hours make it difficult to pick up a prescription?' },
  { id: 'transport', theme: 'Transportation', action: 'Evaluate transportation assistance for appointments.',
    question: 'In the last 30 days, did transportation make it difficult to reach an appointment?' },
  { id: 'food', theme: 'Food access', action: 'Evaluate a referral service for local food support.',
    question: 'In the last 30 days, did you have difficulty getting the food you needed?' },
];

// Every fixture person is counted at most once per theme. Only the city total is published.
// Borough totals are intentionally absent, so sparse cells cannot be reconstructed from their complements.
export function getSignals(people, threshold = 10) {
  const eligible = people.filter(person => person.consent);
  return {
    threshold,
    signals: themes.flatMap(theme => {
      const contributors = eligible.filter(person => person.barriers?.includes(theme.id)).length;
      if (contributors < threshold || eligible.length - contributors < threshold) return [];
      return [{ ...theme, period: 'Nov 4 – Dec 3, 2026', area: 'Hospital research pool',
        contributors, denominator: eligible.length, source: 'Fictional volunteered mentions', basis: 'volunteered' }];
    }),
  };
}
