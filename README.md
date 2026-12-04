# Wardlight

Wardlight builds a pre-visit patient profile from ChatGPT context, local conversation exports, patient entries, and available chart fields. A signed-in synthetic workspace includes a patient directory, community signals, research panels and simulated outreach. The hosted owner can also maintain a private personal profile.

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

| Time | Presenter action |
| --- | --- |
| First minute | Open **Visit intake**, start the fictional visit and choose **Use ChatGPT context**. Send the displayed request in ChatGPT and return to the draft. For a rehearsal with sample data, expand **Other ways to add information** and choose **Load fictional profile**. |
| Second minute | Open the home, school and health sections. Read a fact with its source and context. Use **Show missing fields** and add one detail from the patient. |
| Third minute | Choose **Save profile**. Open **Patient directory**, select **Entered intakes** and find the saved person. Select **Seeded examples** to explore the 1,600 fictional patients. |
| Fourth minute | Open **Panel builder**, switch its population to **Entered intakes**, set a feasible size, preview and freeze the panel. |
| Fifth minute | Open a prepared poll wave or the community signals page. Show the difference between one person's reported access problem and a published group count. |

A visitor who signs in from the base URL starts a separate demo workspace. To collect several fictional intakes in the same workspace, use **Pair a phone** for each participant. Staff join that workspace using an assigned role link. An entered profile with a missing or ineligible age is visible in the directory and can be completed before the adult panel draw.

## ChatGPT and other sources

**Use ChatGPT context** prepares a short-lived handoff for the current profile. Send its request to Wardlight in ChatGPT. The tool accepts up to 80 field values with supporting context, including school, work, neighborhood, family, medical purchases, symptoms, health questions and community concerns. It works before anyone has given a reason for the visit. Race and finances are recorded from stated information. ChatGPT chooses relevant information from the conversation and memories available to it. Signing in does not give Wardlight an account-wide transcript API. [ChatGPT Memory](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)

Open the short review link or choose **Open my draft** in the original tab. Fill gaps and correct the result, then choose **Save profile**. A connection lasts ten minutes and a prepared draft lasts up to five minutes. **Enable a fresh draft** replaces an expired handoff. Earlier versions of the plugin can finish their short fictional drafts. Use a fresh ChatGPT conversation with the refreshed Wardlight plugin to get the structured profile.

**Search chat history** indexes an export ZIP or conversation JSON in the browser. It looks for stated details on supported active branches, retains the author and locator, and shows coverage. **Import selected chats** lets you select a specific thread and branch. **Patient form** supports manual completion. The demo displays available chart fields with their source. An authorized hospital record integration would be needed to fill gaps from a live hospital system.

**My private profile** is a separate hosted destination for the configured owner. It supports personal ChatGPT drafts, local archive imports and manual entry. The verified Sites email and identity gate the endpoint. Facts are encrypted with AES-GCM in a separate D1 table. The shared patient directory, panel and simulated chart use the fictional workspace. Preserve the deployment's key when redeploying to retain access to previously saved private profiles.

## Hosting and pilot access

You can run the local demo immediately after installing dependencies. To host your own copy, create a Sites project and replace `YOUR_SITES_PROJECT_ID` in `.openai/hosting.json` with the project ID before building and publishing.

**Hosted technical pilot.** The Sites Worker serves the same UI over HTTPS, uses the platform's authenticated user identity, and persists synthetic workspace state in D1. Site access controls who may visit. The owner uses **Team access** to make a short-lived, single-use invitation for a clinician, planner, or outreach coordinator. A teammate opens that link while signed into their own allowed account. They share the owner's fictional workspace with their assigned permissions. Use separate authorized ChatGPT accounts when testing different people. A patient device joins through a visit QR and a fresh six-digit check-in code. Refresh an already-open clinician brief after the patient submits.

**Local backup.** The Node server gives a new browser a rehearsal workspace and lets its facilitator demonstrate multiple roles. It supports role-locked guest links across browsers. The local facilitator cookie is suitable for a controlled rehearsal. For authenticated hosting, use the Sites build described above. An alternate Node persistence adapter and a relational schema for the next Supabase milestone are documented in [the database setup guide](supabase/README.md).

The PRD specifies Supabase Postgres for the prototype. The hosted Sites edition uses D1 for its shared workspace store. The Node edition supports SQLite and PostgreSQL. The normalized clinical schema and its RLS tests are included separately. Hosted authentication, the patient data import, and the signed-in ChatGPT tab are three independent operations.

Site sharing is configured independently of clinical roles. The demonstration allows signed-in link visitors to open their own workspace. For a personal profile, configure the server-side Site secrets `WARDLIGHT_PERSONAL_OWNER_EMAIL` and `WARDLIGHT_PROFILE_KEY` (32 random bytes encoded as 64 hexadecimal characters). Without these settings the hosted build offers only fictional workspaces. Rebuild with `npm run build:site`, which packages the Worker, static assets and D1 migrations.

## Data and safeguards

- The synthetic pool begins with **1,600 people**. Research consent, authorized contact, relevant clinical evidence, missing fields and exclusions determine each draw's frame. The reference snapshot is December 3, 2026. Invitation expiry and poll schedules use the actual clock.
- The Census reference is the **2019–2023 ACS five-year B01001**. Five original county rows are included offline. Summing adult age cells gives **6,776,005 NYC adults**. The 250-seat default draw allocates **39 Bronx, 76 Brooklyn, 52 Manhattan, 69 Queens and 14 Staten Island** seats. These are opt-in participants balanced on borough. [Census definitions](https://api.census.gov/data/2023/acs/acs5/groups/B01001.html)
- The pre-visit profile can use matched fields from a synthetic FHIR R4 bundle. Source archives stay in the browser. Facts and their source notes are sent when the patient saves. Survey invitations, phone calls and delivery receipts are simulated. The planner sees aggregate results. Participant or operator input and generated scenario replies are counted separately.
- Exhibit features include grant withdrawal, stale review detection, idempotent writes, immutable panel draws, clinical test event filtering, multi-dimensional targets, question versioning, opt-outs, and separate reach and response denominators. Sparse community breakdowns are suppressed. The local store and the shared hosted workspaces hold fictional records. The optional private hosted profile uses its own encrypted table.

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
npm run test:directory
```

The browser suite uses an installed Chromium-family browser. Set `BROWSER_PATH` to the executable if the standard location is unavailable. The SQL authorization checks and database prerequisites are in [supabase/README.md](supabase/README.md).

Run `npm run test:handoff` to exercise the ChatGPT review link and its recovery flow against the built Worker and a local D1 database. This browser test uses Miniflare. Install the tested version with `npm install --no-save --package-lock=false miniflare@4.20260730.0`, or set `MINIFLARE_PATH` to the entry point of an existing installation.

## Remaining release work

This release supports multiple entered patient profiles per synthetic workspace. A live hospital deployment still needs hospital identity matching, clinical assignments and EHR integration, deployment-specific retention and auditing, approved processors, and real transport operations. The extended tag catalog, admin configuration UI, reserve substitutions, reminder scheduling and ambiguous provider-send reconciliation remain open PRD items. The authenticated ChatGPT tool prepares a draft for patient review. Continuous account-wide transcript synchronization has no implementation in this pilot. The access model, classifier and sample performance have not been validated in a clinical setting.

## Attribution

Roloe informed the passage representation, scoped retrieval and quotation checks. Adaptations, the pinned revision, and the Apache 2.0 license are listed in [the intake notices](src/intake/THIRD-PARTY.md). The QR encoder is Kazuhiko Arase's qrcode-generator 1.4.4 under [MIT](public/vendor/LICENSE-QR.txt). Wardlight adds the patient review workflow, purpose-specific permissions, chart reconciliation, sampling and polling workspaces, hosting adapters, and acceptance tests.

