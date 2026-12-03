import { readFileSync } from 'node:fs';

const countyNames = new Map([
  ['36005', ['bronx', 'Bronx']],
  ['36047', ['brooklyn', 'Brooklyn']],
  ['36061', ['manhattan', 'Manhattan']],
  ['36081', ['queens', 'Queens']],
  ['36085', ['staten-island', 'Staten Island']],
]);

// Five original Census summary file rows, carried locally so the exhibit works offline.
const raw = readFileSync(new URL('./acs-2023-b01001-nyc.psv', import.meta.url), 'utf8');
const [headerLine, ...rows] = raw.trim().split(/\r?\n/);
const headers = headerLine.split('|');
const cells = rows.map(line => {
  const columns = line.split('|');
  const countyFips = columns[0].slice(-5);
  const [category, label] = countyNames.get(countyFips);
  const estimate = n => Number(columns[headers.indexOf('B01001_E' + String(n).padStart(3, '0'))]);
  let adults = 0;
  for (let n = 7; n <= 25; n++) adults += estimate(n) + estimate(n + 24);
  return { category, label, countyFips, adults };
});
const total = cells.reduce((sum, cell) => sum + cell.adults, 0);

export const benchmark = {
  id: 'acs-2023-b01001-nyc-adults',
  label: 'NYC adult residents by borough',
  publisher: 'U.S. Census Bureau',
  period: '2019–2023 ACS five-year estimates',
  unit: 'Residents age 18 and over',
  geography: 'New York City, five county equivalents, 2023 ACS geography',
  table: 'B01001 · Sex by Age',
  sourceUrl: 'https://www2.census.gov/programs-surveys/acs/summary_file/2023/table-based-SF/data/5YRData/acsdt5y2023-b01001.dat',
  definitionsUrl: 'https://api.census.gov/data/2023/acs/acs5/groups/B01001.html',
  transformation: 'Sum estimate cells 007–025 and 031–049 for each county, then divide by the five-county adult total.',
  limitation: 'The reference describes adult residents. The fictional hospital opt-in panel can be balanced on borough, and cannot establish citywide prevalence.',
  total,
  cells: cells.map(cell => ({ ...cell, share: cell.adults / total })),
};
