import { code, digest, enumValue, hex, iso, need, present, shape, words } from '../storage/shape.mjs';
import { prove } from '../storage/signatures.mjs';
import { packed } from '../storage/store.mjs';
import { accessContext, disclosureBody } from './access.mjs';
import { seatProof } from './seats.mjs';

const verdicts = ['ready', 'revise'];

export function ballotBody(s, row, file, basis, verdict, explanation, request) {
  return { desk: s.desk().id, assignment: row.id, label: file.label, credential: row.credential,
    scope: row.scope_digest, observation: basis.id, received: basis.contents_digest, verdict, explanation, request };
}

export function fileOpinion(s, raw, ctx) {
  shape(raw, ['kind', 'assignment', 'disclosure', 'verdict', 'explanation', 'envelope']);
  const { row, key, file } = accessContext(s, raw.assignment, ctx, ['opened']);
  const basis = present(s.get('SELECT * FROM disclosure WHERE id=? AND assignment_id=?', code(raw.disclosure), row.id),
    '须先实际领取该席位的授权摘录');
  const verdict = enumValue(raw.verdict, verdicts);
  const explanation = words(raw.explanation, 800);
  const expected = ballotBody(s, row, file, basis, verdict, explanation, ctx.id);
  const proof = prove(raw.envelope, 'opinion', key.public_key, expected);
  s.run(`INSERT INTO opinion (id,assignment_id,case_id,credential,school_id,filed_at,basis,verdict,explanation,proof)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, ctx.id, row.id, file.id, key.id, key.school_id, ctx.now, basis.id,
  verdict, explanation, packed(raw.envelope));
  s.run(`UPDATE assignment SET phase='filed',final_at=? WHERE id=?`, ctx.now, row.id);
  return { opinion: ctx.id, assignment: row.id, received: true, proof };
}

export function authenticOpinion(s, opinion) {
  const row = s.assignment(opinion.assignment_id);
  const file = s.file(row.case_id);
  const key = s.credential(row.credential);
  const round = s.round(row.round_id);
  const basis = present(s.get('SELECT * FROM disclosure WHERE id=? AND assignment_id=?', opinion.basis, row.id),
    '缺少被评阅人签署的摘录回证');
  const fields = JSON.parse(row.fields);
  const source = JSON.parse(file.materials);
  const consent = JSON.parse(file.allowed_fields ?? '[]');
  const historicalAuthority = file.consent_at !== null && file.consent_at <= row.invited_at &&
    opinion.filed_at < file.consent_until && (file.withdrawn_at === null || opinion.filed_at <= file.withdrawn_at) &&
    round.starts <= row.invited_at && opinion.filed_at < round.review_ends &&
    (key.closed_at === null || opinion.filed_at <= key.closed_at) &&
    fields.every((field) => consent.includes(field) && Object.hasOwn(source, field)) &&
    fields.includes('goal') && fields.includes('student-work') && fields.length === new Set(fields).size &&
    JSON.parse(key.topics).includes(round.topic);
  const excerpt = Object.fromEntries(fields.map((name) => [name, source[name]]));
  need(historicalAuthority && file.round_id === round.id && key.school_id !== round.school_id &&
    !JSON.parse(file.conflicts).includes(key.school_id) && file.participant !== key.reviewer &&
    row.phase === 'filed' && file.id === opinion.case_id && key.id === opinion.credential &&
    row.reviewer === key.reviewer && row.school_id === key.school_id && key.school_id === opinion.school_id &&
    row.invited_at <= row.opened_at && row.opened_at < row.accept_ends &&
    key.starts <= row.opened_at && opinion.filed_at < key.ends &&
    row.opened_at <= basis.created_at && basis.created_at <= opinion.filed_at && opinion.filed_at < row.due_at &&
    row.final_at === opinion.filed_at && digest(source) === file.digest &&
    digest({ material: file.digest, fields }) === row.scope_digest &&
    digest(excerpt) === hex(basis.contents_digest), 'archived_opinion', '判定与当时身份、摘录、受理或期限不一致');
  prove(JSON.parse(row.opening), 'open', key.public_key, seatProof(s, file, row));
  prove(JSON.parse(basis.proof), 'disclose', key.public_key, disclosureBody(s, row, file, { id: basis.id }));
  const expected = ballotBody(s, row, file, basis, opinion.verdict, opinion.explanation, opinion.id);
  return prove(JSON.parse(opinion.proof), 'opinion', key.public_key, expected);
}

export function opinionProof(s, raw, ctx) {
  shape(raw, ['opinion']);
  s.operator(ctx.actor, ['auditor']);
  const row = present(s.get('SELECT * FROM opinion WHERE id=?', code(raw.opinion)), '没有这份评阅意见');
  return { opinion: row.id, credential: row.credential, signed: iso(row.filed_at),
    verified: true, digest: authenticOpinion(s, row),
    state: row.disputed_at === null ? 'accepted' : 'disputed' };
}
