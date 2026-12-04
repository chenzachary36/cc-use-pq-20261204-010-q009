import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { at } from '../samples/workflow.mjs';
import { panel } from './support.mjs';

const cli = fileURLToPath(new URL('../commands/desk.mjs', import.meta.url));

function parallelSeat(path, request, credential) {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', cli,
    path, 'submit', 'chair', at(6), request, '-']);
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text; });
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', (exit) => {
      try {
        resolve({ exit, value: JSON.parse(exit === 0 ? stdout : stderr) });
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(JSON.stringify({ kind: 'add-seat', case: 'case-a', credential,
      fields: ['goal', 'student-work'], acceptUntil: at(15) }));
  });
}

test('同一材料的同校席位在两个进程竞争时只发出一份承诺', async (t) => {
  const { book, path, anna, bai } = panel(t, { members: [['anna', 'north'], ['bai', 'north']] });
  const anchor = book.audit();
  const responses = await Promise.all([
    parallelSeat(path, 'first-request', anna.credential), parallelSeat(path, 'second-request', bai.credential),
  ]);
  assert.deepEqual(responses.map(({ exit }) => exit).sort(), [0, 1]);
  assert.equal(responses.find(({ exit }) => exit).value.code, 'seat_independence');
  const panelState = book.query('panel', { case: 'case-a' }, 6, 'chair');
  assert.equal(panelState.occupied, 1);
  assert.equal(panelState.seats.length, 1);
  assert.equal(panelState.seats[0].school, 'north');
  assert.equal(book.audit().sequence, anchor.sequence + 1);
});
