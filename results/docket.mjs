import { code, iso, need, pageInput, shape } from '../storage/shape.mjs';
import { liveSeats } from '../panels/seats.mjs';
import { qualifiedOpinions, statusOf } from './releases.mjs';

function summarize(s, file, round, at) {
  const issued = s.get(`SELECT * FROM release WHERE case_id=? AND superseded_at IS NULL`, file.id);
  if (issued && statusOf(issued, file, at) === 'current') {
    return { label: file.label, action: 'issued', release: issued.id, at: iso(issued.issued_at) };
  }
  if (file.status !== 'consented' || at >= file.consent_until || at >= round.review_ends) {
    return { label: file.label, action: file.status === 'sealed' ? 'consent-needed' : 'closed', release: issued?.id ?? null };
  }
  const seats = liveSeats(s, file.id, at);
  const holding = seats.filter((row) => ['offered', 'opened'].includes(row.phase)).length;
  const pledged = seats.filter((row) => row.phase === 'committed').length;
  const eligible = qualifiedOpinions(s, file.id);
  const positive = eligible.filter((item) => item.verdict === 'ready').length;
  const enough = eligible.length >= round.quorum;
  const split = eligible.length > 0 && positive * 2 === eligible.length;
  let action;
  if (holding) action = 'waiting-review';
  else if (!enough && pledged) action = 'awaiting-reveal';
  else if (!enough) action = 'assign';
  else if (split) action = seats.length >= round.seat_cap ? 'unresolved' : 'needs-another-school';
  else if (at < round.intake_ends) action = 'waiting-intake';
  else action = issued ? 'ready-to-replace' : 'ready-to-issue';
  return { label: file.label, action, holding, committed: pledged, opinions: eligible.length,
    release: issued?.id ?? null };
}

export function roundDocket(s, raw, ctx) {
  shape(raw, ['round'], ['after', 'limit']);
  const round = s.round(code(raw.round));
  const who = s.operator(ctx.actor, ['chair', 'auditor']);
  need(who.role === 'auditor' || who.school_id === round.school_id, 'operator_scope', '没有本轮待办权限');
  const { after, limit } = pageInput(raw);
  const files = s.all('SELECT * FROM case_file WHERE round_id=? AND id>? ORDER BY id LIMIT ?',
    round.id, after ?? '', limit + 1);
  return { round: round.id, entries: files.slice(0, limit).map((file) => ({ case: file.id, ...summarize(s, file, round, ctx.now) })),
    next: files.length > limit ? files[limit - 1].id : null };
}
