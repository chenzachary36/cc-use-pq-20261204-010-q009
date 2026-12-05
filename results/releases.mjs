import { code, digest, iso, need, present, same, shape, words } from '../storage/shape.mjs';
import { alias } from '../storage/signatures.mjs';
import { packed } from '../storage/store.mjs';
import { approvedFields } from '../intake/materials.mjs';
import { authenticOpinion } from '../panels/opinions.mjs';
import { closeDue, liveSeats } from '../panels/seats.mjs';

export function qualifiedOpinions(s, id) {
  return s.all(`SELECT o.* FROM opinion o JOIN reviewer_key k ON k.id=o.credential
    WHERE o.case_id=? AND o.disputed_at IS NULL AND (k.closure IS NULL OR k.closure<>'suspect') ORDER BY o.id`, id);
}

function aggregate(items) {
  const ready = items.filter((item) => item.verdict === 'ready').length;
  const revise = items.length - ready;
  return { ready, revise, verdict: ready === revise ? null : ready > revise ? 'ready' : 'revise' };
}

function visibleItem(s, round, file, opinion) {
  return {
    label: alias(s.desk().alias_key, 'opinion', round.id, file.id, opinion.id),
    verdict: opinion.verdict, evidence: authenticOpinion(s, opinion),
  };
}

export function publish(s, raw, ctx) {
  shape(raw, ['kind', 'case', 'predecessor', 'note']);
  const file = s.file(code(raw.case));
  const round = s.round(file.round_id);
  s.operator(ctx.actor, ['chair'], round.school_id);
  approvedFields(file, [], ctx.now);
  need(round.intake_ends <= ctx.now && ctx.now < round.review_ends, 'release_window', '收件结束后才可出具复核结论');
  closeDue(s, round.id, ctx.now);
  need(!liveSeats(s, file.id, ctx.now).some((row) => !['filed', 'committed'].includes(row.phase)),
    'review_open', '仍有实际获准办理的评阅席位');
  const prior = s.get('SELECT * FROM release WHERE case_id=? AND superseded_at IS NULL', file.id);
  need((prior?.id ?? null) === raw.predecessor && (!prior || prior.restricted_at !== null),
    'release_prior', '更正需要当前受限的原结论，不能跳过或分叉');
  const opinions = qualifiedOpinions(s, file.id);
  need(opinions.length >= round.quorum && new Set(opinions.map((row) => row.school_id)).size === opinions.length,
    'review_quorum', '合格独立机构数量不足');
  const tally = aggregate(opinions);
  need(tally.verdict !== null, 'review_split', '目前独立意见没有多数结论');
  const body = { round: round.id, label: file.label, material: file.digest, predecessor: prior?.id ?? null,
    issuedAt: iso(ctx.now), tally, opinions: opinions.map((row) => visibleItem(s, round, file, row)),
    note: words(raw.note, 500) };
  const seal = digest(body);
  s.run(`INSERT INTO release (id,case_id,predecessor,issued_at,chair,body,seal) VALUES (?,?,?,?,?,?,?)`,
    ctx.id, file.id, raw.predecessor, ctx.now, ctx.actor, packed(body), seal);
  for (const row of opinions) s.run('INSERT INTO endorsement VALUES (?,?)', ctx.id, row.id);
  if (prior) s.run('UPDATE release SET superseded_at=? WHERE id=?', ctx.now, prior.id);
  return { release: ctx.id, body, seal };
}

export function statusOf(row, file, now) {
  if (row.superseded_at !== null) return 'superseded';
  if (row.restricted_at !== null || file.status === 'withdrawn') return 'restricted';
  if (now >= file.consent_until) return 'archived';
  return 'current';
}

export function releasePacket(s, raw, ctx) {
  shape(raw, ['release']);
  const row = present(s.get('SELECT * FROM release WHERE id=?', code(raw.release)), '没有该复核结论');
  const file = s.file(row.case_id);
  const round = s.round(file.round_id);
  const who = s.operator(ctx.actor, ['chair', 'intake', 'auditor']);
  need(who.role === 'auditor' || who.school_id === round.school_id, 'operator_scope', '没有此结论的经办范围');
  return { release: row.id, seal: row.seal, body: JSON.parse(row.body), status: statusOf(row, file, ctx.now) };
}

export function verifyRelease(s, raw, ctx) {
  shape(raw, ['packet']);
  shape(raw.packet, ['release', 'seal', 'body']);
  const row = present(s.get('SELECT * FROM release WHERE id=?', code(raw.packet.release)), '没有该复核结论');
  const who = s.operator(ctx.actor, ['chair', 'intake', 'auditor']);
  const file = s.file(row.case_id);
  const round = s.round(file.round_id);
  need(who.role === 'auditor' || who.school_id === round.school_id, 'operator_scope', '没有此结论的经办范围');
  const body = JSON.parse(row.body);
  need(raw.packet.seal === row.seal && same(raw.packet.body, body) && digest(body) === row.seal &&
    body.label === file.label && body.material === file.digest && body.round === round.id &&
    body.issuedAt === iso(row.issued_at) && body.predecessor === row.predecessor,
  'release_proof', '带来的结论不符合当初的签发');
  const opinions = s.all(`SELECT o.* FROM endorsement e JOIN opinion o ON o.id=e.opinion_id
    WHERE e.release_id=? ORDER BY o.id`, row.id);
  need(opinions.length >= round.quorum && new Set(opinions.map((item) => item.school_id)).size === opinions.length &&
    opinions.every((item) => item.case_id === file.id && item.school_id !== round.school_id && item.filed_at <= row.issued_at) &&
    same(aggregate(opinions), body.tally) &&
    same(opinions.map((item) => visibleItem(s, round, file, item)), body.opinions),
  'release_sources', '签发所用的实际评阅材料与冻结结论不符');
  const status = statusOf(row, file, ctx.now);
  return { release: row.id, authentic: true, current: status === 'current', status, considered: opinions.length,
    reason: row.restriction, verdict: body.tally.verdict };
}
