import pg from 'pg';
import { demand, digest, id, newState, roles, secret } from './core.mjs';

// Each HTTP operation owns one SQL transaction. The workspace row lock serializes
// concurrent reviews/draws/withdrawals even when different web servers handle them.
export function openPostgres(connectionString) {
  const pool = new pg.Pool({connectionString, max: 5, idleTimeoutMillis: 20_000, connectionTimeoutMillis: 8000});
  pool.on('error', () => console.error('Wardlight database connection interrupted.'));
  return {
    async atomic(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query("set local search_path = pg_catalog, wardlight_demo");
        const tx = transaction(client);
        const value = await fn(tx);
        await tx.flush();
        await client.query('commit');
        return value;
      } catch (error) { await client.query('rollback').catch(() => {}); throw error; }
      finally { client.release(); }
    },
    close() { return pool.end(); },
  };
}

function transaction(client) {
  const pendingLinks = [];
  const query = (sql, args = []) => client.query(sql, args);
  async function newSession(workspace, role, facilitator, paired) {
    const token = secret();
    await query('insert into sessions(hash,workspace,role,facilitator,paired) values ($1,$2,$3,$4,$5)',
      [digest(token), workspace, role, facilitator, paired]);
    return token;
  }
  return {
    async clean() {
      await query('delete from workspaces where expires <= now()');
      await query('delete from links where expires <= now()');
    },
    async start() {
      const workspace = id();
      await query("insert into workspaces values ($1,now() + interval '1 day',$2)", [workspace, newState()]);
      return newSession(workspace, 'planner', true, false);
    },
    async session(token) {
      if (!token || token.length > 128) return null;
      const {rows} = await query('select s.* from sessions s join workspaces w on w.id=s.workspace where s.hash=$1 and w.expires > now() for update of s', [digest(token)]);
      return rows[0] ?? null;
    },
    async get(workspace) {
      const {rows} = await query('select state from workspaces where id=$1 and expires > now() for update', [workspace]);
      demand(rows.length, 410, 'This demo workspace has expired. Start a new session.');
      return rows[0].state;
    },
    async save(workspace, state) {
      state.audit = state.audit.slice(-300);
      await query('update workspaces set state=$2 where id=$1', [workspace, state]);
    },
    issue(workspace, kind, recordId, expires) {
      const token = secret();
      pendingLinks.push([digest(token), kind, workspace, recordId, new Date(expires).toISOString()]);
      return token;
    },
    async flush() {
      if (!pendingLinks.length) return;
      const arrays = pendingLinks[0].map((_, i) => pendingLinks.map(row => row[i]));
      await query('insert into links(hash,kind,workspace,record_id,expires) select * from unnest($1::text[],$2::text[],$3::uuid[],$4::text[],$5::timestamptz[])', arrays);
    },
    async resolve(kind, token, consume = false) {
      demand(typeof token === 'string' && token.length === 43, 404, 'This link is invalid or has expired.');
      const {rows} = await query('select l.* from links l join workspaces w on w.id=l.workspace where l.hash=$1 and l.kind=$2 and l.expires > now() and w.expires > now() for update of l',
        [digest(token), kind]);
      demand(rows.length, 410, 'This link has expired or was already used.');
      if (consume) await query('delete from links where hash=$1', [digest(token)]);
      return rows[0];
    },
    async pair(session, workspace) {
      if (session?.workspace === workspace) {
        await query("update sessions set paired=true, role='patient' where hash=$1", [session.hash]);
        return null;
      }
      return newSession(workspace, 'patient', false, true);
    },
    async join(session, workspace, role) {
      demand(!session || session.workspace !== workspace || !session.facilitator, 409, 'The workspace owner already has all staff roles.');
      return newSession(workspace, role, false, false);
    },
    async setRole(session, next) {
      demand(roles.includes(next), 400, 'Choose a valid demo role.');
      demand(session.facilitator || next === session.role, 403, 'Your account is not assigned to that role.');
      await query('update sessions set role=$2 where hash=$1', [session.hash, next]);
    },
  };
}
