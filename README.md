# Wardlight

Wardlight lets a patient bring a conversation from their own ChatGPT account into a fictional hospital visit. The patient chooses each excerpt, corrects mistakes, and decides what the clinician can see. A separate research grant can contribute to a community signal and to recruitment for a panel.

## Start a local rehearsal

Install Node.js 22.18 or a compatible newer version. From this directory run:

```sh
npm ci
npm start
```

Open **http://127.0.0.1:4173**. The first page is patient intake. Open **Demo guide** in the sidebar for the onstage sequence. Install dependencies before traveling. The sample conversation, chart, population, Census estimates and simulated inbox are included in the repository. Visiting ChatGPT itself requires internet access.

The Node server stores rehearsal work in `.data/wardlight.sqlite`. The default port is 4173. Use `PORT`, `HOST`, or `DEMO_DB_PATH` to override those settings. To rehearse a two-device QR flow, open the app on the presenting computer using its LAN address, then scan from a phone on the same network. A loopback link only works on the computer that generated it. The hosted HTTPS link supports pairing across networks.

**Reset a local demo** by starting a new private browser session, or by clearing the site's cookie. This creates a new workspace without deleting a teammate's rehearsal. The synthetic frame seeds automatically. Workspaces and links expire. To keep a separate local run, set `DEMO_DB_PATH` to a different file before starting the server.

## Five-minute presentation

| Time | Presenter action | What a judge can verify |
| --- | --- | --- |
| Before presenting | Sign in to the private Wardlight site and ChatGPT with the same account. Connect the Wardlight plugin if prompted and create a fictional patient chat. Prepare a frozen city panel and a released poll. Keep the local demo open in another browser. | The sample archive and its search both work offline. |
| 0:00–1:00 | Open the fictional visit and choose **Use ChatGPT context → Enable one ChatGPT draft**. In ChatGPT, invoke Wardlight and ask it to prepare the fictional headache visit using relevant context. Open the review link it returns. To show exact original quotes, choose **Search chat history → Search fictional chat history** instead. | The first path produces a ChatGPT-authored draft. The second searches four sample conversations, finds matches in two, and excludes the unrelated chats. |
| 1:00–2:00 | Accept two useful excerpts, correct a third, and skip unrelated material. Set the destination on each excerpt. Turn on visit care and answer the chart question with **I did not fill it or take it.** | A correction is the patient's statement. The original assistant text retains its attribution. |
| 2:00–3:00 | Submit and open **Visit brief** as the clinician. Expand the approved source and the chart discrepancy. | The chart has an order and an active medication entry. The brief preserves the patient's reported nonuse. |
| 3:00–4:00 | Open **Panel builder** and preview **Across the city** at 250 seats. Freeze it and switch to the economic preset. | Five real borough benchmarks, fictional people, a reproducible draw, and fixed membership after freezing. |
| 4:00–5:00 | Open the prepared poll. Compare invited, reached and recorded replies by borough. Turn on scenario replies in the simulated delivery inbox if desired. | Reply shares and invitation shares use explicit denominators. Scenario replies have their own count. |

For the research opt-in branch, accept the sample patient's pharmacy-hours statement for research. Enter a fictional adult age and borough and select a permitted contact channel. The pharmacy-hours contributor count increases by one. The new profile can enter the contactable frame. A care-only review produces a brief without this change.

## What connecting your account means

**Use ChatGPT context** runs inside the patient's ChatGPT conversation. In a paired visit, enable a draft, then invoke the Wardlight plugin in ChatGPT, for example: “@Wardlight, prepare my fictional morning-headache visit using the relevant context you have.” The model can use relevant conversational context and, where available and enabled, remembered context. It selects up to six short statements to send to Wardlight's tool. A web sign-in grants identity. It does not expose a personal account's transcript library. ChatGPT governs which context is available to a tool. [OpenAI sign-in scopes](https://developers.openai.com/siwc/quickstart) · [App context boundaries](https://developers.openai.com/plugins/guides/security-privacy#chat-context-boundaries)

The tool encrypts the fictional statements and returns a short, one-use review link. Open the link using the same signed-in patient account, or return to the Wardlight tab where you granted permission and select **Open my draft**. The hosted service holds the encrypted draft temporarily. The review code is needed to decrypt it. The patient can accept, edit or skip each statement before submitting the visit. The record labels this source **ChatGPT context**, with the assistant as author. An original transcript quotation and message date cannot be verified through this path. Permission lasts ten minutes, and a prepared draft is available for up to five minutes. To replace a broken or expired link, choose **Return to ChatGPT setup → Enable a fresh draft** and invoke Wardlight again. If your ChatGPT account does not show Wardlight, look in Plugins under your personal plugins, install or connect it if available, then open a fresh chat and select it.

**Search chat history** runs a Web Worker on this device. Choose a ChatGPT export ZIP or conversation JSON once to search the active branches of supported chats. Search uses topic keywords and nearby relevant actions. It ranks a bounded set of matches, displays coverage, and preserves original authors, dates and message locators. It skips ambiguous branches. You can change the visit topic, search a freshly downloaded export, or use the bundled fictional archive for the same workflow. The clinic receives only approved excerpts. This source is a snapshot.

**Import selected chats** also accepts a standard export ZIP, conversation JSON or numbered shard. Choose one thread and branch on the device. Supported archives contain up to 64 MiB of conversation JSON and use stored or deflated ZIP entries. Attachments stay outside the import. Request an export before demo day. Availability varies by account. [OpenAI export guide](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data) · [Conversation export formats](https://help.openai.com/en/articles/9106926-transfer-exported-conversations-between-chatgpt-accounts)

## Hosting and pilot access

You can run the local demo immediately after installing dependencies. To host your own copy, create a Sites project and replace `YOUR_SITES_PROJECT_ID` in `.openai/hosting.json` with the project ID before building and publishing.

**Hosted technical pilot.** The Sites Worker serves the same UI over HTTPS, uses the platform's authenticated user identity, and persists synthetic workspace state in D1. Site access controls who may visit. The owner uses **Team access** to make a short-lived, single-use invitation for a clinician, planner, or outreach coordinator. A teammate opens that link while signed into their own allowed account. They share the owner's fictional workspace with their assigned permissions. Use separate authorized ChatGPT accounts when testing different people. A patient device joins through a visit QR and a fresh six-digit check-in code. Refresh an already-open clinician brief after the patient submits.

**Local backup.** The Node server gives a new browser a rehearsal workspace and lets its facilitator demonstrate multiple roles. It supports role-locked guest links across browsers. The local facilitator cookie is suitable for a controlled rehearsal. For authenticated hosting, use the Sites build described above. An alternate Node persistence adapter and a relational schema for the next Supabase milestone are documented in [the database setup guide](supabase/README.md).

The PRD specifies Supabase Postgres for the prototype. The hosted Sites edition uses D1 for its shared workspace store. The Node edition supports SQLite and PostgreSQL. The normalized clinical schema and its RLS tests are included separately. Hosted authentication, the patient data import, and the signed-in ChatGPT tab are three independent operations.

The first hosted release is owner-private. When the roster is ready, grant the intended people viewer access using the site's sharing controls and hand them their assigned-role links. Creating a role link does not email anyone. Rebuild the linked Sites project with `npm run build:site`. The build reads `.openai/hosting.json`, bundles the Worker and UI, and includes the D1 migration under `dist/.openai/drizzle`. Deploy the resulting version using the Sites source and private-publish workflow.

## Data and safeguards

- The synthetic pool begins with **1,600 people**. Research consent, authorized contact, relevant clinical evidence, missing fields and exclusions determine each draw's frame. The reference snapshot is December 3, 2026. Invitation expiry and poll schedules use the actual clock.
- The Census reference is the **2019–2023 ACS five-year B01001**. Five original county rows are included offline. Summing adult age cells gives **6,776,005 NYC adults**. The 250-seat default draw allocates **39 Bronx, 76 Brooklyn, 52 Manhattan, 69 Queens and 14 Staten Island** seats. These are opt-in participants balanced on borough. [Census definitions](https://api.census.gov/data/2023/acs/acs5/groups/B01001.html)
- The care brief reads a synthetic FHIR R4 bundle. The source archive and skipped excerpts stay local. Only reviewed data enters a submission. Survey invitations, phone calls and delivery receipts are simulated. The planner sees aggregate results. Participant or operator input and generated scenario replies are counted separately.
- Exhibit features include grant withdrawal, stale review detection, idempotent writes, immutable panel draws, clinical test event filtering, multi-dimensional targets, question versioning, opt-outs, and separate reach and response denominators. Sparse community breakdowns are suppressed. The local and hosted stores hold fictional records only.

## RPP avatar export

Run `npm run build:rpp-avatars` to regenerate the [fictional input](fixtures/rpp-demo-people.json) and [grouped export](fixtures/rpp-avatars.json). The export counts each consenting adult once under their latest supported visit reason in the preceding 90 days. It reports contactability separately, so a participant can contribute even if they have no outreach channel. The denominator for the bundled example is 1,418 of the 1,600 fictional people. [Read the sample results](fixtures/rpp-avatar-brief.md).

To use another **synthetic** snapshot from one tenant, include `"synthetic": true`, a `people` array, and a `snapshotAt` ISO date or timestamp with a time zone. The export uses this date for visit and lab lookbacks. It defaults to the demo cutoff of December 3, 2026 at 12:00 UTC when the date is omitted. For a bare array of fictional records, add `--synthetic` to the command.

```sh
node scripts/build-rpp-avatars.mjs --input path/to/fictional-snapshot.json --output .data/rpp-avatars.json
```

Each participant needs a stable `id` for deduplication. The export checks adult age and explicit research consent (`consent` or `researchConsent`). If either field is false, it excludes that participant. It summarizes visit reason, age band, borough, barriers, permitted contact channels, and recent chart-confirmed influenza A results. The output contains group counts and shares. Only use fictional data for this pilot.

## Verify the build

```sh
npm test
npm run test:browser
npm run test:history
```

The browser suite uses an installed Chromium-family browser. Set `BROWSER_PATH` to the executable if the standard location is unavailable. The SQL authorization checks and database prerequisites are in [supabase/README.md](supabase/README.md).

Run `npm run test:handoff` to exercise the ChatGPT review link and its recovery flow against the built Worker and a local D1 database. This browser test uses Miniflare. Install the tested version with `npm install --no-save --package-lock=false miniflare@4.20260730.0`, or set `MINIFLARE_PATH` to the entry point of an existing installation.

## Remaining release work

This release is a synthetic technical pilot with one fictional encounter per workspace. A live hospital deployment still needs hospital identity matching, clinical assignments and EHR integration, deployment-specific retention and auditing, approved processors, and real transport operations. The extended tag catalog, admin configuration UI, reserve substitutions, reminder scheduling and ambiguous provider-send reconciliation remain open PRD items. Patient data entry and research profiles cover a subset of the full field catalog. The authenticated ChatGPT tool prepares a draft for patient review. Continuous account-wide transcript synchronization has no implementation in this pilot. The access model, classifier and sample performance have not been validated in a clinical setting.

## Attribution

Roloe informed the passage representation, scoped retrieval and quotation checks. Adaptations, the pinned revision, and the Apache 2.0 license are listed in [the intake notices](src/intake/THIRD-PARTY.md). The QR encoder is Kazuhiko Arase's qrcode-generator 1.4.4 under [MIT](public/vendor/LICENSE-QR.txt). Wardlight adds the patient review workflow, purpose-specific permissions, chart reconciliation, sampling and polling workspaces, hosting adapters, and acceptance tests.

