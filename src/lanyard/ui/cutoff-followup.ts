import {card,exact,field,form,h,moment,rows,utc} from './shared'

export const cutoffAttestationField=()=>'<label class="check"><input type="checkbox" name="attest" required> I confirm these times and breaks are accurate. <span lang="es">Confirmo que estas horas y descansos son correctos.</span></label>'

export function cutoffFollowupCard(s:any,tz:string,back:string) {
 const list=rows(s,'cutoffcases').filter(r=>r.start);if(!list.length)return ''
 const show=list.filter(r=>r.status!=='approved').concat(list.filter(r=>r.status==='approved').sort((a,b)=>b.approvedAt.localeCompare(a.approvedAt)).slice(0,1))
 const statuses:Record<string,string>={awaiting_approval:'Waiting for manager approval. <span lang="es">Pendiente de aprobación por un gerente.</span>',returned:'A manager sent this back for you to review. <span lang="es">Un gerente te devolvió esta respuesta para que la revises.</span>',approved:'Approved by a manager. <span lang="es">Aprobado por un gerente.</span>'}
 const body=show.map(r=>`<article><p>Clock-in / <span lang="es">Entrada</span> · ${moment(r.start,tz,s)}<br>Payroll cutoff / <span lang="es">Fecha límite de nómina</span> · ${moment(r.cutoffAt,tz,s)}</p>${r.status==='awaiting_reply'?`<p>What time did you finish working, and how many minutes of unpaid break did you take?</p><p lang="es">¿A qué hora terminaste de trabajar y cuántos minutos de descanso sin pago tomaste?</p>${form('time.cutoff.reply',back,exact(r)+utc('end','Actual end time / Hora real de salida')+field('breakMinutes','Unpaid break minutes / Minutos de descanso sin pago','','number','required min="0" max="1440"')+cutoffAttestationField(),'Send for approval / Enviar para aprobación','','primary')}`:`<p>${r.receivedClockOut?'Your original clock-out arrived. <span lang="es">Recibimos tu registro original de salida.</span> ':''}${statuses[r.status]}</p>`}</article>`).join('')
 return card('Missed clock-out / Falta registrar la salida',body,'','cutoff-follow-up')
}
