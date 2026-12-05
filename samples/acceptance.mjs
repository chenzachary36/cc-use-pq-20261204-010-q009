import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assign, caseReady, desk, enroll, establish, finishInput, opinion, pledge, recheck, reveal, roundInput } from './workflow.mjs';

const path = mkdtempSync(join(tmpdir(), 'blind-review-'));
try {
  const book = desk(join(path, 'desk.sqlite'));
  book.put('initialize', 'registrar', 0, establish());
  const first = enroll(book, 'first', 'north');
  const second = enroll(book, 'second', 'east');
  const replacement = enroll(book, 'replacement', 'south');
  book.put('review', 'chair', 2, roundInput());
  caseReady(book);
  const a = assign(book, 'seat-a', first, 6);
  const b = assign(book, 'seat-b', second, 6);
  const wordA = pledge(book, a, 7);
  const wordB = pledge(book, b, 7);
  reveal(book, wordA, 46);
  reveal(book, wordB, 46);
  const released = book.put('released', 'chair', 46, finishInput());
  assert.equal(released.body.tally.ready, 2);
  assert.equal(recheck(book, released, 46).current, true);
  book.put('received', 'intake', 47, { kind: 'accept-release', release: released.release, seal: released.seal, purpose: 'teaching' });
  const anchored = book.audit();
  const stopped = book.put('stopped', 'approver', 48, {
    kind: 'close-credential', credential: first.credential, mode: 'suspect', reason: '原评阅材料的身份归属待复核',
  });
  assert.deepEqual(stopped.limited, [released.release]);
  assert.equal(recheck(book, released, 48).authentic, true);
  const inbox = book.query('receipt-inbox', { round: 'review' }, 48, 'intake');
  assert.equal(inbox.receipts[0].needsAction, true);
  const c = assign(book, 'seat-c', replacement, 48, 'case-a', { acceptUntil: 50 });
  opinion(book, c, 49);
  const corrected = book.put('corrected', 'chair', 50, finishInput('case-a', released.release));
  book.put('accept-correction', 'intake', 51, {
    kind: 'accept-release', release: corrected.release, seal: corrected.seal, purpose: 'teaching',
  });
  const followup = book.put('respond', 'intake', 52, {
    kind: 'respond-to-restriction', receipt: 'received', resolution: 'replaced', successor: corrected.release, note: '已替换课堂工作材料',
  });
  const audit = book.audit({ sequence: anchored.sequence, hash: anchored.hash });
  assert.equal(recheck(book, released, 52).status, 'superseded');
  assert.equal(recheck(book, corrected, 52).current, true);
  assert.equal(audit.consistent, true);
  console.log(JSON.stringify({ initialOpinions: released.body.tally.ready, limited: stopped.limited.length,
    correctedOpinions: corrected.body.tally.ready, response: followup.resolution, journal: audit.sequence }));
} finally {
  rmSync(path, { force: true, recursive: true });
}
