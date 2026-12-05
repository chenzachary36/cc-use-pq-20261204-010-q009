import { randomBytes } from 'node:crypto';
import { active, code, digest, iso, list, need, shape, unique, utc, words } from '../storage/shape.mjs';
import { packed } from '../storage/store.mjs';
import { approvedFields, segments } from '../intake/materials.mjs';
import { eligible } from '../reviewers/credentials.mjs';

export function closeDue(s, roundId, now) {
  const round = s.round(roundId);
  const stale = s.run(`UPDATE assignment SET phase='expired',final_at=?,termination='到期'
    WHERE round_id=? AND ((phase='offered' AND accept_ends<=?) OR (phase='opened' AND due_at<=?))`,
  now, roundId, now, now).changes;
  const unrevealed = s.run(`UPDATE assignment SET phase='expired',final_at=?,termination='承诺到期未揭示'
    WHERE round_id=? AND phase='committed' AND ?<=?`, now, roundId, round.review_ends, now).changes;
  return stale + unrevealed;
}

export function liveAssignment(row, now) {
  return row.phase === 'offered' ? now < row.accept_ends :
    ['opened', 'committed'].includes(row.phase) ? now < row.due_at : false;
}

export function liveSeats(s, file, now) {
  const rows = s.all(`SELECT a.*,o.disputed_at,r.review_ends AS round_ends FROM assignment a
    JOIN round r ON r.id=a.round_id
    LEFT JOIN opinion o ON o.assignment_id=a.id WHERE a.case_id=? ORDER BY a.id`, file);
  return rows.filter((row) => liveAssignment(row, now) ||
    (row.phase === 'committed' && now < row.round_ends) ||
    (row.phase === 'filed' && row.disputed_at === null));
}

export function blockAssignments(s, scope, value, reason, now) {
  const field = scope === 'case' ? 'case_id' : 'credential';
  const rows = s.all(`SELECT id FROM assignment WHERE ${field}=? AND phase IN ('offered','opened') ORDER BY id`, value);
  s.run(`UPDATE assignment SET phase='blocked',final_at=?,termination=?
    WHERE ${field}=? AND phase IN ('offered','opened')`, now, reason, value);
  return rows.map((row) => row.id);
}

export function addSeat(s, raw, ctx) {
  shape(raw, ['kind', 'case', 'credential', 'fields', 'acceptUntil']);
  const file = s.file(code(raw.case));
  const round = s.round(file.round_id);
  s.operator(ctx.actor, ['chair'], round.school_id);
  need(active(round.starts, round.review_ends, ctx.now), 'review_window', '本轮已结束或还没开始');
  const key = eligible(s, raw.credential, round.topic, ctx.now);
  need(key.school_id !== round.school_id && key.reviewer !== file.participant &&
    !JSON.parse(file.conflicts).includes(key.school_id), 'reviewer_conflict', '机构或主体须独立于材料及已登记回避关系');
  const fields = unique(list(raw.fields, 2, segments.length, (field) => {
    need(segments.includes(field), 'material_scope', '没有该摘录范围');
    return field;
  })).sort();
  need(fields.includes('goal') && fields.includes('student-work'), 'material_scope', '评阅席位须明确目标和本人办理摘录');
  approvedFields(file, fields, ctx.now);
  const acceptUntil = utc(raw.acceptUntil);
  const due = Math.min(ctx.now + round.lease_ms, round.review_ends, file.consent_until, key.ends);
  need(ctx.now < acceptUntil && acceptUntil < due, 'assignment_window', '接单窗口没有留下已授权的实际评阅时间');
  closeDue(s, round.id, ctx.now);
  const seats = liveSeats(s, file.id, ctx.now);
  need(seats.length < round.seat_cap, 'seat_capacity', '材料的独立评阅席位已满');
  need(!seats.some((seat) => seat.school_id === key.school_id || seat.reviewer === key.reviewer),
    'seat_independence', '同一机构或评阅人不能重复占用此材料席位');
  const { n } = s.get(`SELECT count(*) AS n FROM assignment WHERE round_id=? AND reviewer=?
    AND phase IN ('offered','opened')`, round.id, key.reviewer);
  need(n < round.reviewer_cap, 'reviewer_capacity', '此评阅人已有足量在途材料');
  need(!s.get(`SELECT id FROM release WHERE case_id=? AND restricted_at IS NULL AND superseded_at IS NULL`, file.id),
    'already_released', '本材料有仍适用的正式结论');
  const row = {
    id: ctx.id, case_id: file.id, round_id: round.id, credential: key.id, reviewer: key.reviewer,
    school_id: key.school_id, chair: ctx.actor, invited_at: ctx.now, accept_ends: acceptUntil, due_at: due,
    challenge: randomBytes(24).toString('base64url'), fields: packed(fields),
    scope_digest: digest({ material: file.digest, fields }),
  };
  s.run(`INSERT INTO assignment (id,case_id,round_id,credential,reviewer,school_id,chair,invited_at,accept_ends,due_at,
    challenge,scope_digest,fields,phase) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'offered')`,
  row.id, row.case_id, row.round_id, row.credential, row.reviewer, row.school_id, row.chair, row.invited_at,
  row.accept_ends, row.due_at, row.challenge, row.scope_digest, row.fields);
  return { assignment: row.id, reviewer: row.reviewer, acceptUntil: raw.acceptUntil, due: iso(due),
    handoff: seatProof(s, file, row) };
}

export function seatProof(s, file, row) {
  return { desk: s.desk().id, assignment: row.id, round: row.round_id, label: file.label,
    reviewer: row.reviewer, credential: row.credential, challenge: row.challenge,
    scope: row.scope_digest, acceptUntil: iso(row.accept_ends), due: iso(row.due_at) };
}

export function releaseSeat(s, raw, ctx) {
  shape(raw, ['kind', 'assignment', 'reason']);
  const row = s.assignment(code(raw.assignment));
  const round = s.round(row.round_id);
  s.operator(ctx.actor, ['chair'], round.school_id);
  need(liveAssignment(row, ctx.now), 'assignment_closed', '席位已经完成或停止办理');
  s.run(`UPDATE assignment SET phase='released',final_at=?,termination=? WHERE id=?`,
    ctx.now, words(raw.reason, 400), row.id);
  return { assignment: row.id, state: 'released', hadAccess: row.opened_at !== null };
}

export function expireRoundSeats(s, raw, ctx) {
  shape(raw, ['kind', 'round']);
  const round = s.round(code(raw.round));
  s.operator(ctx.actor, ['chair'], round.school_id);
  return { round: round.id, expired: closeDue(s, round.id, ctx.now) };
}
