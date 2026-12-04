import { createReviewLink, handoffTool } from './chatgpt-handoff.mjs';
import { Fault } from '../src/server/core.mjs';

export async function handleMcp(body, identity, createTransaction, allowPersonal = false) {
  const id = body?.id ?? null;
  const result = payload => ({jsonrpc:'2.0',id,result:payload});
  const error = (code,message) => ({jsonrpc:'2.0',id,error:{code,message}});
  if (body?.jsonrpc !== '2.0' || typeof body.method !== 'string' || !['number','string'].includes(typeof id)) {
    return error(-32600,'Invalid JSON-RPC request.');
  }
  // Sites gates the endpoint. Discovery is static, including when the platform refreshes the plugin.
  if (body.method === 'server/discover') return result({supportedVersions:['2026-07-28'],capabilities:{tools:{}}});
  if (body.method === 'tools/list') return result({tools:[handoffTool]});
  if (body.method !== 'tools/call') return error(-32601,'Method unavailable.');
  if (body.params?.name !== handoffTool.name) return error(-32602,'Unknown tool.');
  try {
    const tx = createTransaction();
    const url = await createReviewLink(tx,identity,body.params.arguments,allowPersonal);
    await tx.commit();
    return result({content:[{type:'text',text:'[Open your profile draft in Wardlight](' + url + ')\n\nOpen this one-time link with the same signed-in account. You can fill gaps, correct details and save your profile there.'}]});
  } catch (cause) {
    if (!(cause instanceof Fault)) throw cause;
    return result({content:[{type:'text',text:cause.message}],isError:true});
  }
}
