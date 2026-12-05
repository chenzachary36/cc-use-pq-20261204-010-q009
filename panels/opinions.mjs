import { code, digest, enumValue, hex, iso, need, present, shape, words } from '../storage/shape.mjs';
import { base64, prove } from '../storage/signatures.mjs';
import { packed } from '../storage/store.mjs';
import { accessContext, disclosureBody } from './access.mjs';
import { seatProof } from './seats.mjs';

const verdicts = ['ready', 'revise'];

export function ballotBody(s, row, file, basis, verdict, explanation, request) {
  return { desk: s.desk().id, assignment: row.id, label: file.label, credential: row.credential,
    scope: row.scope_digest, observation: basis.id, received: basis.contents_digest, verdict, explanation, request };
}

export function commitmentBody(s, row, file, basis, ballot, request) {
  return { desk: s.desk().id, assignment: row.id, label: file.label, credential: row.credential,
    scope: row.scope_digest, observation: basis.id, received: basis.contents_digest, commitment: ballot, request };
}

export function revealBody(s, row, commit, request) {
  return { desk: s.desk().id, assignment: row.id, commitment: commit.id, ballot: commit.ballot, request };
}

export function commitDeadline(row, round) {
  return row.invited_at < round.commit_ends ? Math.min(row.due_at, round.commit_ends) : row.due_at;
}

export function commitOpinion(s, raw, ctx) {
  shape(raw, ['kind', 'assignment', 'disclosure', 'commitment', 'envelope']);
  const { row, key, file } = accessContext(s, raw.assignment, ctx, ['opened', 'committed']);
  const round = s.round(row.round_id);
  need(ctx.now < commitDeadline(row, round), 'commit_window', '共同承诺截止或席位办理期限已过，不能补记承诺');
  const basis = present(s.get('SELECT * FROM disclosure WHERE id=? AND assignment_id=?', code(raw.disclosure), row.id),
    '须先实际领取该席位的授权摘录');
  const ballot = hex(raw.commitment);
  const proof = prove(raw.envelope, 'commit', key.public_key, commitmentBody(s, row, file, basis, ballot, ctx.id));
  const replaced = s.get('SELECT id FROM commitment WHERE assignment_id=? AND superseded_at IS NULL', row.id)?.id ?? null;
  s.run('UPDATE commitment SET superseded_at=? WHERE assignment_id=? AND superseded_at IS NULL', ctx.now, row.id);
  s.run(`INSERT INTO commitment (id,assignment_id,case_id,credential,school_id,committed_at,basis,ballot,proof)
    VALUES (?,?,?,?,?,?,?,?,?)`, ctx.id, row.id, file.id, key.id, key.school_id, ctx.now, basis.id, ballot,
  packed(raw.envelope));
  s.run(`UPDATE assignment SET phase='committed' WHERE id=?`, row.id);
  return { commitment: ctx.id, assignment: row.id, ballot, replaced, proof, revealAfter: iso(round.commit_ends) };
}

export function revealOpinion(s, raw, ctx) {
  shape(raw, ['kind', 'assignment', 'commitment', 'verdict', 'explanation', 'nonce', 'envelope']);
  const row = s.assignment(code(raw.assignment));
  need(row.reviewer === ctx.actor && row.phase === 'committed', 'assignment_scope', '此评阅人当前没有可揭示的承诺');
  const round = s.round(row.round_id);
  need(round.commit_ends <= ctx.now && ctx.now < round.review_ends, 'reveal_window', '未到或已过本轮揭示时期');
  const commit = present(s.get('SELECT * FROM commitment WHERE id=? AND assignment_id=?', code(raw.commitment), row.id),
    '没有这份意见承诺');
  need(commit.superseded_at === null, 'commitment_superseded', '该承诺已在截止前被合规重试替换');
  const key = s.credential(commit.credential);
  const file = s.file(row.case_id);
  const basis = present(s.get('SELECT * FROM disclosure WHERE id=? AND assignment_id=?', commit.basis, row.id),
    '缺少承诺对应的领取回证');
  const verdict = enumValue(raw.verdict, verdicts);
  const explanation = words(raw.explanation, 800);
  base64(raw.nonce, 16, 64);
  const sealed = { ...ballotBody(s, row, file, basis, verdict, explanation, commit.id), nonce: raw.nonce };
  need(digest(sealed) === commit.ballot, 'reveal_mismatch', '揭示的原件与承诺摘要不符');
  const proof = prove(raw.envelope, 'reveal', key.public_key, revealBody(s, row, commit, ctx.id));
  const disputed = key.closure === 'suspect';
  s.run(`INSERT INTO opinion (id,assignment_id,case_id,credential,school_id,filed_at,revealed_at,basis,commitment,
    nonce,verdict,explanation,proof,disputed_at,dispute_reason) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ctx.id, row.id, file.id, key.id, key.school_id, commit.committed_at, ctx.now, basis.id, commit.id, raw.nonce,
  verdict, explanation, packed(raw.envelope), disputed ? ctx.now : null, disputed ? key.closure_note : null);
  s.run(`UPDATE assignment SET phase='filed',final_at=? WHERE id=?`, commit.committed_at, row.id);
  return { opinion: ctx.id, assignment: row.id, received: true, proof, state: disputed ? 'disputed' : 'accepted' };
}

export function authenticCommitment(s, commit) {
  const row = s.assignment(commit.assignment_id);
  const file = s.file(commit.case_id);
  const key = s.credential(commit.credential);
  const round = s.round(row.round_id);
  const basis = present(s.get('SELECT * FROM disclosure WHERE id=? AND assignment_id=?', commit.basis, row.id),
    '承诺缺少对应的领取回证');
  need(commit.credential === row.credential && commit.school_id === row.school_id && commit.case_id === row.case_id &&
    row.opened_at !== null && row.opened_at <= basis.created_at && basis.created_at <= commit.committed_at &&
    commit.committed_at < commitDeadline(row, round) &&
    (commit.superseded_at === null || commit.committed_at <= commit.superseded_at),
  'archived_commitment', '承诺与当时身份、领取记录或期限不一致');
  return prove(JSON.parse(commit.proof), 'commit', key.public_key,
    commitmentBody(s, row, file, basis, commit.ballot, commit.id));
}

export function authenticOpinion(s, opinion) {
  const row = s.assignment(opinion.assignment_id);
  const file = s.file(row.case_id);
  const key = s.credential(row.credential);
  const round = s.round(row.round_id);
  const commit = present(s.get('SELECT * FROM commitment WHERE id=?', opinion.commitment), '缺少承诺记录');
  const basis = present(s.get('SELECT * FROM disclosure WHERE id=? AND assignment_id=?', opinion.basis, row.id),
    '缺少被评阅人签署的摘录回证');
  const fields = JSON.parse(row.fields);
  const source = JSON.parse(file.materials);
  const consent = JSON.parse(file.allowed_fields ?? '[]');
  const sealed = { ...ballotBody(s, row, file, basis, opinion.verdict, opinion.explanation, commit.id),
    nonce: opinion.nonce };
  const historicalAuthority = file.consent_at !== null && file.consent_at <= row.invited_at &&
    opinion.filed_at < file.consent_until && (file.withdrawn_at === null || opinion.filed_at <= file.withdrawn_at) &&
    round.starts <= row.invited_at && opinion.filed_at < commitDeadline(row, round) &&
    (key.closed_at === null || opinion.filed_at <= key.closed_at) &&
    fields.every((field) => consent.includes(field) && Object.hasOwn(source, field)) &&
    fields.includes('goal') && fields.includes('student-work') && fields.length === new Set(fields).size &&
    JSON.parse(key.topics).includes(round.topic);
  const excerpt = Object.fromEntries(fields.map((name) => [name, source[name]]));
  need(historicalAuthority && file.round_id === round.id && key.school_id !== round.school_id &&
    !JSON.parse(file.conflicts).includes(key.school_id) && file.participant !== key.reviewer &&
    row.phase === 'filed' && file.id === opinion.case_id && key.id === opinion.credential &&
    commit.assignment_id === row.id && commit.case_id === file.id && commit.credential === key.id &&
    commit.school_id === opinion.school_id && commit.basis === basis.id && commit.committed_at === opinion.filed_at &&
    commit.superseded_at === null && commit.ballot === digest(sealed) &&
    row.reviewer === key.reviewer && row.school_id === key.school_id && key.school_id === opinion.school_id &&
    row.invited_at <= row.opened_at && row.opened_at < row.accept_ends &&
    key.starts <= row.opened_at && opinion.filed_at < key.ends &&
    row.opened_at <= basis.created_at && basis.created_at <= opinion.filed_at && opinion.filed_at < row.due_at &&
    round.commit_ends <= opinion.revealed_at && opinion.revealed_at < round.review_ends &&
    opinion.filed_at <= opinion.revealed_at &&
    row.final_at === opinion.filed_at && digest(source) === file.digest &&
    digest({ material: file.digest, fields }) === row.scope_digest &&
    digest(excerpt) === hex(basis.contents_digest), 'archived_opinion', '判定与当时身份、摘录、受理或期限不一致');
  prove(JSON.parse(commit.proof), 'commit', key.public_key, commitmentBody(s, row, file, basis, commit.ballot, commit.id));
  prove(JSON.parse(row.opening), 'open', key.public_key, seatProof(s, file, row));
  prove(JSON.parse(basis.proof), 'disclose', key.public_key, disclosureBody(s, row, file, { id: basis.id }));
  return prove(JSON.parse(opinion.proof), 'reveal', key.public_key, revealBody(s, row, commit, opinion.id));
}

export function opinionProof(s, raw, ctx) {
  shape(raw, ['opinion']);
  s.operator(ctx.actor, ['auditor']);
  const row = present(s.get('SELECT * FROM opinion WHERE id=?', code(raw.opinion)), '没有这份评阅意见');
  return { opinion: row.id, credential: row.credential, commitment: row.commitment, signed: iso(row.filed_at),
    revealed: iso(row.revealed_at), verified: true, digest: authenticOpinion(s, row),
    state: row.disputed_at === null ? 'accepted' : 'disputed' };
}
