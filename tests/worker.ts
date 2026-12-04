import { withFirstRun } from '@runeditrun/rer/modules/first-run'
import { firstContent } from '../src/first-run'
import { applyFirstRun } from '../src/lanyard/first-run'
import {lanyardScheduled} from '../src/lanyard/scheduled'
// The production HTTP/auth handlers, exercised on real workerd + D1.
import { authResponse, type Bindings } from '../src/auth.server'
import { installedHomeResponse } from '../src/installed-home'
import { lanyardResponse } from '../src/lanyard/http'
import { agentResponse } from '../src/lanyard/agent-door/index.ts'
import { operatorResponse } from '../src/lanyard/operator'
const worker = { scheduled: lanyardScheduled, async fetch(request: Request, env: Bindings) {
  // Test clock edge only: exercise the production credential expiry without database edits.
  const realDate=Date, now=Date.now, testTime=request.headers.get('x-test-now')
  if(testTime!==null){
    globalThis.Date=new Proxy(realDate,{construct(target,args,newTarget){return Reflect.construct(target,args.length?args:[Number(testTime)],newTarget)}})
    Date.now=()=>Number(testTime)
  }
  try { return await operatorResponse(request, env) ?? await agentResponse(request, env) ?? await authResponse(request, env) ?? await lanyardResponse(request, env) ?? await installedHomeResponse(request, env) ?? new Response('Not found', { status: 404 }) } finally { if(testTime!==null){globalThis.Date=realDate;Date.now=now} }
} }

export default withFirstRun(worker, { content: firstContent, apply: applyFirstRun })
