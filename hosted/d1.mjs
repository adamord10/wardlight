import { demand, digest, Fault, newState, roles, secret } from '../src/server/core.mjs';

const chunkSize = 24_000;
function stateParts(value) {
  value.audit = value.audit.slice(-300);
  const json = JSON.stringify(value);
  demand(json.length <= 4 * 1024 * 1024, 413, 'This demo has reached its storage limit.');
  const parts = [];
  for (let start = 0; start < json.length;) {
    let end = Math.min(start + chunkSize, json.length);
    const last = json.charCodeAt(end - 1);
    if (end < json.length && last >= 0xd800 && last <= 0xdbff) end--;
    parts.push(json.slice(start, end));
    start = end;
  }
  return parts;
}

const accountQuery = `SELECT a.*, m.assigned FROM wl_accounts a
  JOIN wl_members m ON m.principal=a.principal AND m.workspace=a.workspace WHERE a.principal=?`;

/** D1 batch rolls back every statement if any version check fails. */
export function d1Transaction(db, signedIdentity) {
  demand(typeof signedIdentity === 'string' && signedIdentity.length > 0 && signedIdentity.length <= 512,
    401, 'Sign in with ChatGPT to open this demo.');
  const principal = digest('sites-identity-v1:' + signedIdentity);
  const stmt = (sql, ...args) => db.prepare(sql).bind(...args);
  const guards = [];
  const writes = [];
  const links = [];
  const seenWorkspaces = new Map();
  let account;
  let oldAccount;
  let accountChanged = false;
  const guard = (condition, ...args) => guards.push(stmt(
    'INSERT OR REPLACE INTO wl_transaction_guard(id,ok) VALUES(1,CASE WHEN ' + condition + ' THEN 1 ELSE 0 END)', ...args));

  async function readAccount() {
    if (account === undefined) {
      account = await stmt(accountQuery, principal).first() ?? null;
      oldAccount = account;
    }
    return account;
  }
  function switchAccount(workspace, assigned, role, paired) {
    account = { principal, workspace, assigned, role, paired: Number(paired) };
    accountChanged = true;
  }
  async function joinWorkspace(workspace, assigned, paired) {
    await readAccount();
    const previous = await stmt('SELECT assigned FROM wl_members WHERE principal=? AND workspace=?', principal, workspace).first();
    demand(!previous || previous.assigned === assigned, 403, 'This account already has a different role in this workspace.');
    if (!previous) {
      guard('NOT EXISTS(SELECT 1 FROM wl_members WHERE principal=? AND workspace=?)', principal, workspace);
      writes.push(stmt('INSERT INTO wl_members(principal,workspace,assigned) VALUES(?,?,?)', principal, workspace, assigned));
    }
    switchAccount(workspace, assigned, assigned, paired);
    return principal;
  }
  const tx = {
    async session() {
      const a = await readAccount();
      if (!a) return null;
      const owner = a.assigned === 'owner';
      return { workspace: a.workspace, actorKey: principal, role: a.role, assigned: a.assigned, paired: Boolean(a.paired),
        facilitator: owner, owner, roles: owner ? roles : [a.assigned] };
    },
    async start() {
      if (await readAccount()) return principal;
      const workspace = digest('sites-personal-workspace-v1:' + principal);
      writes.push(stmt('INSERT INTO wl_workspaces(id) VALUES(?)', workspace));
      writes.push(stmt('INSERT INTO wl_state_parts(workspace,part,value) VALUES(?,0,?)', workspace, JSON.stringify(newState())));
      writes.push(stmt('INSERT INTO wl_members(principal,workspace,assigned) VALUES(?,?,?)', principal, workspace, 'owner'));
      switchAccount(workspace,'owner','planner',false);
      return principal;
    },
    async pair(session, workspace) {
      if (session?.workspace === workspace) {
        demand(session.owner || session.assigned === 'patient', 403, 'Use the paired patient account.');
        switchAccount(workspace,session.assigned,'patient',true);
        return principal;
      }
      return joinWorkspace(workspace, 'patient', true);
    },
    async join(_session, workspace, role) {
      demand(['planner','outreach','clinician'].includes(role), 403, 'Unsupported team role.');
      return joinWorkspace(workspace,role,false);
    },
    async setRole(session, role) {
      demand(session.roles.includes(role), 403, 'Your account is not assigned to that role.');
      switchAccount(session.workspace, session.assigned, role, session.paired);
    },
    async handoffScope(scope) {
      const row = await stmt('SELECT version,expires,metadata FROM wl_chatgpt_handoffs WHERE scope=?',scope).first();
      const current = row && row.expires > Date.now() ? {...JSON.parse(row.metadata),expires:row.expires} : null;
      return {
        current,
        save(value) {
          if (current) {
            guard("EXISTS(SELECT 1 FROM wl_chatgpt_handoffs WHERE scope=? AND version=? AND expires>unixepoch('subsec')*1000)",scope,row.version);
          } else {
            guard("NOT EXISTS(SELECT 1 FROM wl_chatgpt_handoffs WHERE scope=? AND expires>unixepoch('subsec')*1000)",scope);
          }
          if (value) {
            const {expires,...metadata} = value;
            writes.push(stmt(`INSERT INTO wl_chatgpt_handoffs(scope,version,expires,metadata) VALUES(?,?,?,?)
              ON CONFLICT(scope) DO UPDATE SET version=excluded.version,expires=excluded.expires,metadata=excluded.metadata`,
              scope,secret(),expires,JSON.stringify(metadata)));
          } else writes.push(stmt('DELETE FROM wl_chatgpt_handoffs WHERE scope=?',scope));
        },
      };
    },
    async get(workspace) {
      const [meta, parts] = await db.batch([
        stmt('SELECT revision FROM wl_workspaces WHERE id=?', workspace),
        stmt('SELECT value FROM wl_state_parts WHERE workspace=? ORDER BY part', workspace),
      ]);
      demand(meta.results.length === 1 && parts.results.length > 0, 410, 'This workspace is unavailable.');
      const revision = meta.results[0].revision;
      seenWorkspaces.set(workspace, revision);
      return JSON.parse(parts.results.map(row => row.value).join(''));
    },
    async save(workspace, state) {
      demand(seenWorkspaces.has(workspace), 409, 'Refresh this workspace before saving.');
      guard('EXISTS(SELECT 1 FROM wl_workspaces WHERE id=? AND revision=?)', workspace, seenWorkspaces.get(workspace));
      writes.push(stmt('UPDATE wl_workspaces SET revision=revision+1 WHERE id=?', workspace));
      writes.push(stmt('DELETE FROM wl_state_parts WHERE workspace=?', workspace));
      for (const [part, text] of stateParts(state).entries()) {
        writes.push(stmt('INSERT INTO wl_state_parts(workspace,part,value) VALUES(?,?,?)', workspace, part, text));
      }
    },
    issue(workspace, kind, recordId, expires) {
      const token = secret();
      links.push([digest(token),workspace,kind,recordId,expires]);
      return token;
    },
    async resolve(kind, token, consume = false) {
      demand(typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token), 404, 'This link is invalid.');
      const hash = digest(token);
      const row = await stmt('SELECT * FROM wl_links WHERE hash=? AND kind=? AND expires>?', hash, kind, Date.now()).first();
      demand(row, 410, 'This link has expired or was already used.');
      // Both consuming and resumable links must still be valid at the write boundary.
      guard("EXISTS(SELECT 1 FROM wl_links WHERE hash=? AND kind=? AND expires>unixepoch('subsec')*1000)", hash, kind);
      if (consume) writes.push(stmt('DELETE FROM wl_links WHERE hash=?', hash));
      return row;
    },
    async commit() {
      if (!writes.length && !links.length && !accountChanged) return;
      if (oldAccount) guard('EXISTS(SELECT 1 FROM wl_accounts WHERE principal=? AND revision=?)', principal, oldAccount.revision);
      else guard('NOT EXISTS(SELECT 1 FROM wl_accounts WHERE principal=?)', principal);
      if (accountChanged) {
        writes.push(stmt(`INSERT INTO wl_accounts(principal,workspace,role,paired,revision) VALUES(?,?,?,?,0)
          ON CONFLICT(principal) DO UPDATE SET workspace=excluded.workspace,role=excluded.role,
          paired=excluded.paired,revision=wl_accounts.revision+1`, principal,account.workspace,account.role,account.paired));
      }
      for (let start = 0; start < links.length; start += 128) {
        writes.push(stmt(`INSERT INTO wl_links(hash,workspace,kind,record_id,expires)
          SELECT value->>0,value->>1,value->>2,value->>3,value->>4 FROM json_each(?)`, JSON.stringify(links.slice(start,start+128))));
      }
      // Bound maintenance work per request. Expired links fail reads even before deletion.
      writes.push(stmt('DELETE FROM wl_links WHERE hash IN (SELECT hash FROM wl_links WHERE expires<? LIMIT 150)', Date.now()));
      writes.push(stmt('DELETE FROM wl_chatgpt_handoffs WHERE scope IN (SELECT scope FROM wl_chatgpt_handoffs WHERE expires<=? LIMIT 150)', Date.now()));
      try { await db.batch([...guards,...writes]); }
      catch (error) {
        if (String(error.message).includes('wl_cas_guard') || String(error.cause?.message).includes('wl_cas_guard')) {
          throw new Fault(409, 'Another action changed this workspace. Refresh and try again.');
        }
        throw error;
      }
    },
  };
  return tx;
}
