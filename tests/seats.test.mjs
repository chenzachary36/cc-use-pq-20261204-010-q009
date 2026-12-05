import assert from 'node:assert/strict';
import { test } from 'node:test';
import { at, assign, caseReady, collect, commitInput, openInput, pledge, readInput, reveal, revealInput, signed } from '../samples/workflow.mjs';
import { panel, refuseQuery, reject } from './support.mjs';

const seatInput = (credential, acceptUntil, file = 'case-a') => ({
  kind: 'add-seat', case: file, credential, fields: ['goal', 'student-work'], acceptUntil: at(acceptUntil),
});

test('同机构席位和评阅人负载互斥，但其他机构仍可受理', (t) => {
  const { book, anna, bai, cai } = panel(t, { members: [['anna', 'north'], ['bai', 'north'], ['cai', 'south']] });
  caseReady(book, 'case-b');
  const one = assign(book, 'first', anna, 6);
  reject(book, 'chair', 'same-school', 6, seatInput(bai.credential, 10), 'seat_independence');
  reject(book, 'chair', 'busy', 6, seatInput(anna.credential, 10, 'case-b'), 'reviewer_capacity');
  const capacity = book.query('availability', { case: 'case-b' }, 6, 'chair');
  assert.equal(capacity.candidates.find((entry) => entry.reviewer === 'anna').reason, 'reviewer-at-capacity');
  assert.equal(capacity.candidates.find((entry) => entry.reviewer === 'bai').assignable, true);
  const two = assign(book, 'second', cai, 6);
  assert.notEqual(one.handoff.credential, two.handoff.credential);
  const current = book.query('panel', { case: 'case-a' }, 6, 'chair');
  assert.equal(current.occupied, 2);
  assert.deepEqual(current.seats.map((entry) => entry.school), ['north', 'south']);
  const other = assign(book, 'other', bai, 6, 'case-b');
  assert.equal(other.handoff.reviewer, 'bai');
  assert.equal(book.audit().materials, 2);
});

test('席位涵盖范围受限，材料只在签名受理以后按获准摘录发放', (t) => {
  const { book, anna } = panel(t);
  const wrongScope = { ...seatInput(anna.credential, 10), fields: ['goal', 'student-work', 'assistance'] };
  reject(book, 'chair', 'bad-scope', 6, wrongScope, 'material_scope');
  reject(book, 'east-chair', 'wrong-operator', 6, seatInput(anna.credential, 10), 'operator_scope');
  const seat = assign(book, 'accepted-seat', anna, 6);
  reject(book, 'anna', 'no-open', 6, readInput(seat, 'no-open'), 'assignment_scope');
  reject(book, 'chair', 'not-the-reviewer', 6, openInput(seat), 'assignment_scope');
  const signedForAnother = { ...seat.handoff, assignment: 'different' };
  reject(book, 'anna', 'bad-open', 6, { ...openInput(seat), envelope: signed(seat.key, 'open', signedForAnother) }, 'proof_binding');
  book.put('correct-open', 'anna', 7, openInput(seat));
  const request = 'scoped-read';
  reject(book, 'anna', request, 7, readInput(seat, 'some-other-read'), 'proof_binding');
  const payload = readInput(seat, request);
  const first = book.submit(request, 'anna', 7, payload);
  assert.equal(first.repeated, false);
  assert.deepEqual(Object.keys(first.result.excerpts).sort(), ['goal', 'student-work']);
  assert.equal(first.result.label, seat.handoff.label);
  assert.match(first.result.received, /^[a-f0-9]{64}$/);
  assert.equal(first.result.excerpts.checking, undefined);
  const repeated = book.submit(request, 'anna', 7, payload);
  assert.equal(repeated.repeated, true);
  assert.equal(repeated.seq, first.seq);
  assert.deepEqual(repeated.result.excerpts, first.result.excerpts);
  const audit = book.query('access-history', { assignment: seat.assignment }, 7);
  assert.equal(audit.accepted, true);
  assert.equal(audit.disclosures.length, 1);
  assert.equal(audit.disclosures[0].digest, first.result.received);
  assert.equal(JSON.stringify(audit).includes(first.result.excerpts.goal), false);
});

test('释放与到期各自腾出名额，原已授权访问范围仍可历史核对', (t) => {
  const { book, anna, bai, cai } = panel(t, { members: [['anna', 'north'], ['bai', 'north'], ['cai', 'south']] });
  const original = assign(book, 'original', anna, 6, 'case-a', { acceptUntil: 8 });
  const existing = collect(book, original, 7);
  const expire = { kind: 'expire-round-seats', round: 'review' };
  const next = assign(book, 'to-expire', cai, 8, 'case-a', { acceptUntil: 9 });
  reject(book, 'cai', 'too-late', 9, openInput(next), 'assignment_scope');
  assert.equal(book.query('panel', { case: 'case-a' }, 9).seats.find((item) => item.assignment === 'to-expire').state, 'expired');
  assert.equal(book.put('reconcile', 'chair', 9, expire).expired, 1);
  assert.equal(book.put('reconcile-again', 'chair', 9, expire).expired, 0);
  const released = book.put('release-original', 'chair', 9, {
    kind: 'release-seat', assignment: 'original', reason: '评阅人请假，换一位新发邀请',
  });
  assert.equal(released.hadAccess, true);
  const replacement = assign(book, 'replacement', bai, 9);
  const submission = book.put('opened-replacement', 'bai', 9, openInput(replacement));
  assert.equal(submission.assignment, 'replacement');
  reject(book, 'anna', existing.id, 9, readInput(original, existing.id), 'assignment_scope');
  const historical = book.query('access-history', { assignment: 'original' }, 9);
  assert.equal(historical.state, 'released');
  assert.equal(historical.disclosures[0].disclosure, existing.id);
});

test('承诺绑定实际领取记录，截止前可合规重试，揭示不得换内容或由他人代发', (t) => {
  const { book, anna, bai } = panel(t);
  const one = assign(book, 'one', anna, 6);
  const two = assign(book, 'two', bai, 6);
  const readOne = collect(book, one, 7);
  const readTwo = collect(book, two, 7);
  const cross = commitInput(one, 'finished', readTwo);
  reject(book, 'anna', 'finished', 7, cross.input, 'missing');
  const { input: good, word } = commitInput(one, 'finished', readOne);
  reject(book, 'bai', 'finished', 7, good, 'assignment_scope');
  reject(book, 'anna', 'finished', 7, { ...good, commitment: '0'.repeat(64) }, 'proof_binding');
  const confirmed = book.submit('finished', 'anna', 7, good);
  assert.equal(confirmed.result.ballot, word.ballot);
  assert.equal(confirmed.result.replaced, null);
  assert.equal(confirmed.result.revealAfter, at(45));
  reject(book, 'anna', 'read-again', 8, readInput(one, 'read-again'), 'assignment_scope');
  const retry = commitInput(one, 'finished-v2', readOne, 'revise');
  assert.equal(book.put('finished-v2', 'anna', 8, retry.input).replaced, 'finished');
  reject(book, 'anna', 'reveal-old', 46, revealInput(word, 'reveal-old'), 'commitment_superseded');
  reject(book, 'anna', 'reveal-early', 44, revealInput(retry.word, 'reveal-early'), 'reveal_window');
  const altered = revealInput({ ...retry.word, verdict: 'ready' }, 'reveal-bad');
  reject(book, 'anna', 'reveal-bad', 46, altered, 'reveal_mismatch');
  reject(book, 'bai', 'reveal-one', 46, revealInput(retry.word, 'reveal-one'), 'assignment_scope');
  const shown = book.submit('reveal-one', 'anna', 46, revealInput(retry.word, 'reveal-one'));
  assert.equal(shown.result.received, true);
  assert.equal(shown.result.state, 'accepted');
  const later = book.submit('reveal-one', 'anna', 47, revealInput(retry.word, 'reveal-one'));
  assert.equal(later.repeated, true);
  assert.equal(later.seq, shown.seq);
  reject(book, 'anna', 'commit-after', 47, commitInput(one, 'commit-after', readOne).input, 'assignment_scope');
  const proof = book.query('opinion-proof', { opinion: 'reveal-one' }, 47);
  assert.equal(proof.verified, true);
  assert.equal(proof.digest, shown.result.proof);
  assert.equal(proof.state, 'accepted');
  assert.equal(proof.signed, at(8));
  assert.equal(proof.revealed, at(46));
  refuseQuery(book, 'opinion-proof', 'bai', 47, { opinion: 'reveal-one' }, 'operator_scope');
});

test('受理截止和完稿截止为半开区间，不能超过同意和凭据的公共窗口', (t) => {
  const { book, anna, bai } = panel(t, { members: [['anna', 'north', { ends: 12 }], ['bai', 'east']],
    caseOptions: { until: 14 } });
  reject(book, 'chair', 'bad-time', 6, seatInput(anna.credential, 12), 'assignment_window');
  const first = assign(book, 'first', anna, 6, 'case-a', { acceptUntil: 10 });
  assert.equal(first.due, at(12));
  const material = collect(book, first, 9);
  reject(book, 'anna', 'out-of-time', 12, commitInput(first, 'out-of-time', material).input, 'assignment_scope');
  const second = assign(book, 'second', bai, 12, 'case-a', { acceptUntil: 13 });
  assert.equal(second.due, at(14));
  const word = pledge(book, second, 12);
  const status = book.query('panel', { case: 'case-a' }, 14);
  assert.equal(status.seats.find((item) => item.assignment === 'first').state, 'expired');
  assert.equal(status.seats.find((item) => item.assignment === 'second').state, 'committed');
  reveal(book, word, 46);
  const revealed = book.query('panel', { case: 'case-a' }, 46);
  assert.equal(revealed.seats.find((item) => item.assignment === 'second').state, 'filed');
});

test('同意撤回取消在途访问，已领取摘录不能用原请求号再次取出', (t) => {
  const { book, anna, bai } = panel(t);
  const active = assign(book, 'ongoing', anna, 6);
  const pending = assign(book, 'invited', bai, 6);
  const read = collect(book, active, 7);
  const record = book.put('withdrew', 'intake', 8, { kind: 'withdraw-case', case: 'case-a', reason: '撤回教研复核' });
  assert.deepEqual(record.stopped, ['invited', 'ongoing']);
  reject(book, 'anna', read.id, 8, readInput(active, read.id), 'assignment_scope');
  reject(book, 'anna', 'new-read', 8, readInput(active, 'new-read'), 'assignment_scope');
  reject(book, 'bai', 'new-open', 8, openInput(pending), 'assignment_scope');
  const historic = book.query('access-history', { assignment: active.assignment }, 8);
  assert.equal(historic.disclosures.length, 1);
  assert.equal(historic.state, 'blocked');
  assert.equal(book.query('case-history', { case: 'case-a' }, 8).consent.withdrawnAt, at(8));
});
