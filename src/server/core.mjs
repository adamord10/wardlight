import { createHash, randomBytes, randomUUID } from 'node:crypto';

export const roles = ['planner', 'patient', 'clinician', 'outreach', 'admin'];
export const id = () => randomUUID();
export const secret = () => randomBytes(32).toString('base64url');
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const newState = () => ({record: null, followup: null, contact: null, previews: [], panels: [],
  waves: [], withdrawn: [], audit: [], processed: {}});

export class Fault extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function demand(condition, status, message) {
  if (!condition) throw new Fault(status, message);
}
