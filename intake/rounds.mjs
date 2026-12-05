import { code, enumValue, iso, need, shape, utc, whole, words } from '../storage/shape.mjs';
import { topics } from '../reviewers/credentials.mjs';

export function createRound(s, raw, ctx) {
  shape(raw, ['kind', 'title', 'topic', 'starts', 'intakeEnds', 'commitEnds', 'reviewEnds', 'quorum', 'seatCap',
    'reviewerCapacity', 'leaseMinutes']);
  const chair = s.operator(ctx.actor, ['chair']);
  const starts = utc(raw.starts);
  const intakeEnds = utc(raw.intakeEnds);
  const commitEnds = utc(raw.commitEnds);
  const reviewEnds = utc(raw.reviewEnds);
  need(ctx.now <= starts && starts < intakeEnds && intakeEnds < commitEnds && commitEnds < reviewEnds &&
    reviewEnds - starts <= 90 * 86_400_000, 'round_window', '收件、承诺和揭示须在轮次有效期内先后结束');
  const quorum = whole(raw.quorum, 2, 4);
  const cap = whole(raw.seatCap, quorum, 6);
  need(s.get('SELECT count(*) AS n FROM school WHERE id<>?', chair.school_id).n >= cap,
    'round_independence', '目前外校数量不足以各自承担允许的席位');
  const scope = { topic: enumValue(raw.topic, topics), school: chair.school_id };
  s.run('INSERT INTO round VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', ctx.id, chair.school_id,
    words(raw.title, 200), scope.topic, starts, intakeEnds, commitEnds, reviewEnds, quorum, cap,
    whole(raw.reviewerCapacity, 1, 30), whole(raw.leaseMinutes, 1, 20_160) * 60_000, ctx.actor);
  return { round: ctx.id, ...scope, starts: raw.starts, intakeEnds: raw.intakeEnds, commitEnds: raw.commitEnds,
    reviewEnds: raw.reviewEnds, quorum, capacity: cap };
}

export function describeRound(s, raw, ctx) {
  shape(raw, ['round']);
  const round = s.round(code(raw.round));
  const who = s.operator(ctx.actor, ['chair', 'intake', 'auditor']);
  need(who.role === 'auditor' || who.school_id === round.school_id, 'operator_scope', '此轮不属于本校');
  return {
    round: round.id, topic: round.topic, title: round.title, school: round.school_id,
    starts: iso(round.starts), intakeEnds: iso(round.intake_ends), commitEnds: iso(round.commit_ends),
    reviewEnds: iso(round.review_ends),
    quorum: round.quorum, seatCap: round.seat_cap, reviewerCapacity: round.reviewer_cap,
    state: ctx.now < round.starts ? 'scheduled' : ctx.now < round.intake_ends ? 'intake' :
      ctx.now < round.commit_ends ? 'review' : ctx.now < round.review_ends ? 'reveal' : 'closed',
  };
}
