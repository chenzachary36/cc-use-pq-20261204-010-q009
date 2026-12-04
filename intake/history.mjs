import { code, digest, iso, need, shape } from '../storage/shape.mjs';
import { itemLabel } from './materials.mjs';
import { statusOf } from '../results/releases.mjs';

function once(values, message) {
  need(new Set(values).size === values.length, 'history_integrity', message);
}

function validateConsent(file, round, fields) {
  if (file.status === 'sealed') {
    need(file.consent_at === null && fields.length === 0 && file.withdrawn_at === null,
      'history_integrity', '未曾同意的材料却有办理状态');
    return;
  }
  need(file.consent_operator !== null && file.created_at <= file.consent_at && file.consent_at < file.consent_until &&
    file.consent_until <= round.review_ends && fields.includes('goal') && fields.includes('student-work') &&
    (file.status === 'withdrawn' ? file.withdrawn_at >= file.consent_at : file.withdrawn_at === null),
  'history_integrity', '材料同意或撤回与归档状态不符');
  once(fields, '同意范围内有重复摘录');
}

function assignmentHistory(s, file) {
  const slots = s.all('SELECT * FROM assignment WHERE case_id=? ORDER BY invited_at,id', file.id);
  return slots.map((row) => {
    const exposures = s.all('SELECT id,created_at FROM disclosure WHERE assignment_id=? ORDER BY created_at,id', row.id);
    need(exposures.every((entry) => row.opened_at !== null && row.opened_at <= entry.created_at &&
      entry.created_at < row.due_at && (file.withdrawn_at === null || entry.created_at <= file.withdrawn_at)),
    'history_integrity', '摘录记录与材料有效期不同');
    return { assignment: row.id, scope: row.scope_digest, credential: row.credential,
      started: row.opened_at === null ? null : iso(row.opened_at), state: row.phase,
      disclosures: exposures.length };
  });
}

function releaseHistory(s, file, now) {
  const editions = s.all('SELECT * FROM release WHERE case_id=? ORDER BY issued_at,id', file.id);
  const ids = new Set(editions.map((row) => row.id));
  const output = editions.map((row) => {
    need(row.predecessor === null || ids.has(row.predecessor), 'history_integrity', '结论的前版不属于此材料');
    const receipt = s.get('SELECT id, at FROM result_receipt WHERE release_id=?', row.id);
    return { release: row.id, previous: row.predecessor, at: iso(row.issued_at),
      seal: row.seal, status: statusOf(row, file, now),
      receipt: receipt ? { id: receipt.id, at: iso(receipt.at) } : null };
  });
  need(output.filter(({ previous }) => previous === null).length === Math.min(1, output.length) &&
    editions.filter(({ superseded_at }) => superseded_at === null).length === Math.min(1, output.length),
  'history_integrity', '材料的发行链不完整');
  return output;
}

export function caseHistory(s, raw, ctx) {
  shape(raw, ['case']);
  s.operator(ctx.actor, ['auditor']);
  const file = s.file(code(raw.case));
  const round = s.round(file.round_id);
  const contents = JSON.parse(file.materials);
  const fields = JSON.parse(file.allowed_fields ?? '[]');
  need(digest(contents) === file.digest && itemLabel(s, file) === file.label &&
    round.starts <= file.created_at && file.created_at < round.intake_ends, 'history_integrity', '封存身份或窗口不合');
  validateConsent(file, round, fields);
  return {
    case: file.id, label: file.label, material: file.digest, school: round.school_id, state: file.status,
    consent: file.consent_at === null ? null : { operator: file.consent_operator, at: iso(file.consent_at),
      until: iso(file.consent_until), fields, withdrawnAt: file.withdrawn_at === null ? null : iso(file.withdrawn_at) },
    assignments: assignmentHistory(s, file), releases: releaseHistory(s, file, ctx.now),
  };
}
