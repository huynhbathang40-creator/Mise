// profiles + RLS (decision D17), run in PGlite = real Postgres 17 in WASM, no server, no Supabase.
// Proves: a signed-in user reads only their own row; can never insert, update or delete it, so can
// never change their role; anon reads nothing; only the owner (postgres) can promote; and even if a
// later migration grants UPDATE by mistake, the guard trigger still blocks a role change.
// Each request is simulated the way PostgREST runs it: `set local role authenticated` plus the
// verified JWT claims in `request.jwt.claims` (see sql/000_supabase_stub.sql for what is a stub).
// Run: node knowledge/supabase-auth-engineer/examples/01-profiles-rls.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const sql = (f) => readFileSync(new URL(`./sql/${f}`, import.meta.url), 'utf8');
const db = new PGlite();
await db.exec(sql('000_supabase_stub.sql'));
await db.exec(sql('001_profiles.sql'));

// The Auth server creates users; the sign-up trigger creates their profiles.
const { rows: [alice] } = await db.query(`insert into auth.users (email) values ('alice@example.com') returning id`);
const { rows: [bob] } = await db.query(`insert into auth.users (email) values ('bob@example.com') returning id`);

/** Run one statement as a PostgREST request would: as `role`, with these JWT claims. */
async function as(role, sub, text, params = [], extra = {}) {
  try {
    return await db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`,
        [JSON.stringify(sub ? { sub, role, aud: 'authenticated', ...extra } : { role })]);
      await tx.exec(`set local role ${role}`);
      const r = await tx.query(text, params);
      return { ok: true, rows: r.rows, affected: r.affectedRows ?? 0 };
    });
  } catch (e) {
    return { ok: false, code: e.code, message: e.message };
  }
}

const results = [];
const check = (name, pass, detail) => results.push({ name, pass: !!pass, detail });

let r = await as('authenticated', alice.id, 'select id, role from public.profiles');
check('alice sees exactly her own row', r.ok && r.rows.length === 1 && r.rows[0].id === alice.id && r.rows[0].role === 'user', r.rows);

r = await as('authenticated', alice.id, 'select role from public.profiles where id = $1', [bob.id]);
check("alice cannot see bob's row (0 rows, no error)", r.ok && r.rows.length === 0, r.rows);

r = await as('authenticated', alice.id, `update public.profiles set role = 'super_admin' where id = $1`, [alice.id]);
check('alice cannot promote herself (42501 permission denied)', !r.ok && r.code === '42501', r.message);

r = await as('authenticated', alice.id, `insert into public.profiles (id, role) values ($1, 'super_admin')`, [crypto.randomUUID()]);
check('alice cannot insert a profile', !r.ok && r.code === '42501', r.message);

r = await as('authenticated', alice.id, 'delete from public.profiles where id = $1', [alice.id]);
check('alice cannot delete her profile (so cannot re-create it with another role)', !r.ok && r.code === '42501', r.message);

r = await as('anon', null, 'select * from public.profiles');
check('anon (not signed in) cannot read profiles', !r.ok && r.code === '42501', r.message);

// A JWT whose user_metadata says super_admin (the user can set that with updateUser({ data })) changes nothing.
r = await as('authenticated', alice.id, 'select role from public.profiles', [], { user_metadata: { role: 'super_admin' } });
check('user_metadata.role = super_admin in the JWT is ignored; the table says "user"', r.ok && r.rows[0].role === 'user', r.rows);

// The owner promotes in the SQL editor (runs as postgres): the only way to become super_admin.
await db.query(`update public.profiles set role = 'super_admin' where id = $1`, [alice.id]);
r = await as('authenticated', alice.id, 'select role from public.profiles');
check('after the owner promotes her, alice reads super_admin', r.ok && r.rows[0].role === 'super_admin', r.rows);

// Defence in depth: simulate a FUTURE mistake that grants UPDATE with an own-row policy.
await db.exec(`grant update on public.profiles to authenticated;
  create policy "oops: users update own row" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);`);
r = await as('authenticated', bob.id, `update public.profiles set role = 'super_admin' where id = $1`, [bob.id]);
check('even with a mistaken UPDATE grant, bob cannot change his role (guard trigger)', !r.ok && r.code === '42501', r.message);
r = await as('authenticated', bob.id, `update public.profiles set updated_at = now() where id = $1`, [bob.id]);
check('...while a non-role update would go through (so the guard is what stopped it)', r.ok && r.affected === 1, r);
await db.exec(`drop policy "oops: users update own row" on public.profiles; revoke update on public.profiles from authenticated;`);

const { rows: [{ rls }] } = await db.query(`select relrowsecurity as rls from pg_class where oid = 'public.profiles'::regclass`);
check('RLS is enabled on public.profiles', rls === true, rls);

for (const x of results) console.log(`${x.pass ? 'ok  ' : 'FAIL'} ${x.name}${x.pass ? '' : `  -> ${JSON.stringify(x.detail)}`}`);
const pass = results.every((x) => x.pass);
console.log(JSON.stringify({ pass, checks: results.length }));
await db.close();
if (!pass) process.exit(1);
