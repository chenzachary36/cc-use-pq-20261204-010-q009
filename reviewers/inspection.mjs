import { code, iso, need, present, shape } from '../storage/shape.mjs';
import { prove } from '../storage/signatures.mjs';
import { scopeIdentity } from './credentials.mjs';

export function credentialHistory(s, raw, ctx) {
  shape(raw, ['reviewer']);
  s.operator(ctx.actor, ['auditor', 'registrar', 'approver']);
  const rows = s.all('SELECT * FROM reviewer_key WHERE reviewer=? ORDER BY revision', code(raw.reviewer));
  return rows.map((row) => ({
    ...scopeIdentity(row), credential: row.id, revision: row.revision, closure: row.closure,
    closedAt: row.closed_at === null ? null : iso(row.closed_at),
  }));
}

export function enrollmentProof(s, raw, ctx) {
  shape(raw, ['credential']);
  s.operator(ctx.actor, ['auditor']);
  const row = s.credential(code(raw.credential));
  const candidate = present(s.get('SELECT * FROM candidate WHERE id=?', row.candidate_id), '没有凭据的签发材料');
  need(candidate.decision === 'accepted' && candidate.reviewer === row.reviewer &&
    candidate.school_id === row.school_id && candidate.fingerprint === row.fingerprint && candidate.registrar !== candidate.approver && row.starts >= candidate.starts,
  'archived_identity', '签发凭据与独立验收材料不一致');
  const expected = { desk: s.desk().id, invitation: candidate.id, ...scopeIdentity(candidate),
    previous: candidate.prior, challenge: candidate.invite, expires: iso(candidate.expires) };
  const signed = JSON.parse(candidate.proof);
  const proofHash = prove(signed, 'enrollment', row.public_key, expected);
  return { credential: row.id, invitation: candidate.id, approver: candidate.approver,
    verified: true, proof: proofHash, status: row.closure ?? 'issued' };
}
