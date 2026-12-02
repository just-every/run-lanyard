// Money in the company's currency (l_meta.currency), set when the request loads Lanyard's state.
// One Worker serves one installation, so every request in it shares that installation's currency.
// Amounts are stored in hundredths. US dollars read "$1,050.00"; other currencies carry their own
// sign, such as "A$1,050.00", so no amount is mistaken for US dollars.
let current='USD'
const formats=new Map<string,Intl.NumberFormat>()
function format(digits:number) {
 const key=current+digits;let f=formats.get(key)
 if(!f){f=new Intl.NumberFormat('en-US',{style:'currency',currency:current,minimumFractionDigits:digits,maximumFractionDigits:digits});formats.set(key,f)}
 return f
}
export function useCurrency(code:string) { current=code }
/** The company's ISO currency code, such as USD or AUD. */
export const currencyCode=()=>current
/** Hundredths as "$1,050.00" (or "A$1,050.00"). */
export const money=(cents:number)=>format(2).format(cents/100)
/** Whole units as "$1,050" (or "A$1,050"). */
export const dollars=(whole:number)=>format(0).format(whole)
