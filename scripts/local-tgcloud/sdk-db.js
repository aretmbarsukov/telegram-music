// Local stand-in for the platform's `sdk/db`: drizzle-orm (whose API the SDK
// follows) over an in-memory node:sqlite database. For tests and `npm run tg:dev`.
import { DatabaseSync } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { getTableConfig, integer, sqliteTable, text, SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';

export * from 'drizzle-orm';
export { index, integer, primaryKey, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
export const table = sqliteTable;
export const boolean = name => integer(name, { mode: 'boolean' });
export const json = name => text(name, { mode: 'json' });

const dialect = new SQLiteSyncDialect();
let sqlite;

function prepare(statement, params) {
  if (params.length > 999) throw new Error(`Too many SQL variables: ${params.length}`);
  return sqlite.prepare(statement);
}

const orm = drizzle(async (statement, params, method) => {
  const prepared = prepare(statement, params);
  if (method === 'run') {
    const { changes, lastInsertRowid } = prepared.run(...params);
    return { rowsAffected: Number(changes), lastInsertRowid: Number(lastInsertRowid), rows: [] };
  }
  prepared.setReturnArrays(true);
  return { rows: method === 'get' ? prepared.get(...params) : prepared.all(...params) };
});

const raw = method => async query => {
  const { sql: statement, params } = dialect.sqlToQuery(query);
  return prepare(statement, params)[method](...params) ?? null;
};

export const db = {
  select: (...args) => orm.select(...args),
  insert: (...args) => orm.insert(...args),
  update: (...args) => orm.update(...args),
  delete: (...args) => orm.delete(...args),
  all: raw('all'),
  get: raw('get'),
  run: raw('run'),
};
export default db;

const quote = name => `"${name}"`;
const literal = value => (typeof value === 'string' ? `'${value}'` : String(Number(value)));

/** What `npx tgcloud migrate` does on the platform: creates the tables of schema.js. */
export function createTables(schema) {
  sqlite = new DatabaseSync(':memory:');
  for (const definition of Object.values(schema)) {
    const { name, columns, indexes, primaryKeys } = getTableConfig(definition);
    const parts = columns.map(column => [
      quote(column.name), column.getSQLType(),
      column.primary ? 'PRIMARY KEY' : '',
      column.notNull ? 'NOT NULL' : '',
      column.default !== undefined ? `DEFAULT ${literal(column.default)}` : '',
    ].filter(Boolean).join(' '));
    for (const key of primaryKeys) parts.push(`PRIMARY KEY (${key.columns.map(column => quote(column.name)).join(', ')})`);
    sqlite.exec(`CREATE TABLE ${quote(name)} (${parts.join(', ')})`);
    for (const { config } of indexes) {
      sqlite.exec(`CREATE ${config.unique ? 'UNIQUE ' : ''}INDEX ${quote(config.name)} ON ${quote(name)} (${config.columns.map(column => quote(column.name)).join(', ')})`);
    }
  }
}
