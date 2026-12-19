// Minimal in-memory mock of the Supabase JS client for DEMO MODE.
// Implements just the query-builder surface this app uses. Data resets on reload.
import { seed, DEMO_USER } from "./mock-data";

const COOKIE = "ep_demo_auth";

function db(): Record<string, any[]> {
  // fresh deep copy each call so mutations persist within a request but reseed per import
  return JSON.parse(JSON.stringify(seed)) as Record<string, any[]>;
}
// persist mutations in module scope (per server process / per browser tab session)
const store: Record<string, any[]> = db();

let idc = 0;
const nid = () => `demo-${Date.now().toString(36)}-${++idc}`;

class Query {
  private rows: any[];
  private op: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private payload: any = null;
  private filters: ((r: any) => boolean)[] = [];
  private sorts: { col: string; asc: boolean }[] = [];
  private lim: number | null = null;
  private singleMode = false;
  private onConflict: string | null = null;
  private countExact = false;

  constructor(private table: string) {
    this.rows = store[table] || (store[table] = []);
  }

  select(_cols?: string, opts?: { count?: string }) {
    if (opts?.count === "exact") this.countExact = true;
    return this;
  }
  eq(col: string, val: any) { this.filters.push((r) => r[col] === val); return this; }
  neq(col: string, val: any) { this.filters.push((r) => r[col] !== val); return this; }
  in(col: string, vals: any[]) { this.filters.push((r) => vals.includes(r[col])); return this; }
  ilike(col: string, pat: string) {
    const re = new RegExp("^" + pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".") + "$");
    this.filters.push((r) => re.test(String(r[col] ?? "")));
    return this;
  }
  like(col: string, pat: string) { return this.ilike(col, pat); }
  gte(col: string, val: any) { this.filters.push((r) => String(r[col]) >= String(val)); return this; }
  lte(col: string, val: any) { this.filters.push((r) => String(r[col]) <= String(val)); return this; }
  lt(col: string, val: any) { this.filters.push((r) => String(r[col]) < String(val)); return this; }
  gt(col: string, val: any) { this.filters.push((r) => String(r[col]) > String(val)); return this; }
  filter(col: string, op: string, val: any) {
    if (op === "ilike") return this.ilike(col, val);
    if (op === "eq") return this.eq(col, val);
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) { this.sorts.push({ col, asc: opts?.ascending !== false }); return this; }
  limit(n: number) { this.lim = n; return this; }
  single() { this.singleMode = true; return this; }
  maybeSingle() { this.singleMode = true; return this; }

  insert(rows: any | any[]) {
    this.op = "insert";
    const arr = Array.isArray(rows) ? rows : [rows];
    this.payload = arr.map((r) => ({ id: r.id ?? nid(), created_at: r.created_at ?? new Date().toISOString(), ...r }));
    return this;
  }
  update(obj: any) { this.op = "update"; this.payload = obj; return this; }
  upsert(rows: any | any[], opts?: { on_conflict?: string }) {
    this.op = "upsert"; this.onConflict = opts?.on_conflict ?? null;
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  delete() { this.op = "delete"; return this; }

  // make the builder thenable like PostgrestBuilder (pages may `await` without .execute())
  then(onFulfilled?: any, onRejected?: any) {
    return this.execute().then(onFulfilled, onRejected);
  }

  private matched() { return this.rows.filter((r) => this.filters.every((f) => f(r))); }

  async execute() {
    const matched = this.matched();
    let out: any[] = [];
    let error: any = null;

    if (this.op === "insert") {
      for (const r of this.payload) {
        const row = { id: r.id ?? nid(), created_at: r.created_at ?? new Date().toISOString(), ...r };
        this.rows.push(row); out.push(row);
      }
    } else if (this.op === "update") {
      for (const r of matched) Object.assign(r, this.payload, { updated_at: new Date().toISOString() });
      out = matched;
    } else if (this.op === "delete") {
      for (const r of matched) this.rows.splice(this.rows.indexOf(r), 1);
      out = matched;
    } else if (this.op === "upsert") {
      const keys = this.onConflict ? this.onConflict.split(",") : ["id"];
      for (const r of this.payload) {
        const ex = this.rows.find((x) => keys.every((k) => x[k] === r[k]));
        if (ex) Object.assign(ex, r); else { const row = { id: r.id ?? nid(), created_at: new Date().toISOString(), ...r }; this.rows.push(row); out.push(row); }
      }
    } else {
      out = matched.map((r) => ({ ...r }));
      for (const s of [...this.sorts].reverse()) {
        out.sort((a, b) => {
          const av = a[s.col], bv = b[s.col];
          return (av > bv ? 1 : av < bv ? -1 : 0) * (s.asc ? 1 : -1);
        });
      }
      if (this.lim != null) out = out.slice(0, this.lim);
    }

    if (this.singleMode) {
      if (out.length === 0) return { data: null, error: { message: "JSON object requested, multiple (or no) rows returned" }, count: this.countExact ? 0 : null };
      return { data: out[0], error: null, count: this.countExact ? out.length : null };
    }
    return { data: out, error, count: this.countExact ? out.length : null };
  }
}

function isAuthed(): boolean {
  if (typeof document !== "undefined") {
    return document.cookie.includes(`${COOKIE}=1`);
  }
  return false;
}

export function createMockClient(opts?: { server?: boolean }) {
  const serverAuthed = () => {
    try {
      // server components: check cookie via next/headers is async in 14.2? cookies() is sync
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { cookies } = require("next/headers");
      return cookies().get(COOKIE)?.value === "1";
    } catch { return false; }
  };

  const auth = {
    async getUser() {
      const ok = opts?.server ? serverAuthed() : isAuthed();
      return { data: { user: ok ? DEMO_USER : null }, error: null };
    },
    async getSession() {
      const ok = opts?.server ? serverAuthed() : isAuthed();
      return { data: { session: ok ? { access_token: "demo-token", user: DEMO_USER } : null }, error: null };
    },
    async signUp({ email, password, options }: any) {
      if (typeof document !== "undefined") {
        document.cookie = `${COOKIE}=1; path=/; max-age=86400*30`;
      }
      return { data: { user: { ...DEMO_USER, email, user_metadata: options?.data || {} }, session: null }, error: null };
    },
    async signInWithPassword({ email }: any) {
      if (typeof document !== "undefined") {
        document.cookie = `${COOKIE}=1; path=/; max-age=86400*30`;
      }
      return { data: { user: { ...DEMO_USER, email }, session: { access_token: "demo-token" } }, error: null };
    },
    async signOut() {
      if (typeof document !== "undefined") {
        document.cookie = `${COOKIE}=; path=/; max-age=0`;
      }
      return { error: null };
    },
    async resetPasswordForEmail() { return { data: {}, error: null }; },
    async updateUser() { return { data: { user: DEMO_USER }, error: null }; },
    onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
  };

  return {
    auth,
    from(table: string) { return new Query(table); },
    storage: {
      from(_bucket: string) {
        return {
          async upload() { return { data: { path: "demo" }, error: null }; },
          async remove() { return { data: [], error: null }; },
          getPublicUrl(p: string) { return { data: { publicUrl: `#demo/${p}` } }; },
        };
      },
    },
    rpc() { return { execute: async () => ({ data: [], error: null }) }; },
  };
}
