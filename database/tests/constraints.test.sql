-- What only the database can guarantee for HU-01 and HU-02. Run with: pnpm run test:db
-- Runs as postgres, which bypasses RLS: access policies are tested separately.
begin;
create schema tap; -- apart, so that what is ours is all there is in public
create extension pgtap with schema tap;
set local search_path = public, tap;
select plan(30);

-- If only this one fails, the container is from another image: docker rm -f condominia-db, db:start and db:reset.
select is((select extversion from pg_extension where extname = 'vector'), '0.8.7', 'ADR-0032: pgvector is the version of Neon');

insert into public.residentials (id, name) values ('00000000-0000-0000-0000-0000000000a1', 'Residencial');
insert into public.sections (id, residential_id, name, normalized_name) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'Norte', 'NORTE'),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000a1', 'Sur', 'SUR');
insert into public.subdivisions (id, section_id, name, normalized_name) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1', 'Los Robles', 'LOS ROBLES'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000b1', 'Las Lomas', 'LAS LOMAS');
insert into public.units (id, subdivision_id, label, normalized_label) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', '014', '14');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'e1');

-- HU-01 · Catalog
select throws_ok(
  $$insert into public.units (subdivision_id, label, normalized_label) values ('00000000-0000-0000-0000-0000000000c1', '14', '14')$$,
  '23505', null, 'HU-01 R-03: a unit label is unique within its subdivision');
select lives_ok(
  $$insert into public.units (subdivision_id, label, normalized_label) values ('00000000-0000-0000-0000-0000000000c2', '14', '14')$$,
  'HU-01 R-03: another subdivision can have the same label');
select throws_ok(
  $$insert into public.subdivisions (section_id, name, normalized_name) values ('00000000-0000-0000-0000-0000000000b1', 'los robles', 'LOS ROBLES')$$,
  '23505', null, 'HU-01 R-08: a subdivision name is unique within its section');
select lives_ok(
  $$insert into public.subdivisions (section_id, name, normalized_name) values ('00000000-0000-0000-0000-0000000000b2', 'Los Robles', 'LOS ROBLES')$$,
  'HU-01 R-08: another section can have the same name');
select throws_ok(
  $$insert into public.sections (residential_id, name, normalized_name) values ('00000000-0000-0000-0000-0000000000a1', 'norte', 'NORTE')$$,
  '23505', null, 'HU-01 R-10: a section name is unique within its residential');
select throws_ok(
  $$insert into public.units (subdivision_id, label, normalized_label) values ('00000000-0000-0000-0000-0000000000ff', '1', '1')$$,
  '23503', null, 'HU-01 R-13: a unit needs an existing subdivision');
select throws_ok(
  $$insert into public.units (subdivision_id, label, normalized_label) values (null, '1', '1')$$,
  '23502', null, 'HU-01 R-01: a unit always belongs to a subdivision');
select throws_ok(
  $$delete from public.subdivisions where id = '00000000-0000-0000-0000-0000000000c1'$$,
  '23503', null, 'HU-01 R-01: a subdivision with units cannot be deleted');
select throws_ok(
  $$insert into public.units (subdivision_id, label, normalized_label) values ('00000000-0000-0000-0000-0000000000c1', 'x', repeat('X', 21))$$,
  '23514', null, 'HU-01 R-04: a normalized label has at most 20 characters');

-- HU-02 · Accounts
select lives_ok(
  $$insert into public.accounts (id, email, role, unit_id, status, code_hash, code_expires_at)
    values ('00000000-0000-0000-0000-0000000000f1', 'ana@correo.mx', 'resident', '00000000-0000-0000-0000-0000000000d1', 'invited', 'hash', now())$$,
  'an invited resident with a unit is valid');
select lives_ok(
  $$insert into public.accounts (email, role, section_id, status) values ('leo@correo.mx', 'guard', '00000000-0000-0000-0000-0000000000b1', 'active')$$,
  'an active guard with a section is valid');
select throws_ok(
  $$insert into public.accounts (email, role, section_id, status) values ('ana@correo.mx', 'guard', '00000000-0000-0000-0000-0000000000b1', 'active')$$,
  '23505', null, 'HU-02 R-06: an email is unique in the whole system');
select throws_ok(
  $$insert into public.accounts (email, role, status) values ('x@correo.mx', 'resident', 'active')$$,
  '23514', null, 'assignment: a resident without a unit is rejected');
select throws_ok(
  $$insert into public.accounts (email, role, status) values ('x@correo.mx', 'guard', 'active')$$,
  '23514', null, 'assignment: a guard without a section is rejected');
select throws_ok(
  $$insert into public.accounts (email, role, section_id, status) values ('x@correo.mx', 'resident', '00000000-0000-0000-0000-0000000000b1', 'active')$$,
  '23514', null, 'assignment: a resident with a section instead of a unit is rejected');
select throws_ok(
  $$insert into public.accounts (email, role, unit_id, section_id, status) values ('x@correo.mx', 'resident', '00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b1', 'active')$$,
  '23514', null, 'assignment: both a unit and a section is rejected');
select throws_ok(
  $$insert into public.accounts (email, role, unit_id, status) values ('x@correo.mx', 'admin', '00000000-0000-0000-0000-0000000000d1', 'active')$$,
  '23514', null, 'assignment: an unknown role is rejected');
select throws_ok(
  $$insert into public.accounts (email, role, unit_id, status) values ('x@correo.mx', 'resident', '00000000-0000-0000-0000-0000000000d1', 'paused')$$,
  '23514', null, 'an unknown status is rejected');
select throws_ok(
  $$update public.accounts set status = 'active' where email = 'ana@correo.mx'$$,
  '23514', null, 'HU-02 R-09: an active account cannot keep its activation code');
select throws_ok(
  $$update public.accounts set code_expires_at = null where email = 'ana@correo.mx'$$,
  '23514', null, 'HU-02 R-08: an invitation always has a code with an expiry');

-- Admin scopes
select throws_ok(
  $$insert into public.admin_scopes (user_id) values ('00000000-0000-0000-0000-0000000000e1')$$,
  '23514', null, 'a scope points to something');
select throws_ok(
  $$insert into public.admin_scopes (user_id, residential_id, section_id) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b1')$$,
  '23514', null, 'a scope points to one thing only');

-- Audit (RNF-04)
select lives_ok(
  $$insert into public.audit_entries (id, actor_id, occurred_at, action, account_id, details)
    values ('00000000-0000-0000-0000-000000000091', '00000000-0000-0000-0000-0000000000e1', now(), 'ACCOUNT_INVITED', '00000000-0000-0000-0000-0000000000f1', '{}')$$,
  'an account audit entry is valid');
select throws_ok(
  $$insert into public.audit_entries (actor_id, occurred_at, action) values ('00000000-0000-0000-0000-0000000000e1', now(), 'ACCOUNT_ACTIVATED')$$,
  '23514', null, 'an audit entry names the object of its action');
select throws_ok(
  $$update public.audit_entries set occurred_at = now()$$,
  '42501', null, 'RNF-04: an audit entry is never edited');
select throws_ok(
  $$delete from public.audit_entries$$,
  '42501', null, 'RNF-04: an audit entry is never deleted');

-- Closed by default
select is_empty(
  $$select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity$$,
  'RLS is enabled on every public table');
select is_empty(
  $$select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('condominia_server', 'PUBLIC')$$,
  'neither the server on its own nor everyone has table privileges');
create table public.tomorrow ();
select is_empty(
  $$select grantee, privilege_type from information_schema.role_table_grants where table_name = 'tomorrow' and grantee <> 'postgres'$$,
  'nor will it have them on a new table');

select * from finish();
rollback;
