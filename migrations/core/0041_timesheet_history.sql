-- Imported history has no live approvals, payroll claims or clock records.
CREATE TABLE l_timesheet_imports (
 id TEXT PRIMARY KEY,
 source TEXT NOT NULL,
 request_hash TEXT NOT NULL,
 csv TEXT NOT NULL,
 actor_id TEXT NOT NULL,
 imported_at TEXT NOT NULL,
 review TEXT NOT NULL CHECK(json_valid(review))
);

CREATE TABLE l_timesheet_history (
 source_key TEXT NOT NULL,
 source_id TEXT NOT NULL,
 batch_id TEXT NOT NULL REFERENCES l_timesheet_imports(id),
 staff_id TEXT NOT NULL REFERENCES l_staff(id),
 staff_name TEXT NOT NULL,
 payroll_id TEXT NOT NULL,
 work_date TEXT NOT NULL,
 minutes INTEGER NOT NULL CHECK(minutes BETWEEN 1 AND 1440),
 PRIMARY KEY(source_key, source_id)
);

CREATE INDEX l_timesheet_history_staff ON l_timesheet_history(staff_id);
