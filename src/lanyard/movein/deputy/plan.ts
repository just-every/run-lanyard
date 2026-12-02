import {canonical, kinds, need, overlap, sha, text, type Kind, type Row, type Staff, type State} from '../../domain/model'
import {weekOf} from '../../domain/openshifts'
import {periodOf} from '../../domain/periods'
import {timezone} from '../../domain/settings'
import {flag, marked, onlyFields, period, present, resources, sourceId, sourceKey, stamp, unix, worked, type Source, type SourceRow} from './source'

export type SourceLink = {resource: string; source_id: number; digest: string; target_id: string}
type Finding = {resource: string; row: number; id: number | null; reason: string; fields?: string[]}
type Count = {in: number; carried: number; alreadyCarried: number; notCarried: number}
type Reference = {id: string; name: string; site?: string; active?: boolean; employeeId?: number; timezone?: string}
type Admission = {id: string; name: string; email: string; status: 'active' | 'inactive'}
type Claim = {timeId: string; minutes: number}
export type ImportReads = {
  operators: {id: string; email: string; role: string; status: string}[]
  occupiedSites: string[]
  erased: Set<string>
  prior: SourceLink[]
}

function timedBreaks(row: SourceRow, bounds: ReturnType<typeof worked>) {
  if (!Array.isArray(row.Slots) || !row.Slots.length) return undefined
  const breaks: {kind: string; start: string; end: string}[] = []
  for (const slot of row.Slots) {
    if (!slot || slot.strType !== 'B' || ![2,4].includes(slot.mixedActivity?.intState)) return undefined
    const type = slot.mixedActivity?.strBreakType
    const kind = type === 'M' ? 'meal' : type === 'R' ? 'rest' : ''
    if (!kind || !sourceId(slot.intUnixStart) || !sourceId(slot.intUnixEnd)) return undefined
    let window
    try { window = period(slot.intUnixStart,slot.intUnixEnd) } catch { return undefined }
    if (window.start < bounds.start || window.end > bounds.end || breaks.some(b => overlap(b,window))) return undefined
    breaks.push({kind,...window})
  }
  const meals = breaks.filter(b => b.kind === 'meal').reduce((minutes,b) => minutes + (Date.parse(b.end)-Date.parse(b.start))/60_000,0)
  return meals === bounds.breakMinutes ? breaks.sort((a,b) => a.start.localeCompare(b.start)) : undefined
}

export async function planDeputy(source: Source, state: State, reads: ImportReads) {
  const {installation, venueTimezone} = source
  const prefix = 'deputy-' + installation + '-'
  const findings: Finding[] = [], differences: Finding[] = []
  const counts: Record<string, Count> = Object.fromEntries(source.reads.map(([key, rows]) => [key, {in: rows.length, carried: 0, alreadyCarried: 0, notCarried: 0}]))
  const stored = new Map(reads.prior.map(row => [sourceKey(row.resource,row.source_id), row]))
  const refs = new Map<string, Reference>()
  const links: SourceLink[] = []
  const payrollConflicts = new Set<string>()
  const records: {kind: Kind; data: Row}[] = []
  const staff: (Staff & {deputy_availability: number})[] = []
  const admissions: Admission[] = [], claims: Claim[] = []
  const emailUsed = new Set(state.staff.map(person => person.email.toLowerCase()))
  const payrollUsed = new Set(state.staff.flatMap(person => person.payroll_id == null ? [] : [person.payroll_id]))
  const operators = new Map(reads.operators.map(person => [person.email.toLowerCase(), person]))
  const occupiedSites = new Set([...reads.occupiedSites, ...state.staff.map(p => p.site), ...kinds.flatMap(kind => state[kind].map(r => r.site))])
  const supervisorNotes: {timeId:string; comment:string}[] = []
  const takenAreas = new Set(state.departments.map(row => JSON.stringify([row.locationId, row.name.toLowerCase()])))
  const unavailableIncomplete = new Set<number>()
  let unattributedAbsence = false
  const sourceRows = new Map(source.reads)
  const optionalFlag = (value: unknown, label: string) => value == null ? false : flag(value,label)
  const totals = {workedMinutes: 0, alreadyExportedMinutes: 0, heldMinutes: 0, admitted: 0}
  const businessId = prefix + 'business'
  const schedules = new Map(state.rosters.filter(row => ['draft','published'].includes(row.status)).map(row => [row.week + ':' + row.status, row]))
  const shifts = new Map<string, Row[]>(), times = new Map<string, Row[]>()
  const indexWindow = (index: Map<string, Row[]>, row: Row) => {
    const rows = index.get(row.staffId) ?? []
    rows.push(row)
    index.set(row.staffId, rows)
  }
  state.shifts.filter(row => row.status === 'published').forEach(row => indexWindow(shifts, row))
  state.timesheets.filter(row => row.status !== 'superseded').forEach(row => indexWindow(times, row))
  const hasNativeData = state.staff.length > 0 || kinds.some(kind => state[kind].length > 0)
  const keepTimezone = hasNativeData || !source.reads.some(([name, rows]) => name === 'Company' && rows.length)
  const effectiveZone = keepTimezone ? state.timezone : venueTimezone
  const sameWeekZone = effectiveZone === venueTimezone
  const now = new Date().toISOString()
  const add = (kind: Kind, id: string, values: Record<string, unknown>) => {
    const data = {id, revision: 1, ...values}
    records.push({kind, data})
    return data
  }
  const ref = (resource: string, id: number, reason: string) => {
    const found = refs.get(sourceKey(resource, id))
    need(found, reason)
    return found
  }

  for (const resource of [...resources, ...source.reads.map(([key]) => key).filter(key => !resources.some(value => key === value))]) {
    const rows = sourceRows.get(resource)!
    const occurrences = new Map<number, string>()
    const collisions = new Set<number>()
    for (const item of rows) {
      const row = item as SourceRow | null
      if (!sourceId(row?.Id)) continue
      const value = canonical(row)
      if (occurrences.has(row.Id) && occurrences.get(row.Id) !== value) collisions.add(row.Id)
      occurrences.set(row.Id, value)
    }
    const seen = new Set<number>()
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index] as SourceRow | null
      const id = sourceId(row?.Id) ? row!.Id as number : null
      const receipt = {resource, row: index + 1, id}
      const notes: Finding[] = []
      const note = (reason: string, fields?: string[]) => notes.push({...receipt, reason, ...(fields ? {fields} : {})})
      const fields = (...names: string[]) => {
        const extra = onlyFields(row!, names)
        if (extra.length) note('Fields retained in the original only', extra)
      }
      try {
        need(row && id !== null, 'Missing or invalid Deputy Id')
        const key = sourceKey(resource,id), old = stored.get(key)
        const payrollConflict = (reason:string) => {
          if (resource === 'Timesheet' && old) {
            payrollConflicts.add(old.target_id)
            return reason + '. Payroll for this source and its corrections is blocked pending external reconciliation'
          }
          return reason
        }
        if (collisions.has(id)) need(false,payrollConflict('Conflicting records share this Deputy Id'))
        need(!seen.has(id), 'Duplicate copy of this Deputy Id in the file')
        seen.add(id)
        const target = prefix + resource.toLowerCase() + '-' + id
        const mappingInputs = resource === 'Company' ? source.zones[id] ?? null : resource === 'Employee' ? [source.accepted.has(id),source.availabilityComplete] : resource === 'Roster' ? venueTimezone : null
        const digest = await sha(canonical([row,mappingInputs]))
        if (old && old.digest !== digest) need(false,payrollConflict('Previously carried Deputy record changed. Review and reconcile it in Lanyard'))
        let reference: Reference | undefined
        switch (resource) {
          case 'Company': {
            const name = text(row.CompanyName, 'CompanyName', 80)
            const zone = timezone(source.zones[id])
            const active = flag(row.Active, 'Company Active')
            need(old || !occupiedSites.has(name), 'A Lanyard location already uses this name')
            if (!old) {
              if (!state.businesses.some(b => b.id === businessId) && !records.some(r => r.data.id === businessId)) add('businesses', businessId, {name: source.businessName, versions: []})
              add('locations',target,{name,site:name,timezone:zone,businessId,versions:[],deputyArchived:!active})
              occupiedSites.add(name)
            }
            if (!active) note('Archived location retained for history. Lanyard has no location archive control')
            reference = {id:target,name,active,timezone:zone}
            fields('CompanyName','Active')
            break
          }
          case 'OperationalUnit': {
            const site = ref('Company',row.Company,'Deputy location was not carried')
            const name = text(row.OperationalUnitName,'OperationalUnitName',80)
            const active = flag(row.Active, 'OperationalUnit Active')
            const areaKey = JSON.stringify([site.id,name.toLowerCase()])
            need(old || !takenAreas.has(areaKey), 'A department already uses this name at this location')
            if (!old) {
              add('departments',target,{name,locationId:site.id,versions:[],deputyArchived:!active})
              takenAreas.add(areaKey)
            }
            if (!active) note('Archived area retained for history. Lanyard has no department archive control')
            reference = {id:target,name,site:site.name,active:active&&site.active,timezone:site.timezone}
            fields('Company','OperationalUnitName','Active')
            break
          }
          case 'EmployeeRole': {
            reference = {id:target,name:text(row.Role, 'Deputy role name', 80)}
            fields('Role')
            break
          }
          case 'Employee': {
            const name = text(row.DisplayName,'DisplayName',160)
            const email = text(row.Email,'Email',254).toLowerCase()
            need(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'Employee needs a valid email for native identity')
            const payroll = row.PayrollId == null ? null : text(row.PayrollId,'PayrollId',100,true) || null
            const site = ref('Company',row.Company,'Deputy home location was not carried')
            const active = flag(row.Active, 'Employee Active')
            const position = row.Position == null ? null : text(row.Position,'Position',80,true) || null
            const role = refs.get(sourceKey('EmployeeRole',row.Role))?.name
            const existing = operators.get(email)
            const owner = existing?.role === 'owner' && existing.status === 'active' && role === 'System Administrator' && active && source.accepted.has(id) && marked(row.AllowLogin)
            need(old || !emailUsed.has(email) && !(payroll && payrollUsed.has(payroll)), 'Email or payroll ID is already used by another person')
            need(old || !existing || owner, 'Native account already uses this email. Review its identity before linking it')
            need(old || !reads.erased.has(await sha(email)), 'This email was erased in Lanyard')
            const admitted = active && source.accepted.has(id) && marked(row.AllowLogin) && role === 'Employee'
            if (!old) {
              staff.push({id:target,name,email,payroll_id:payroll,role:'staff',active:active?1:0,version:1,erased_at:null,position,rate_cents:null,site:site.name,deputy_availability:source.availabilityComplete?1:0})
              emailUsed.add(email)
              if (payroll) payrollUsed.add(payroll)
              if (admitted || !active) admissions.push({id:target,name,email,status:admitted?'active':'inactive'})
              if (admitted || owner) totals.admitted++
            }
            if (active && !admitted && !owner) note(role !== 'Employee' ? 'Deputy access role needs a separate native access review' : 'Account was not proven accepted and allowed to sign in. No native admission created')
            if (Array.isArray(row.WorkplaceArray) && row.WorkplaceArray.some((workplace: SourceRow) => workplace?.Company !== row.Company)) note('Secondary workplaces and their agreements require separate mapping', ['WorkplaceArray'])
            reference = {id:target,name,site:site.name,active}
            fields('Company','DisplayName','Email','PayrollId','Active','Position','Role','AllowLogin')
            break
          }
          case 'EmployeeAvailability': {
            const person = ref('Employee',row.Employee,'Deputy employee was not carried')
            need(row.Type === 0 && !present(row.Schedule), 'Recurring Deputy availability needs a separate recurrence mapping')
            const bounds = period(row.StartTime,row.EndTime)
            // The documented endpoint returns unavailability. Never read a positive
            // availability payload as a negative block.
            need(!present(row.Available) && !present(row.IsAvailable), 'Positive availability from this export format needs separate mapping')
            if (!old) add('availability',target,{staffId:person.id,...bounds,unavailable:true,comment:row.Comment??'',source:'Deputy'})
            fields('Employee','Type','Schedule','StartTime','EndTime','Date','StartTimeLocalized','EndTimeLocalized','Comment')
            break
          }
          case 'LeaveRules': {
            reference = {id:target,name:text(row.Name,'LeaveRules Name',160)}
            fields('Name')
            break
          }
          case 'Leave': {
            const person = ref('Employee',row.Employee,'Deputy employee was not carried')
            const site = ref('Company',row.Company,'Deputy location was not carried')
            const leaveType = present(row.LeaveRule) ? ref('LeaveRules',row.LeaveRule,'Deputy leave type was not supplied').name : ''
            const bounds = period(row.Start,row.End)
            need(Number.isInteger(row.Status), 'Invalid Deputy leave status')
            const status = ({0:'pending',1:'approved',2:'rejected',3:'cancelled'} as Record<number,string>)[row.Status]
            need(status, 'Deputy leave approval stage has no native equivalent')
            const approver = refs.get(sourceKey('Employee',row.ApproverTime))
            const requestedBy = refs.get(sourceKey('Employee',row.Creator))
            if (!old) add('leave',target,{staffId:person.id,site:site.name,...bounds,status,reason:row.Comment??'',leaveType,requestedAt:stamp(row.Created),requestedBy:requestedBy?.id,decidedBy:approver?.id,sourceDecisionName:approver?.name,source:'Deputy'})
            if (present(row.ApproverTime) && !approver) note('Leave decision actor could not be linked', ['ApproverTime'])
            fields('Employee','Company','LeaveRule','Start','End','Status','Comment','ApproverTime','Created',...(requestedBy?['Creator']:[]))
            break
          }
          case 'Roster': {
            need(sameWeekZone, 'Venue timezone differs from the active Lanyard schedule')
            need(!optionalFlag(row.Open,'Roster Open') && sourceId(row.Employee), 'Open or unassigned Deputy shifts need an offer and access review')
            const person = ref('Employee',row.Employee,'Deputy employee was not carried')
            const area = ref('OperationalUnit',row.OperationalUnit,'Deputy area was not carried')
            const bounds = worked(row)
            const status = flag(row.Published,'Roster Published') ? 'published' : 'draft'
            need(row.ConfirmStatus == null || [0,1,2,3].includes(row.ConfirmStatus), 'Unknown Deputy shift confirmation status')
            need(row.ConfirmStatus !== 3 && !present(row.SwapStatus), 'Declined shift or Deputy swap needs separate coverage review')
            const week = weekOf({...state,timezone:venueTimezone},bounds.start)
            const group = week + ':' + status, rosterId = prefix + 'roster-' + group.replace(':','-')
            const existing = schedules.get(group)
            if (!old) {
              need(!state.rosters.some(r => r.week === week && ['draft','published'].includes(r.status)), 'Lanyard already has a reviewed roster for this week. Reconcile the new shift in Lanyard')
              need(status !== 'published' || !(shifts.get(person.id)??[]).some(shift => overlap(shift,bounds)), 'Published assignment overlaps another published shift')
              const confirmation = row.ConfirmStatus === 2 ? {confirmedAt:unix(row.ConfirmTime),confirmedBy:ref('Employee',row.ConfirmBy,'Deputy confirmer was not carried').id} : {}
              if (!existing) schedules.set(group,add('rosters',rosterId,{week,timezone:venueTimezone,status,reason:'Imported from Deputy'}))
              const shift = add('shifts',target,{staffId:person.id,site:area.site,job:area.name,label:row.Comment??'',rosterId,...bounds,status,...confirmation,confirmationNotRequired:row.ConfirmStatus===0,source:'Deputy'})
              if (status === 'published') indexWindow(shifts,shift)
            }
            if (area.timezone !== effectiveZone) note('Exact instants carried. Schedule pages display the venue timezone', ['StartTime','EndTime'])
            if (row.ConfirmStatus == null && status === 'published') note('Deputy confirmation status absent. Lanyard uses its usual confirmation workflow', ['ConfirmStatus'])
            reference = {id:target,name:area.name,site:area.site,employeeId:row.Employee}
            fields('Employee','OperationalUnit','StartTime','EndTime','TotalTime','Published','Open','Comment','ConfirmStatus',...(row.ConfirmStatus===2?['ConfirmBy','ConfirmTime']:[]))
            break
          }
          case 'Timesheet': {
            need(!optionalFlag(row.Discarded,'Discarded'), 'Discarded Deputy timesheet cannot become worked time')
            need(!optionalFlag(row.IsInProgress,'IsInProgress'), 'Open Deputy clock must be closed or reconciled at cutover')
            need(!optionalFlag(row.IsLeave,'IsLeave'), 'Deputy leave timesheet cannot become worked minutes')
            const person = ref('Employee',row.Employee,'Deputy employee was not carried')
            const area = ref('OperationalUnit',row.OperationalUnit,'Deputy area was not carried')
            const bounds = worked(row)
            if (!old) {
              need(bounds.end <= now, 'Future timesheet cannot be imported as worked time')
              const payPeriod = periodOf({...state,timezone:effectiveZone}, {id:target,revision:1,staffId:person.id,...bounds})
              need(!payPeriod || payPeriod.status === 'open', 'This pay period is locked or closed. Reconcile this time in Lanyard')
            }
            const breaks = timedBreaks(row,bounds)
            const approved = flag(row.TimeApproved,'TimeApproved'), payApproved = flag(row.PayRuleApproved,'PayRuleApproved')
            // Deputy v1 returns null for unexported and a Unix timestamp for exported work.
            const exported = sourceId(row.Exported) && row.Exported < 253402300800 || optionalFlag(row.Exported,'Exported')
            const staged = optionalFlag(row.PayStaged,'PayStaged')
            const priorExport = exported || staged
            need(priorExport || (row.Exported !== undefined && row.PayStaged != null), 'Prior payment is unknown. Supply Exported and PayStaged before importing these hours')
            const payrollHold = !priorExport && (!payApproved || !person.active || present(row.ValidationFlag) || marked(row.Disputed))
            const approver = refs.get(sourceKey('Employee',row.TimeApprover))
            const creator = refs.get(sourceKey('Employee',row.Creator))
            const assigned = refs.get(sourceKey('Roster',row.Roster))
            const assignment = assigned?.employeeId === row.Employee ? assigned : undefined
            if (!old) {
              need(!(times.get(person.id)??[]).some(time => overlap(time,bounds)), 'Timesheet overlaps other retained work')
              const submittedAt = stamp(row.Created)
              const time = add('timesheets',target,{staffId:person.id,site:area.site,job:area.name,...bounds,status:approved?'approved':'submitted',reason:row.EmployeeComment??'',rootId:target,corrects:null,submittedAt,submittedBy:creator?.id,approvedBy:approver?.id,sourceDecisionName:approver?.name,source:'Deputy',sourcePayApproved:payApproved,sourcePayrollExported:priorExport,sourcePayrollHold:payrollHold,...(breaks?{breaks}:{}),...(assignment?{sourceShiftId:assignment.id}:{}),...(approved?{exportMinutes:priorExport?0:bounds.minutes}:{})})
              if (row.SupervisorComment) supervisorNotes.push({timeId:target,comment:row.SupervisorComment})
              indexWindow(times,time)
              if (priorExport) claims.push({timeId:target,minutes:bounds.minutes})
              totals.workedMinutes += bounds.minutes
              if (priorExport) totals.alreadyExportedMinutes += bounds.minutes
              if (payrollHold) totals.heldMinutes += bounds.minutes
            }
            if (area.timezone !== effectiveZone) note('Exact instants carried. Time pages display the venue timezone', ['StartTime','EndTime'])
            if (marked(row.RealTime)) note('Worked interval carried from the timesheet. Independent raw phone or kiosk events were not supplied', ['RealTime'])
            if (payrollHold) note('Hours are held from payroll until native review and correction')
            if (present(row.Roster) && !assignment) note('Source shift link could not be carried', ['Roster'])
            if (present(row.File)) note('Photo reference retained in original. Attachment bytes were absent and no URL was fetched', ['File'])
            if (present(row.TimeApprover) && !approver) note('Time approver could not be linked', ['TimeApprover'])
            fields('Employee','OperationalUnit','StartTime','EndTime','TotalTime','TimeApproved','PayRuleApproved','Exported','PayStaged','Discarded','IsInProgress','IsLeave','EmployeeComment','SupervisorComment','Created','File','TimeApprover','Roster','RealTime',...(creator?['Creator']:[]),...(breaks?['Slots']:[]))
            break
          }
          default: need(false,'No native mapping for this Deputy resource')
        }
        if ((resource === 'Roster' || resource === 'Timesheet') && Math.abs(row.TotalTime * 60 - Math.round(row.TotalTime * 60)) > 1e-8)
          note('Deputy decimal hours rounded to the nearest whole payable minute', ['TotalTime'])
        if (reference) refs.set(key,reference)
        differences.push(...notes)
        counts[resource].carried++
        if (old) counts[resource].alreadyCarried++
        else links.push({resource,source_id:id,digest,target_id:target})
      } catch (error) {
        if (!(error instanceof Error) || (error as Error & {status?:number}).status !== 400) throw error
        counts[resource].notCarried++
        findings.push({...receipt,reason:error.message})
        if (resource === 'EmployeeAvailability') {
          if (sourceId(row?.Employee)) unavailableIncomplete.add(row.Employee)
          else {
            unattributedAbsence = true
            differences.push({...receipt,reason:'Cannot identify the employee. Inferred availability disabled for everyone in this extraction'})
          }
        }
      }
    }
  }
  // A refused absence must also stop implicit availability on a previously imported person.
  const disableDefaults: string[] = []
  for (const person of staff) {
    const employeeId = Number(person.id.slice(person.id.lastIndexOf('-')+1))
    if (unattributedAbsence || unavailableIncomplete.has(employeeId)) person.deputy_availability = 0
  }
  const suppliedEmployees = new Map((sourceRows.get('Employee') ?? []).map((row,index) => [(row as SourceRow | null)?.Id,index+1]))
  for (const link of reads.prior) {
    if (link.resource !== 'Employee') continue
    const row = suppliedEmployees.get(link.source_id)
    if (!unavailableIncomplete.has(link.source_id) && (!row || source.availabilityComplete && !unattributedAbsence)) continue
    if (!state.staff.some(p => p.id === link.target_id && p.deputy_availability)) continue
    disableDefaults.push(link.target_id)
    if (row) differences.push({resource:'Employee',id:link.source_id,row,reason:'Inferred availability disabled because the extraction is incomplete'})
  }
  return {counts,findings,differences,totals,records,staff,admissions,claims,links,supervisorNotes,disableDefaults,payrollConflicts:[...payrollConflicts],venueTimezone:effectiveZone}
}
