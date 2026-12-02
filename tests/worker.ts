import { withFirstRun } from '@runeditrun/rer/modules/first-run'
import { firstContent } from '../src/first-run'
import { applyFirstRun } from '../src/lanyard/first-run'
import {lanyardScheduled} from '../src/lanyard/scheduled'
// The production HTTP/auth handlers, exercised on real workerd + D1.
import { authConfig, authResponse, runtimeBindings, type Bindings } from '../src/auth.server'
import { installedHomeResponse } from '../src/installed-home'
import { lanyardResponse } from '../src/lanyard/http'
import { agentResponse } from '../src/lanyard/agent-door/index.ts'
import { withDevIdentity } from '../src/modules/operator-auth/dev/index.mjs'
const worker = { scheduled: lanyardScheduled, async fetch(request: Request, env: Bindings) {
  // Test clock edge only: exercise the production credential expiry without database edits.
  const realDate=Date, now=Date.now, testTime=request.headers.get('x-test-now')
  if(testTime!==null){
    globalThis.Date=new Proxy(realDate,{construct(target,args,newTarget){return Reflect.construct(target,args.length?args:[Number(testTime)],newTarget)}})
    Date.now=()=>Number(testTime)
  }
  try { return await agentResponse(request, env) ?? await authResponse(request, env) ?? await lanyardResponse(request, env) ?? await installedHomeResponse(request, env) ?? new Response('Not found', { status: 404 }) } finally { if(testTime!==null){globalThis.Date=realDate;Date.now=now} }
} }

const firstRunWorker = withFirstRun(worker, { content: firstContent, apply: applyFirstRun })
// The local test-only key gate admits existing operators without sending any mail.
export default withDevIdentity<Bindings, typeof firstRunWorker>(firstRunWorker, {bindings:runtimeBindings,config:authConfig})
