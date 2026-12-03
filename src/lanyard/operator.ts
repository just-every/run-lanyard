import {baseFirstRun} from '../base/setup-state'
import {operatorAuth,runtimeBindings,type Bindings} from '../auth.server'
import {isRerOperatorEmail} from '../mail.server.mjs'
import {actor,snapshot} from './domain'
import {admitOperatorStaff} from './domain/staff-record'
import {renderApp} from './ui'
import {renderSetupPending} from './ui/setup-pending'

const pages=new Set(['/app','/app/schedule','/app/people','/app/time','/app/payroll','/app/settings'])
const refused=(error:string)=>Response.json({code:'native_authority_required',error},{status:403,headers:{'cache-control':'no-store'}})

/** Handle the reserved session before the product, agent and account settings doors. */
export async function operatorResponse(request:Request,original:Bindings):Promise<Response|null> {
 const {pathname:path,origin,host,search}=new URL(request.url),env=runtimeBindings(original)
 // Base verifies new links independently and owns the current session's sign-out.
 if(request.method==='POST'&&(path==='/auth/confirm'||path==='/auth/signout'))return null
 const product=path==='/app'||path.startsWith('/app/')||path.startsWith('/api/lanyard/')
 if(!request.headers.has('cookie')||origin!==env.AUTH_ORIGIN||(request.headers.get('host')??host).toLowerCase()!==host.toLowerCase())return null
 if(request.method==='GET'&&!product)return null
 const session=await operatorAuth(env).getSession(request)
 if(!session||!isRerOperatorEmail(session.operator.email))return null
 if(request.method!=='GET'||!pages.has(path))return refused('The rer operator has read-only workspace access')
 if(session.kind!=='native'||session.operator.role!=='member')return refused('Use the rer operator member sign-in')
 if(!await baseFirstRun(env.DB))return renderSetupPending()

 const email=session.operator.email.trim().toLowerCase()
 await admitOperatorStaff(env.DB,session,email)
 try {
  const who=await actor(env.DB,{userId:session.operator.id,email,isOwner:false})
  if(who.role!=='staff')return refused('The rer operator requires an active staff record')
  const view=await snapshot(env.DB,{...who,name:session.operator.displayName},env.SESSION_SECRET,new URLSearchParams(search).get('week')??undefined)
  if((view as {actor:{role:string}}).actor.role!=='staff')return refused('The rer operator requires an active staff record')
  return renderApp({...view,readOnly:true},path+search)
 }catch(error){
  if((error as {status?:number}).status===403)return refused((error as Error).message)
  throw error
 }
}
