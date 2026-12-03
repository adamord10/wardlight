CREATE TABLE wl_workspaces (
  id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE wl_state_parts (
  workspace TEXT NOT NULL REFERENCES wl_workspaces(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (workspace, part)
);
--> statement-breakpoint
CREATE TABLE wl_members (
  principal TEXT NOT NULL,
  workspace TEXT NOT NULL REFERENCES wl_workspaces(id) ON DELETE CASCADE,
  assigned TEXT NOT NULL CHECK (assigned IN ('owner','patient','clinician','planner','outreach')),
  PRIMARY KEY (principal, workspace)
);
--> statement-breakpoint
CREATE TABLE wl_accounts (
  principal TEXT PRIMARY KEY NOT NULL,
  workspace TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('planner','clinician','patient','outreach','admin')),
  paired INTEGER NOT NULL DEFAULT 0 CHECK (paired IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (principal,workspace) REFERENCES wl_members(principal,workspace)
);
--> statement-breakpoint
CREATE TABLE wl_links (
  hash TEXT PRIMARY KEY NOT NULL,
  workspace TEXT NOT NULL REFERENCES wl_workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('visit','survey','team')),
  record_id TEXT NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX wl_links_expiry ON wl_links(expires);
--> statement-breakpoint
CREATE TABLE wl_transaction_guard (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  ok INTEGER NOT NULL CONSTRAINT wl_cas_guard CHECK (ok = 1)
);
