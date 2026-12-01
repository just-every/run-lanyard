CREATE TABLE l_payroll_passkeys (
  operator_id TEXT NOT NULL REFERENCES oa_operators(id),
  staff_id TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  PRIMARY KEY (operator_id, staff_id, rp_id)
);

CREATE TABLE l_payroll_passkey_challenges (
  session_id TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'export')),
  staff_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, purpose)
);
