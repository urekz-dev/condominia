-- Made-up data for local development. `pnpm run db:reset` loads it after the migrations.
-- Every user has the same password, "condominia", and it is public. In a deployed database, only through tools/seed, which
-- changes it, and never next to real data (ADR-0032).
-- Checked by src/postgres/seed.integration.test.ts. Who is who: docs/datos-de-prueba.md.

create extension if not exists "uuid-ossp";

-- The same name always gives the same id, so links and tests survive a reset.
create function pg_temp.id(name text) returns uuid language sql immutable as $$
  select uuid_generate_v5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'condominia:' || name)
$$;

-- ---------------------------------------------------------------- Catalog
-- The two residentials repeat names on purpose (section Norte, subdivision Los Robles, unit 14):
-- a query that forgets where a name belongs mixes them up, and it shows.

insert into public.residentials (id, name) values
  (pg_temp.id('valle'), 'Valle Real'),
  (pg_temp.id('lago'), 'Lago Azul');

insert into public.sections (id, residential_id, name, normalized_name) values
  (pg_temp.id('valle/norte'), pg_temp.id('valle'), 'Norte', 'NORTE'),
  (pg_temp.id('valle/sur'), pg_temp.id('valle'), 'Sur', 'SUR'),
  (pg_temp.id('lago/norte'), pg_temp.id('lago'), 'Norte', 'NORTE');

insert into public.subdivisions (id, section_id, name, normalized_name) values
  (pg_temp.id('valle/norte/robles'), pg_temp.id('valle/norte'), 'Los Robles', 'LOS ROBLES'),
  (pg_temp.id('valle/norte/lomas'), pg_temp.id('valle/norte'), 'Las Lomas', 'LAS LOMAS'),
  (pg_temp.id('valle/sur/sauces'), pg_temp.id('valle/sur'), 'Los Sauces', 'LOS SAUCES'),
  (pg_temp.id('lago/norte/robles'), pg_temp.id('lago/norte'), 'Los Robles', 'LOS ROBLES'),
  (pg_temp.id('lago/norte/alamos'), pg_temp.id('lago/norte'), 'Los Álamos', 'LOS ÁLAMOS');

-- Units 1 to N. Las Lomas writes them as "01", "02"…: shown with the zero, compared without it (HU-01 R-02, R-09).
insert into public.units (id, subdivision_id, label, normalized_label)
select pg_temp.id(path || '/' || n), pg_temp.id(path), case when padded then lpad(n::text, 2, '0') else n::text end, n::text
from (values ('valle/norte/robles', 40, false), ('valle/norte/lomas', 24, true), ('valle/sur/sauces', 30, false),
             ('lago/norte/robles', 20, false), ('lago/norte/alamos', 16, false)) as v(path, units, padded)
cross join lateral generate_series(1, units) as n;

insert into public.units (id, subdivision_id, label, normalized_label) values
  (pg_temp.id('valle/norte/robles/14-b'), pg_temp.id('valle/norte/robles'), '14-b', '14-B');

-- ---------------------------------------------------------------- People

create temp table people (email text, unit text, section text, status text);
insert into people values
  -- Valle Real
  ('ana@valle-real.example', 'valle/norte/robles/1', null, 'active'),
  ('beto@valle-real.example', 'valle/norte/robles/2', null, 'active'),
  ('eva@valle-real.example', 'valle/norte/robles/3', null, 'invited'),
  ('dan@valle-real.example', 'valle/norte/robles/4', null, 'deactivated'),
  ('luz@valle-real.example', 'valle/norte/lomas/1', null, 'active'),
  ('sol@valle-real.example', 'valle/sur/sauces/1', null, 'active'),
  ('gus@valle-real.example', null, 'valle/norte', 'active'),
  ('gil@valle-real.example', null, 'valle/norte', 'deactivated'),
  -- Lago Azul
  ('cira@lago-azul.example', 'lago/norte/robles/1', null, 'active'),
  ('gabo@lago-azul.example', null, 'lago/norte', 'active');

insert into public.accounts (id, email, role, unit_id, section_id, status, code_hash, code_expires_at)
select pg_temp.id(email), email, case when unit is null then 'guard' else 'resident' end, pg_temp.id(unit), pg_temp.id(section), status,
       -- No code gives this hash: the invitation cannot be redeemed.
       case status when 'invited' then 'seed' end, case status when 'invited' then now() + interval '72 hours' end
from people;

-- Logins: everyone but the invited, who have not activated their account yet.
create temp table logins as
  select email from people where status <> 'invited'
  union all
  select unnest(array['admin@valle-real.example', 'norte@valle-real.example', 'robles@valle-real.example', 'admin@lago-azul.example']);

insert into auth.users (id, email, email_verified) select pg_temp.id(email), email, true from logins;

-- better-auth's hash of "condominia" (scrypt, "salt:key"). The same for everyone: it is not a secret.
insert into auth.credentials (user_id, provider_id, account_id, password)
select pg_temp.id(email), 'credential', pg_temp.id(email),
       '5eb38a38cccb3daf9c4ae3c043024e3c:ff55208309f1a0395c0df3c798d42fbdf43dd5094500dd2e8e56cf95c207d4e4de79ea9ec7162cc81e03900d024fe2664f864eaa8730ab6db774d788a51041c6'
from logins;

insert into public.admin_scopes (user_id, residential_id, section_id, subdivision_id) values
  (pg_temp.id('admin@valle-real.example'), pg_temp.id('valle'), null, null),
  (pg_temp.id('norte@valle-real.example'), null, pg_temp.id('valle/norte'), null),
  (pg_temp.id('robles@valle-real.example'), null, null, pg_temp.id('valle/norte/robles')),
  (pg_temp.id('admin@lago-azul.example'), pg_temp.id('lago'), null, null);

-- ---------------------------------------------------------------- Audit
-- What the domain would have recorded, by the admin of each residential, over the last month.

insert into public.audit_entries (actor_id, occurred_at, action, section_id, subdivision_id, details)
select a.user_id, now() - interval '30 days', 'SUBDIVISION_CREATED', s.id, d.id, jsonb_build_object('name', d.name)
from public.subdivisions d join public.sections s on s.id = d.section_id join public.admin_scopes a on a.residential_id = s.residential_id;

insert into public.audit_entries (actor_id, occurred_at, action, subdivision_id, details)
select a.user_id, now() - interval '29 days', 'UNIT_BATCH_CREATED', d.id,
       jsonb_build_object('labels', (select jsonb_agg(u.label) from public.units u where u.subdivision_id = d.id))
from public.subdivisions d join public.sections s on s.id = d.section_id join public.admin_scopes a on a.residential_id = s.residential_id;

insert into public.audit_entries (actor_id, occurred_at, action, account_id, details)
select pg_temp.id('admin@' || split_part(c.email, '@', 2)),
       case c.status when 'invited' then now() else now() - interval '20 days' end, 'ACCOUNT_INVITED', c.id,
       jsonb_build_object('assignment', case c.role when 'resident' then jsonb_build_object('role', c.role, 'unitId', c.unit_id)
                                                    else jsonb_build_object('role', c.role, 'sectionId', c.section_id) end)
from public.accounts c;

insert into public.audit_entries (actor_id, occurred_at, action, account_id)
select id, now() - interval '19 days', 'ACCOUNT_ACTIVATED', id from public.accounts where status <> 'invited';

insert into public.audit_entries (actor_id, occurred_at, action, account_id)
select pg_temp.id('admin@' || split_part(email, '@', 2)), now() - interval '5 days', 'ACCOUNT_DEACTIVATED', id
from public.accounts where status = 'deactivated';

-- ---------------------------------------------------------------- Rules (HU-12)
-- A copy of the same two made-up rulebooks for some subdivisions. The hour says whose it is, so a leak shows. The two
-- articles about pets contradict each other on purpose (R-13). Las Lomas and Los Álamos have no rules.
-- They are pending: their embeddings come from the provider, and the next article published or edited brings them along.

create temp table rules as
select pg_temp.id(path) as subdivision_id, pg_temp.id(path || '/' || book) as rulebook_id, pg_temp.id(path || '/' || book || '/' || title) as id,
       book, title, replace(body, '{hour}', hour) as body
from (values ('valle/norte/robles', '23:00'), ('valle/sur/sauces', '21:00'), ('lago/norte/robles', '22:00')) as s(path, hour)
cross join (values
  ('Interno', 'Ruido', 'Se prohíbe la música alta después de las {hour}.'),
  ('Interno', 'Mascotas', 'Cada vivienda puede tener como máximo dos animales de compañía. Pueden pasear por el jardín con correa, y su dueño recoge sus desechos.'),
  ('Interno', 'Mudanzas', 'Las mudanzas se hacen de lunes a sábado, de 8:00 a 18:00, con aviso a la administración 48 horas antes.'),
  ('Áreas comunes', 'Alberca', 'La alberca abre de martes a domingo, de 7:00 a {hour}. Los menores de 12 años entran con un adulto.'),
  ('Áreas comunes', 'Mascotas', 'Se prohíbe la entrada de animales al jardín, la alberca y el salón de eventos.')
) as r(book, title, body);

insert into public.rulebooks (id, subdivision_id, name, normalized_name)
select distinct rulebook_id, subdivision_id, book, upper(book) from rules;

insert into public.rule_articles (id, rulebook_id, subdivision_id, title, normalized_title, body)
select id, rulebook_id, subdivision_id, title, upper(title), body from rules;

insert into public.audit_entries (actor_id, occurred_at, action, subdivision_id, details)
select a.user_id, now() - interval '28 days', e.action, e.subdivision_id, e.details
from (select subdivision_id, 'RULEBOOK_CREATED' as action, jsonb_build_object('name', name) as details from public.rulebooks
      union all select subdivision_id, 'RULE_ARTICLE_PUBLISHED', jsonb_build_object('title', title) from public.rule_articles) e
join public.subdivisions d on d.id = e.subdivision_id join public.sections s on s.id = d.section_id
join public.admin_scopes a on a.residential_id = s.residential_id and a.user_id in (select pg_temp.id(email) from logins);
