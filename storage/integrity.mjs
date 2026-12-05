import { digest, need, same } from './shape.mjs';
import { itemLabel, segments } from '../intake/materials.mjs';
import { authenticCommitment, authenticOpinion } from '../panels/opinions.mjs';
import { inspectJournal } from './journal.mjs';

function observe(s, sql, code) {
  const rows = s.all(sql);
  need(rows.length === 0, code, '台账存在不一致的业务记录');
}

export function verifyDesk(s, actor, anchor) {
  const journal = inspectJournal(s, actor, anchor);
  const foreign = s.all('PRAGMA foreign_key_check');
  need(foreign.length === 0, 'storage_integrity', '台账存在断开的业务引用');
  const files = s.all('SELECT * FROM case_file ORDER BY id');
  for (const file of files) {
    const payload = JSON.parse(file.materials);
    need(digest(payload) === file.digest && itemLabel(s, file) === file.label &&
      same(Object.keys(payload).sort(), [...segments].sort()), 'material_integrity', '封存件的摘录或匿名编号不一致');
  }
  observe(s, `SELECT a.id FROM assignment a JOIN case_file f ON a.case_id=f.id JOIN round r ON r.id=f.round_id
    JOIN reviewer_key k ON k.id=a.credential WHERE a.round_id<>f.round_id OR a.reviewer<>k.reviewer
    OR a.school_id<>k.school_id OR a.school_id=r.school_id OR (a.phase='filed' AND a.opened_at IS NULL)
    OR a.due_at>r.review_ends OR a.due_at>k.ends OR a.due_at>f.consent_until`, 'assignment_integrity');
  observe(s, `SELECT o.id FROM opinion o JOIN reviewer_key k ON k.id=o.credential
    WHERE (k.closure='suspect' AND o.disputed_at IS NULL)`, 'opinion_integrity');
  observe(s, `SELECT r.id FROM release r JOIN endorsement e ON e.release_id=r.id JOIN opinion o ON e.opinion_id=o.id
    WHERE r.case_id<>o.case_id OR (r.restricted_at IS NULL AND r.superseded_at IS NULL AND o.disputed_at IS NOT NULL)`,
  'release_integrity');
  observe(s, `SELECT case_id FROM release WHERE superseded_at IS NULL GROUP BY case_id HAVING count(*)>1`, 'release_lineage');
  observe(s, `SELECT k.id FROM reviewer_key k LEFT JOIN candidate c ON c.id=k.candidate_id
    WHERE c.id IS NULL OR c.decision IS NOT 'accepted' OR c.proof IS NULL OR c.proof_at>c.decided_at
    OR k.fingerprint<>c.fingerprint OR k.reviewer<>c.reviewer OR k.school_id<>c.school_id OR k.ends<>c.ends OR k.starts<c.starts
    OR k.starts<c.decided_at OR k.public_key<>c.public_key OR k.topics<>c.topics OR c.registrar=c.approver
    OR (k.revision=1 AND c.prior IS NOT NULL) OR (k.revision>1 AND NOT EXISTS (
      SELECT 1 FROM reviewer_key prior WHERE prior.id=c.prior AND prior.reviewer=k.reviewer AND prior.revision=k.revision-1
      AND prior.school_id=k.school_id AND prior.closed_at<=k.starts))`, 'reviewer_lineage');
  observe(s, `SELECT l.id FROM release l JOIN case_file c ON c.id=l.case_id JOIN round r ON r.id=c.round_id
    WHERE l.issued_at<r.intake_ends OR l.issued_at>=r.review_ends OR l.issued_at<c.consent_at
    OR l.issued_at>=c.consent_until OR (c.withdrawn_at IS NOT NULL AND l.issued_at>c.withdrawn_at)
    OR (l.restricted_at IS NOT NULL AND l.restricted_at<l.issued_at)
    OR (l.predecessor IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM release prior WHERE prior.id=l.predecessor AND prior.case_id=l.case_id
      AND prior.issued_at<=l.issued_at AND prior.superseded_at=l.issued_at))`, 'release_issuance');
  observe(s, `SELECT f.id FROM case_file f JOIN round r ON r.id=f.round_id JOIN operator e ON e.id=f.representative
    WHERE r.school_id<>e.school_id OR e.role<>'intake' OR f.created_at<r.starts OR f.created_at>=r.intake_ends
    OR (f.status='sealed' AND (f.consent_at IS NOT NULL OR f.withdrawn_at IS NOT NULL))
    OR (f.status<>'sealed' AND (f.consent_at IS NULL OR f.consent_at<f.created_at OR f.consent_until>r.review_ends))
    OR (f.status='withdrawn' AND (f.withdrawn_at IS NULL OR f.withdrawn_at<f.consent_at))`, 'intake_history');
  const opinions = s.all('SELECT * FROM opinion ORDER BY id');
  for (const opinion of opinions) authenticOpinion(s, opinion);
  const commitments = s.all('SELECT * FROM commitment ORDER BY id');
  for (const commitment of commitments) authenticCommitment(s, commitment);
  observe(s, `SELECT assignment_id FROM commitment WHERE superseded_at IS NULL
    GROUP BY assignment_id HAVING count(*)>1`, 'commitment_integrity');
  observe(s, `SELECT c.id FROM commitment c JOIN assignment a ON a.id=c.assignment_id
    JOIN round r ON r.id=a.round_id WHERE c.credential<>a.credential OR c.school_id<>a.school_id
    OR c.case_id<>a.case_id OR c.committed_at>=a.due_at
    OR (a.invited_at<r.commit_ends AND c.committed_at>=r.commit_ends)
    OR (c.superseded_at IS NOT NULL AND c.superseded_at<c.committed_at)`, 'commitment_integrity');
  observe(s, `SELECT o.id FROM opinion o JOIN assignment a ON a.id=o.assignment_id
    JOIN round r ON r.id=a.round_id LEFT JOIN commitment c ON c.id=o.commitment
    WHERE c.id IS NULL OR c.assignment_id<>o.assignment_id OR c.committed_at<>o.filed_at
    OR c.superseded_at IS NOT NULL OR o.revealed_at<r.commit_ends OR o.revealed_at>=r.review_ends
    OR o.revealed_at<o.filed_at`, 'commitment_integrity');
  observe(s, `SELECT a.id FROM result_receipt a JOIN release r ON r.id=a.release_id JOIN case_file f ON f.id=r.case_id
    WHERE a.case_id<>r.case_id OR a.representative<>f.representative OR a.seal<>r.seal OR a.at<r.issued_at`,
  'receipt_integrity');
  observe(s, `SELECT p.id FROM receipt_response p JOIN result_receipt a ON a.id=p.receipt_id
    LEFT JOIN release r ON r.id=p.successor WHERE p.at<a.at OR p.operator<>a.representative OR
    (p.resolution='replaced' AND (r.id IS NULL OR r.predecessor<>a.release_id OR NOT EXISTS (
      SELECT 1 FROM result_receipt verified WHERE verified.release_id=r.id AND verified.at<=p.at)))
    OR (p.resolution='removed' AND p.successor IS NOT NULL)`, 'receipt_response_integrity');
  const releases = s.all('SELECT * FROM release ORDER BY id');
  for (const release of releases) {
    need(digest(JSON.parse(release.body)) === release.seal, 'release_integrity', '签发摘要不匹配');
  }
  return { ...journal, materials: files.length, opinions: opinions.length,
    commitments: commitments.length, releases: releases.length };
}
