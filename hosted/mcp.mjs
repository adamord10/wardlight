import { createReviewLink, DemoSetupRequired, handoffTool } from './chatgpt-handoff.mjs';
import { Fault } from '../src/server/core.mjs';

export async function handleMcp(body, identity, createTransaction, allowPersonal = false, siteOrigin) {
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
  const demoEntry = () => {
    const link=new URL('/?demo=adam#intake',siteOrigin);
    return result({content:[{type:'text',text:'[Open the scripted Adam demo in Wardlight]('+link.href+')\n\nThis opens a fictional case. No patient data has been saved. Review the demo in your own workspace and save it there if you choose.'}]});
  };
  if (!identity && siteOrigin && body.params.arguments?.mode==='demo') return demoEntry();
  try {
    const tx = createTransaction();
    const url = await createReviewLink(tx,identity,body.params.arguments,allowPersonal);
    await tx.commit();
    const message = body.params.arguments?.mode === 'personal'
      ? '[Open your private profile draft in Wardlight](' + url + ')\n\nOpen this one-time link with the same signed-in account to review and save your details.'
      : '[Review Adam’s fictional case in Wardlight](' + url + ')\n\nThe demo supplies Adam’s school, work, household, sleep, purchases and reported Achilles injury history. Open the link once with the same signed-in account to review and save the case.';
    return result({content:[{type:'text',text:message}]});
  } catch (cause) {
    if (cause instanceof DemoSetupRequired && siteOrigin) return demoEntry();
    if (!(cause instanceof Fault)) throw cause;
    return result({content:[{type:'text',text:cause.message}],isError:true});
  }
}
