import { code, enumValue, hex, iso, need, pageInput, present, shape, words } from '../storage/shape.mjs';
import { statusOf } from './releases.mjs';

function releaseOf(s, id) {
  return present(s.get('SELECT * FROM release WHERE id=?', code(id)), '没有所指的正式结论');
}

function receiptOf(s, id) {
  return present(s.get('SELECT * FROM result_receipt WHERE id=?', code(id)), '没有该正式签收');
}

function receiver(s, release, actor) {
  const file = s.file(release.case_id);
  const round = s.round(file.round_id);
  s.operator(actor, ['intake'], round.school_id);
  need(file.representative === actor, 'release_receipt_scope', '只有原材料经办人可以签收或处理结论');
  return file;
}

export function acceptRelease(s, raw, ctx) {
  shape(raw, ['kind', 'release', 'seal', 'purpose']);
  const release = releaseOf(s, raw.release);
  const file = receiver(s, release, ctx.actor);
  need(statusOf(release, file, ctx.now) === 'current' && hex(raw.seal) === release.seal,
    'release_receipt', '只有匹配的现行结论可办正式签收');
  need(!s.get('SELECT id FROM result_receipt WHERE release_id=?', release.id), 'receipt_exists', '该结论已正式签收');
  const purpose = enumValue(raw.purpose, ['teaching', 'discussion']);
  s.run('INSERT INTO result_receipt VALUES (?,?,?,?,?,?,?)', ctx.id, release.id, file.id, ctx.actor, ctx.now, purpose, release.seal);
  return { receipt: ctx.id, release: release.id, seal: release.seal, purpose, status: 'received' };
}

function blockedUsage(row) {
  return row.restricted_at !== null || row.superseded_at !== null;
}

export function respondToRestriction(s, raw, ctx) {
  shape(raw, ['kind', 'receipt', 'resolution', 'successor', 'note']);
  const receipt = receiptOf(s, raw.receipt);
  const release = releaseOf(s, receipt.release_id);
  const file = receiver(s, release, ctx.actor);
  need(blockedUsage(release) && receipt.seal === release.seal &&
    !s.get('SELECT id FROM receipt_response WHERE receipt_id=?', receipt.id),
  'receipt_response', '这笔实际签收没有尚待处置的使用限制');
  const resolution = enumValue(raw.resolution, ['removed', 'replaced']);
  if (resolution === 'replaced') {
    const next = releaseOf(s, raw.successor);
    need(next.case_id === file.id && next.predecessor === release.id && statusOf(next, file, ctx.now) === 'current' &&
      s.get('SELECT id FROM result_receipt WHERE release_id=? AND representative=?', next.id, ctx.actor),
    'receipt_replacement', '须先正式签收指定的适用更正，再登记替用');
  } else {
    need(raw.successor === null, 'receipt_replacement', '停用处置不指定更正件');
  }
  s.run('INSERT INTO receipt_response VALUES (?,?,?,?,?,?,?)', ctx.id, receipt.id, ctx.actor, ctx.now,
    resolution, raw.successor, words(raw.note, 500));
  return { receipt: receipt.id, release: release.id, resolution, successor: raw.successor };
}

export function receiptInbox(s, raw, ctx) {
  shape(raw, ['round'], ['after', 'limit']);
  const round = s.round(code(raw.round));
  const who = s.operator(ctx.actor, ['intake', 'auditor']);
  need(who.role === 'auditor' || who.school_id === round.school_id, 'operator_scope', '没有此轮签收范围');
  const { after, limit } = pageInput(raw);
  const rows = s.all(`SELECT r.*,l.restricted_at,l.superseded_at,l.restriction,c.label,
    p.resolution,p.successor,p.at AS handled_at FROM result_receipt r
    JOIN release l ON l.id=r.release_id JOIN case_file c ON c.id=r.case_id
    LEFT JOIN receipt_response p ON p.receipt_id=r.id
    WHERE c.round_id=? AND r.id>? AND (?='auditor' OR r.representative=?)
    ORDER BY r.id LIMIT ?`, round.id, after ?? '', who.role, ctx.actor, limit + 1);
  return { round: round.id, receipts: rows.slice(0, limit).map((row) => ({
    receipt: row.id, release: row.release_id, label: row.label, purpose: row.purpose,
    receivedAt: iso(row.at), needsAction: !row.resolution && blockedUsage(row), reason: row.restriction,
    response: row.resolution ? { resolution: row.resolution, successor: row.successor, at: iso(row.handled_at) } : null,
  })), next: rows.length > limit ? rows[limit - 1].id : null };
}
