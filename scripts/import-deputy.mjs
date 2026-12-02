#!/usr/bin/env node
import {readFileSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {parseArgs} from 'node:util'

try {
  const {values} = parseArgs({options:{
    base:{type:'string'}, file:{type:'string'}, 'cookie-file':{type:'string'}, apply:{type:'string'},
  }})
  const base = new URL(values.base)
  if (base.username || base.password || base.pathname !== '/' || base.search || base.hash ||
      !(base.protocol === 'https:' || base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname))) {
    throw Error('Supply the HTTPS Lanyard origin or a loopback development origin')
  }
  if (!values.file || !values['cookie-file'] || (values.apply && !/^[a-f0-9]{64}$/.test(values.apply))) {
    throw Error('Usage: node scripts/import-deputy.mjs --base ORIGIN --file FILE --cookie-file OWNER_SESSION_FILE [--apply REVIEWED_FINGERPRINT]')
  }
  const [file,cookie] = await Promise.all([readFile(values.file),values['cookie-file'] === '-' ? readFileSync(0,'utf8') : readFile(values['cookie-file'],'utf8')])
  if (file.length > 1_000_000) throw Error('Deputy import is larger than 1 MB')
  const response = await fetch(new URL('/api/lanyard/import/deputy',base),{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(60_000),body:file,
    headers:{origin:base.origin,cookie:cookie.trim(),'content-type':'application/json',...(values.apply?{'x-lanyard-import-fingerprint':values.apply}:{})},
  })
  const result = await response.json()
  if (!response.ok) throw Error(`Lanyard returned HTTP ${response.status}. ${result.error ?? ''}`)
  console.log(JSON.stringify(result,null,2))
} catch (error) {
  // Filesystem errors may include private paths. Never print headers or credentials.
  console.error(error.code || (error instanceof TypeError ? 'Could not read or contact the Lanyard origin' : error.message))
  process.exitCode = 1
}
