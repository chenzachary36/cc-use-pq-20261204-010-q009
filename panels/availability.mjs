import { active, code, iso, need, pageInput, shape } from '../storage/shape.mjs';
import { liveAssignment, liveSeats } from './seats.mjs';

function countLoad(s, round, now) {
  const byReviewer = new Map();
  const rows = s.all(`SELECT reviewer,phase,accept_ends,due_at FROM assignment
    WHERE round_id=? AND phase IN ('offered','opened')`, round.id);
  for (const row of rows) {
    if (liveAssignment(row, now)) byReviewer.set(row.reviewer, (byReviewer.get(row.reviewer) ?? 0) + 1);
  }
  return byReviewer;
}

function fit(row, file, round, seats, loads, now, deniedSchools) {
  const due = Math.min(round.review_ends, file.consent_until ?? now, now + round.lease_ms, row.ends);
  if (file.status !== 'consented' || !active(file.consent_at, file.consent_until, now)) return 'awaiting-consent';
  if (!active(round.starts, round.review_ends, now)) return 'outside-round';
  if (round.school_id === row.school_id || file.participant === row.reviewer || deniedSchools.includes(row.school_id)) {
    return 'conflict';
  }
  if (row.closed_at !== null || !active(row.starts, row.ends, now)) return 'inactive-credential';
  if (!JSON.parse(row.topics).includes(round.topic)) return 'outside-topic';
  if (seats.some((item) => item.school_id === row.school_id || item.reviewer === row.reviewer)) return 'represented';
  if (seats.length >= round.seat_cap) return 'panel-full';
  if ((loads.get(row.reviewer) ?? 0) >= round.reviewer_cap) return 'reviewer-at-capacity';
  const deadline = now < round.commit_ends ? Math.min(due, round.commit_ends) : due;
  if (deadline - now < 2) return 'no-acceptance-window';
  return null;
}

export function openRoster(s, raw, ctx) {
  shape(raw, ['case'], ['after', 'limit']);
  const file = s.file(code(raw.case));
  const round = s.round(file.round_id);
  s.operator(ctx.actor, ['chair'], round.school_id);
  const { after, limit } = pageInput(raw);
  const currentRelease = s.get(`SELECT id FROM release WHERE case_id=? AND restricted_at IS NULL AND superseded_at IS NULL`, file.id);
  need(!currentRelease, 'already_released', '当前结论有效，无需继续分派');
  const seats = liveSeats(s, file.id, ctx.now);
  const loads = countLoad(s, round, ctx.now);
  const conflicts = JSON.parse(file.conflicts);
  const reviewers = s.all(`SELECT r.* FROM reviewer_key r
    WHERE r.reviewer>? AND NOT EXISTS (
      SELECT 1 FROM reviewer_key newer WHERE newer.reviewer=r.reviewer AND newer.revision>r.revision)
    ORDER BY r.reviewer LIMIT ?`, after ?? '', limit + 1);
  return { case: file.id, label: file.label, remaining: round.seat_cap - seats.length,
    candidates: reviewers.slice(0, limit).map((row) => {
      const reason = fit(row, file, round, seats, loads, ctx.now, conflicts);
      return { reviewer: row.reviewer, school: row.school_id, credential: row.id, assignable: reason === null,
        reason, inProgress: loads.get(row.reviewer) ?? 0, credentialEnds: iso(row.ends) };
    }), next: reviewers.length > limit ? reviewers[limit - 1].reviewer : null };
}
