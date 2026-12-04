import { code, digest, iso, need, pageInput, shape } from '../storage/shape.mjs';
import { prove } from '../storage/signatures.mjs';
import { disclosureBody } from './access.mjs';
import { seatProof } from './seats.mjs';

export function accessHistory(s, raw, ctx) {
  shape(raw, ['assignment'], ['after', 'limit']);
  s.operator(ctx.actor, ['auditor']);
  const row = s.assignment(code(raw.assignment));
  const key = s.credential(row.credential);
  const file = s.file(row.case_id);
  const round = s.round(row.round_id);
  const { after, limit } = pageInput(raw);
  const fields = JSON.parse(row.fields);
  const contents = JSON.parse(file.materials);
  const scope = digest({ material: file.digest, fields });
  const disclosed = digest(Object.fromEntries(fields.map((field) => [field, contents[field]])));
  need(key.reviewer === row.reviewer && key.school_id === row.school_id &&
    key.school_id !== round.school_id && round.id === file.round_id && digest(contents) === file.digest &&
    row.scope_digest === scope && fields.every((field) => JSON.parse(file.allowed_fields ?? '[]').includes(field)),
  'custody_scope', '摘录保管记录失去对应的身份或范围');
  const accepted = row.opened_at !== null;
  if (accepted) {
    need(row.invited_at <= row.opened_at && row.opened_at < row.accept_ends &&
      row.opened_at >= key.starts && row.opened_at < key.ends, 'custody_time', '席位受理时间与凭据不符');
    prove(JSON.parse(row.opening), 'open', key.public_key, seatProof(s, file, row));
  }
  const rows = s.all(`SELECT * FROM disclosure WHERE assignment_id=? AND id>? ORDER BY id LIMIT ?`,
    row.id, after ?? '', limit + 1);
  const records = rows.slice(0, limit).map((entry) => {
    need(accepted && entry.created_at >= row.opened_at && entry.created_at < row.due_at &&
      (row.final_at === null || entry.created_at <= row.final_at) && entry.contents_digest === disclosed,
    'custody_disclosure', '摘录发放的内容及办理时间与原席位不合');
    const proof = prove(JSON.parse(entry.proof), 'disclose', key.public_key, disclosureBody(s, row, file, entry));
    return { disclosure: entry.id, at: iso(entry.created_at), proof, digest: disclosed };
  });
  return { assignment: row.id, label: file.label, credential: key.id, accepted, state: row.phase,
    disclosures: records, next: rows.length > limit ? rows[limit - 1].id : null };
}
