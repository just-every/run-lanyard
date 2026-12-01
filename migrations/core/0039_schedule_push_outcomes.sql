-- Delivery outcomes contain opaque device IDs, so they can outlive consent
-- without retaining push addresses or keys.
CREATE TABLE l_schedule_push_outcomes (
  notice_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('attempted', 'accepted', 'failed')),
  attempted_at TEXT NOT NULL,
  PRIMARY KEY (notice_id, device_id)
);

INSERT INTO l_schedule_push_outcomes (notice_id, device_id, state, attempted_at)
  SELECT notice_id, device_id, state, attempted_at FROM l_schedule_push_deliveries;
DROP TABLE l_schedule_push_deliveries;
ALTER TABLE l_schedule_push_outcomes RENAME TO l_schedule_push_deliveries;
