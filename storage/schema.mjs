export const schema = `
CREATE TABLE IF NOT EXISTS desk (
  single INTEGER PRIMARY KEY CHECK (single = 1),
  id TEXT NOT NULL UNIQUE,
  alias_key TEXT NOT NULL,
  established INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS school (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS operator (
  id TEXT PRIMARY KEY,
  school_id TEXT REFERENCES school(id),
  role TEXT NOT NULL CHECK (role IN ('registrar','approver','intake','chair','auditor')),
  CHECK ((role IN ('intake','chair')) = (school_id IS NOT NULL))
) STRICT;
CREATE TABLE IF NOT EXISTS candidate (
  id TEXT PRIMARY KEY,
  reviewer TEXT NOT NULL,
  school_id TEXT NOT NULL REFERENCES school(id),
  public_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL UNIQUE,
  topics TEXT NOT NULL,
  starts INTEGER NOT NULL,
  ends INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  invite TEXT NOT NULL UNIQUE,
  registrar TEXT NOT NULL REFERENCES operator(id),
  prior TEXT,
  proof TEXT,
  proof_at INTEGER,
  decision TEXT CHECK (decision IN ('accepted','returned')),
  approver TEXT REFERENCES operator(id),
  decided_at INTEGER,
  reason TEXT,
  CHECK (starts < ends AND expires <= ends)
) STRICT;
CREATE TABLE IF NOT EXISTS reviewer_key (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL UNIQUE REFERENCES candidate(id),
  reviewer TEXT NOT NULL,
  school_id TEXT NOT NULL REFERENCES school(id),
  public_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL UNIQUE,
  topics TEXT NOT NULL,
  starts INTEGER NOT NULL,
  ends INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  closed_at INTEGER,
  closure TEXT CHECK (closure IN ('retired','suspect')),
  closure_note TEXT,
  closure_actor TEXT REFERENCES operator(id),
  UNIQUE (reviewer, revision),
  CHECK (starts < ends)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS one_current_key ON reviewer_key(reviewer) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS round (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES school(id),
  title TEXT NOT NULL,
  topic TEXT NOT NULL,
  starts INTEGER NOT NULL,
  intake_ends INTEGER NOT NULL,
  commit_ends INTEGER NOT NULL,
  review_ends INTEGER NOT NULL,
  quorum INTEGER NOT NULL,
  seat_cap INTEGER NOT NULL,
  reviewer_cap INTEGER NOT NULL,
  lease_ms INTEGER NOT NULL,
  chair TEXT NOT NULL REFERENCES operator(id),
  CHECK (starts < intake_ends AND intake_ends < commit_ends AND commit_ends < review_ends),
  CHECK (quorum <= seat_cap)
) STRICT;
CREATE TABLE IF NOT EXISTS case_file (
  id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES round(id),
  participant TEXT NOT NULL,
  representative TEXT NOT NULL REFERENCES operator(id),
  label TEXT NOT NULL,
  digest TEXT NOT NULL,
  materials TEXT NOT NULL,
  conflicts TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sealed','consented','withdrawn')),
  consent_operator TEXT REFERENCES operator(id),
  consent_at INTEGER,
  allowed_fields TEXT,
  consent_until INTEGER,
  withdrawn_at INTEGER,
  withdrawal_reason TEXT,
  UNIQUE (round_id, label)
) STRICT;
CREATE TABLE IF NOT EXISTS assignment (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES case_file(id),
  round_id TEXT NOT NULL REFERENCES round(id),
  credential TEXT NOT NULL REFERENCES reviewer_key(id),
  reviewer TEXT NOT NULL,
  school_id TEXT NOT NULL REFERENCES school(id),
  chair TEXT NOT NULL REFERENCES operator(id),
  invited_at INTEGER NOT NULL,
  accept_ends INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  challenge TEXT NOT NULL,
  scope_digest TEXT NOT NULL,
  fields TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('offered','opened','committed','filed','released','expired','blocked')),
  opened_at INTEGER,
  opening TEXT,
  final_at INTEGER,
  termination TEXT,
  CHECK (invited_at < accept_ends AND accept_ends <= due_at)
) STRICT;
CREATE INDEX IF NOT EXISTS panel_seats ON assignment(case_id, phase, school_id);
CREATE INDEX IF NOT EXISTS reviewer_load ON assignment(round_id, reviewer, phase, due_at);
CREATE TABLE IF NOT EXISTS disclosure (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignment(id),
  created_at INTEGER NOT NULL,
  contents_digest TEXT NOT NULL,
  proof TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS commitment (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignment(id),
  case_id TEXT NOT NULL REFERENCES case_file(id),
  credential TEXT NOT NULL REFERENCES reviewer_key(id),
  school_id TEXT NOT NULL REFERENCES school(id),
  committed_at INTEGER NOT NULL,
  basis TEXT NOT NULL,
  ballot TEXT NOT NULL,
  proof TEXT NOT NULL,
  superseded_at INTEGER
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS one_open_commitment ON commitment(assignment_id) WHERE superseded_at IS NULL;
CREATE INDEX IF NOT EXISTS case_commitments ON commitment(case_id, committed_at);
CREATE TABLE IF NOT EXISTS opinion (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL UNIQUE REFERENCES assignment(id),
  case_id TEXT NOT NULL REFERENCES case_file(id),
  credential TEXT NOT NULL REFERENCES reviewer_key(id),
  school_id TEXT NOT NULL REFERENCES school(id),
  filed_at INTEGER NOT NULL,
  revealed_at INTEGER NOT NULL,
  basis TEXT NOT NULL,
  commitment TEXT NOT NULL REFERENCES commitment(id),
  nonce TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('ready','revise')),
  explanation TEXT NOT NULL,
  proof TEXT NOT NULL,
  disputed_at INTEGER,
  dispute_reason TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS case_opinions ON opinion(case_id, disputed_at);
CREATE TABLE IF NOT EXISTS release (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES case_file(id),
  predecessor TEXT UNIQUE REFERENCES release(id),
  issued_at INTEGER NOT NULL,
  chair TEXT NOT NULL REFERENCES operator(id),
  body TEXT NOT NULL,
  seal TEXT NOT NULL,
  restricted_at INTEGER,
  restriction TEXT,
  superseded_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS release_history ON release(case_id, issued_at);
CREATE TABLE IF NOT EXISTS endorsement (
  release_id TEXT NOT NULL REFERENCES release(id),
  opinion_id TEXT NOT NULL REFERENCES opinion(id),
  PRIMARY KEY (release_id, opinion_id)
) STRICT;
CREATE TABLE IF NOT EXISTS result_receipt (
  id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL UNIQUE REFERENCES release(id),
  case_id TEXT NOT NULL REFERENCES case_file(id),
  representative TEXT NOT NULL REFERENCES operator(id),
  at INTEGER NOT NULL,
  purpose TEXT NOT NULL,
  seal TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS receipt_response (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL UNIQUE REFERENCES result_receipt(id),
  operator TEXT NOT NULL REFERENCES operator(id),
  at INTEGER NOT NULL,
  resolution TEXT NOT NULL CHECK (resolution IN ('removed','replaced')),
  successor TEXT REFERENCES release(id),
  note TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS journal (
  seq INTEGER PRIMARY KEY,
  request TEXT NOT NULL UNIQUE,
  operator TEXT NOT NULL,
  action TEXT NOT NULL,
  happened_at INTEGER NOT NULL,
  input_digest TEXT NOT NULL,
  outcome_digest TEXT NOT NULL,
  parent TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE
) STRICT;
CREATE TABLE IF NOT EXISTS repeatable_outcome (
  request TEXT PRIMARY KEY REFERENCES journal(request),
  outcome TEXT NOT NULL
) STRICT;
`;
