import postgres from "postgres";

/** Small document store. Every write is durable before the caller continues, which the order flow relies on. */
export type Kind = "trade" | "shadow" | "article" | "signal" | "decision" | "source" | "rule" | "policy" | "email" | "report" | "snapshot" | "cost" | "job" | "alert" | "order" | "scheduled" | "meta";
export interface Store {
  get<T>(kind: Kind, id: string): Promise<T | null>;
  put(kind: Kind, id: string, data: unknown): Promise<void>;
  all<T>(kind: Kind): Promise<T[]>;
  /** Returns false if another run holds the lock. The lock expires by itself if a run dies. */
  acquire(name: string, owner: string, ttlSeconds: number): Promise<boolean>;
  release(name: string, owner: string): Promise<void>;
}

export class MemoryStore implements Store {
  readonly rows = new Map<Kind, Map<string, string>>();
  private locks = new Map<string, { owner: string; until: number }>();
  private now: () => number;
  constructor(now: () => number = Date.now) { this.now = now; }
  async get<T>(kind: Kind, id: string) { const v = this.rows.get(kind)?.get(id); return v === undefined ? null : (JSON.parse(v) as T); }
  async put(kind: Kind, id: string, data: unknown) { if (!this.rows.has(kind)) this.rows.set(kind, new Map()); this.rows.get(kind)!.set(id, JSON.stringify(data)); }
  async all<T>(kind: Kind) { return [...(this.rows.get(kind)?.values() ?? [])].map((v) => JSON.parse(v) as T); }
  async acquire(name: string, owner: string, ttl: number) {
    const held = this.locks.get(name);
    if (held && held.until > this.now()) return false;
    this.locks.set(name, { owner, until: this.now() + ttl * 1000 });
    return true;
  }
  async release(name: string, owner: string) { if (this.locks.get(name)?.owner === owner) this.locks.delete(name); }
}

export const SCHEMA_SQL = `
create schema if not exists anchorline;
create table if not exists anchorline.records (
  kind text not null, id text not null, data jsonb not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (kind, id));
create table if not exists anchorline.locks (name text primary key, owner text not null, expires_at timestamptz not null);
alter table anchorline.records enable row level security;
alter table anchorline.locks enable row level security;
`;

export class PostgresStore implements Store {
  private sql: postgres.Sql;
  constructor(url: string) { // Supabase's transaction pooler hangs if several queries are stacked on one connection.
    this.sql = postgres(url, { prepare: false, max_pipeline: 1, max: 6, idle_timeout: 20, connect_timeout: 15 }); }
  async get<T>(kind: Kind, id: string) {
    const r = await this.sql`select data from anchorline.records where kind = ${kind} and id = ${id}`;
    return r[0] ? (r[0].data as T) : null;
  }
  async put(kind: Kind, id: string, data: unknown) {
    const doc = this.sql.json(data as postgres.JSONValue);
    await this.sql`insert into anchorline.records (kind, id, data) values (${kind}, ${id}, ${doc})
      on conflict (kind, id) do update set data = excluded.data, updated_at = now()`;
  }
  async all<T>(kind: Kind) {
    const r = await this.sql`select data from anchorline.records where kind = ${kind} order by created_at, id`;
    return r.map((x) => x.data as T);
  }
  async acquire(name: string, owner: string, ttl: number) {
    const r = await this.sql`insert into anchorline.locks (name, owner, expires_at) values (${name}, ${owner}, now() + make_interval(secs => ${ttl}))
      on conflict (name) do update set owner = excluded.owner, expires_at = excluded.expires_at
      where anchorline.locks.expires_at < now() returning owner`;
    return r.length === 1;
  }
  async release(name: string, owner: string) { await this.sql`delete from anchorline.locks where name = ${name} and owner = ${owner}`; }
  async end() { await this.sql.end(); }
}
