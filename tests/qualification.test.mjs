import assert from 'node:assert/strict';
import { test } from 'node:test';
import { at, assign, caseReady, enroll, establish, keyPair, material, roundInput, signed } from '../samples/workflow.mjs';
import { environment, panel, refuseQuery, reject } from './support.mjs';

function application(key, overrides = {}) {
  return {
    kind: 'invite', reviewer: 'anna', school: 'north', publicKey: key.publicKey,
    starts: at(1), ends: at(50), topics: ['writing'], previous: null, ...overrides,
  };
}

test('登记证明绑定机构、期限和邀请，且必须独立确认', (t) => {
  const { book } = environment(t);
  const key = keyPair();
  const summary = book.put('register-a', 'registrar', 1, application(key));
  const accept = {
    kind: 'decide-candidate', invitation: summary.invitation, decision: 'accepted', reason: '实际核过校属资格',
  };
  reject(book, 'approver', 'admit-a', 1, accept, 'enrollment_proof');
  const otherScope = { ...summary, school: 'east' };
  reject(book, 'anna', 'proof-a', 2, {
    kind: 'prove-candidate', invitation: summary.invitation,
    envelope: signed(key, 'enrollment', otherScope),
  }, 'proof_binding');
  const signedWrong = { kind: 'prove-candidate', invitation: summary.invitation,
    envelope: signed(keyPair(), 'enrollment', summary) };
  reject(book, 'anna', 'proof-a', 2, signedWrong, 'signature');
  const correct = { ...signedWrong, envelope: signed(key, 'enrollment', summary) };
  reject(book, 'bai', 'proof-a', 2, correct, 'enrollment_proof');
  assert.equal(book.put('proof-a', 'anna', 2, correct).proved, true);
  reject(book, 'registrar', 'admit-a', 2, accept, 'operator_scope');
  const accepted = book.put('admit-a', 'approver', 2, accept);
  assert.equal(accepted.credential, 'admit-a');
  assert.deepEqual(book.query('reviewer-history', { reviewer: 'anna' }, 2), [{
    reviewer: 'anna', school: 'north', topics: ['writing'], fingerprint: summary.fingerprint,
    starts: at(2), ends: at(50), credential: 'admit-a', revision: 1, closure: null, closedAt: null,
  }]);
  const archive = book.query('enrollment-proof', { credential: 'admit-a' }, 2);
  assert.equal(archive.verified, true);
  assert.equal(archive.invitation, 'register-a');
  assert.equal(archive.approver, 'approver');
  assert.equal(book.audit().sequence, 4);
});

test('注册时拒绝复用公钥、冲突代号与重叠的身份邀请', (t) => {
  const { book } = environment(t);
  const pair = keyPair();
  book.put('invited', 'registrar', 1, application(pair));
  reject(book, 'registrar', 'duplicate-key', 1, application(pair, { reviewer: 'bai' }), 'key_reuse');
  reject(book, 'registrar', 'duplicate-invite', 1, application(keyPair()), 'invite_pending');
  reject(book, 'registrar', 'duplicate-role', 1, application(keyPair(), { reviewer: 'chair' }), 'reviewer_id');
  reject(book, 'registrar', 'invalid-time', 1, application(keyPair(), {
    reviewer: 'bai', starts: at(0),
  }), 'interval');
  reject(book, 'registrar', 'unknown-school', 1, application(keyPair(), { school: 'missing' }), 'missing');
  const decline = { kind: 'decide-candidate', invitation: 'invited', decision: 'returned', reason: '校属待查' };
  assert.equal(book.put('returned', 'approver', 1, decline).credential, null);
  const active = enroll(book, 'corrected', 'north', 2, { reviewer: 'anna' });
  assert.equal(active.credential, 'credential-corrected');
  assert.equal(book.query('reviewer-history', { reviewer: 'bai' }, 3).length, 0);
});

test('有原身份链才能换证且旧签发证据保持可核', (t) => {
  const { book } = environment(t);
  const previous = enroll(book, 'anna', 'north', 1, { ends: 15 });
  reject(book, 'registrar', 'wrong-identity', 3, application(keyPair(), { starts: at(3) }), 'identity_lineage');
  reject(book, 'registrar', 'wrong-school', 3, application(keyPair(), {
    starts: at(3), school: 'east', previous: previous.credential,
  }), 'identity_lineage');
  const key = keyPair();
  const invitation = book.put('still-live', 'registrar', 4,
    application(key, { starts: at(4), previous: previous.credential, ends: at(53) }));
  book.put('next-proof', 'anna', 4, { kind: 'prove-candidate', invitation: invitation.invitation,
    envelope: signed(key, 'enrollment', invitation) });
  const request = { kind: 'decide-candidate', invitation: 'still-live', decision: 'accepted', reason: '按任期接续' };
  reject(book, 'approver', 'next-credential', 14, request, 'credential_current');
  book.put('next-credential', 'approver', 15, request);
  const history = book.query('reviewer-history', { reviewer: 'anna' }, 15);
  assert.equal(history.length, 2);
  assert.equal(history[0].closure, 'retired');
  assert.equal(history[0].closedAt, at(15));
  assert.equal(history[1].starts, at(15));
  assert.equal(history[1].revision, 2);
  assert.equal(book.query('enrollment-proof', { credential: previous.credential }, 15).verified, true);
  assert.equal(book.audit().consistent, true);
});

test('封存和同意各有身份范围，盲评查询隐藏实际材料身份', (t) => {
  const { book } = panel(t, { case: false });
  const input = material('review', 'sample-person');
  reject(book, 'intake', 'early', 3, input, 'intake_phase');
  reject(book, 'east-intake', 'foreign', 5, input, 'operator_scope');
  const filed = book.put('case-a', 'intake', 5, input);
  const next = book.put('case-b', 'intake', 5, input);
  assert.equal(filed.material, next.material);
  assert.notEqual(filed.label, next.label);
  assert.match(filed.label, /^[a-f0-9]{24}$/);
  const consent = { kind: 'grant-consent', case: 'case-a', material: filed.material,
    fields: ['goal', 'student-work'], until: at(40) };
  reject(book, 'chair', 'consent-a', 5, consent, 'operator_scope');
  reject(book, 'intake', 'consent-a', 5, { ...consent, material: '0'.repeat(64) }, 'material_consent');
  reject(book, 'intake', 'consent-a', 5, { ...consent, fields: ['goal', 'checking'] }, 'consent_minimum');
  reject(book, 'intake', 'consent-a', 5, { ...consent, until: at(56) }, 'consent_window');
  assert.equal(book.put('consent-a', 'intake', 5, consent).state, 'consented');
  const page = book.query('cases', { round: 'review', limit: 1 }, 5, 'chair');
  assert.equal(page.cases[0].participant, null);
  assert.equal(page.cases[0].case, 'case-a');
  assert.equal(page.next, 'case-a');
  const later = book.query('cases', { round: 'review', after: page.next }, 5, 'intake');
  assert.equal(later.cases[0].participant, 'sample-person');
  assert.equal(later.cases[0].state, 'sealed');
  const history = book.query('case-history', { case: 'case-a' }, 6);
  assert.deepEqual(history.consent.fields, ['goal', 'student-work']);
  assert.equal(history.material, filed.material);
  refuseQuery(book, 'cases', 'east-chair', 5, { round: 'review' }, 'operator_scope');
});

test('拒绝不满足独立席位数量的业务轮次与未登记回避机构', (t) => {
  const { book } = environment(t);
  const six = roundInput({ seatCap: 6 });
  reject(book, 'chair', 'oversize', 2, six, 'round_independence');
  reject(book, 'chair', 'bad-topic', 2, roundInput({ topic: 'unknown' }), 'choice');
  reject(book, 'chair', 'bad-window', 2, roundInput({ reviewEnds: at(15) }), 'round_window');
  reject(book, 'chair', 'bad-commit', 2, roundInput({ commitEnds: at(10) }), 'round_window');
  const result = book.put('review', 'chair', 2, roundInput());
  assert.equal(result.quorum, 2);
  assert.equal(book.query('round', { round: 'review' }, 3, 'chair').state, 'scheduled');
  reject(book, 'intake', 'missing-conflict', 5, material('review', 'p', { conflictSchools: ['unknown'] }), 'missing');
  reject(book, 'intake', 'home-conflict', 5, material('review', 'p', { conflictSchools: ['home'] }), 'intake_conflict');
  caseReady(book);
  const enrolled = enroll(book, 'local', 'home', 6);
  const draft = { kind: 'add-seat', case: 'case-a', credential: enrolled.credential,
    fields: ['goal', 'student-work'], acceptUntil: at(10) };
  reject(book, 'chair', 'home-seat', 7, draft, 'reviewer_conflict');
  assert.equal(book.query('availability', { case: 'case-a' }, 7, 'chair').candidates[0].reason, 'conflict');
});

test('建账失败不能留下部分学校或经办人，合法重试可继续', (t) => {
  const { book } = environment(t, { initialize: false });
  const input = establish();
  const missing = { ...input, operators: input.operators.filter((row) => row.role !== 'auditor') };
  reject(book, 'registrar', 'init', 0, missing, 'bootstrap_roles');
  const duplicate = { ...input, schools: [...input.schools, input.schools[0]] };
  reject(book, 'registrar', 'init', 0, duplicate, 'duplicate');
  assert.equal(book.put('init', 'registrar', 0, input).schools, 6);
  const repeat = book.submit('init', 'registrar', 0, input);
  assert.equal(repeat.repeated, true);
  reject(book, 'registrar', 'init', 0, { ...input, desk: 'another' }, 'request_collision');
  assert.equal(book.audit().sequence, 1);
});
