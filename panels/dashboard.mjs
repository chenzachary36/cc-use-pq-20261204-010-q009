import { code, iso, need, pageInput, shape } from '../storage/shape.mjs';
import { liveAssignment, liveSeats } from './seats.mjs';

export function panelStatus(s, raw, ctx) {
  shape(raw, ['case'], ['after', 'limit']);
  const file = s.file(code(raw.case));
  const round = s.round(file.round_id);
  const operator = s.operator(ctx.actor, ['chair', 'auditor']);
  need(operator.role === 'auditor' || operator.school_id === round.school_id,
    'operator_scope', '只有本轮负责人可查看分派');
  const { after, limit } = pageInput(raw);
  const rows = s.all(`SELECT a.*,o.disputed_at,
    (SELECT count(*) FROM disclosure d WHERE d.assignment_id=a.id) AS access_count
    FROM assignment a LEFT JOIN opinion o ON o.assignment_id=a.id
    WHERE a.case_id=? AND a.id>? ORDER BY a.id LIMIT ?`, file.id, after ?? '', limit + 1);
  const activeCount = liveSeats(s, file.id, ctx.now).length;
  return { case: file.id, label: file.label, capacity: round.seat_cap, occupied: activeCount,
    seats: rows.slice(0, limit).map((row) => ({
      assignment: row.id, reviewer: row.reviewer, school: row.school_id, due: iso(row.due_at),
      state: row.disputed_at !== null ? 'challenged' :
        ['offered', 'opened'].includes(row.phase) && !liveAssignment(row, ctx.now) ? 'expired' : row.phase,
      disclosed: row.access_count, stopped: row.termination,
    })), next: rows.length > limit ? rows[limit - 1].id : null };
}
