import { code, digest, iso, need, shape } from '../storage/shape.mjs';
import { prove } from '../storage/signatures.mjs';
import { packed } from '../storage/store.mjs';
import { approvedFields, authorizedExcerpt } from '../intake/materials.mjs';
import { eligible } from '../reviewers/credentials.mjs';
import { liveAssignment, seatProof } from './seats.mjs';

export function accessContext(s, assignment, ctx, phases) {
  const row = s.assignment(code(assignment));
  need(row.reviewer === ctx.actor && phases.includes(row.phase) && liveAssignment(row, ctx.now),
    'assignment_scope', '此评阅人当前没有本席位的相应办理权');
  const round = s.round(row.round_id);
  const key = eligible(s, row.credential, round.topic, ctx.now);
  const file = s.file(row.case_id);
  const fields = JSON.parse(row.fields);
  approvedFields(file, fields, ctx.now);
  need(row.scope_digest === digest({ material: file.digest, fields }), 'scope_integrity', '授权范围不匹配');
  return { row, round, key, file, fields };
}

export function openSeat(s, raw, ctx) {
  shape(raw, ['kind', 'assignment', 'envelope']);
  const { row, key, file } = accessContext(s, raw.assignment, ctx, ['offered']);
  const expected = seatProof(s, file, row);
  const proof = prove(raw.envelope, 'open', key.public_key, expected);
  s.run(`UPDATE assignment SET phase='opened',opened_at=?,opening=? WHERE id=?`,
    ctx.now, packed(raw.envelope), row.id);
  return { assignment: row.id, scope: row.scope_digest, due: iso(row.due_at), proof };
}

export function disclosureBody(s, row, file, ctx) {
  return { desk: s.desk().id, assignment: row.id, label: file.label,
    credential: row.credential, scope: row.scope_digest, request: ctx.id };
}

export function authorizeDisclosure(s, raw, ctx) {
  shape(raw, ['kind', 'assignment', 'envelope']);
  const view = accessContext(s, raw.assignment, ctx, ['opened']);
  const expected = disclosureBody(s, view.row, view.file, ctx);
  const proof = prove(raw.envelope, 'disclose', view.key.public_key, expected);
  const excerpts = authorizedExcerpt(s, view.file, view.fields, ctx.now);
  const content = digest(excerpts);
  s.run('INSERT INTO disclosure VALUES (?,?,?,?,?)', ctx.id, view.row.id, ctx.now, content, packed(raw.envelope));
  return { assignment: view.row.id, label: view.file.label, received: content, fields: view.fields, proof };
}

export function renderDisclosure(s, raw, ctx, receipt) {
  const view = accessContext(s, raw.assignment, ctx, ['opened']);
  const excerpts = authorizedExcerpt(s, view.file, view.fields, ctx.now);
  need(receipt.assignment === view.row.id && digest(excerpts) === receipt.received,
    'disclosure_integrity', '实际摘录与原接收材料不一致');
  return { ...receipt, excerpts };
}
