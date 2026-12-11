// Sign-up trigger always sets role = 'user' (D17), whatever the sign-up sends; and the optional
// Custom Access Token Hook (role-check option B) copies profiles.role into a `user_role` claim.
// Runs in PGlite (real Postgres 17 in WASM). sql/000 is a stub of Supabase's roles and auth.users.
// What a sign-up can send that ends up in auth.users.raw_user_meta_data (= user_metadata):
//   signUp({ email, password, options: { data: {...} } })   -> any keys the browser chooses
//   signInWithOAuth({ provider: 'google' })                  -> Google profile fields (name, picture, ...)
//   updateUser({ data: {...} })                              -> any keys, at any time, by the user
// None of them may ever choose the role.
// Run: node knowledge/supabase-auth-engineer/examples/02-signup-trigger-and-token-hook.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const sql = (f) => readFileSync(new URL(`./sql/${f}`, import.meta.url), 'utf8');
const db = new PGlite();
for (const f of ['000_supabase_stub.sql', '001_profiles.sql', '002_custom_access_token_hook.sql']) await db.exec(sql(f));

const results = [];
const check = (name, pass, detail) => results.push({ name, pass: !!pass, detail });

// 1. Sign-ups that try to pick their own role, the way the Auth server would store them.
const signups = [
  ['email sign-up with options.data.role', 'eve@example.com', { role: 'super_admin' }, { provider: 'email', providers: ['email'] }],
  ['email sign-up, role spelled differently', 'mallory@example.com', { Role: 'super_admin', user_role: 'super_admin', is_admin: true }, { provider: 'email' }],
  ['Continue with Google', 'gina@gmail.com', { full_name: 'Gina', avatar_url: 'https://lh3.googleusercontent.com/x', email_verified: true, iss: 'https://accounts.google.com', role: 'super_admin' }, { provider: 'google', providers: ['google'] }],
  ['plain sign-up', 'pat@example.com', {}, { provider: 'email' }],
];
const ids = {};
for (const [name, email, meta, app] of signups) {
  const { rows: [u] } = await db.query(
    `insert into auth.users (email, raw_user_meta_data, raw_app_meta_data) values ($1, $2, $3) returning id`,
    [email, JSON.stringify(meta), JSON.stringify(app)]);
  ids[email] = u.id;
  const { rows } = await db.query('select role from public.profiles where id = $1', [u.id]);
  check(`${name} -> profile created with role 'user'`, rows.length === 1 && rows[0].role === 'user', rows);
}

// 2. Later the user edits their metadata (updateUser({ data: { role: 'super_admin' } })): no effect.
await db.query(`update auth.users set raw_user_meta_data = raw_user_meta_data || '{"role":"super_admin"}' where id = $1`, [ids['pat@example.com']]);
let { rows } = await db.query('select role from public.profiles where id = $1', [ids['pat@example.com']]);
check('updateUser({ data: { role } }) later does not change the profile role', rows[0].role === 'user', rows);

// 3. The hook, called the way the Auth server calls it (as supabase_auth_admin) when it mints a token.
async function mint(userId) {
  const claims = { sub: userId, role: 'authenticated', aud: 'authenticated', aal: 'aal1',
    user_metadata: { role: 'super_admin' }, app_metadata: { provider: 'email' } };
  return db.transaction(async (tx) => {
    await tx.exec('set local role supabase_auth_admin');
    const { rows: [{ out }] } = await tx.query('select public.custom_access_token_hook($1::jsonb) as out',
      [JSON.stringify({ user_id: userId, claims, authentication_method: 'password' })]);
    return out.claims;
  });
}
let c = await mint(ids['eve@example.com']);
check("hook: eve's token gets user_role 'user' despite user_metadata.role", c.user_role === 'user', c);
check("hook: keeps the Postgres role claim 'authenticated' untouched", c.role === 'authenticated', c.role);

// 4. Only the owner can promote (SQL editor runs as postgres). The next token carries the new role.
await db.query(`update public.profiles set role = 'super_admin' where id = $1`, [ids['gina@gmail.com']]);
c = await mint(ids['gina@gmail.com']);
check('hook: after the owner promotes gina, her next token has user_role super_admin', c.user_role === 'super_admin', c);

// 5. Nobody else may call the hook (functions are executable by PUBLIC unless revoked).
for (const role of ['authenticated', 'anon']) {
  try {
    await db.transaction(async (tx) => {
      await tx.exec(`set local role ${role}`);
      await tx.query(`select public.custom_access_token_hook('{"user_id":"00000000-0000-0000-0000-000000000000","claims":{}}'::jsonb)`);
    });
    check(`${role} cannot execute the hook`, false, 'executed');
  } catch (e) {
    check(`${role} cannot execute the hook`, e.code === '42501', e.message);
  }
}

// 6. A user with no profile row (should not happen) still gets the least privilege.
const { rows: [orphan] } = await db.query(`select gen_random_uuid() as id`);
c = await mint(orphan.id);
check('hook: unknown user falls back to user_role user', c.user_role === 'user', c);

for (const x of results) console.log(`${x.pass ? 'ok  ' : 'FAIL'} ${x.name}${x.pass ? '' : `  -> ${JSON.stringify(x.detail)}`}`);
const pass = results.every((x) => x.pass);
console.log(JSON.stringify({ pass, checks: results.length }));
await db.close();
if (!pass) process.exit(1);
