/**
 * 本地 D1 兼容层：用 Node 24 内置的 node:sqlite 模拟 Cloudflare D1。
 * API 只覆盖项目实际用到的部分：prepare/bind/first/all/run/exec/batch。
 */

import { DatabaseSync } from 'node:sqlite';

class LocalStatement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new LocalStatement(this.db, this.sql, params);
  }

  async first(column) {
    const row = this.db.prepare(this.sql).get(...this.params);
    if (!row) return null;
    return column ? row[column] : row;
  }

  async all() {
    const rows = this.db.prepare(this.sql).all(...this.params);
    return { results: rows, success: true };
  }

  async run() {
    const info = this.db.prepare(this.sql).run(...this.params);
    return { success: true, meta: { changes: info.changes, last_row_id: info.lastInsertRowid } };
  }

  _runSync() {
    return this.db.prepare(this.sql).run(...this.params);
  }
}

export class LocalD1 {
  constructor(filename) {
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = OFF;');
  }

  prepare(sql) {
    return new LocalStatement(this.db, sql);
  }

  async exec(sql) {
    this.db.exec(sql);
    return { count: 0, duration: 0 };
  }

  async batch(statements) {
    this.db.exec('BEGIN IMMEDIATE');
    const results = [];
    try {
      for (const statement of statements) {
        results.push(statement._runSync());
      }
      this.db.exec('COMMIT');
      return results.map((info) => ({ success: true, meta: { changes: info.changes } }));
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close() {
    this.db.close();
  }
}
