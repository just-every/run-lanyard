-- A contradictory cutover file cannot establish an external payroll balance.
-- Keep the hold on the source lineage without rewriting any signed timesheet.
ALTER TABLE l_deputy_sources ADD COLUMN payroll_conflict INTEGER NOT NULL DEFAULT 0 CHECK(payroll_conflict IN (0,1));
UPDATE l_deputy_sources AS s SET payroll_conflict=1
 WHERE s.resource='Timesheet' AND EXISTS (
   SELECT 1 FROM l_deputy_imports i,json_each(i.receipt,'$.findings') f
   WHERE json_extract(i.receipt,'$.installation')=s.installation
     AND json_extract(f.value,'$.resource')=s.resource AND json_extract(f.value,'$.id')=s.source_id
     AND json_extract(f.value,'$.reason') IN ('Previously carried Deputy record changed. Review and reconcile it in Lanyard','Conflicting records share this Deputy Id')
 );
