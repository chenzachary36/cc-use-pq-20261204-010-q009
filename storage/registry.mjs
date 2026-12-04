import { randomBytes } from 'node:crypto';
import { code, enumValue, list, need, shape, unique, words } from './shape.mjs';

export function initialize(s, raw, ctx) {
  shape(raw, ['kind', 'desk', 'schools', 'operators']);
  need(!s.get('SELECT 1 FROM desk'), 'initialized', '台账已经建立');
  const desk = code(raw.desk);
  const schools = list(raw.schools, 3, 40, (item) => {
    shape(item, ['id', 'name']);
    return { id: code(item.id), name: words(item.name, 160) };
  });
  const schoolIds = new Set(unique(schools.map((item) => item.id)));
  const operators = list(raw.operators, 5, 120, (item) => {
    shape(item, ['id', 'role', 'school']);
    const role = enumValue(item.role, ['registrar', 'approver', 'intake', 'chair', 'auditor']);
    const school = item.school === null ? null : code(item.school);
    need(['intake', 'chair'].includes(role) ? schoolIds.has(school) : school === null,
      'school_role', '校属经办人须明确所属学校，全局角色不附属学校');
    return { id: code(item.id), role, school };
  });
  unique(operators.map((item) => item.id));
  need(operators.some((item) => item.id === ctx.actor && item.role === 'registrar') &&
    ['approver', 'intake', 'chair', 'auditor'].every((role) => operators.some((item) => item.role === role)),
  'bootstrap_roles', '建账需要登记员本人和可独立办公的角色');
  const chairs = operators.filter((member) => member.role === 'chair');
  need(chairs.some((chair) => operators.some((item) => item.role === 'intake' && item.school === chair.school)),
    'bootstrap_roles', '至少一所学校须具备分别负责收件与评阅的人员');
  s.run('INSERT INTO desk VALUES (1,?,?,?)', desk, randomBytes(32).toString('base64url'), ctx.now);
  for (const item of schools) s.run('INSERT INTO school VALUES (?,?)', item.id, item.name);
  for (const item of operators) s.run('INSERT INTO operator VALUES (?,?,?)', item.id, item.school, item.role);
  return { desk, schools: schools.length, operators: operators.length };
}
