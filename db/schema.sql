-- Lab Management Portal — SQLite schema

CREATE TABLE IF NOT EXISTS tests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    price REAL NOT NULL,
    default_specimen_id INTEGER REFERENCES specimen_types(id),
    times_ordered INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS parameters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    unit TEXT,
    normal_range TEXT
);

CREATE TABLE IF NOT EXISTS patients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    age INTEGER,
    gender TEXT,
    contact TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS visits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    pin TEXT NOT NULL UNIQUE,
    discount REAL NOT NULL DEFAULT 0,
    total_amount REAL NOT NULL DEFAULT 0,
    paid_amount REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending', -- pending | completed
    referred_by TEXT,
    specimen TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS visit_tests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visit_id INTEGER NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
    test_id INTEGER NOT NULL REFERENCES tests(id),
    price_at_time REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_requests (
    request_id TEXT PRIMARY KEY NOT NULL COLLATE NOCASE,
    visit_id INTEGER NOT NULL REFERENCES visits(id),
    amount_minor INTEGER NOT NULL CHECK (amount_minor > 0)
);

CREATE TABLE IF NOT EXISTS visit_creation_requests (
    request_id TEXT PRIMARY KEY NOT NULL,
    request_hash TEXT NOT NULL,
    visit_id INTEGER NOT NULL UNIQUE REFERENCES visits(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visit_id INTEGER NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
    parameter_id INTEGER NOT NULL REFERENCES parameters(id),
    value TEXT
);

-- Helper table to track daily PIN sequence (YYMMDD-XXXX)
CREATE TABLE IF NOT EXISTS pin_counters (
    day_key TEXT PRIMARY KEY, -- e.g. '260912'
    counter INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS report_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    settings_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS specimen_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS referral_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_parameters_test_id ON parameters(test_id);
CREATE INDEX IF NOT EXISTS idx_visits_patient_id ON visits(patient_id);
CREATE INDEX IF NOT EXISTS idx_visits_status ON visits(status);
CREATE INDEX IF NOT EXISTS idx_visit_tests_visit_id ON visit_tests(visit_id);
CREATE INDEX IF NOT EXISTS idx_results_visit_id ON results(visit_id);
CREATE INDEX IF NOT EXISTS idx_patients_name ON patients(name);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

-- Audit identities deliberately have no foreign keys: account/entity deletion
-- must never delete history. No historical events are synthesized on upgrade.
CREATE TABLE IF NOT EXISTS audit_events (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    occurred_at TEXT NOT NULL,
    action TEXT NOT NULL,
    actor_type TEXT NOT NULL CHECK (actor_type IN ('admin', 'local_operator')),
    admin_user_id INTEGER,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome = 'success'),
    metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json)),
    CHECK ((actor_type = 'admin' AND admin_user_id IS NOT NULL) OR
           (actor_type = 'local_operator' AND admin_user_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_audit_date ON audit_events(occurred_at, sequence);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_events(action, sequence);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'Audit events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_events
BEGIN SELECT RAISE(ABORT, 'Audit events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_replace BEFORE INSERT ON audit_events
WHEN EXISTS (SELECT 1 FROM audit_events WHERE event_id = NEW.event_id OR sequence = NEW.sequence)
BEGIN SELECT RAISE(ABORT, 'Audit events are append-only'); END;



-- Migration history is populated only by the migration runner.
CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY CHECK (version > 0),
    name TEXT NOT NULL UNIQUE,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL
);

ALTER TABLE tests ADD COLUMN retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1));
ALTER TABLE parameters ADD COLUMN retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1));

CREATE TABLE visit_patient_history (
    visit_id INTEGER PRIMARY KEY REFERENCES visits(id),
    name TEXT NOT NULL,
    age INTEGER,
    gender TEXT,
    contact TEXT,
    reconstructed INTEGER NOT NULL CHECK (reconstructed IN (0, 1))
);

CREATE TABLE visit_test_history (
    visit_test_id INTEGER PRIMARY KEY REFERENCES visit_tests(id),
    name TEXT NOT NULL
);

CREATE TABLE visit_parameter_history (
    visit_test_id INTEGER NOT NULL REFERENCES visit_tests(id),
    parameter_id INTEGER NOT NULL REFERENCES parameters(id),
    name TEXT NOT NULL,
    unit TEXT,
    normal_range TEXT,
    PRIMARY KEY (visit_test_id, parameter_id)
) WITHOUT ROWID;

CREATE TRIGGER capture_visit_patient AFTER INSERT ON visits BEGIN
    INSERT INTO visit_patient_history (visit_id, name, age, gender, contact, reconstructed)
    SELECT NEW.id, p.name, p.age, p.gender, p.contact, 0 FROM patients p WHERE p.id = NEW.patient_id;
END;

CREATE TRIGGER capture_ordered_test AFTER INSERT ON visit_tests BEGIN
    INSERT INTO visit_test_history (visit_test_id, name)
    SELECT NEW.id, t.name FROM tests t WHERE t.id = NEW.test_id;
    INSERT INTO visit_parameter_history (visit_test_id, parameter_id, name, unit, normal_range)
    SELECT NEW.id, p.id, p.name, p.unit, p.normal_range FROM parameters p WHERE p.test_id = NEW.test_id AND p.retired = 0;
END;

CREATE TABLE lab_clock (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    timezone TEXT NOT NULL
);
ALTER TABLE visits ADD COLUMN business_date TEXT;
ALTER TABLE visits ADD COLUMN recorded_timezone TEXT NOT NULL DEFAULT 'UTC';
CREATE INDEX idx_visits_business_date ON visits(business_date);

ALTER TABLE parameters ADD COLUMN clinical_definition TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(clinical_definition));
ALTER TABLE visit_parameter_history ADD COLUMN clinical_definition TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(clinical_definition));
DROP TRIGGER capture_ordered_test;
CREATE TRIGGER capture_ordered_test AFTER INSERT ON visit_tests BEGIN
    INSERT INTO visit_test_history (visit_test_id, name)
    SELECT NEW.id, t.name FROM tests t WHERE t.id = NEW.test_id;
    INSERT INTO visit_parameter_history (visit_test_id, parameter_id, name, unit, normal_range, clinical_definition)
    SELECT NEW.id, p.id, p.name, p.unit, p.normal_range, p.clinical_definition FROM parameters p WHERE p.test_id = NEW.test_id AND p.retired = 0;
END;

ALTER TABLE users ADD COLUMN can_verify INTEGER NOT NULL DEFAULT 0 CHECK (can_verify IN (0, 1));
ALTER TABLE visits ADD COLUMN review_state TEXT NOT NULL DEFAULT 'draft'
    CHECK (review_state IN ('draft', 'pending_verification', 'approved', 'rejected', 'legacy'));
ALTER TABLE visits ADD COLUMN review_revision INTEGER NOT NULL DEFAULT 0 CHECK (review_revision >= 0);

CREATE INDEX idx_visits_review_state ON visits(review_state, id);
CREATE TABLE clinical_contributors (
    visit_id INTEGER NOT NULL REFERENCES visits(id),
    admin_id INTEGER NOT NULL,
    PRIMARY KEY (visit_id, admin_id)
);
CREATE TABLE clinical_revisions (
    visit_id INTEGER NOT NULL REFERENCES visits(id),
    revision INTEGER NOT NULL CHECK (revision > 0),
    values_json TEXT NOT NULL CHECK (json_valid(values_json) AND json_type(values_json) = 'array'),
    submitted_at TEXT NOT NULL,
    author_id INTEGER,
    author_name TEXT,
    reason TEXT,
    PRIMARY KEY (visit_id, revision)
);
CREATE TABLE clinical_decisions (
    visit_id INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('approved','rejected')),
    reason TEXT CHECK (decision != 'rejected' OR (reason IS NOT NULL AND length(trim(reason)) > 0)),
    verifier_id INTEGER NOT NULL,
    verifier_name TEXT NOT NULL,
    decided_at TEXT NOT NULL,
    PRIMARY KEY (visit_id, revision),
    FOREIGN KEY (visit_id, revision) REFERENCES clinical_revisions(visit_id, revision)
);
CREATE TRIGGER clinical_revisions_no_update BEFORE UPDATE ON clinical_revisions
BEGIN SELECT RAISE(ABORT, 'Clinical history is append-only'); END;
CREATE TRIGGER clinical_revisions_no_delete BEFORE DELETE ON clinical_revisions
BEGIN SELECT RAISE(ABORT, 'Clinical history is append-only'); END;
CREATE TRIGGER clinical_revisions_no_replace BEFORE INSERT ON clinical_revisions
WHEN EXISTS (SELECT 1 FROM clinical_revisions WHERE visit_id = NEW.visit_id AND revision = NEW.revision)
BEGIN SELECT RAISE(ABORT, 'Clinical history is append-only'); END;
CREATE TRIGGER clinical_decisions_no_update BEFORE UPDATE ON clinical_decisions
BEGIN SELECT RAISE(ABORT, 'Clinical history is append-only'); END;
CREATE TRIGGER clinical_decisions_no_delete BEFORE DELETE ON clinical_decisions
BEGIN SELECT RAISE(ABORT, 'Clinical history is append-only'); END;
CREATE TRIGGER clinical_decisions_no_replace BEFORE INSERT ON clinical_decisions
WHEN EXISTS (SELECT 1 FROM clinical_decisions WHERE visit_id = NEW.visit_id AND revision = NEW.revision)
BEGIN SELECT RAISE(ABORT, 'Clinical history is append-only'); END;
CREATE TRIGGER clinical_contributors_no_update BEFORE UPDATE ON clinical_contributors
BEGIN SELECT RAISE(ABORT, 'Clinical history is append-only'); END;
CREATE TRIGGER clinical_contributors_no_delete BEFORE DELETE ON clinical_contributors
BEGIN SELECT RAISE(ABORT, 'Clinical history is append-only'); END;
CREATE TRIGGER clinical_contributors_no_replace BEFORE INSERT ON clinical_contributors
WHEN EXISTS (SELECT 1 FROM clinical_contributors WHERE visit_id = NEW.visit_id AND admin_id = NEW.admin_id)
BEGIN SELECT RAISE(ABORT, 'Clinical history is append-only'); END;

-- Payment ledger (schema 7).
CREATE TABLE payment_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visit_id INTEGER NOT NULL REFERENCES visits(id),
    kind TEXT NOT NULL CHECK (kind IN ('opening_balance', 'collection', 'payment_correction', 'discount_correction')),
    delta_minor INTEGER NOT NULL CHECK (delta_minor BETWEEN -9007199254740991 AND 9007199254740991 AND delta_minor != 0),
    previous_minor INTEGER,
    occurred_at TEXT,
    business_date TEXT,
    recorded_timezone TEXT,
    actor_type TEXT CHECK (actor_type IN ('local_operator','admin')),
    admin_id INTEGER,
    admin_name TEXT,
    request_id TEXT UNIQUE REFERENCES payment_requests(request_id),
    reason TEXT,
    CHECK ((actor_type = 'admin' AND admin_id IS NOT NULL AND admin_name IS NOT NULL)
        OR (actor_type IS NOT 'admin' AND admin_id IS NULL AND admin_name IS NULL)),
    CHECK ((kind = 'opening_balance' AND occurred_at IS NULL AND business_date IS NULL AND recorded_timezone IS NULL
        AND actor_type IS NULL AND request_id IS NULL AND previous_minor IS NULL AND reason IS NULL)
        OR (kind = 'collection' AND delta_minor > 0 AND actor_type IS NOT NULL AND occurred_at IS NOT NULL
        AND business_date IS NOT NULL AND recorded_timezone IS NOT NULL AND request_id IS NOT NULL AND previous_minor IS NULL AND reason IS NULL)
        OR (kind IN ('payment_correction','discount_correction') AND actor_type IS 'admin' AND occurred_at IS NOT NULL
        AND business_date IS NOT NULL AND recorded_timezone IS NOT NULL AND request_id IS NULL AND previous_minor IS NOT NULL
        AND reason IS NOT NULL AND length(trim(reason)) BETWEEN 1 AND 500))
) STRICT;
CREATE UNIQUE INDEX idx_payment_ledger_opening ON payment_ledger(visit_id) WHERE kind = 'opening_balance';
CREATE INDEX idx_payment_ledger_visit ON payment_ledger(visit_id, id);
CREATE INDEX idx_payment_ledger_date ON payment_ledger(business_date, kind) WHERE business_date IS NOT NULL;
CREATE TRIGGER payment_ledger_no_update BEFORE UPDATE ON payment_ledger
BEGIN SELECT RAISE(ABORT, 'Payment ledger is append-only'); END;
CREATE TRIGGER payment_ledger_no_delete BEFORE DELETE ON payment_ledger
BEGIN SELECT RAISE(ABORT, 'Payment ledger is append-only'); END;
CREATE TRIGGER payment_ledger_no_replace BEFORE INSERT ON payment_ledger
WHEN EXISTS (SELECT 1 FROM payment_ledger WHERE id = NEW.id OR request_id = NEW.request_id
    OR (kind = 'opening_balance' AND NEW.kind = 'opening_balance' AND visit_id = NEW.visit_id))
BEGIN SELECT RAISE(ABORT, 'Payment ledger is append-only'); END;

-- Collection pagination indexes (schema 8).
CREATE INDEX idx_visits_created_id ON visits(COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', created_at), ''), id);
CREATE INDEX idx_visits_status_created_id ON visits(status, COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', created_at), ''), id);
CREATE INDEX idx_visits_patient_created_id ON visits(patient_id, COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', created_at), ''), id);
CREATE INDEX idx_patients_created_id ON patients(COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', created_at), ''), id);
CREATE INDEX idx_tests_retired_name_id ON tests(retired, name, id);
CREATE INDEX idx_visits_recorded_day ON visits(COALESCE(business_date, date(created_at)));

CREATE TABLE inventory_items (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    category TEXT NOT NULL COLLATE NOCASE,
    unit TEXT NOT NULL,
    minimum_minor INTEGER NOT NULL CHECK(minimum_minor BETWEEN 0 AND 1000000000),
    archived_at TEXT
) STRICT;

CREATE TABLE inventory_batches (
    id INTEGER PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES inventory_items(id),
    batch_number TEXT NOT NULL COLLATE NOCASE,
    expiry_date TEXT,
    quantity_minor INTEGER NOT NULL DEFAULT 0 CHECK(quantity_minor BETWEEN 0 AND 1000000000),
    UNIQUE(item_id, batch_number)
) STRICT;

CREATE TABLE inventory_movements (
    id INTEGER PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    request_hash TEXT NOT NULL,
    batch_id INTEGER NOT NULL REFERENCES inventory_batches(id),
    kind TEXT NOT NULL CHECK(kind IN ('receipt', 'consumption', 'adjustment')),
    delta_minor INTEGER NOT NULL CHECK(delta_minor BETWEEN -1000000000 AND 1000000000 AND
        ((kind = 'receipt' AND delta_minor > 0) OR (kind = 'consumption' AND delta_minor < 0) OR
        (kind = 'adjustment' AND delta_minor <> 0))),
    balance_minor INTEGER NOT NULL CHECK(balance_minor BETWEEN 0 AND 1000000000),
    reason TEXT NOT NULL CHECK(length(trim(reason)) > 0),
    admin_user_id INTEGER NOT NULL,
    admin_username TEXT NOT NULL,
    occurred_at TEXT NOT NULL
) STRICT;
CREATE INDEX inventory_movements_batch ON inventory_movements(batch_id, id);

CREATE TRIGGER inventory_movements_no_update BEFORE UPDATE ON inventory_movements
BEGIN SELECT RAISE(ABORT, 'Inventory movements are immutable'); END;
CREATE TRIGGER inventory_movements_no_delete BEFORE DELETE ON inventory_movements
BEGIN SELECT RAISE(ABORT, 'Inventory movements are immutable'); END;
CREATE TRIGGER inventory_movements_no_replace BEFORE INSERT ON inventory_movements
WHEN EXISTS (SELECT 1 FROM inventory_movements WHERE id = NEW.id OR request_id = NEW.request_id)
BEGIN SELECT RAISE(ABORT, 'Inventory movements are immutable'); END;
