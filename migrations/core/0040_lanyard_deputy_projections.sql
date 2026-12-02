-- Supervisor notes have a narrower audience than the employee's timesheet.
CREATE TABLE l_deputy_supervisor_notes (
 time_id TEXT PRIMARY KEY,
 comment TEXT NOT NULL
);
INSERT INTO l_deputy_supervisor_notes(time_id, comment)
 SELECT id,json_extract(data,'$.sourceSupervisorComment') FROM l_records
 WHERE kind='timesheets' AND json_type(data,'$.sourceSupervisorComment')='text'
 AND length(json_extract(data,'$.sourceSupervisorComment'))>0;
UPDATE l_records SET data=json_remove(data,'$.sourceSupervisorComment')
 WHERE kind='timesheets' AND json_type(data,'$.sourceSupervisorComment') IS NOT NULL;

-- Earlier employee acknowledgements cached a copy of the timesheet in their replay receipt.
UPDATE l_commands SET result=json_remove(result,'$.result.sourceSupervisorComment')
 WHERE json_type(result,'$.result.sourceSupervisorComment') IS NOT NULL;

-- Backfill assignments imported before the calendar projection was written.
INSERT INTO l_calendar_events(staff_id,lineage,sequence,data,updated_at)
 SELECT json_extract(x.data,'$.staffId'),coalesce(json_extract(x.data,'$.lineage'),x.id),0,
 json_object('staffId',json_extract(x.data,'$.staffId'),'lineage',coalesce(json_extract(x.data,'$.lineage'),x.id),
 'start',json_extract(x.data,'$.start'),'end',json_extract(x.data,'$.end'),
 'site',coalesce(nullif(json_extract(x.data,'$.site'),''),nullif(json_extract(x.data,'$.rateBasis.site'),''),p.site,''),
 'timezone',coalesce(json_extract(r.data,'$.timezone'),(SELECT timezone FROM l_meta WHERE id=1)),'status','CONFIRMED'),
 coalesce(json_extract(r.data,'$.publishedAt'),json_extract(x.data,'$.start'))
 FROM l_records x JOIN l_staff p ON p.id=json_extract(x.data,'$.staffId')
 JOIN l_records r ON r.kind='rosters' AND r.id=json_extract(x.data,'$.rosterId')
 WHERE x.kind='shifts' AND json_extract(x.data,'$.source')='Deputy' AND json_extract(x.data,'$.status')='published'
 ON CONFLICT(staff_id,lineage) DO NOTHING;
