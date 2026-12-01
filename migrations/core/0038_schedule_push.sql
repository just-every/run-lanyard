CREATE TABLE l_schedule_push_key (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  public_key TEXT NOT NULL,
  sealed_key TEXT NOT NULL
);

CREATE TABLE l_schedule_push_devices (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  staff_id TEXT NOT NULL REFERENCES l_staff(id) ON DELETE CASCADE,
  operator_id TEXT NOT NULL,
  operator_version INTEGER NOT NULL,
  opted_in_version INTEGER NOT NULL
);
CREATE INDEX l_schedule_push_devices_staff ON l_schedule_push_devices(staff_id);

CREATE TABLE l_schedule_push_deliveries (
  notice_id TEXT NOT NULL,
  device_id TEXT NOT NULL REFERENCES l_schedule_push_devices(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('attempted', 'accepted', 'failed')),
  attempted_at TEXT NOT NULL,
  PRIMARY KEY (notice_id, device_id)
);

CREATE TRIGGER l_schedule_push_revoke_staff AFTER UPDATE OF active, email, erased_at ON l_staff
WHEN NEW.active = 0 OR NEW.email <> OLD.email COLLATE NOCASE OR NEW.erased_at IS NOT NULL
BEGIN
  DELETE FROM l_schedule_push_devices WHERE staff_id = NEW.id;
END;
