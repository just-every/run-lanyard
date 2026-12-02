// The company's country and currency (l_meta). Lanyard's maintained pay rules are United States law:
// federal weekly overtime, the state overtime, premium, sick-leave and tip-credit presets, and the
// federal holiday calendar. They apply only when the company's country is US; a company elsewhere
// configures its own rules with the employer options. Money is stored in hundredths of the currency.
import {type Context,type State,keys,need,fail} from './model'

const countries=new Intl.DisplayNames('en',{type:'region',fallback:'none'})
const currencies=new Intl.DisplayNames('en',{type:'currency',fallback:'none'})

/** A two-letter ISO 3166 country code, such as US or AU. */
export function country(value:unknown):string {
 const code=typeof value==='string'?value.trim().toUpperCase():''
 need(/^[A-Z]{2}$/.test(code)&&countries.of(code),'Use a two-letter country code, such as US or AU')
 return code
}
/** A three-letter ISO 4217 currency with cents (two minor digits), such as USD or AUD. */
export function currency(value:unknown):string {
 const code=typeof value==='string'?value.trim().toUpperCase():''
 need(/^[A-Z]{3}$/.test(code)&&currencies.of(code),'Use a three-letter currency code, such as USD or AUD')
 need(new Intl.NumberFormat('en-US',{style:'currency',currency:code}).resolvedOptions().maximumFractionDigits===2,'Lanyard keeps money in hundredths; choose a currency with cents')
 return code
}
export const countryName=(code:string)=>countries.of(code)??code
export const currencyName=(code:string)=>currencies.of(code)??code

/** Whether Lanyard's maintained United States pay rules apply to this company. */
export const usRules=(s:Pick<State,'country'>)=>s.country==='US'
/** Federal weekly overtime (FLSA) begins after 40 hours in the United States; elsewhere Lanyard applies no weekly
 * threshold of its own (10,080 minutes is a whole week), and an employer-configured custom policy sets one. */
export const federalWeekMinutes=(s:Pick<State,'country'>)=>usRules(s)?2400:10080
/** Refuse a maintained United States rule for a company outside the United States. */
export function needUsRules(s:Pick<State,'country'>,what:string) {
 if(!usRules(s))fail(`${what} are United States rules and this company is in ${countryName(s.country)}; use the employer-configured option`,409)
}

/** region.save: the owner sets the company's country and currency beside its time zone. */
export function regionCommand(c:Context,name:string,p:Record<string,any>) {
 if(name!=='region.save')return undefined
 need(c.a.role==='owner','Owner required',403);keys(p,['country','currency'])
 c.s.country=country(p.country);c.s.currency=currency(p.currency);c.s.regionSet=true;c.entity='settings'
 return {country:c.s.country,currency:c.s.currency}
}

// The answers this isolate already applied (or found the owner's own choice over): one Worker serves one installation.
let applied=''
/** Setup answers (BUSINESS_COUNTRY, BUSINESS_CURRENCY, filled from the business profile) hold until the owner saves them in Lanyard. */
export async function applySetupRegion(db:D1Database,env:{BUSINESS_COUNTRY?:string;BUSINESS_CURRENCY?:string}) {
 const key=`${env.BUSINESS_COUNTRY??''}|${env.BUSINESS_CURRENCY??''}`
 if(key==='|'||key===applied)return
 const meta=await db.prepare('SELECT country,currency FROM l_meta WHERE id=1 AND region_set=0').first<{country:string;currency:string}>()
 if(!meta){applied=key;return}
 const answer=(name:string,value:string|undefined,check:(v:unknown)=>string,kept:string)=>{if(!value)return kept;try{return check(value)}catch(e){return fail(`Setup answer ${name}: ${(e as Error).message}`,500)}}
 const next={country:answer('BUSINESS_COUNTRY',env.BUSINESS_COUNTRY,country,meta.country),currency:answer('BUSINESS_CURRENCY',env.BUSINESS_CURRENCY,currency,meta.currency)}
 if(next.country!==meta.country||next.currency!==meta.currency)await db.prepare('UPDATE l_meta SET country=?,currency=? WHERE id=1 AND region_set=0').bind(next.country,next.currency).run()
 applied=key
}
