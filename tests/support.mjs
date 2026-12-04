import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { at, caseReady, desk, enroll, establish, roundInput } from '../samples/workflow.mjs';

export function environment(test, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'review-test-'));
  test.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'desk.sqlite');
  const book = desk(path);
  if (options.initialize !== false) book.put('init', 'registrar', 0, establish());
  return { book, path, directory };
}

export function panel(test, options = {}) {
  const env = environment(test);
  const members = options.members ?? [['anna', 'north'], ['bai', 'east'], ['cai', 'south']];
  const reviewers = Object.fromEntries(members.map(([id, school, identity]) => [id, enroll(env.book, id, school, 1, identity)]));
  env.book.put('review', 'chair', 2, roundInput(options.round));
  if (options.case !== false) caseReady(env.book, 'case-a', 5, options.fields, options.caseOptions);
  return { ...env, ...reviewers };
}

export function reject(book, who, id, time, data, expected) {
  const output = book.call(['submit', who, at(time), id, '-'], data);
  assert.equal(output.exit, 1, JSON.stringify(output));
  assert.equal(output.answer.code, expected, JSON.stringify(output));
  return output.answer;
}

export function refuseQuery(book, view, who, time, args, expected) {
  const output = book.call(['query', who, at(time), '-'], { view, args });
  assert.equal(output.exit, 1, JSON.stringify(output));
  assert.equal(output.answer.code, expected, JSON.stringify(output));
}
