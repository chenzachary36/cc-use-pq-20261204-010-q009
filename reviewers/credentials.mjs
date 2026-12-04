import { randomBytes } from 'node:crypto';
import { active, code, enumValue, interval, iso, list, need, present, shape, unique, words } from '../storage/shape.mjs';
import { fingerprint, prove } from '../storage/signatures.mjs';
import { packed } from '../storage/store.mjs';

const day = 86_400_000;
export const topics = ['research', 'writing', 'presentation', 'experiment'];

export function latestCredential(s, reviewer) {
  return s.get('SELECT * FROM reviewer_key WHERE reviewer=? ORDER BY revision DESC LIMIT 1', reviewer);
}

export function scopeIdentity(row) {
  return { reviewer: row.reviewer, school: row.school_id, topics: JSON.parse(row.topics),
    fingerprint: row.fingerprint, starts: iso(row.starts), ends: iso(row.ends) };
}

function inviteBody(s, row) {
  return { desk: s.desk().id, invitation: row.id, ...scopeIdentity(row),
    previous: row.prior, challenge: row.invite, expires: iso(row.expires) };
}

function candidate(s, id, now) {
  const row = present(s.get('SELECT * FROM candidate WHERE id=?', code(id)), '没有此邀请');
  need(!row.decision && now < row.expires, 'enrollment_closed', '邀请已经处置或超过办理期限');
  return row;
}

export function invite(s, raw, ctx) {
  shape(raw, ['kind', 'reviewer', 'school', 'topics', 'publicKey', 'starts', 'ends', 'previous']);
  s.operator(ctx.actor, ['registrar']);
  const reviewer = code(raw.reviewer);
  need(!s.get('SELECT id FROM operator WHERE id=?', reviewer), 'reviewer_id', '评阅人代号须独立于工作人员');
  const school = s.school(code(raw.school));
  const selected = unique(list(raw.topics, 1, topics.length, (value) => enumValue(value, topics))).sort();
  const keyTag = fingerprint(raw.publicKey);
  need(!s.get('SELECT id FROM candidate WHERE fingerprint=?', keyTag), 'key_reuse', '此钥匙已经用于一次身份邀请');
  const latest = latestCredential(s, reviewer);
  need((latest?.id ?? null) === raw.previous && (!latest || latest.school_id === school.id),
    'identity_lineage', '须对应原评阅人机构及最近一次凭据');
  need(!s.get('SELECT id FROM candidate WHERE reviewer=? AND decision IS NULL AND expires>?', reviewer, ctx.now),
    'invite_pending', '该评阅人已有待办理邀请');
  const { starts, ends } = interval(raw.starts, raw.ends, ctx.now, ctx.now + 100 * day, 90 * day);
  const row = { id: ctx.id, reviewer, school_id: school.id, public_key: raw.publicKey, fingerprint: keyTag,
    topics: packed(selected), starts, ends, expires: Math.min(ends, ctx.now + day),
    invite: randomBytes(24).toString('base64url'), registrar: ctx.actor, prior: latest?.id ?? null };
  s.run(`INSERT INTO candidate (id,reviewer,school_id,public_key,fingerprint,topics,starts,ends,expires,invite,registrar,prior)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, row.id, reviewer, school.id, raw.publicKey, keyTag, row.topics,
    starts, ends, row.expires, row.invite, ctx.actor, row.prior);
  return inviteBody(s, row);
}

export function proveCandidate(s, raw, ctx) {
  shape(raw, ['kind', 'invitation', 'envelope']);
  const row = candidate(s, raw.invitation, ctx.now);
  need(ctx.actor === row.reviewer && row.proof === null, 'enrollment_proof', '只有受邀评阅人可以确认一次持有证明');
  prove(raw.envelope, 'enrollment', row.public_key, inviteBody(s, row));
  s.run('UPDATE candidate SET proof=?, proof_at=? WHERE id=?', packed(raw.envelope), ctx.now, row.id);
  return { invitation: row.id, reviewer: row.reviewer, proved: true };
}

export function decideCandidate(s, raw, ctx) {
  shape(raw, ['kind', 'invitation', 'decision', 'reason']);
  s.operator(ctx.actor, ['approver']);
  const row = candidate(s, raw.invitation, ctx.now);
  const decision = enumValue(raw.decision, ['accepted', 'returned']);
  const reason = words(raw.reason, 400);
  need(row.registrar !== ctx.actor, 'enrollment_independence', '须由独立人员验收');
  if (decision === 'accepted') {
    need(row.proof !== null, 'enrollment_proof', '须已核对该评阅人的实际持有');
    const prior = latestCredential(s, row.reviewer);
    need((prior?.id ?? null) === row.prior && (!prior || prior.closed_at !== null || ctx.now >= prior.ends),
      'credential_current', '上一代凭据尚可办理或身份链已改变');
    const starts = Math.max(ctx.now, row.starts);
    need(starts < row.ends, 'credential_window', '此凭据已没有有效窗口');
    if (prior?.closed_at === null) {
      s.run(`UPDATE reviewer_key SET closed_at=?, closure='retired', closure_note=?, closure_actor=? WHERE id=?`,
        prior.ends, '任期结束，由新凭据接续', ctx.actor, prior.id);
    }
    s.run(`INSERT INTO reviewer_key (id,candidate_id,reviewer,school_id,public_key,fingerprint,topics,starts,ends,revision)
      VALUES (?,?,?,?,?,?,?,?,?,?)`, ctx.id, row.id, row.reviewer, row.school_id, row.public_key, row.fingerprint, row.topics,
    starts, row.ends, (prior?.revision ?? 0) + 1);
  }
  s.run('UPDATE candidate SET decision=?,approver=?,decided_at=?,reason=? WHERE id=?',
    decision, ctx.actor, ctx.now, reason, row.id);
  return { invitation: row.id, decision, credential: decision === 'accepted' ? ctx.id : null };
}

export function eligible(s, id, topic, now) {
  const row = s.credential(code(id));
  need(row.closed_at === null && active(row.starts, row.ends, now) && JSON.parse(row.topics).includes(topic),
    'reviewer_ineligible', '评阅人凭据的期限、方向或状态不允许此次办理');
  return row;
}

export function closeCredential(s, id, mode, reason, ctx) {
  s.operator(ctx.actor, ['approver']);
  const row = s.credential(code(id));
  enumValue(mode, ['retired', 'suspect']);
  need(row.closure === null || (row.closure === 'retired' && mode === 'suspect'),
    'credential_closed', '凭据已经处于等同或更严的状态');
  s.run('UPDATE reviewer_key SET closed_at=?,closure=?,closure_note=?,closure_actor=? WHERE id=?',
    row.closed_at ?? ctx.now, mode, words(reason, 600), ctx.actor, row.id);
  return row;
}
