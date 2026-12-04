# RPP avatar handoff brief

## What the sample shows

The export groups research-consented participants by their most recent supported visit reason in the 90 days before the synthetic snapshot (December 3, 2026). It produces four broad profiles. The other fields describe each group; they do not create more, narrower avatars.

| Avatar | Participants | Share of 1,418 consented participants | Contactable | Recent positive influenza A | Most frequent reported barrier |
| --- | ---: | ---: | ---: | ---: | --- |
| Headache-related visit | 389 | 27.4% | 348 | 46 | Transport (56) |
| Routine visit | 383 | 27.0% | 329 | 49 | Pharmacy hours (49) |
| Cough-related visit | 367 | 25.9% | 326 | 48 | Food access (50) |
| No recent coded visit reason | 279 | 19.7% | 243 | 32 | Pharmacy hours (40) |

Reported barriers can overlap: one participant may report more than one. The barrier and influenza counts are descriptive context for each profile.

## A concise presentation readout

The synthetic panel is divided fairly evenly across headache, cough, and routine visit reasons. About one in five consented participants has no supported visit reason in the 90-day window. That last profile is useful to show as a data-coverage category, rather than as a patient type.

Headache is the largest recorded group in this run, at 389 participants. That makes it the most represented avatar by this sample's count. It does not establish that headache is the most important community need or the best target for intervention.

## Important limits of this dummy data

- All people and outcomes are synthetic.
- Visit reason, reported barriers, and influenza test results are generated independently in the fixture. Apparent differences between groups are random demo variation, not evidence that one need causes or predicts another.
- The list ranks profiles by count only. It does not score clinical usefulness or forecast illnesses or hospitalizations.
- The current grouping uses `visitReason` because that is the available coded health-need field. When Adam's ingestion output is available, confirm its fields and update the input mapping before treating the output as representative of that dataset.

## Files

- `rpp-avatars.json`: machine-readable grouped profile list for Arthur's presentation or analysis.
- `rpp-demo-people.json`: deterministic synthetic input used to create the list.
- `../scripts/build-rpp-avatars.mjs`: generator. Run `npm run build:rpp-avatars` from the repository root to refresh both JSON files. If the source data changes, refresh the figures in this brief from the new avatar list.
