# Wardlight on PostgreSQL

The Node server can store synthetic workspaces in PostgreSQL, including a Supabase project. The active demo uses `wardlight_demo` for sessions, expiring capabilities and versioned workspace state. Each request commits through one transaction. The server locks the workspace row when committing a review, freezing a panel or dispatching a wave. Retries reuse the original decisions and invitation IDs.

The second migration adds the relational pilot schema under `wardlight` and `wardlight_private`. It defines tenant-scoped people, assigned encounters, evidence, purpose grants, catalog versions, panel members, invitations, outbox records, response revisions and read policies for Supabase Auth. Wiring an approved hospital identity and chart provider to this schema is a separate integration. The Node demo uses its own session cookies. Use the signed-in hosted build for the multi-user technical pilot.

## Set up a synthetic database

1. Choose a fresh synthetic-only Supabase development project. Keep all three Wardlight schemas outside the exposed schemas list in the Data API settings.
2. Apply the two files in `migrations/` in filename order with the Supabase SQL editor or an owner connection through psql. Apply `seed.sql` to load the five published Census borough counts. Applying only the first migration supports the Node demo on ordinary PostgreSQL. The second migration uses the roles `anon`, `authenticated` and the function `auth.uid()` provided by Supabase.
3. Provision a dedicated database login with a generated secret and membership in `wardlight_demo_runtime`. A project database administrator can use the following in an interactive psql session. The password prompt keeps the generated secret out of command history.

   ```sql
   CREATE ROLE wardlight_web LOGIN IN ROLE wardlight_demo_runtime;
   \password wardlight_web
   ```

4. Configure the Node service with `DATABASE_URL` pointing to that login and `PUBLIC_ORIGIN` set to its exact public HTTPS origin. Use the direct or session-pooler hostname and connection settings supplied by the database provider. Configure TLS server certificate verification for the remote database. Keep the connection URL in the hosting service's server-side secret settings. Set `NODE_ENV=production` on the HTTPS service, install dependencies with `npm ci --omit=dev`, and start it with `npm start`. The service listens on its assigned `PORT`.
5. Visit `/api/health` and open the app to initialize an isolated 24-hour workspace. Sample people are generated deterministically from the bundled fixture. The same checkout and benchmark produce the same initial panel frame.

## Verify

Run `supabase/tests/rls.sql` as the migration owner in a scratch project. The script creates temporary scenario records inside a transaction, assumes the Supabase authenticated role, checks tenant, clinician, withdrawal and planner permissions, then rolls back. SQL errors indicate failed checks.

Run `npm test` for the local SQLite acceptance suite. To exercise the same HTTP scenarios against PostgreSQL, set `WARDLIGHT_TEST_DATABASE_URL` to a dedicated scratch database with the first migration applied and run `node --test src/server/server.test.mjs`. These tests create isolated synthetic workspaces, which expire after 24 hours. The service cleans expired rows during subsequent requests.

The role policies follow Supabase's documented use of RLS and restricted helper functions. [Supabase row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security)
