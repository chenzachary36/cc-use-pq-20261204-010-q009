import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { at, assign, caseReady, collect, finishInput, openInput, opinion, recheck } from '../samples/workflow.mjs';
import { panel, refuseQuery, reject } from './support.mjs';

const receiptInput = (packet, purpose = 'teaching') =>
  ({ kind: 'accept-release', release: packet.release, seal: packet.seal, purpose });

const stopInput = (identity, mode = 'suspect') =>
  ({ kind: 'close-credential', credential: identity.credential, mode, reason: '凭据待独立核实' });

test('真实并列须另找独立机构，发布包冻结盲评票数并拒绝内容被替换', (t) => {
  const { book, anna, bai, cai } = panel(t);
  const one = assign(book, 'first', anna, 6);
  const two = assign(book, 'second', bai, 6);
  opinion(book, one, 7, 'ready');
  opinion(book, two, 8, 'revise');
  reject(book, 'chair', 'publish-result', 14, finishInput(), 'release_window');
  reject(book, 'chair', 'publish-result', 15, finishInput(), 'review_split');
  const docket = book.query('docket', { round: 'review' }, 15, 'chair');
  assert.equal(docket.entries[0].action, 'needs-another-school');
  const three = assign(book, 'third', cai, 15);
  reject(book, 'chair', 'publish-result', 16, finishInput(), 'review_open');
  opinion(book, three, 16, 'ready');
  assert.equal(book.query('docket', { round: 'review' }, 16).entries[0].action, 'ready-to-issue');
  const bundle = book.put('publish-result', 'chair', 16, finishInput());
  assert.deepEqual(bundle.body.tally, { ready: 2, revise: 1, verdict: 'ready' });
  const blob = JSON.stringify(bundle);
  for (const privateId of ['anna', 'bai', 'cai', 'north', 'east', 'south', 'participant-a']) assert.equal(blob.includes(privateId), false);
  const same = book.query('release', { release: 'publish-result' }, 16, 'intake');
  assert.equal(same.status, 'current');
  const proof = recheck(book, bundle, 16);
  assert.equal(proof.considered, 3);
  assert.equal(proof.authentic, true);
  const broken = structuredClone(bundle);
  broken.body.opinions[0].verdict = 'revise';
  refuseQuery(book, 'verify-release', 'auditor', 16, { packet: broken }, 'release_proof');
  reject(book, 'chair', 'another-release', 17, finishInput(), 'release_prior');
});

test('存疑的凭据阻止在途办理，只撤限确实使用原意见的结论并可补评', (t) => {
  const { book, anna, bai, cai } = panel(t, { members: [
    ['anna', 'north'], ['bai', 'east'], ['cai', 'south'], ['dan', 'west'], ['eve', 'river'],
  ] });
  caseReady(book, 'case-b', 5, undefined, { participant: 'participant-b' });
  caseReady(book, 'case-c', 5, undefined, { participant: 'participant-c' });
  const a1 = assign(book, 'seat-a1', anna, 6);
  const a2 = assign(book, 'seat-a2', bai, 6);
  const b1 = assign(book, 'seat-b1', cai, 6, 'case-b');
  opinion(book, a1, 7);
  opinion(book, b1, 7);
  opinion(book, a2, 7);
  const b2 = assign(book, 'seat-b2', bai, 7, 'case-b');
  const c1 = assign(book, 'seat-c1', anna, 7, 'case-c', { acceptUntil: 23 });
  opinion(book, b2, 8);
  const first = book.put('release-a', 'chair', 16, finishInput());
  const second = book.put('release-b', 'chair', 16, finishInput('case-b'));
  book.put('accept-a', 'intake', 17, receiptInput(first));
  book.put('accept-b', 'intake', 17, receiptInput(second, 'discussion'));
  const earlier = book.audit();
  const change = book.put('suspect', 'approver', 18, stopInput(anna));
  assert.deepEqual(change.limited, [first.release]);
  assert.deepEqual(change.stopped, [c1.assignment]);
  assert.deepEqual(change.disputed, ['opinion-seat-a1']);
  reject(book, 'anna', 'open-stale-seat', 18, openInput(c1), 'assignment_scope');
  assert.equal(recheck(book, first, 18).current, false);
  assert.equal(recheck(book, first, 18).authentic, true);
  assert.equal(recheck(book, second, 18).current, true);
  const inbox = book.query('receipt-inbox', { round: 'review' }, 18, 'intake').receipts;
  assert.deepEqual(inbox.map(({ receipt, needsAction }) => [receipt, needsAction]), [['accept-a', true], ['accept-b', false]]);
  const affected = book.query('opinion-proof', { opinion: 'opinion-seat-a1' }, 18);
  assert.equal(affected.state, 'disputed');
  assert.equal(affected.verified, true);
  reject(book, 'chair', 'new-release', 19, finishInput('case-a', first.release), 'review_quorum');
  const substitute = assign(book, 'substitute', cai, 19);
  opinion(book, substitute, 20);
  const corrected = book.put('new-release', 'chair', 21, finishInput('case-a', first.release));
  assert.equal(recheck(book, first, 21).status, 'superseded');
  assert.equal(recheck(book, corrected, 21).current, true);
  assert.equal(corrected.body.predecessor, first.release);
  const after = book.audit({ sequence: earlier.sequence, hash: earlier.hash });
  assert.equal(after.consistent, true);
  assert.equal(after.releases, 3);
});

test('计划退休保留已经成立的历史意见，不给原钥匙新的受理权', (t) => {
  const { book, anna, bai } = panel(t);
  const a = assign(book, 'seat-a', anna, 6);
  const b = assign(book, 'seat-b', bai, 6);
  opinion(book, a, 7);
  opinion(book, b, 7);
  caseReady(book, 'case-b', 8);
  const open = assign(book, 'seat-outstanding', anna, 9, 'case-b', { acceptUntil: 21 });
  collect(book, open, 10);
  const retired = book.put('retirement', 'approver', 11, stopInput(anna, 'retired'));
  assert.deepEqual(retired.stopped, [open.assignment]);
  assert.deepEqual(retired.disputed, []);
  assert.equal(book.query('opinion-proof', { opinion: 'opinion-seat-a' }, 11).state, 'accepted');
  const result = book.put('released', 'chair', 15, finishInput());
  assert.equal(recheck(book, result, 15).current, true);
  const later = book.put('later-suspect', 'approver', 16, stopInput(anna));
  assert.deepEqual(later.limited, [result.release]);
  assert.equal(book.query('opinion-proof', { opinion: 'opinion-seat-a' }, 16).state, 'disputed');
  assert.equal(book.query('reviewer-history', { reviewer: anna.reviewer }, 16)[0].closedAt, at(11));
});

test('签收和替用必须真实办理，撤限后保留原认领用途和更正证据', (t) => {
  const { book, anna, bai, cai } = panel(t);
  const a = assign(book, 'seat-a', anna, 6);
  const b = assign(book, 'seat-b', bai, 6);
  opinion(book, a, 7);
  opinion(book, b, 7);
  const first = book.put('released', 'chair', 15, finishInput());
  reject(book, 'another-intake', 'first-receipt', 15, receiptInput(first), 'release_receipt_scope');
  reject(book, 'intake', 'first-receipt', 15, { ...receiptInput(first), seal: '0'.repeat(64) }, 'release_receipt');
  book.put('first-receipt', 'intake', 15, receiptInput(first));
  reject(book, 'intake', 'duplicate-receipt', 15, receiptInput(first), 'receipt_exists');
  const remove = { kind: 'respond-to-restriction', receipt: 'first-receipt', resolution: 'removed',
    successor: null, note: '教学现场已撤除原稿' };
  reject(book, 'intake', 'not-needed', 15, remove, 'receipt_response');
  book.put('restricted', 'approver', 16, stopInput(anna));
  const replacement = assign(book, 'seat-replace', cai, 17);
  opinion(book, replacement, 18);
  const newer = book.put('reissued', 'chair', 19, finishInput('case-a', first.release));
  const replace = { ...remove, resolution: 'replaced', successor: newer.release };
  reject(book, 'intake', 'followup', 19, replace, 'receipt_replacement');
  book.put('accepted-new', 'intake', 20, receiptInput(newer, 'discussion'));
  assert.equal(book.put('followup', 'intake', 20, replace).successor, 'reissued');
  reject(book, 'intake', 'duplicate-followup', 20, replace, 'receipt_response');
  const digests = book.query('receipt-inbox', { round: 'review', limit: 1 }, 20, 'intake');
  assert.equal(digests.receipts[0].purpose, 'discussion');
  assert.equal(digests.next, 'accepted-new');
  const old = book.query('receipt-inbox', { round: 'review', after: digests.next }, 20, 'intake');
  assert.deepEqual(old.receipts[0].response, { resolution: 'replaced', successor: 'reissued', at: at(20) });
  assert.equal(old.receipts[0].needsAction, false);
  assert.equal(book.audit().consistent, true);
});

test('材料来源撤回限制已签发结果并允许实际收到的人确认撤除', (t) => {
  const { book, anna, bai } = panel(t);
  const a = assign(book, 'a', anna, 6);
  const b = assign(book, 'b', bai, 6);
  opinion(book, a, 7);
  opinion(book, b, 7);
  const release = book.put('published', 'chair', 16, finishInput());
  book.put('received', 'intake', 17, receiptInput(release));
  const update = book.put('withdrawn', 'intake', 18, { kind: 'withdraw-case', case: 'case-a', reason: '材料退出复核' });
  assert.deepEqual(update.limited, ['published']);
  assert.equal(recheck(book, release, 18).status, 'restricted');
  assert.equal(recheck(book, release, 18).authentic, true);
  reject(book, 'chair', 'bad-restoration', 18, finishInput('case-a', release.release), 'material_unavailable');
  assert.equal(book.query('receipt-inbox', { round: 'review' }, 18, 'another-intake').receipts.length, 0);
  const response = { kind: 'respond-to-restriction', receipt: 'received', resolution: 'removed',
    successor: null, note: '原结论已从本轮使用资料撤除' };
  reject(book, 'another-intake', 'replied', 19, response, 'release_receipt_scope');
  assert.equal(book.put('replied', 'intake', 19, response).resolution, 'removed');
  assert.equal(book.query('receipt-inbox', { round: 'review' }, 19, 'intake').receipts[0].needsAction, false);
  assert.equal(book.audit().consistent, true);
});

test('审计检查点可辨别流水与关系数据损坏，不把读取资料写进公共回证', (t) => {
  const { book, path, anna, bai } = panel(t);
  const a = assign(book, 'a', anna, 6);
  const b = assign(book, 'b', bai, 6);
  opinion(book, a, 7);
  opinion(book, b, 7);
  const anchor = book.audit();
  const bundle = book.put('published', 'chair', 15, finishInput());
  assert.equal(book.audit({ sequence: anchor.sequence, hash: anchor.hash }).releases, 1);
  const mismatch = book.call(['audit', 'auditor', '-'], { sequence: anchor.sequence, hash: '0'.repeat(64) });
  assert.equal(mismatch.answer.code, 'journal_anchor');
  const rows = book.events(anchor.sequence, 5);
  assert.equal(rows[0].action, 'publish');
  assert.equal(rows[0].seq, anchor.sequence + 1);
  const raw = new DatabaseSync(path);
  t.after(() => raw.close());
  const stored = raw.prepare('SELECT outcome FROM repeatable_outcome WHERE request=?').get('view-a').outcome;
  assert.equal(stored.includes('自行核对'), false);
  raw.prepare('UPDATE release SET seal=? WHERE id=?').run('0'.repeat(64), bundle.release);
  const damaged = book.call(['audit', 'auditor']);
  assert.equal(damaged.answer.code, 'release_integrity');
  raw.prepare('UPDATE release SET seal=? WHERE id=?').run(bundle.seal, bundle.release);
  assert.equal(book.audit().consistent, true);
  raw.prepare('UPDATE repeatable_outcome SET outcome=? WHERE request=?').run('{}', 'view-a');
  const missing = book.call(['audit', 'auditor']);
  assert.equal(missing.answer.code, 'journal_chain');
  const anonymous = book.call(['events', 'anna', '0', '20']);
  assert.equal(anonymous.answer.code, 'operator_scope');
});
