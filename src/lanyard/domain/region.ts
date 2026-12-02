// The company's country and currency (l_meta). Lanyard's maintained pay rules are United States law:
// federal weekly overtime, the state overtime, premium, sick-leave and tip-credit presets, and the
// federal holiday calendar. They apply only when the company's country is US; a company elsewhere
// configures its own rules with the employer options. Money is stored in hundredths of the currency.
//
// A change takes effect from a date. Pay already exported keeps the rules it was classified under:
// l_meta.region_history lists each earlier region with the day it stopped, and a workweek that ended
// before that day is still classified under that region. 0.1.7 changed the country without recording a
// date; there a workweek's own exported pay shows its rules (payschedules.ts classified, payclassification.ts).
import setup from '../../../rer-setup.json'
import {type Context,type State,keys,need,fail} from './model'
import {dayAfter} from './aca'
import {localDate,timezone} from './settings'

/** An earlier region: it covers every workweek that ended before `until`. */
export type Region={country:string;currency:string;until:string}

// The codes setup offers are the codes Lanyard accepts: ISO 3166-1 countries, and the ISO 4217
// currencies that have two decimal places.
const offered=(name:string)=>(setup.fields as {name:string;options?:{value:string;label:string}[]}[]).find(f=>f.name===name)!.options!
const named=(list:{value:string;label:string}[])=>new Map(list.map(o=>[o.value,o.label.replace(/ \([A-Z]+\)$/,'')]))
const countries=named(offered('BUSINESS_COUNTRY')),currencies=named(offered('BUSINESS_CURRENCY'))
const plain=(v:string)=>v.trim().replace(/\./g,'').replace(/\s+/g,' ').toLowerCase()
// A country's English name is accepted for its code, with the few abbreviations people write instead.
const countryNames=new Map([...[...countries].map(([code,name])=>[plain(name),code] as const),['usa','US'],['united states of america','US'],['america','US'],['uk','GB'],['great britain','GB'],['britain','GB']])

/** A two-letter ISO 3166 country code, such as US or AU. A country's English name is read as its code. */
export function country(value:unknown):string {
 const given=typeof value==='string'?plain(value):'',code=countries.has(given.toUpperCase())?given.toUpperCase():countryNames.get(given)
 need(code,'Use a two-letter ISO country code, such as US or AU')
 return code
}
/** A three-letter ISO 4217 currency with two decimal places (cents), such as USD or AUD. */
export function currency(value:unknown):string {
 const code=typeof value==='string'?value.trim().toUpperCase():''
 need(currencies.has(code),'Use a three-letter ISO currency code that has cents, such as USD or AUD (Lanyard keeps money in hundredths, so a currency without them, such as JPY, is not supported)')
 return code
}
export const countryName=(code:string)=>countries.get(code)??code
export const currencyName=(code:string)=>currencies.get(code)??code

/** Whether Lanyard's maintained United States pay rules apply to this company now. */
export const usRules=(s:Pick<State,'country'>)=>s.country==='US'
/** The country whose pay rules cover a workweek: the one in force on the day the week ended. */
export const countryOn=(s:Pick<State,'country'|'regions'>,weekEnd:string)=>s.regions.find(r=>weekEnd<r.until)?.country??s.country
/** Whether the United States pay rules cover the workweek that starts on `week`. */
export const usRulesIn=(s:Pick<State,'country'|'regions'>,week:string)=>countryOn(s,dayAfter(week,6))==='US'
/** Federal weekly overtime (FLSA) begins after 40 hours in the United States; elsewhere Lanyard applies no weekly
 * threshold of its own (10,080 minutes is a whole week), and an employer-configured custom policy sets one.
 * The threshold belongs to the workweek, so a later change of country never reclassifies a week that has ended. */
export const federalWeekMinutes=(s:Pick<State,'country'|'regions'>,week:string)=>usRulesIn(s,week)?2400:10080
/** Refuse a maintained United States rule for a company outside the United States. */
export function needUsRules(s:Pick<State,'country'>,what:string) {
 if(!usRules(s))fail(`${what} are United States rules and this company is in ${countryName(s.country)}; use the employer-configured option`,409)
}

/** region.save: the owner sets the company's country and currency beside its time zone. Once any pay has been
 * exported the change starts today: workweeks that already ended keep the region they were paid under. */
export function regionCommand(c:Context,name:string,p:Record<string,any>) {
 if(name!=='region.save')return undefined
 need(c.a.role==='owner','Owner required',403);keys(p,['country','currency'])
 const next={country:country(p.country),currency:currency(p.currency)}
 if(next.country!==c.s.country||next.currency!==c.s.currency) {
  const paid=c.s.batches.some(b=>['exported','acknowledged'].includes(b.status)),today=localDate(c.now,c.s.timezone),last=c.s.regions.at(-1)
  // The region being left covers every workweek that ended before today. It extends an earlier entry for the same region.
  const same=last?.country===c.s.country&&last.currency===c.s.currency,until=last&&last.until>today?last.until:today
  c.s.regions=paid?[...c.s.regions.slice(0,same?-1:undefined),{country:c.s.country,currency:c.s.currency,until}]:[]
  c.s.country=next.country;c.s.currency=next.currency
 }
 c.s.regionSet=true;c.entity='settings'
 return {country:c.s.country,currency:c.s.currency,earlier:c.s.regions}
}

type SetupAnswers={BUSINESS_COUNTRY?:string;BUSINESS_CURRENCY?:string;VENUE_TIMEZONE?:string}
/** Setup's country and currency answers, checked. A bad answer is named in `refused`; it is never applied and never thrown. */
export function setupRegion(env:SetupAnswers) {
 const refused:string[]=[]
 const read=(label:string,value:string|undefined,check:(v:unknown)=>string)=>{
  if(!value?.trim())return undefined
  try{return check(value)}catch(e){refused.push(`${label} “${value.trim().slice(0,40)}”. ${(e as Error).message}.`);return undefined}
 }
 return {country:read('country',env.BUSINESS_COUNTRY,country),currency:read('currency',env.BUSINESS_CURRENCY,currency),refused}
}

// One Worker serves one installation, so its setup answers are read once.
let seeded=false
/** Setup answers (BUSINESS_COUNTRY, BUSINESS_CURRENCY) seed an unused installation only, like VENUE_TIMEZONE: once
 * anything has been saved, the country and currency change only when the owner saves them in People. The seed is
 * one audited change (an l_events row and a version), and takes the time zone answer with it. */
export async function seedSetupRegion(db:D1Database,env:SetupAnswers) {
 if(seeded)return
 const answer=setupRegion(env)
 if(!answer.refused.length&&(answer.country||answer.currency)) {
  const unused='id=1 AND version=0 AND region_set=0 AND (country<>coalesce(?1,country) OR currency<>coalesce(?2,currency))',codes=[answer.country??null,answer.currency??null]
  const sql:D1PreparedStatement[]=[]
  // An invalid time zone answer is left to the page that reports it.
  try{const zone=timezone(env.VENUE_TIMEZONE);sql.push(db.prepare('UPDATE l_meta SET timezone=?1 WHERE id=1 AND version=0 AND timezone<>?1').bind(zone))}catch{}
  sql.push(db.prepare(`INSERT INTO l_events(id,actor_id,actor_role,action,entity_id,at) SELECT ?3,'setup','owner','region.setup','settings',?4 WHERE EXISTS(SELECT 1 FROM l_meta WHERE ${unused})`).bind(...codes,crypto.randomUUID(),new Date().toISOString()))
  sql.push(db.prepare(`UPDATE l_meta SET country=coalesce(?1,country),currency=coalesce(?2,currency),region_history='[]',version=version+1 WHERE ${unused}`).bind(...codes))
  await db.batch(sql)
 }
 seeded=true
}
/** What the owner reads on the People card about setup's answers, until they save a country and currency there. */
export function setupRegionNotice(env:SetupAnswers,s:{country:string;currency:string;regionSet?:boolean}):string|undefined {
 if(s.regionSet)return undefined
 const answer=setupRegion(env),now=`${countryName(s.country)} · ${s.currency}`
 if(answer.refused.length)return `Setup answered ${answer.refused.join(' Setup answered ')} Lanyard did not apply these answers: this company is ${now} until you save a country and currency here.`
 const country=answer.country??s.country,currency=answer.currency??s.currency
 if(country!==s.country||currency!==s.currency)return `Setup answered ${countryName(country)} · ${currency}, but this company already has saved work as ${now}, so Lanyard did not change it. Save the country and currency here to change them.`
 return undefined
}
