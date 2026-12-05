import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { initialize } from '../storage/registry.mjs';
import { Store } from '../storage/store.mjs';
import { code, need, shape, utc, whole } from '../storage/shape.mjs';
import { events, record, replay, tip } from '../storage/journal.mjs';
import { verifyDesk } from '../storage/integrity.mjs';
import { decideCandidate, invite, proveCandidate } from '../reviewers/credentials.mjs';
import { credentialHistory, enrollmentProof } from '../reviewers/inspection.mjs';
import { createRound, describeRound } from '../intake/rounds.mjs';
import { grantConsent, listCases, storeMaterial } from '../intake/materials.mjs';
import { addSeat, expireRoundSeats, releaseSeat } from '../panels/seats.mjs';
import { authorizeDisclosure, openSeat, renderDisclosure } from '../panels/access.mjs';
import { commitOpinion, opinionProof, revealOpinion } from '../panels/opinions.mjs';
import { panelStatus } from '../panels/dashboard.mjs';
import { accessHistory } from '../panels/custody.mjs';
import { openRoster } from '../panels/availability.mjs';
import { caseHistory } from '../intake/history.mjs';
import { roundDocket } from '../results/docket.mjs';
import { acceptRelease, receiptInbox, respondToRestriction } from '../results/delivery.mjs';
import { publish, releasePacket, verifyRelease } from '../results/releases.mjs';
import { discontinue, withdrawCase } from '../results/incidents.mjs';

const requests = new Map([
  ['initialize', initialize], ['invite', invite], ['prove-candidate', proveCandidate],
  ['decide-candidate', decideCandidate], ['close-credential', discontinue],
  ['create-round', createRound], ['store-material', storeMaterial], ['grant-consent', grantConsent],
  ['withdraw-case', withdrawCase], ['add-seat', addSeat], ['release-seat', releaseSeat],
  ['expire-round-seats', expireRoundSeats], ['open-seat', openSeat], ['view-material', authorizeDisclosure],
  ['commit-opinion', commitOpinion], ['reveal-opinion', revealOpinion], ['publish', publish],
  ['accept-release', acceptRelease], ['respond-to-restriction', respondToRestriction],
]);

const views = new Map([
  ['round', describeRound], ['cases', listCases], ['panel', panelStatus],
  ['reviewer-history', credentialHistory], ['enrollment-proof', enrollmentProof],
  ['opinion-proof', opinionProof], ['release', releasePacket], ['verify-release', verifyRelease],
  ['access-history', accessHistory], ['docket', roundDocket], ['receipt-inbox', receiptInbox],
  ['availability', openRoster], ['case-history', caseHistory],
]);

const help = [
  'node commands/desk.mjs DB submit ACTOR UTC REQUEST JSON',
  'node commands/desk.mjs DB query ACTOR UTC JSON',
  'node commands/desk.mjs DB audit ACTOR [ANCHOR.json]',
  'node commands/desk.mjs DB events ACTOR AFTER LIMIT',
  'JSON 参数使用 UTF-8 文件或 -（标准输入）。',
  'submit 办理项 ' + [...requests.keys()].join('、'),
  'query 查询项 ' + [...views.keys()].join('、'),
].join('\n');

const maxBytes = 64 * 1024;

function readBookInput(path) {
  const stdin = path === '-';
  const descriptor = stdin ? 0 : openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stats = fstatSync(descriptor);
    need(stdin || stats.isFile(), 'input_kind', '输入须是普通文件或标准输入');
    need(!stats.isFile() || stats.size <= maxBytes, 'input_size', '文件超出输入大小上限');
    const result = Buffer.alloc(maxBytes + 1);
    let offset = 0;
    while (offset < result.length) {
      const count = readSync(descriptor, result, offset, result.length - offset, null);
      if (!count) break;
      offset += count;
    }
    need(offset <= maxBytes, 'input_size', '输入超出大小上限');
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(result.subarray(0, offset)));
    } catch {
      need(false, 'input_json', '输入不是有效的 UTF-8 JSON');
    }
  } finally {
    if (!stdin) closeSync(descriptor);
  }
}

function submit(s, actor, when, id, raw) {
  const now = utc(when);
  const ctx = { actor, now, id: code(id) };
  const handler = requests.get(raw?.kind);
  need(handler, 'operation', '台账没有此办理事项');
  return s.atomic(() => {
    const head = tip(s);
    const prior = replay(s, ctx, raw);
    if (prior) {
      if (raw.kind !== 'view-material') return prior;
      const actual = { ...ctx, now: Math.max(now, head.happened_at) };
      return { ...prior, result: renderDisclosure(s, raw, actual, prior.result) };
    }
    need(now >= head.happened_at, 'ledger_time', '新办理时刻不可早于台账末项');
    if (raw.kind !== 'initialize') s.desk();
    const outcome = handler(s, raw, ctx);
    const receipt = record(s, ctx, raw, outcome, head);
    return raw.kind === 'view-material' ? { ...receipt, result: renderDisclosure(s, raw, ctx, outcome) } : receipt;
  });
}

function query(s, actor, when, raw) {
  const now = utc(when);
  shape(raw, ['view', 'args']);
  return s.atomic(() => {
    s.desk();
    need(now >= tip(s).happened_at, 'ledger_time', '现行查询时刻不可早于台账末项');
    const view = views.get(raw.view);
    need(view, 'view', '台账没有此查询项');
    return view(s, raw.args, { actor, now });
  });
}

function number(raw) {
  need(typeof raw === 'string' && /^\d{1,16}$/.test(raw), 'arguments', '需要十进制整数');
  return whole(Number(raw), 0, Number.MAX_SAFE_INTEGER);
}

function main([path, operation, actorRaw, ...args]) {
  if (path === '--help' || !path) {
    console.log(help);
    return;
  }
  const actor = code(actorRaw);
  need(['submit', 'query', 'audit', 'events'].includes(operation), 'arguments', '请查看 --help');
  need(operation === 'submit' ? args.length === 3 : operation === 'audit' ? args.length <= 1 : args.length === 2,
    'arguments', '参数数目不符，请查看 --help');
  process.umask(0o077);
  const store = new Store(resolve(path));
  try {
    let output;
    if (operation === 'submit') output = submit(store, actor, args[0], args[1], readBookInput(args[2]));
    if (operation === 'query') output = query(store, actor, args[0], readBookInput(args[1]));
    if (operation === 'audit') {
      const anchor = args.length ? shape(readBookInput(args[0]), ['sequence', 'hash']) : null;
      output = store.atomic(() => verifyDesk(store, actor, anchor));
    }
    if (operation === 'events') output = store.atomic(() => events(store, actor, number(args[0]), number(args[1])));
    console.log(JSON.stringify(output));
  } finally {
    store.close();
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(JSON.stringify({ code: error.code ?? 'failed', message: error.message }));
  process.exitCode = 1;
}
