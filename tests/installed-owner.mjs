import assert from 'node:assert/strict'
import {randomBytes, randomUUID} from 'node:crypto'
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {resolve} from 'node:path'
import {Miniflare, convertV4MiniflareOptions} from 'miniflare'
import {unstable_splitSqlQuery} from 'wrangler'
import {signJws} from '../src/modules/agent-door/conformance/crypto.mjs'

// Exercise the built Worker. The unit harness omits the production owner-status wrapper.
export async function installedOwner() {
 const root = resolve('dist/server')
 const config = JSON.parse(await readFile(resolve(root, 'wrangler.json'), 'utf8'))
 const modules = [config.main, ...(await readdir(root, {recursive:true})).filter(p => p !== config.main && /\.m?js$/.test(p))]
   .map(p => ({type:'ESModule', path:resolve(root, p)}))
 // Match the host and protocol of the Worker listener, as in the secure browser harness.
 const socket = createServer()
 await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
 const {port} = socket.address()
 await new Promise(resolve => socket.close(resolve))
 const origin = `https://127.0.0.1:${port}`, email = 'owner@venue.example.test'
 const issuer = 'https://issuer.example.test', installationId = randomUUID()
 const pair = await crypto.subtle.generateKey({name:'ECDSA', namedCurve:'P-256'}, true, ['sign','verify'])
 const bindings = {
  AUTH_ORIGIN:origin, OWNER_EMAIL:email, MAIL_PROVIDER:'none',
  SESSION_SECRET:randomBytes(32).toString('hex'), SETUP_TOKEN:randomBytes(32).toString('hex'),
  RER_OWNER_CLAIM_ISSUER:issuer, RER_OWNER_CLAIM_INSTALLATION_ID:installationId, RER_OWNER_CLAIM_APP_ORIGIN:origin,
  RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify({local:await crypto.subtle.exportKey('jwk', pair.publicKey)}),
 }
 const dir = await mkdtemp(resolve(tmpdir(),'lanyard-owner-'))
 const options = () => ({...convertV4MiniflareOptions({
  cf:false, outboundService:() => { throw Error('Unexpected outbound request') }, host:'127.0.0.1', port, https:true, modulesRoot:root, modules, bindings:{...bindings},
  d1Databases:{DB:'venue'}, r2Buckets:['FILES'], compatibilityDate:config.compatibility_date, compatibilityFlags:config.compatibility_flags,
 }), resourcePersistencePath:dir})
 const mf = new Miniflare(options())
 const requestHeaders = {origin, host:new URL(origin).host, 'cf-connecting-ip':'192.0.2.1'}
 const post = (path, body, headers={}) => mf.dispatchFetch(origin + path, {
  method:'POST', redirect:'manual', headers:{...requestHeaders, 'content-type':'application/json', ...headers}, body:JSON.stringify(body),
 })
 try {
  const db = await mf.getD1Database('DB')
  for (const file of (await readdir('migrations/core')).filter(f => f.endsWith('.sql')).sort()) {
   await db.batch(unstable_splitSqlQuery(await readFile('migrations/core/' + file,'utf8')).map(sql => db.prepare(sql)))
  }
  const iat = Math.floor(Date.now()/1000)
  const claims = {v:1, iss:issuer, aud:origin, installationId, email, iat, exp:iat+180}
  const sign = (type, data) => signJws(pair.privateKey, 'local', type+'+jwt', {...claims, jti:randomUUID(), ...data})
  const claim = async () => post('/auth/owner-claim', {token:await sign('rer-owner-claim',{}), displayName:'Venue Owner', returnTo:'/app'})
  const first = await claim()
  if (first.status !== 303) {
   const {error} = await first.json()
   assert.fail('Signed claim returned '+first.status+' '+(/^[a-z_]+$/.test(error) ? error : 'unexpected response'))
  }
  const cookie = first.headers.get('set-cookie').split(';')[0]
  const setup = await mf.dispatchFetch(origin+'/setup', {method:'POST', redirect:'manual', headers:{...requestHeaders,cookie,'content-type':'application/x-www-form-urlencoded'}, body:'confirm=yes'})
  assert.equal(setup.status, 303)
  const owner = await db.prepare("SELECT id,role,status FROM oa_operators WHERE role='owner' AND email=?").bind(email).first()
  delete bindings.SETUP_TOKEN
  await mf.setOptions(options())
  assert.equal((await claim()).status, 409)
  const path = '/api/rer/owner-claim-status', jti = randomUUID()
  const read = async overrides => post(path, {}, {authorization:'Bearer '+await sign('rer-import-grant',{action:'owner-claim-status', jti, ...overrides})})
  assert.equal((await post(path,{})).status, 401)
  for (const bad of [{installationId:randomUUID()}, {email:'other@example.test'}, {exp:iat-1}]) {
   const refused = await read(bad)
   assert.equal(refused.status, 403)
   assert.deepEqual(Object.keys(await refused.json()), ['error'])
  }
  const response = await read({})
  assert.equal(response.status, 200)
  assert.equal(response.headers.has('set-cookie'), false)
  const status = await response.json()
  assert.deepEqual(status.owner, owner)
  assert.equal(status.owner.status, 'active')
  assert.equal(status.challenge, jti)
  assert.equal(status.installationId, installationId)
  assert.equal(status.appOrigin, origin)
  assert.equal(status.email, email)
  console.log('Signed owner verified after setup retirement. Reclaim, unsigned, foreign, wrong owner and expired requests refused.')
 } finally {
  await mf.dispose()
  await rm(dir,{recursive:true,force:true})
 }
}
