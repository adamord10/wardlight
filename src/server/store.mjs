import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { demand, digest, id, newState, roles, secret } from './core.mjs';

const day = 86_400_000;

export function openStore(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY, expires INTEGER NOT NULL, state TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces ON DELETE CASCADE,
      role TEXT NOT NULL, facilitator INTEGER NOT NULL, paired INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS links (
      hash TEXT PRIMARY KEY, kind TEXT NOT NULL,
      workspace TEXT NOT NULL REFERENCES workspaces ON DELETE CASCADE,
      record_id TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS workspaces_expiry ON workspaces(expires);
    CREATE INDEX IF NOT EXISTS links_expiry ON links(expires);
  `);
  const query = (sql) => db.prepare(sql);
  function newSession(workspace, role, facilitator, paired) {
    const token = secret();
    query('INSERT INTO sessions VALUES (?,?,?,?,?)').run(digest(token), workspace, role, +facilitator, +paired);
    return token;
  }
  let queue = Promise.resolve();
  const store = {
    db,
    atomic(fn) {
      const operation = queue.then(async () => {
        db.exec('BEGIN IMMEDIATE');
        try {
          const value = await fn(store);
          db.exec('COMMIT');
          return value;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      });
      queue = operation.catch(() => {});
      return operation;
    },
    clean() {
      query('DELETE FROM workspaces WHERE expires < ?').run(Date.now());
      query('DELETE FROM links WHERE expires < ?').run(Date.now());
    },
    start() {
      const workspace = id();
      const state = newState();
      query('INSERT INTO workspaces VALUES (?,?,?)').run(workspace, Date.now() + day, JSON.stringify(state));
      return newSession(workspace, 'planner', true, false);
    },
    session(token) {
      if (!token || token.length > 128) return null;
      return query(`SELECT s.* FROM sessions s JOIN workspaces w ON s.workspace=w.id
        WHERE s.hash=? AND w.expires>?`).get(digest(token), Date.now()) ?? null;
    },
    get(workspace) {
      const row = query('SELECT state FROM workspaces WHERE id=? AND expires>?').get(workspace, Date.now());
      demand(row, 410, 'This demo workspace has expired. Start a new session.');
      return JSON.parse(row.state);
    },
    save(workspace, state) {
      state.audit = state.audit.slice(-300);
      query('UPDATE workspaces SET state=? WHERE id=?').run(JSON.stringify(state), workspace);
    },
    issue(workspace, kind, recordId, expires) {
      const token = secret();
      query('INSERT INTO links VALUES (?,?,?,?,?)').run(digest(token), kind, workspace, recordId, expires);
      return token;
    },
    resolve(kind, token, consume = false) {
      demand(typeof token === 'string' && token.length === 43, 404, 'This link is invalid or has expired.');
      const hash = digest(token);
      const link = query(`SELECT l.* FROM links l JOIN workspaces w ON l.workspace=w.id
        WHERE l.hash=? AND l.kind=? AND l.expires>? AND w.expires>?`).get(hash, kind, Date.now(), Date.now());
      demand(link, 410, 'This link has expired or was already used.');
      if (consume) query('DELETE FROM links WHERE hash=?').run(hash);
      return link;
    },
    pair(session, workspace) {
      if (session?.workspace === workspace) {
        query("UPDATE sessions SET paired=1,role='patient' WHERE hash=?").run(session.hash);
        return null;
      }
      return newSession(workspace, 'patient', false, true);
    },
    join(session, workspace, role) {
      demand(!session || session.workspace !== workspace || !session.facilitator, 409, 'The workspace owner already has all staff roles.');
      return newSession(workspace, role, false, false);
    },
    setRole(session, next) {
      demand(roles.includes(next), 400, 'Choose a valid demo role.');
      demand(session.facilitator || next === session.role, 403, 'Your account is not assigned to that role.');
      query('UPDATE sessions SET role=? WHERE hash=?').run(next, session.hash);
    },
    close() { db.close(); },
  };
  return store;
}
