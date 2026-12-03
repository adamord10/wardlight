begin;
insert into wardlight.benchmarks(id,vintage,unit,geography_version,source_url,transformation) values
  ('acs-2023-b01001-nyc-adults','2019–2023 ACS five-year estimates','Residents age 18 and over','2023 ACS NYC county equivalents',
   'https://www2.census.gov/programs-surveys/acs/summary_file/2023/table-based-SF/data/5YRData/acsdt5y2023-b01001.dat',
   'Sum B01001 estimate cells 007–025 and 031–049 for each county. Divide by the five-county adult total.')
on conflict do nothing;
insert into wardlight.benchmark_cells values
  ('acs-2023-b01001-nyc-adults','36005',1071887),('acs-2023-b01001-nyc-adults','36047',2051269),
  ('acs-2023-b01001-nyc-adults','36061',1398269),('acs-2023-b01001-nyc-adults','36081',1869189),
  ('acs-2023-b01001-nyc-adults','36085',385391) on conflict do nothing;
commit;
