CREATE TABLE wl_chatgpt_handoffs (
  scope TEXT PRIMARY KEY NOT NULL,
  version TEXT NOT NULL,
  expires INTEGER NOT NULL,
  metadata TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX wl_handoff_expiry ON wl_chatgpt_handoffs(expires);
