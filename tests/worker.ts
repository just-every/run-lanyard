import {lanyardScheduled} from '../src/lanyard/scheduled'
// The production HTTP/auth handlers, exercised on real workerd + D1.
import { authResponse, type Bindings } from '../src/auth.server'
import { installedHomeResponse } from '../src/installed-home'
import { lanyardResponse } from '../src/lanyard/http'
import { agentResponse } from '../src/lanyard/agent-door/index.ts'
import { staticAssetResponse } from '../src/base/static-assets'
export default { scheduled: (controller:ScheduledController,env:Bindings)=>{
  const lag=Number(controller.cron.match(/^test-lag:(\d+)$/)?.[1]??0)
  const deliveredAt=controller.cron.startsWith('delivered:')?Date.parse(controller.cron.slice(10)):controller.scheduledTime+lag
  return lanyardScheduled(controller,env,deliveredAt)
}, async fetch(request: Request, env: Bindings, execution:ExecutionContext) {
  // Test clock edge only: exercise the production credential expiry without database edits.
  const realDate=Date, now=Date.now, testTime=request.headers.get('x-test-now')
  if(testTime!==null){
    globalThis.Date=new Proxy(realDate,{construct(target,args,newTarget){return Reflect.construct(target,args.length?args:[Number(testTime)],newTarget)}})
    Date.now=()=>Number(testTime)
  }
  const pushExecution=request.headers.has('x-test-immediate-push')?execution:undefined
  try { return await staticAssetResponse(request, env) ?? await agentResponse(request, env) ?? await authResponse(request, env) ?? await lanyardResponse(request, env,pushExecution) ?? await installedHomeResponse(request, env) ?? new Response('Not found', { status: 404 }) } finally { if(testTime!==null){globalThis.Date=realDate;Date.now=now} }
} }
