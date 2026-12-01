CREATE TABLE l_partner_webhooks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  owner_version INTEGER NOT NULL,
  label TEXT NOT NULL,
  site TEXT NOT NULL,
  endpoint_host TEXT NOT NULL,
  sealed_receiver TEXT,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  request_id TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  UNIQUE(owner_id, request_id)
);
CREATE INDEX l_partner_webhooks_site ON l_partner_webhooks(site) WHERE revoked_at IS NULL;

CREATE TABLE l_partner_webhook_deliveries (
  subscription_id TEXT NOT NULL REFERENCES l_partner_webhooks(id),
  event_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  week TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','retrying','delivered','failed','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  last_attempt_at INTEGER,
  last_http_status INTEGER,
  last_error TEXT,
  claim_id TEXT,
  PRIMARY KEY(subscription_id, event_id)
);
CREATE INDEX l_partner_webhook_due ON l_partner_webhook_deliveries(next_attempt_at)
  WHERE status IN ('pending','sending','retrying');
CREATE INDEX l_partner_webhook_recent ON l_partner_webhook_deliveries(subscription_id, created_at DESC);
