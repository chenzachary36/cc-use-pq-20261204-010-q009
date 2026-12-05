import assert from 'node:assert/strict';
import { test } from 'node:test';
import { at, assign, caseReady, collect, commitInput, finishInput, keyPair, opinion, pledge, recheck,
  reveal, revealInput, signed } from '../samples/workflow.mjs';
import { panel, reject } from './support.mjs';

test('承诺阶段常规查询不泄漏票向，揭示后才进入正式票数', (t) => {
  const { book, anna, bai } = panel(t);
  const one = assign(book, 'seat-one', anna, 6);
  const two = assign(book, 'seat-two', bai, 6);
  const first = pledge(book, one, 7, 'ready');
  const second = pledge(book, two, 8, 'revise');
  assert.match(first.result.ballot, /^[a-f0-9]{64}$/);
  assert.equal(first.result.revealAfter, at(45));
  const panelView = book.query('panel', { case: 'case-a' }, 10, 'chair');
  assert.deepEqual(panelView.seats.map((seat) => seat.state), ['committed', 'committed']);
  assert.equal(JSON.stringify(panelView).includes('revise'), false);
  const docket = book.query('docket', { round: 'review' }, 10, 'chair');
  assert.equal(docket.entries[0].action, 'awaiting-reveal');
  assert.equal(docket.entries[0].committed, 2);
  assert.equal(docket.entries[0].opinions, 0);
  assert.equal(JSON.stringify(docket).includes('revise'), false);
  reject(book, 'anna', 'early-reveal', 44, revealInput(first, 'early-reveal'), 'reveal_window');
  reject(book, 'chair', 'early-publish', 44, finishInput(), 'review_quorum');
  reveal(book, first, 46);
  reveal(book, second, 46);
  const split = book.query('docket', { round: 'review' }, 46, 'chair');
  assert.equal(split.entries[0].action, 'needs-another-school');
  assert.equal(split.entries[0].opinions, 2);
  assert.equal(book.audit().commitments, 2);
});

test('承诺之后计划换证，真实旧承诺仍可由原钥匙揭示，新钥匙不能冒充', (t) => {
  const { book, anna, bai } = panel(t, { members: [['anna', 'north', { ends: 20 }], ['bai', 'east']] });
  const one = assign(book, 'seat-one', anna, 6);
  const two = assign(book, 'seat-two', bai, 6);
  const word = pledge(book, one, 7);
  const wordTwo = pledge(book, two, 8);
  const key = keyPair();
  const invitation = book.put('rotate', 'registrar', 10, { kind: 'invite', reviewer: 'anna', school: 'north',
    publicKey: key.publicKey, topics: ['writing'], starts: at(10), ends: at(80), previous: anna.credential });
  book.put('rotate-proof', 'anna', 10, { kind: 'prove-candidate', invitation: invitation.invitation,
    envelope: signed(key, 'enrollment', invitation) });
  book.put('rotate-accept', 'approver', 20, { kind: 'decide-candidate', invitation: 'rotate',
    decision: 'accepted', reason: '按计划换证' });
  assert.equal(book.query('reviewer-history', { reviewer: 'anna' }, 20)[0].closure, 'retired');
  const fake = revealInput(word, 'reveal-fake');
  fake.envelope = signed({ privateKey: key.privateKey }, 'reveal', fake.envelope.payload);
  reject(book, 'anna', 'reveal-fake', 46, fake, 'signature');
  const shown = reveal(book, word, 46);
  assert.equal(shown.state, 'accepted');
  reveal(book, wordTwo, 46);
  const proof = book.query('opinion-proof', { opinion: 'opinion-seat-one' }, 46);
  assert.equal(proof.credential, anna.credential);
  assert.equal(proof.verified, true);
  const released = book.put('released', 'chair', 47, finishInput());
  assert.equal(released.body.tally.ready, 2);
  assert.equal(recheck(book, released, 47).authentic, true);
});

test('凭据来源在揭示前存疑须单独复查，换证或新材料都不能恢复旧承诺资格', (t) => {
  const { book, anna, bai, cai } = panel(t);
  const one = assign(book, 'seat-one', anna, 6);
  const two = assign(book, 'seat-two', bai, 6);
  const three = assign(book, 'seat-three', cai, 6);
  const word = pledge(book, one, 7);
  const wordTwo = pledge(book, two, 8);
  const wordThree = pledge(book, three, 8);
  const change = book.put('suspect', 'approver', 20, { kind: 'close-credential', credential: anna.credential,
    mode: 'suspect', reason: '凭据来源待独立复核' });
  assert.deepEqual(change.stopped, []);
  assert.deepEqual(change.pledged, ['commit-seat-one']);
  assert.deepEqual(change.disputed, []);
  const shown = reveal(book, word, 46);
  assert.equal(shown.state, 'disputed');
  reveal(book, wordTwo, 46);
  reveal(book, wordThree, 46);
  const proof = book.query('opinion-proof', { opinion: 'opinion-seat-one' }, 46);
  assert.equal(proof.state, 'disputed');
  assert.equal(proof.verified, true);
  const docket = book.query('docket', { round: 'review' }, 46, 'chair');
  assert.equal(docket.entries[0].opinions, 2);
  const key = keyPair();
  const invitation = book.put('rotate', 'registrar', 47, { kind: 'invite', reviewer: 'anna', school: 'north',
    publicKey: key.publicKey, topics: ['writing'], starts: at(47), ends: at(90), previous: anna.credential });
  book.put('rotate-proof', 'anna', 47, { kind: 'prove-candidate', invitation: invitation.invitation,
    envelope: signed(key, 'enrollment', invitation) });
  book.put('rotate-accept', 'approver', 47, { kind: 'decide-candidate', invitation: 'rotate',
    decision: 'accepted', reason: '来源存疑，另行换证' });
  assert.equal(book.query('opinion-proof', { opinion: 'opinion-seat-one' }, 48).state, 'disputed');
  const released = book.put('released', 'chair', 48, finishInput());
  assert.equal(released.body.tally.ready, 2);
  assert.equal(released.body.opinions.length, 2);
  assert.equal(recheck(book, released, 48).considered, 2);
  assert.equal(book.audit().consistent, true);
});

test('揭示阶段才新签的承诺按真实时刻登记，不能补记成截止前的旧承诺', (t) => {
  const { book, anna, bai, cai, dan } = panel(t, { members: [
    ['anna', 'north'], ['bai', 'east'], ['cai', 'south'], ['dan', 'west'],
  ] });
  caseReady(book, 'case-b', 5, undefined, { participant: 'participant-b' });
  const one = assign(book, 'seat-one', anna, 6);
  const two = assign(book, 'seat-two', bai, 6);
  const wordOne = pledge(book, one, 7);
  const wordTwo = pledge(book, two, 8);
  const stale = assign(book, 'seat-stale', cai, 20, 'case-b', { acceptUntil: 24 });
  const collected = collect(book, stale, 21);
  reject(book, 'cai', 'commit-stale', 46, commitInput(stale, 'commit-stale', collected).input, 'commit_window');
  reveal(book, wordOne, 46);
  reveal(book, wordTwo, 46);
  const late = assign(book, 'seat-late', dan, 46, 'case-b', { acceptUntil: 50 });
  const word = pledge(book, late, 47);
  const released = book.put('released', 'chair', 47, finishInput());
  assert.equal(released.body.tally.ready, 2);
  const shown = reveal(book, word, 48);
  assert.equal(shown.state, 'accepted');
  const proof = book.query('opinion-proof', { opinion: 'opinion-seat-late' }, 48);
  assert.equal(proof.signed, at(47));
  assert.equal(proof.revealed, at(48));
  assert.equal(proof.verified, true);
  assert.equal(book.audit().consistent, true);
});
