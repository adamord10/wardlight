# Roloe attribution

The passage representation, encounter scoping, local selection, matching and quote-verification design were adapted from WestonBDev/Roloe at commit `fa31218b319ae17e5b05137e4e17bb3fd64b2bc1`. [Upstream source](https://github.com/WestonBDev/roloe/tree/fa31218b319ae17e5b05137e4e17bb3fd64b2bc1)

| Upstream path | Local path and changes |
| --- | --- |
| `src/indexer.mjs` | `sources.mjs` retains speaker, passage identity, locator, timestamp, and text. It reads a chosen ChatGPT branch or user-selected text locally and preserves unknown dates. |
| `src/encounter.mjs`, `src/overlap.mjs` | `sources.mjs` and `review.mjs` scope passage lookup to the patient, tenant and visit. Local lexical matching uses the hospital question and selected passages. |
| `src/checks.mjs` | `review.mjs` adapts normalized quotation checks. The browser also verifies message role, locator, revision and source date, then requires explicit patient review. The server receives the approved quotation and validates its structure. The original archive stays on the device. |
| `src/mcp.mjs`, `src/client.mjs` | The pull/search/review boundary informed the local question sets, scoped retrieval and approved-only submission builder. The new intake modules implement these operations directly in JavaScript. |
| `LICENSE` | `LICENSE-ROLOE.txt` reproduces the upstream Apache License, Version 2.0. |

The upstream revision contains no separate NOTICE file. The FHIR fixture, consent-aware record versioning, export ZIP reader, source adapters and tests were written for this demonstration.
