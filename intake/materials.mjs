import { active, code, digest, enumValue, hex, iso, list, need, pageInput, shape, unique, utc, words } from '../storage/shape.mjs';
import { alias } from '../storage/signatures.mjs';
import { packed } from '../storage/store.mjs';

export const segments = ['goal', 'student-work', 'assistance', 'checking'];

export function itemLabel(s, file) {
  return alias(s.desk().alias_key, 'material', file.round_id, file.id, file.digest);
}

export function storeMaterial(s, raw, ctx) {
  shape(raw, ['kind', 'round', 'participant', 'excerpts', 'conflictSchools']);
  const round = s.round(code(raw.round));
  s.operator(ctx.actor, ['intake'], round.school_id);
  need(active(round.starts, round.intake_ends, ctx.now), 'intake_phase', '本轮没有开放正式收件');
  const colleague = code(raw.participant);
  const excerpts = shape(raw.excerpts, segments);
  const contents = Object.fromEntries(segments.map((item) => [item, words(excerpts[item], 1800)]));
  const conflictSchools = unique(list(raw.conflictSchools, 0, 30, (id) => s.school(code(id)).id)).sort();
  need(!conflictSchools.includes(round.school_id), 'intake_conflict', '本校自动回避，无需重复登记');
  const materialHash = digest(contents);
  const label = itemLabel(s, { round_id: round.id, id: ctx.id, digest: materialHash });
  s.run(`INSERT INTO case_file (id,round_id,participant,representative,label,digest,materials,conflicts,created_at,status)
         VALUES (?,?,?,?,?,?,?,?,?,'sealed')`, ctx.id, round.id, colleague, ctx.actor, label,
  materialHash, packed(contents), packed(conflictSchools), ctx.now);
  return { case: ctx.id, label, material: materialHash, state: 'sealed' };
}

export function grantConsent(s, raw, ctx) {
  shape(raw, ['kind', 'case', 'material', 'fields', 'until']);
  const file = s.file(code(raw.case));
  const round = s.round(file.round_id);
  s.operator(ctx.actor, ['intake'], round.school_id);
  need(file.status === 'sealed' && file.digest === hex(raw.material) && ctx.now < round.review_ends,
    'material_consent', '只有原封存件可以取得一次正式复核同意');
  const fields = unique(list(raw.fields, 2, segments.length, (name) => enumValue(name, segments))).sort();
  need(fields.includes('goal') && fields.includes('student-work'), 'consent_minimum', '正式复核至少需要目标与本人办理摘录');
  const until = utc(raw.until);
  need(ctx.now < until && until <= round.review_ends, 'consent_window', '同意有效期超出本轮评阅窗口');
  s.run(`UPDATE case_file SET status='consented',consent_operator=?,consent_at=?,allowed_fields=?,consent_until=? WHERE id=?`,
    ctx.actor, ctx.now, packed(fields), until, file.id);
  return { case: file.id, label: file.label, fields, until: raw.until, state: 'consented' };
}

export function withdrawConsent(s, raw, ctx) {
  const file = s.file(code(raw.case));
  const round = s.round(file.round_id);
  s.operator(ctx.actor, ['intake'], round.school_id);
  need(file.status === 'consented', 'material_consent', '没有仍可撤回的材料同意');
  s.run(`UPDATE case_file SET status='withdrawn',withdrawn_at=?,withdrawal_reason=? WHERE id=?`,
    ctx.now, words(raw.reason, 400), file.id);
  return file;
}

export function approvedFields(file, fields, now) {
  need(file.status === 'consented' && active(file.consent_at, file.consent_until, now),
    'material_unavailable', '材料未取得当前可用的复核同意');
  const allowed = JSON.parse(file.allowed_fields);
  need(fields.every((field) => allowed.includes(field)), 'material_scope', '摘录超出此次复核同意');
  return fields;
}

export function authorizedExcerpt(s, file, fields, now) {
  approvedFields(file, fields, now);
  const source = JSON.parse(file.materials);
  need(digest(source) === file.digest && itemLabel(s, file) === file.label,
    'material_integrity', '封存材料或盲评编号不一致');
  return Object.fromEntries(fields.map((field) => [field, source[field]]));
}

export function listCases(s, raw, ctx) {
  shape(raw, ['round'], ['after', 'limit']);
  const round = s.round(code(raw.round));
  const who = s.operator(ctx.actor, ['chair', 'intake', 'auditor']);
  need(who.role === 'auditor' || who.school_id === round.school_id, 'operator_scope', '没有此学校的台账权限');
  const { after, limit } = pageInput(raw);
  const rows = s.all(`SELECT id,label,participant,status,created_at,consent_until FROM case_file
    WHERE round_id=? AND id>? ORDER BY id LIMIT ?`, round.id, after ?? '', limit + 1);
  const more = rows.length > limit;
  return { round: round.id, cases: rows.slice(0, limit).map((row) => ({
    case: row.id, label: row.label, state: row.status,
    participant: who.role === 'chair' ? null : row.participant,
    stored: iso(row.created_at), until: row.consent_until === null ? null : iso(row.consent_until),
  })), next: more ? rows[limit - 1].id : null };
}
