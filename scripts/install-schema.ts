import postgres from "postgres";
import { PostgresStore, SCHEMA_SQL } from "../src/server/store";
// Creates only the `anchorline` schema. Reads the connection string from the environment and never prints it.
const url = process.env.DATABASE_URL; if (!url) throw new Error("DATABASE_URL is not set");
const sql = postgres(url, { prepare: false, max: 1 });
const before = (await sql`select schema_name from information_schema.schemata where schema_name = 'anchorline'`).length;
await sql.unsafe(SCHEMA_SQL);
const tables = await sql`select table_name, (select relrowsecurity from pg_class where oid = (table_schema||'.'||table_name)::regclass) rls from information_schema.tables where table_schema = 'anchorline'`;
console.log({ existedBefore: before === 1, tables: tables.map((t) => [t.table_name, t.rls]) });
const s = new PostgresStore(url);
await s.put("meta", "install-check", { ok: true, n: 1.5 }); console.log("read back", await s.get("meta", "install-check"));
console.log("lock", await s.acquire("install-check", "a", 30), "second holder", await s.acquire("install-check", "b", 30)); await s.release("install-check", "a");
await sql`delete from anchorline.records where kind = 'meta' and id = 'install-check'`;
await sql.end(); await s.end();
