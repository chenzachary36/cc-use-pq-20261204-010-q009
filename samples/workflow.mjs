import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { digest } from '../storage/shape.mjs';
import { message } from '../storage/signatures.mjs';

const executable = fileURLToPath(new URL('../commands/desk.mjs', import.meta.url));
const epoch = Date.parse('2026-01-12T08:00:00.000Z');

export function at(minutes) {
  return new Date(epoch + minutes * 60_000).toISOString();
}

export function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'), privateKey };
}

export function signed(key, purpose, payload) {
  return { payload, signature: sign(null, message(purpose, payload), key.privateKey).toString('base64url') };
}

export function establish() {
  return {
    kind: 'initialize', desk: 'practice-review',
    schools: [
      { id: 'home', name: '初始学校' }, { id: 'north', name: '北站学校' },
      { id: 'east', name: '东站学校' }, { id: 'south', name: '南站学校' },
      { id: 'west', name: '西站学校' }, { id: 'river', name: '河畔学校' },
    ],
    operators: [
      { id: 'registrar', role: 'registrar', school: null },
      { id: 'approver', role: 'approver', school: null }, { id: 'auditor', role: 'auditor', school: null },
      { id: 'intake', role: 'intake', school: 'home' }, { id: 'chair', role: 'chair', school: 'home' },
      { id: 'another-intake', role: 'intake', school: 'home' },
      { id: 'east-chair', role: 'chair', school: 'east' }, { id: 'east-intake', role: 'intake', school: 'east' },
    ],
  };
}

export function desk(path) {
  const call = (args, material) => {
    const output = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', executable, path, ...args], {
      input: material === undefined ? '' : JSON.stringify(material), encoding: 'utf8',
    });
    if (output.error) throw output.error;
    const answer = JSON.parse(output.status === 0 ? output.stdout : output.stderr);
    return { exit: output.status, answer };
  };
  const requireSuccess = (result) => {
    if (result.exit !== 0) throw Object.assign(new Error(result.answer.message), result.answer);
    return result.answer;
  };
  return {
    call,
    put: (id, actor, minute, data) => requireSuccess(call(['submit', actor, at(minute), id, '-'], data)).result,
    submit: (id, actor, minute, data) => requireSuccess(call(['submit', actor, at(minute), id, '-'], data)),
    query: (view, args, minute, actor = 'auditor') => requireSuccess(call(['query', actor, at(minute), '-'], { view, args })),
    audit: (anchor) => requireSuccess(call(anchor ? ['audit', 'auditor', '-'] : ['audit', 'auditor'], anchor)),
    events: (after, limit) => requireSuccess(call(['events', 'auditor', String(after), String(limit)])),
  };
}

export function enroll(book, id, school, minute = 1, options = {}) {
  const key = options.key ?? keyPair();
  const invite = book.put('invite-' + id, 'registrar', minute, {
    kind: 'invite', reviewer: options.reviewer ?? id, school, publicKey: key.publicKey,
    topics: options.topics ?? ['writing'], starts: at(minute), ends: at(options.ends ?? 120), previous: options.previous ?? null,
  });
  book.put('proved-' + id, invite.reviewer, minute, {
    kind: 'prove-candidate', invitation: invite.invitation, envelope: signed(key, 'enrollment', invite),
  });
  const accepted = book.put('credential-' + id, 'approver', minute, {
    kind: 'decide-candidate', invitation: invite.invitation, decision: 'accepted', reason: '已独立核对模拟校属评阅资格',
  });
  return { reviewer: invite.reviewer, credential: accepted.credential, key };
}

export function roundInput(overrides = {}) {
  return { kind: 'create-round', title: '人机协同实践的校外复核', topic: 'writing',
    starts: at(4), intakeEnds: at(15), commitEnds: at(45), reviewEnds: at(55), quorum: 2, seatCap: 3,
    reviewerCapacity: 1, leaseMinutes: 35, ...overrides };
}

export function material(round = 'review', participant = 'participant-a', overrides = {}) {
  return {
    kind: 'store-material', round, participant, conflictSchools: [],
    excerpts: { goal: '比较两份意见中的结论与依据', 'student-work': '自行核对三句引文并修正一处说法',
      assistance: '辅助工具建议提供对比视角', checking: '原始出处由参与者主动复核' }, ...overrides,
  };
}

export function caseReady(book, label = 'case-a', minute = 5, fields = ['goal', 'student-work', 'checking'], options = {}) {
  const result = book.put(label, options.officer ?? 'intake', minute,
    material(options.round ?? 'review', options.participant ?? 'participant-a', options.overrides));
  book.put('consent-' + label, options.officer ?? 'intake', minute, {
    kind: 'grant-consent', case: label, material: result.material, fields, until: at(options.until ?? 53),
  });
  return result;
}

export function assign(book, id, candidate, minute, file = 'case-a', options = {}) {
  const data = { kind: 'add-seat', case: file, credential: candidate.credential,
    fields: options.fields ?? ['goal', 'student-work'], acceptUntil: at(options.acceptUntil ?? minute + 4) };
  const row = book.put(id, options.chair ?? 'chair', minute, data);
  return { ...row, key: candidate.key };
}

export function openInput(seat) {
  return { kind: 'open-seat', assignment: seat.assignment, envelope: signed(seat.key, 'open', seat.handoff) };
}

export function readInput(seat, request) {
  const fields = seat.handoff;
  const payload = { desk: fields.desk, assignment: fields.assignment, label: fields.label,
    credential: fields.credential, scope: fields.scope, request };
  return { kind: 'view-material', assignment: seat.assignment, envelope: signed(seat.key, 'disclose', payload) };
}

export function commitInput(seat, request, acknowledgement, verdict = 'ready',
  nonce = randomBytes(24).toString('base64url')) {
  const { desk, assignment, label, credential, scope } = seat.handoff;
  const explanation = verdict === 'ready' ? '已拆分目标并独立核验资料' : '有关键步骤缺少出处核对';
  const sealed = { desk, assignment, label, credential, scope, observation: acknowledgement.id,
    received: acknowledgement.received, verdict, explanation, request, nonce };
  const ballot = digest(sealed);
  const payload = { desk, assignment, label, credential, scope, observation: acknowledgement.id,
    received: acknowledgement.received, commitment: ballot, request };
  const input = { kind: 'commit-opinion', assignment, disclosure: acknowledgement.id, commitment: ballot,
    envelope: signed(seat.key, 'commit', payload) };
  return { input, word: { seat, verdict, explanation, nonce, request, ballot } };
}

export function revealInput(word, request) {
  const { desk, assignment } = word.seat.handoff;
  const payload = { desk, assignment, commitment: word.request, ballot: word.ballot, request };
  return { kind: 'reveal-opinion', assignment, commitment: word.request, verdict: word.verdict,
    explanation: word.explanation, nonce: word.nonce, envelope: signed(word.seat.key, 'reveal', payload) };
}

export function collect(book, seat, minute) {
  book.put('open-' + seat.assignment, seat.reviewer, minute, openInput(seat));
  const request = 'view-' + seat.assignment;
  const receipt = book.put(request, seat.reviewer, minute, readInput(seat, request));
  return { ...receipt, id: request };
}

export function pledge(book, seat, minute, verdict = 'ready', request = 'commit-' + seat.assignment) {
  const receipt = collect(book, seat, minute);
  const { input, word } = commitInput(seat, request, receipt, verdict);
  const result = book.put(request, seat.reviewer, minute, input);
  return { ...word, receipt, result };
}

export function reveal(book, word, minute, request = 'opinion-' + word.seat.assignment) {
  return book.put(request, word.seat.reviewer, minute, revealInput(word, request));
}

export function opinion(book, seat, minute, verdict = 'ready') {
  return reveal(book, pledge(book, seat, minute, verdict), Math.max(minute, 46));
}

export function finishInput(file = 'case-a', previous = null) {
  return { kind: 'publish', case: file, predecessor: previous, note: '业务复核按本次实际材料出具' };
}

export function recheck(book, packet, minute, actor = 'auditor') {
  return book.query('verify-release', { packet }, minute, actor);
}
