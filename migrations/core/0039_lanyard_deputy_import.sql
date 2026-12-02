ALTER TABLE l_staff ADD COLUMN deputy_availability INTEGER NOT NULL DEFAULT 0 CHECK(deputy_availability IN (0,1));

CREATE TABLE l_deputy_imports (
 fingerprint TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL,
 source_digest TEXT NOT NULL UNIQUE,
 receipt TEXT NOT NULL CHECK(json_valid(receipt))
);
CREATE TABLE l_deputy_originals (
 fingerprint TEXT NOT NULL REFERENCES l_deputy_imports(fingerprint),
 part INTEGER NOT NULL,
 content TEXT NOT NULL,
 PRIMARY KEY(fingerprint,part)
);
CREATE TABLE l_deputy_sources (
 installation TEXT NOT NULL,
 resource TEXT NOT NULL,
 source_id INTEGER NOT NULL,
 digest TEXT NOT NULL,
 target_id TEXT NOT NULL,
 PRIMARY KEY(installation,resource,source_id)
);
CREATE INDEX l_deputy_sources_target ON l_deputy_sources(target_id);
