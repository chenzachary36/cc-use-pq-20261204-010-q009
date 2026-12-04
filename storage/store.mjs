import { DatabaseSync } from 'node:sqlite';
import { schema } from './schema.mjs';
import { canonical, need, present } from './shape.mjs';

export class Store {
  constructor(path) {
    this.database = new DatabaseSync(path);
    this.database.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA trusted_schema = OFF;');
    this.database.exec(schema);
  }

  get(sql, ...args) {
    return this.database.prepare(sql).get(...args);
  }

  all(sql, ...args) {
    return this.database.prepare(sql).all(...args);
  }

  run(sql, ...args) {
    return this.database.prepare(sql).run(...args);
  }

  atomic(action) {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  desk() {
    return present(this.get('SELECT * FROM desk WHERE single=1'), '须先建立复核台账');
  }

  operator(actor, roles, school = null) {
    const operator = this.get('SELECT * FROM operator WHERE id=?', actor);
    need(operator && roles.includes(operator.role) &&
      (school === null || operator.school_id === school), 'operator_scope', '经办账号无此操作或学校权限');
    return operator;
  }

  school(id) {
    return present(this.get('SELECT * FROM school WHERE id=?', id), '没有该注册学校');
  }

  round(id) {
    return present(this.get('SELECT * FROM round WHERE id=?', id), '没有此复核轮次');
  }

  file(id) {
    return present(this.get('SELECT * FROM case_file WHERE id=?', id), '没有此封存材料');
  }

  credential(id) {
    return present(this.get('SELECT * FROM reviewer_key WHERE id=?', id), '没有此评阅凭据');
  }

  assignment(id) {
    return present(this.get('SELECT * FROM assignment WHERE id=?', id), '没有此评阅分派');
  }

  close() {
    this.database.close();
  }
}

export function packed(value) {
  return canonical(value);
}
