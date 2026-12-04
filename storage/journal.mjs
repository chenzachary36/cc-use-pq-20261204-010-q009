import { digest, hex, iso, need, whole } from './shape.mjs';
import { packed } from './store.mjs';

const genesis = '0'.repeat(64);

export function tip(s) {
  return s.get('SELECT seq, hash, happened_at FROM journal ORDER BY seq DESC LIMIT 1') ??
    { seq: 0, hash: genesis, happened_at: -Infinity };
}

function hashRow(row) {
  return digest({
    seq: row.seq, request: row.request, operator: row.operator, action: row.action, at: row.happened_at,
    input: row.input_digest, outcome: row.outcome_digest, parent: row.parent,
  });
}

export function replay(s, ctx, raw) {
  const prior = s.get('SELECT j.*, r.outcome FROM journal j JOIN repeatable_outcome r USING(request) WHERE request=?', ctx.id);
  if (!prior) return undefined;
  need(prior.operator === ctx.actor && prior.action === raw.kind && prior.input_digest === digest(raw),
    'request_collision', '请求号已经用于另一项办理');
  const result = JSON.parse(prior.outcome);
  need(prior.outcome_digest === digest(result), 'journal_outcome', '历史回证不一致');
  return { seq: prior.seq, hash: prior.hash, result, repeated: true };
}

export function record(s, ctx, raw, result, previous) {
  const row = {
    seq: previous.seq + 1, request: ctx.id, operator: ctx.actor, action: raw.kind, happened_at: ctx.now,
    input_digest: digest(raw), outcome_digest: digest(result), parent: previous.hash,
  };
  row.hash = hashRow(row);
  s.run('INSERT INTO journal VALUES (?,?,?,?,?,?,?,?,?)', row.seq, row.request, row.operator, row.action,
    row.happened_at, row.input_digest, row.outcome_digest, row.parent, row.hash);
  s.run('INSERT INTO repeatable_outcome VALUES (?,?)', row.request, packed(result));
  return { seq: row.seq, hash: row.hash, result, repeated: false };
}

export function events(s, actor, after, limit) {
  s.operator(actor, ['auditor']);
  const rows = s.all('SELECT * FROM journal WHERE seq>? ORDER BY seq LIMIT ?', whole(after, 0, Number.MAX_SAFE_INTEGER),
    whole(limit, 1, 100));
  return rows.map(({ happened_at, ...row }) => ({ ...row, at: iso(happened_at) }));
}

export function inspectJournal(s, actor, anchor = null) {
  s.operator(actor, ['auditor']);
  const rows = s.all(`SELECT j.*, r.outcome FROM journal j LEFT JOIN repeatable_outcome r USING(request) ORDER BY seq`);
  let previous = { seq: 0, hash: genesis, happened_at: -Infinity };
  for (const row of rows) {
    need(row.seq === previous.seq + 1 && row.parent === previous.hash && row.happened_at >= previous.happened_at &&
      row.outcome !== null && row.outcome_digest === digest(JSON.parse(row.outcome)) && row.hash === hashRow(row),
    'journal_chain', '流水顺序、摘要或回证已不一致');
    previous = row;
  }
  if (anchor) {
    const sequence = whole(anchor.sequence, 0, previous.seq);
    const hash = hex(anchor.hash);
    need((sequence ? rows[sequence - 1].hash : genesis) === hash, 'journal_anchor', '独立保存的检查点不匹配');
  }
  return { sequence: previous.seq, hash: previous.hash, consistent: true };
}
