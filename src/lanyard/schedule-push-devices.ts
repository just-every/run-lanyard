import type {Bindings} from '../auth.server'
// @ts-expect-error Base's installation-key custody module is JavaScript.
import {openDependencyKey,sealDependencyKey} from '../modules/dependencies/sealing.mjs'
import {type Actor,keys,need,self} from './domain/model'

const keyPurpose='lanyard.schedule-push/v1'
const storedKey='SELECT public_key,sealed_key FROM l_schedule_push_key WHERE singleton=1'
type PushKey={public_key:string;sealed_key:string}
export const activePushIdentity=`FROM l_staff p JOIN oa_operators o ON o.email=p.email COLLATE NOCASE
 WHERE o.status='active' AND p.active=1 AND p.erased_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM l_erasure_journal e WHERE e.staff_id=p.id)`
const pushIdentity=`${activePushIdentity} AND p.id=? AND o.id=? AND o.version=?`

async function publicKey(env:Bindings){
 let row=await env.DB.prepare(storedKey).first<PushKey>()
 if(!row){
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
  const raw=new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey))
  const publicKey=btoa(String.fromCharCode(...raw)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
  const jwk={...await crypto.subtle.exportKey('jwk',pair.privateKey),kid:keyPurpose}
  const sealed=await sealDependencyKey(env,keyPurpose,jwk)
  await env.DB.prepare('INSERT INTO l_schedule_push_key(singleton,public_key,sealed_key) VALUES(1,?,?) ON CONFLICT DO NOTHING').bind(publicKey,sealed).run()
  row=await env.DB.prepare(storedKey).first<PushKey>()
 }
 return row!.public_key
}

export async function schedulePushKey(env:Bindings){
 const row=await env.DB.prepare(storedKey).first<PushKey>()
 if(!row)return null
 const {key,reseal}=await openDependencyKey(env,keyPurpose,row.sealed_key)
 if(reseal)await env.DB.prepare('UPDATE l_schedule_push_key SET sealed_key=? WHERE singleton=1 AND sealed_key=?')
  .bind(await sealDependencyKey(env,keyPurpose,key),row.sealed_key).run()
 const subject=env.AUTH_ORIGIN.startsWith('https://')?env.AUTH_ORIGIN:'mailto:'+env.OWNER_EMAIL
 return {subject,publicKey:row.public_key,privateKey:key.d as string}
}

// Accept browser push services only. Never follow redirects from an endpoint.
const pushPaths:ReadonlyMap<string,string>=new Map([
 ['https://fcm.googleapis.com','/fcm/send/'],
 ['https://updates.push.services.mozilla.com','/wpush/'],
 ['https://web.push.apple.com','/'],
])
function endpointOf(value:unknown){
 need(typeof value==='string'&&value.length<=2048,'Invalid browser push endpoint')
 let url:URL
 try{url=new URL(value)}catch{need(false,'Invalid browser push endpoint')}
 const path=pushPaths.get(url.origin)
 need(path&&url.pathname.startsWith(path)&&url.pathname.length>path.length&&!url.username&&!url.password&&!url.hash,'Unsupported browser push endpoint')
 return url.href
}

async function subscriptionKeys(input:Record<string,unknown>){
 const {p256dh,auth}=input
 need(typeof p256dh==='string'&&/^B[A-Za-z0-9_-]{86}$/.test(p256dh)&&typeof auth==='string'&&/^[A-Za-z0-9_-]{22}$/.test(auth),'Invalid browser push keys')
 try{
  const point=Uint8Array.from(atob(p256dh.replaceAll('-','+').replaceAll('_','/')),char=>char.charCodeAt(0))
  await crypto.subtle.importKey('raw',point,{name:'ECDH',namedCurve:'P-256'},false,[])
 }catch{need(false,'Invalid browser push keys')}
 return {p256dh,auth}
}

export async function schedulePushCommand(env:Bindings,a:Actor,name:string,input:Record<string,unknown>){
 const {DB}=env,staffId=self(a), identity=[staffId,a.id,a.ownerVersion??0] as const
 need(await DB.prepare(`SELECT p.id ${pushIdentity}`).bind(...identity).first(),'An active employee manages their own notifications',403)
 if(name==='schedule.push.prepare'){
  keys(input,[])
  return {publicKey:await publicKey(env)}
 }
 need(['schedule.push.status','schedule.push.subscribe','schedule.push.unsubscribe'].includes(name),'Unknown schedule push command',404)
 keys(input,name==='schedule.push.subscribe'?['endpoint','p256dh','auth','consent']:['endpoint'])
 const endpoint=endpointOf(input.endpoint)
 const own='endpoint=? AND staff_id=? AND operator_id=? AND operator_version=?'
 if(name==='schedule.push.unsubscribe'){
  await DB.prepare(`DELETE FROM l_schedule_push_devices WHERE ${own}`).bind(endpoint,...identity).run()
  return {active:false}
 }
 if(name==='schedule.push.subscribe'){
  need(input.consent==='yes','Confirm browser schedule notifications')
  const {p256dh,auth}=await subscriptionKeys(input)
  // Direct callers also need an installation signing key before consent can queue work.
  await publicKey(env)
  const saved=await DB.prepare(`INSERT INTO l_schedule_push_devices(id,endpoint,p256dh,auth,staff_id,operator_id,operator_version,opted_in_version)
   SELECT ?,?,?,?,?,?,?,version FROM l_meta WHERE id=1 AND EXISTS(SELECT 1 ${pushIdentity})
   ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth=excluded.auth,operator_version=excluded.operator_version,opted_in_version=excluded.opted_in_version
   WHERE staff_id=excluded.staff_id AND operator_id=excluded.operator_id AND operator_version<>excluded.operator_version`)
   .bind(crypto.randomUUID(),endpoint,p256dh,auth,...identity,...identity).run()
  if(!saved.meta.changes){
   const same=await DB.prepare(`SELECT 1 FROM l_schedule_push_devices WHERE ${own} AND p256dh=? AND auth=? AND EXISTS(SELECT 1 ${pushIdentity})`)
    .bind(endpoint,...identity,p256dh,auth,...identity).first()
   need(same,'Browser subscription changed; turn notifications off and enable them again',409)
  }
  return {active:true}
 }
 return {active:Boolean(await DB.prepare(`SELECT 1 FROM l_schedule_push_devices WHERE ${own}`).bind(endpoint,...identity).first())}
}
