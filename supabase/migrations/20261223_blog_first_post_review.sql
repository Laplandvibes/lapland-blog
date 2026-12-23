-- Projekti oogioaxmfnqcbvjbcodh, migraation nimi blog_first_post_review (lupa Vesa 23.12.2026). Onko ajettu:
--   select version from supabase_migrations.schema_migrations where name = 'blog_first_post_review';
-- Sivuston koodi toimii sekä ennen ajoa että sen jälkeen. Edge-funktio blog-review tarvitsee tämän tiedoston funktiot.
--
-- Uuden kirjoittajan ensimmäinen juttu luetaan ennen julkaisua.
--
-- Miksi: blogi on matkailijoiden omille jutuille, ei mainoksille. Lukijoiden ilmoitukset (20260909120000, sovelluksen
-- repo) auttavat vasta jälkikäteen, joten uuden kirjoittajan ensimmäinen juttu luetaan ensin.
--
-- Miten:
--  1) Odottava juttu = review_state 'pending' JA moderation_hidden = true. Piilotus on sama kenttä kuin
--     ilmoituksissa, koska lukukäytäntö "read posts", sivuston välikerros (functions/_middleware.js), syötteet ja
--     sovellus noudattavat sitä jo. Kirjoittaja näkee oman juttunsa omassa blogissaan ("authors read own drafts").
--  2) Päätöksen tekee tietokanta, ei selain. Heränne koskee vain suoraa kirjoitusta kirjoittajan omalla istunnolla
--     (rooli anon tai authenticated). Palvelinrooli, SQL-editori, ylläpitäjä ja report_blog_post() toimivat kuten ennen.
--  3) Piilotus, tarkistuksen tila, nosto etusivulle ja lukukerrat ovat ylläpidon päätettävissä. Heränne pitää ne
--     ennallaan, kun kirjoittaja tallentaa juttunsa.
--  4) Tieto odottavasta jutusta lähtee sähköpostiin info@laplandvibes.com (Edge-funktio blog-review, pg_cron
--     5 minuutin välein, vain kun on kerrottavaa). Viesti lähtee, kun uusi kirjoittaja julkaisee jutun; pelkkä
--     tunnuksen luonti tai luonnos ei lähetä mitään (Vesa 23.12.2026). Viestissä on yksi linkki sivulle
--     lapland.blog/api/post-action, jolla juttu luetaan kokonaan ja jolla ovat napit Julkaise ja Piilota.
--     Rakenne on sama kuin tapahtumailmoituksissa (sovelluksen repo, 20261116200000_app_local_events.sql).
--  5) Hyväksytty juttu tulee näkyviin hyväksyntähetken päivällä, ja kirjoittajan seuraavat jutut näkyvät heti.
--     Hylätty jää piiloon, ja kirjoittajan seuraava juttu luetaan taas. Mitään ei poisteta.
--
-- Tiedoston voi ajaa uudelleen. Peruminen on lopussa.

-- ── 1) Sarakkeet ────────────────────────────────────────────────────────────────────────────────────────────
-- Oletus 'approved': toimituksen 36 riviä ja kaikki muu vanha pysyy ennallaan.
alter table public.blog_posts
  add column if not exists review_state       text not null default 'approved',
  add column if not exists reviewed_at        timestamptz,
  add column if not exists review_notified_at timestamptz;

alter table public.blog_posts drop constraint if exists blog_posts_review_state_check;
alter table public.blog_posts add constraint blog_posts_review_state_check
  check (review_state in ('approved', 'pending', 'rejected'));

-- Ennen tätä sääntöä käsin piilotetut lukijajutut on jo luettu ja hylätty. Lukijoiden
-- ilmoitusten vuoksi piilotettuihin ei kosketa.
update public.blog_posts p
   set review_state = 'rejected', reviewed_at = coalesce(p.moderation_hidden_at, now())
 where p.author_id is not null and p.moderation_hidden and p.review_state = 'approved'
   and not exists (select 1 from public.blog_post_reports r where r.post_id = p.id);

comment on column public.blog_posts.review_state is
  'approved = saa näkyä, pending = uuden kirjoittajan juttu odottaa lukijaa, rejected = luettu eikä julkaista. pending ja rejected ovat aina myös moderation_hidden = true.';
comment on column public.blog_posts.review_notified_at is
  'Milloin odottavasta jutusta lähti viesti info@:iin (blog-review). null + pending = kertomatta.';

-- ── 2) Hyväksytyt kirjoittajat ──────────────────────────────────────────────────────────────────────────────
-- Oma taulu eikä profiilin sarake: kirjoittaja saa muuttaa omaa profiiliriviään, tätä ei.
create table if not exists public.blog_author_approvals (
  author_id   uuid primary key references public.blog_profiles(id) on delete cascade,
  approved_at timestamptz not null default now()
);

alter table public.blog_author_approvals enable row level security;
revoke all on table public.blog_author_approvals from anon, authenticated;
grant select on table public.blog_author_approvals to authenticated;

drop policy if exists blog_author_approvals_admin_read on public.blog_author_approvals;
create policy blog_author_approvals_admin_read on public.blog_author_approvals
  for select to authenticated using (public.is_blog_admin());

comment on table public.blog_author_approvals is
  'Kirjoittajat, joiden jutun joku meistä on lukenut ja julkaissut. Heidän seuraavat juttunsa näkyvät heti. Kirjoitus vain funktiolla blog_review_act().';

-- Näkyykö kirjautuneen kirjoittajan seuraava juttu heti? Vastaa vain kysyjästä itsestään. Heränne ja /me-sivu
-- käyttävät samaa. Ylläpitäjän jutut eivät odota, joten hänelle vastaus on kyllä.
create or replace function public.blog_writer_approved()
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_blog_admin()
      or exists (select 1 from public.blog_author_approvals a where a.author_id = auth.uid());
$$;

revoke all on function public.blog_writer_approved() from public, anon;
grant execute on function public.blog_writer_approved() to authenticated;

-- ── 3) Heränne ──────────────────────────────────────────────────────────────────────────────────────────────
-- 🔴 SECURITY INVOKER on tarkoituksellinen: current_user kertoo silloin, kirjoittaako kirjoittaja itse (rooli
-- authenticated) vai tietokannan oma funktio tai palvelinrooli. Jos tästä tehdään SECURITY DEFINER, current_user on
-- aina omistaja ja koko tarkistus lakkaa toimimasta.
create or replace function public.blog_posts_review_gate()
returns trigger
language plpgsql set search_path = public
as $$
declare
  julkaistiin  boolean := true;
  uusi_sisalto boolean := true;
  -- Nämä muuttuvat ilman, että juttu muuttuu: nimen tai osoitteen vaihto omassa blogissa päivittää jokaisen jutun
  -- author_snapshotin. Kaikki muut sarakkeet, myös myöhemmin lisättävät, ovat sisältöä.
  ei_sisaltoa constant text[] := array['author_snapshot', 'published_at', 'read_time_minutes', 'updated_at'];
begin
  if current_user not in ('anon', 'authenticated') or public.is_blog_admin() then
    return new;
  end if;

  -- Nämä kentät eivät ole kirjoittajan päätettävissä.
  if tg_op = 'INSERT' then
    new.moderation_hidden    := false;
    new.moderation_hidden_at := null;
    new.review_state         := 'approved';
    new.reviewed_at          := null;
    new.review_notified_at   := null;
    new.featured             := false;
    new.view_count           := 0;
  else
    new.moderation_hidden    := old.moderation_hidden;
    new.moderation_hidden_at := old.moderation_hidden_at;
    new.review_state         := old.review_state;
    new.reviewed_at          := old.reviewed_at;
    new.review_notified_at   := old.review_notified_at;
    new.featured             := old.featured;
    new.view_count           := old.view_count;
    julkaistiin  := old.status is distinct from 'published';
    uusi_sisalto := julkaistiin or (to_jsonb(new) - ei_sisaltoa) is distinct from (to_jsonb(old) - ei_sisaltoa);
  end if;

  -- Hylättyä juttua ei julkaista muokkaamalla, vaikka kirjoittaja olisi myöhemmin hyväksytty: se luetaan uudelleen.
  if new.status = 'published' and uusi_sisalto
     and (new.review_state = 'rejected' or not public.blog_writer_approved()) then
    -- Jo odottavan jutun muokkaus ei lähetä uutta viestiä: ensimmäisen viestin linkki näyttää aina nykyisen tekstin.
    -- Luonnokseksi otetun jutun uusi julkaisu lähettää, koska viestin lukija näki välissä vain luonnoksen.
    if julkaistiin or new.review_state <> 'pending' then
      new.review_notified_at := null;
    end if;
    new.review_state         := 'pending';
    new.moderation_hidden    := true;
    new.moderation_hidden_at := now();
    new.reviewed_at          := null;
  end if;
  return new;
end;
$$;

drop trigger if exists blog_posts_review_gate on public.blog_posts;
create trigger blog_posts_review_gate
  before insert or update on public.blog_posts
  for each row execute function public.blog_posts_review_gate();

-- ── 4) Sähköpostin linkki ja päätös ─────────────────────────────────────────────────────────────────────────
-- Allekirjoitusavain Vaultiin. Arvo arvotaan tietokannassa; se ei ole tässä tiedostossa eikä versionhallinnassa.
-- Uudelleenajo ei vaihda avainta (vanhojen viestien linkit lakkaisivat toimimasta).
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'blog_review_action_key') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'blog_review_action_key',
      'HMAC-avain blogin tarkistusviestien linkeille (blog-review, 23.12.2026)'
    );
  end if;
end
$$;

-- Yksi allekirjoitus juttua kohti: se avaa jutun luettavaksi ja kelpaa molempiin nappeihin.
create or replace function public.blog_review_token(p_id uuid)
returns text
language sql stable security definer set search_path = public, extensions
as $$
  select left(encode(extensions.hmac(p_id::text || ':review', s.decrypted_secret, 'sha256'), 'hex'), 32)
    from vault.decrypted_secrets s
   where s.name = 'blog_review_action_key';
$$;

revoke all on function public.blog_review_token(uuid) from public, anon, authenticated, service_role;

-- Varaa kertomatta olevat jutut viestiä varten ja palauta linkkien allekirjoitukset. Enintään kymmenen kerralla,
-- jotta yksi lähettäjä ei saa viestistä loputonta; loput lähtevät seuraavalla kierroksella.
-- Nimi on se, jonka lukija näkee jutussa. Kirjoittajan sähköpostiosoitetta (auth.users) ei lueta missään vaiheessa.
create or replace function public.claim_pending_blog_posts()
returns table (id uuid, title text, excerpt text, content jsonb, hero_image text, lang text,
               location text, created_at timestamptz, handle text, display_name text, token text)
language sql security definer set search_path = public
as $$
  with c as (
    update public.blog_posts p
       set review_notified_at = now()
     where p.id in (
       select q.id from public.blog_posts q
        where q.status = 'published' and q.review_state = 'pending' and q.review_notified_at is null
        order by q.created_at
        limit 10
        for update skip locked
     )
    returning p.*
  )
  select c.id, c.title, c.excerpt, c.content, c.hero_image, c.lang, c.location, c.created_at,
         coalesce(b.handle, c.author_snapshot ->> 'handle'),
         coalesce(nullif(btrim(c.author_snapshot ->> 'display_name'), ''), b.display_name),
         public.blog_review_token(c.id)
    from c
    left join public.blog_profiles b on b.id = c.author_id
   order by c.created_at;
$$;

-- Lähetys epäonnistui: vapauta varaus, niin seuraava kierros yrittää uudelleen.
create or replace function public.release_pending_blog_posts(p_ids uuid[])
returns void
language sql security definer set search_path = public
as $$
  update public.blog_posts
     set review_notified_at = null
   where id = any(p_ids) and review_state = 'pending';
$$;

-- Lue juttu linkin allekirjoituksella (vahvistussivu näyttää, mitä ollaan päättämässä).
-- Väärä allekirjoitus ja puuttuva juttu näyttävät samalta: ok = false.
-- state: pending | approved | rejected | draft (kirjoittaja otti jutun takaisin) | reported (lukijat ilmoittivat).
create or replace function public.blog_review_peek(p_id uuid, p_token text)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  r        public.blog_posts;
  b        public.blog_profiles;
  expected text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then
    return jsonb_build_object('ok', false);
  end if;
  expected := public.blog_review_token(p_id);
  -- Vertailu tiivisteinä: merkkijonovertailun ajoitus ei kerro allekirjoituksesta mitään.
  if expected is null
     or extensions.digest(p_token, 'sha256') <> extensions.digest(expected, 'sha256') then
    return jsonb_build_object('ok', false);
  end if;
  select * into r from public.blog_posts where id = p_id;
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  select * into b from public.blog_profiles where id = r.author_id;
  return jsonb_build_object(
    'ok', true,
    'state', case
               when r.status <> 'published' then 'draft'
               when r.review_state = 'approved' and r.moderation_hidden then 'reported'
               else r.review_state
             end,
    'slug', r.slug, 'title', r.title, 'excerpt', r.excerpt, 'content', r.content, 'hero_image', r.hero_image,
    'lang', r.lang, 'location', r.location, 'visit_date', r.visit_date, 'weather_note', r.weather_note,
    'created_at', r.created_at,
    'handle', coalesce(b.handle, r.author_snapshot ->> 'handle'),
    'display_name', coalesce(nullif(btrim(r.author_snapshot ->> 'display_name'), ''), b.display_name)
  );
end;
$$;

-- Tee napin toiminto. Sallitut siirtymät:
--   approved ← pending | rejected   (julkaise; piilotetun voi vielä julkaista saman viestin linkistä)
--   rejected ← pending | approved   (piilota, myös jo julkaistu)
-- Luonnokseen ja lukijoiden ilmoittamaan juttuun napit eivät koske.
create or replace function public.blog_review_act(p_id uuid, p_action text, p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v      jsonb;
  cur    text;
  author uuid;
begin
  if p_action is null or p_action not in ('approved', 'rejected') then
    return jsonb_build_object('ok', false);
  end if;
  v := public.blog_review_peek(p_id, p_token);
  if not (v ->> 'ok')::boolean then
    return v;
  end if;
  cur := v ->> 'state';
  if cur = p_action then
    return v || jsonb_build_object('result', 'already');
  end if;
  if cur in ('draft', 'reported') then
    return v || jsonb_build_object('result', 'locked');
  end if;

  if p_action = 'approved' then
    update public.blog_posts
       set review_state = 'approved', reviewed_at = now(),
           moderation_hidden = false, moderation_hidden_at = null,
           published_at = now()
     where id = p_id and review_state = cur and status = 'published'
    returning author_id into author;
  else
    update public.blog_posts
       set review_state = 'rejected', reviewed_at = now(),
           moderation_hidden = true, moderation_hidden_at = now()
     where id = p_id and review_state = cur and status = 'published'
    returning author_id into author;
  end if;
  if not found then
    -- Joku muutti tilaa samaan aikaan. Ei arvata: näytetään nykyinen tila.
    return public.blog_review_peek(p_id, p_token) || jsonb_build_object('result', 'locked');
  end if;

  if author is not null then
    if p_action = 'approved' then
      insert into public.blog_author_approvals (author_id) values (author) on conflict (author_id) do nothing;
    else
      delete from public.blog_author_approvals where author_id = author;
    end if;
  end if;
  return public.blog_review_peek(p_id, p_token)
         || jsonb_build_object('result', 'changed', 'previous', cur);
end;
$$;

revoke all on function public.claim_pending_blog_posts() from public, anon, authenticated;
revoke all on function public.release_pending_blog_posts(uuid[]) from public, anon, authenticated;
revoke all on function public.blog_review_peek(uuid, text) from public, anon, authenticated;
revoke all on function public.blog_review_act(uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_pending_blog_posts() to service_role;
grant execute on function public.release_pending_blog_posts(uuid[]) to service_role;
grant execute on function public.blog_review_peek(uuid, text) to service_role;
grant execute on function public.blog_review_act(uuid, text, text) to service_role;

-- ── 5) Ajastus ──────────────────────────────────────────────────────────────────────────────────────────────
-- Viiden minuutin välein, minuutin sivussa app-events- ja app-places-ajoista. HTTP-kutsu lähtee vain, kun on
-- kerrottavaa, joten pahin tapaus on 12 viestiä tunnissa. Sama nimi korvaa vanhan ajastuksen.
select cron.schedule(
  'blog-review-notify',
  '1-56/5 * * * *',
  $cron$
  select net.http_post(
    url     := 'https://oogioaxmfnqcbvjbcodh.supabase.co/functions/v1/blog-review',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body    := '{"mode":"notify"}'::jsonb,
    timeout_milliseconds := 30000
  )
  where exists (
    select 1 from public.blog_posts
     where status = 'published' and review_state = 'pending' and review_notified_at is null
  );
  $cron$
);

-- Rajapinta oppii uudet sarakkeet ja funktion heti.
notify pgrst, 'reload schema';

-- ── PERUMINEN (ajetaan vain, jos ominaisuus otetaan pois; jutut ja tunnukset säilyvät) ──────────────────────
-- select cron.unschedule('blog-review-notify');
-- drop trigger if exists blog_posts_review_gate on public.blog_posts;
-- drop function if exists public.blog_posts_review_gate();
-- drop function if exists public.blog_review_act(uuid, text, text);
-- drop function if exists public.blog_review_peek(uuid, text);
-- drop function if exists public.release_pending_blog_posts(uuid[]);
-- drop function if exists public.claim_pending_blog_posts();
-- drop function if exists public.blog_review_token(uuid);
-- drop function if exists public.blog_writer_approved();
-- drop table if exists public.blog_author_approvals;
-- -- Odottavat ja hylätyt jutut jäävät piiloon (moderation_hidden), kunnes joku päättää niistä erikseen.
-- alter table public.blog_posts
--   drop column if exists review_state, drop column if exists reviewed_at, drop column if exists review_notified_at;
-- -- Avain: delete from vault.secrets where name = 'blog_review_action_key';
