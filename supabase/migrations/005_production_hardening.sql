-- =====================================================================
-- SOBO · 005 — production hardening
-- Run AFTER 001–004: Supabase Dashboard → SQL Editor → paste → Run. Safe to run more than once.
-- Then re-deploy the manage-students Edge Function (README step 5).
--
--  1. Students can no longer write progress tables directly. Every write goes through a server function
--     that checks it (real organ, real game, score within what the game can give, rate limits).
--  2. A daily XP cap per student, as a safety net against any farming that is left.
--  3. New teacher accounts must be approved (or come from an approved school email domain).
--  4. Saved plain-text student passwords are deleted (student_credentials is dropped).
--  5. Students can only be created by the Edge Function (no direct sign-up as a student).
--  6. Parental/school consent is recorded on each new student.
--  7. Length limits on text students can write; cryptographically random class codes.
--  8. Rate-limit table for the Edge Function.
--  9. Mastery uses a summary table instead of re-counting every answer (fast at scale).
-- 10. Detailed answer logs are deleted after 12 months (summaries are kept).
-- 11. The daily streak uses the student's own time zone.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- New profile columns
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists approved boolean not null default true;  -- existing users stay approved
alter table public.profiles add column if not exists consent_at timestamptz;
alter table public.profiles add column if not exists consent_source text;
alter table public.profiles add column if not exists xp_day date;
alter table public.profiles add column if not exists xp_today int not null default 0;

do $$ begin
  alter table public.profiles add constraint profiles_display_name_len check (char_length(display_name) <= 60) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_settings_size check (pg_column_size(settings) <= 4096) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_consent_source_chk
    check (consent_source is null or consent_source in ('guardian', 'school')) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.questions add constraint questions_prompt_len check (char_length(prompt) <= 1000) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.assignments add constraint assignments_title_len check (char_length(title) <= 200) not valid;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.assessments add constraint assessments_title_len check (char_length(title) <= 200) not valid;
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- 3. Teacher approval
-- Auto-approve teachers whose email ends in one of these domains, e.g.:
--   insert into public.teacher_domains values ('myschool.edu.in');
-- Everyone else: Table Editor → profiles → set "approved" to true.
-- ---------------------------------------------------------------------
create table if not exists public.teacher_domains (domain text primary key check (domain = lower(domain)));
alter table public.teacher_domains enable row level security;   -- no policies: not readable from the browser

-- An unapproved teacher counts as 'pending' everywhere a role is checked (can't create classes or questions).
create or replace function public.my_role()
returns text language sql stable security definer set search_path = public as $$
  select case when role in ('teacher', 'admin') and not approved then 'pending' else role end
  from public.profiles where id = auth.uid()
$$;

-- ---------------------------------------------------------------------
-- 5 + 6. New users: students only via the Edge Function; consent recorded; teachers need approval
-- The Edge Function (service role) writes a one-time ticket just before it creates a student.
-- A student sign-up without a ticket (e.g. straight to the Auth API) is refused.
-- ---------------------------------------------------------------------
create table if not exists public.student_signup_tickets (
  email text primary key,
  consent text not null check (consent in ('guardian', 'school')),
  created_at timestamptz not null default now()
);
alter table public.student_signup_tickets enable row level security;   -- no policies: service role only

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  r text := case when meta->>'role' = 'teacher' then 'teacher' else 'student' end;  -- never 'admin' from signup
  code text := upper(trim(coalesce(meta->>'class_code', '')));
  cls public.classes%rowtype;
  uname text := nullif(regexp_replace(trim(coalesce(meta->>'username', '')), '\s+', ' ', 'g'), '');
  v_consent text;
  ok_teacher boolean;
begin
  if r = 'student' then
    delete from public.student_signup_tickets
     where email = lower(new.email) and created_at > now() - interval '10 minutes'
    returning student_signup_tickets.consent into v_consent;
    if v_consent is null then
      raise exception 'Students join with their class code on the SOBO login page.';
    end if;
  end if;
  if r = 'student' and code <> '' then
    select * into cls from public.classes where join_code = code;
    if not found then
      raise exception 'Class code % was not found. Check the code with your teacher.', code;
    end if;
  end if;
  ok_teacher := r = 'teacher' and exists (
    select 1 from public.teacher_domains d where d.domain = lower(split_part(coalesce(new.email, ''), '@', 2)));

  insert into public.profiles (id, role, display_name, username, grade, approved, consent_at, consent_source)
  values (new.id, r,
          left(coalesce(nullif(trim(meta->>'display_name'), ''), split_part(coalesce(new.email, ''), '@', 1)), 60),
          uname,
          case when r = 'student' then coalesce(cls.grade, nullif(meta->>'grade', '')::int) end,
          r = 'student' or ok_teacher,
          case when v_consent is not null then now() end,
          v_consent);

  if cls.id is not null then
    insert into public.class_members (class_id, student_id) values (cls.id, new.id);
  end if;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Plain-text passwords are no longer kept. Teachers see a password once (new account / reset).
-- ---------------------------------------------------------------------
drop table if exists public.student_credentials;

-- ---------------------------------------------------------------------
-- 7. Class codes from a cryptographic random source (32 letters → no modulo bias with bytes)
-- ---------------------------------------------------------------------
create or replace function public.random_code(n int default 6)
returns text language plpgsql volatile set search_path = public, extensions as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- no 0/O/1/I to avoid confusion
  b bytea := gen_random_bytes(n);   -- pgcrypto: found in public or extensions via search_path
  out text := '';
begin
  for i in 0..n - 1 loop
    out := out || substr(alphabet, 1 + (get_byte(b, i) % 32), 1);
  end loop;
  return out;
end $$;

-- ---------------------------------------------------------------------
-- 8. Rate limits (used by the Edge Function with the service role only)
-- ---------------------------------------------------------------------
create table if not exists public.rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  hits int not null default 0
);
alter table public.rate_limits enable row level security;   -- no policies

create or replace function public.hit_rate_limit(p_key text, p_max int, p_window_sec int)
returns boolean language plpgsql security definer set search_path = public as $$
declare h int;
begin
  insert into public.rate_limits as r (key, window_start, hits) values (p_key, now(), 1)
  on conflict (key) do update set
    hits = case when r.window_start < now() - make_interval(secs => p_window_sec) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_sec) then now() else r.window_start end
  returning hits into h;
  return h <= p_max;
end $$;
revoke execute on function public.hit_rate_limit(text, int, int) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Daily XP cap (safety net)
-- ---------------------------------------------------------------------
create or replace function public.add_xp(uid uuid, amount int)
returns void language plpgsql security definer set search_path = public as $$
declare
  cap constant int := 1500;
  today date := (now() at time zone 'utc')::date;
  used int;
begin
  if amount is null or amount <= 0 then return; end if;
  select case when xp_day = today then xp_today else 0 end into used from public.profiles where id = uid for update;
  amount := least(amount, greatest(cap - coalesce(used, 0), 0));
  if amount <= 0 then return; end if;
  update public.profiles set xp = xp + amount, xp_day = today, xp_today = coalesce(used, 0) + amount where id = uid;
  perform public.award_badges(uid);
end $$;
revoke execute on function public.add_xp(uuid, int) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. Progress writes only through checked functions
-- ---------------------------------------------------------------------
drop policy if exists lp_insert on public.learn_progress;
drop policy if exists lp_update on public.learn_progress;
drop policy if exists qc_insert on public.quick_checks;
drop policy if exists gs_insert on public.game_sessions;
drop policy if exists gs_update on public.game_sessions;
drop policy if exists ge_insert on public.game_events;
revoke insert, update, delete on public.learn_progress, public.quick_checks, public.game_sessions, public.game_events
  from anon, authenticated;

create index if not exists game_sessions_started_idx on public.game_sessions(student_id, started_at);
create index if not exists game_events_session_idx on public.game_events(session_id);
create index if not exists quick_checks_student_idx on public.quick_checks(student_id, created_at);

create or replace function public.require_student()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_role() <> 'student' then raise exception 'Only students can save progress'; end if;
  return auth.uid();
end $$;

create or replace function public.organ_exists(p_system text, p_slug text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.organ_models where system = p_system and slug = p_slug)
$$;

-- Learn mode: an organ was opened
create or replace function public.record_view(p_system text, p_slug text, p_level text)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_student();
begin
  if p_level not in ('simple', 'medium', 'full') or not public.organ_exists(p_system, p_slug) then
    raise exception 'Unknown organ';
  end if;
  insert into public.learn_progress (student_id, system, slug, level, learned)
  values (uid, p_system, p_slug, p_level, false)
  on conflict (student_id, system, slug) do update set views = least(public.learn_progress.views + 1, 100000);
end $$;

-- Learn mode: "I learned this"
create or replace function public.mark_learned(p_system text, p_slug text, p_level text)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_student();
begin
  if p_level not in ('simple', 'medium', 'full') or not public.organ_exists(p_system, p_slug) then
    raise exception 'Unknown organ';
  end if;
  insert into public.learn_progress (student_id, system, slug, level, learned)
  values (uid, p_system, p_slug, p_level, true)
  on conflict (student_id, system, slug) do update set learned = true;
end $$;

-- Guided tour quick check (always 1–3 questions)
create or replace function public.save_quick_check(p_system text, p_level text, p_score int, p_total int)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_student();
begin
  if p_level not in ('simple', 'medium', 'full') or not exists (select 1 from public.organ_models where system = p_system) then
    raise exception 'Unknown system';
  end if;
  if p_total is null or p_total not between 1 and 3 or p_score is null or p_score not between 0 and p_total then
    raise exception 'Invalid quick check';
  end if;
  if (select count(*) from public.quick_checks where student_id = uid and created_at > now() - interval '1 day') >= 20 then
    raise exception 'That''s a lot of quick checks today. Try a game instead!';
  end if;
  insert into public.quick_checks (student_id, system, level, score, total) values (uid, p_system, p_level, p_score, p_total);
end $$;

-- Games: start a session
create or replace function public.start_game(p_game text, p_system text, p_level text)
returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid := public.require_student(); sid uuid;
begin
  if p_game not in ('organ_blaster', 'system_builder') or p_level not in ('simple', 'medium', 'full')
     or not exists (select 1 from public.organ_models where system = p_system and level = p_level) then
    raise exception 'Unknown game';
  end if;
  if (select count(*) from public.game_sessions where student_id = uid and started_at > now() - interval '1 day') >= 150 then
    raise exception 'Daily game limit reached. Come back tomorrow!';
  end if;
  insert into public.game_sessions (student_id, game, system, level) values (uid, p_game, p_system, p_level)
  returning id into sid;
  return sid;
end $$;

-- Games: save a batch of answers. p_events = [{slug, prompt_type, correct, response_ms}]
create or replace function public.log_game_events(p_session uuid, p_events jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  uid uuid := public.require_student();
  s public.game_sessions%rowtype;
  n_new int := coalesce(jsonb_array_length(p_events), 0);
  n_old int;
  elapsed numeric;
begin
  select * into s from public.game_sessions where id = p_session and student_id = uid for update;
  if not found or s.ended_at is not null then raise exception 'Game not found'; end if;
  if jsonb_typeof(p_events) <> 'array' or n_new = 0 then return; end if;
  if n_new > 50 then raise exception 'Too many answers at once'; end if;
  select count(*) into n_old from public.game_events where session_id = s.id;
  elapsed := extract(epoch from now() - s.started_at);
  if n_old + n_new > 400 or n_old + n_new > elapsed * 4 + 20 then raise exception 'Too many answers'; end if;

  insert into public.game_events (session_id, student_id, system, slug, prompt_type, correct, response_ms)
  select s.id, uid, s.system, e->>'slug',
         case when e->>'prompt_type' in ('name', 'function', 'placement') then e->>'prompt_type' else 'name' end,
         coalesce((e->>'correct')::boolean, false),
         case when e->>'response_ms' ~ '^\d{1,7}$' then least((e->>'response_ms')::int, 600000) end
  from jsonb_array_elements(p_events) e
  where exists (select 1 from public.organ_models m where m.system = s.system and m.level = s.level and m.slug = e->>'slug');
end $$;

-- Games: finish. The score is capped at what the logged answers could have earned.
create or replace function public.end_game(p_session uuid, p_score int, p_wave_reached int default null,
    p_stars int default null, p_attempts int default null, p_duration_ms int default null, p_difficulty text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  uid uuid := public.require_student();
  s public.game_sessions%rowtype;
  n_ok int; n_all int; n_organs int;
  elapsed_ms int;
  max_score int;
  st int; att int;
  mult numeric;
  diff text := case when p_difficulty in ('easy', 'normal', 'hard') then p_difficulty end;
begin
  select * into s from public.game_sessions where id = p_session and student_id = uid for update;
  if not found or s.ended_at is not null then raise exception 'Game not found'; end if;
  elapsed_ms := (extract(epoch from now() - s.started_at) * 1000)::int;
  select count(*) filter (where correct), count(*) into n_ok, n_all from public.game_events where session_id = s.id;

  if s.game = 'organ_blaster' then
    -- per hit at most (100 × 3 combo + 50 speed) × difficulty; 8 waves × 100 shield bonus; 99 s × 10 clock bonus × difficulty
    mult := case diff when 'easy' then 0.75 when 'hard' then 1.5 else 1 end;
    max_score := ceil(n_ok * 350 * mult + 800 + 990 * mult)::int;
    update public.game_sessions set
      score = greatest(0, least(coalesce(p_score, 0), max_score, 1000000)),
      accuracy = case when n_all > 0 then round(n_ok::numeric / n_all, 3) else 0 end,
      wave_reached = greatest(1, least(coalesce(p_wave_reached, 1), 8)),
      difficulty = diff,
      duration_ms = greatest(0, least(coalesce(p_duration_ms, elapsed_ms), elapsed_ms + 5000)),
      ended_at = now()
    where id = s.id;
  else
    select count(*) into n_organs from public.organ_models where system = s.system and level = s.level;
    att := greatest(1, least(coalesce(p_attempts, 1), 1000));
    st := case when att <= 1 then 3 when att <= 3 then 2 else 1 end;   -- same as builderStars()
    if n_ok = 0 then st := 1; end if;                                   -- no correct placement logged
    max_score := st * 300 + n_organs * 40;
    update public.game_sessions set
      score = greatest(0, least(coalesce(p_score, 0), max_score)),
      stars = least(st, coalesce(p_stars, st)),
      attempts = att,
      duration_ms = greatest(0, least(coalesce(p_duration_ms, elapsed_ms), elapsed_ms + 5000)),
      ended_at = now()
    where id = s.id;
  end if;
end $$;

revoke execute on function public.require_student() from public, anon;
revoke execute on function public.record_view(text, text, text) from public, anon;
revoke execute on function public.mark_learned(text, text, text) from public, anon;
revoke execute on function public.save_quick_check(text, text, int, int) from public, anon;
revoke execute on function public.start_game(text, text, text) from public, anon;
revoke execute on function public.log_game_events(uuid, jsonb) from public, anon;
revoke execute on function public.end_game(uuid, int, int, int, int, int, text) from public, anon;
grant execute on function public.record_view(text, text, text) to authenticated;
grant execute on function public.mark_learned(text, text, text) to authenticated;
grant execute on function public.save_quick_check(text, text, int, int) to authenticated;
grant execute on function public.start_game(text, text, text) to authenticated;
grant execute on function public.log_game_events(uuid, jsonb) to authenticated;
grant execute on function public.end_game(uuid, int, int, int, int, int, text) to authenticated;

-- ---------------------------------------------------------------------
-- 11. Daily streak in the student's own time zone (falls back to Asia/Kolkata)
-- ---------------------------------------------------------------------
drop function if exists public.touch_activity();
create or replace function public.touch_activity(p_tz text default 'Asia/Kolkata')
returns public.profiles language plpgsql security definer set search_path = public as $$
declare
  p public.profiles%rowtype;
  today date;
begin
  begin
    today := (now() at time zone coalesce(nullif(p_tz, ''), 'Asia/Kolkata'))::date;
  exception when others then
    today := (now() at time zone 'Asia/Kolkata')::date;
  end;
  select * into p from public.profiles where id = auth.uid();
  if not found then raise exception 'Not signed in'; end if;
  if p.last_active is distinct from today and (p.last_active is null or p.last_active < today) then
    update public.profiles set
      streak = case when p.last_active = today - 1 then p.streak + 1 else 1 end,
      best_streak = greatest(best_streak, case when p.last_active = today - 1 then p.streak + 1 else 1 end),
      last_active = today
    where id = p.id returning * into p;
    perform public.award_badges(p.id);
  end if;
  return p;
end $$;
revoke execute on function public.touch_activity(text) from public, anon;
grant execute on function public.touch_activity(text) to authenticated;

-- ---------------------------------------------------------------------
-- 9. Mastery summary table (kept up to date by triggers)
-- ---------------------------------------------------------------------
create table if not exists public.organ_stats (
  student_id uuid not null references public.profiles(id) on delete cascade,
  system text not null,
  slug text not null,
  game_ok int not null default 0,
  game_total int not null default 0,
  quiz_ok int not null default 0,
  quiz_total int not null default 0,
  primary key (student_id, system, slug)
);
alter table public.organ_stats enable row level security;
drop policy if exists os_select on public.organ_stats;
create policy os_select on public.organ_stats for select to authenticated
  using (student_id = auth.uid() or public.teaches_student(student_id));
revoke insert, update, delete on public.organ_stats from anon, authenticated;

create or replace function public.trg_stats_game()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.organ_stats (student_id, system, slug, game_ok, game_total)
  values (new.student_id, new.system, new.slug, new.correct::int, 1)
  on conflict (student_id, system, slug) do update set
    game_ok = public.organ_stats.game_ok + new.correct::int, game_total = public.organ_stats.game_total + 1;
  return null;
end $$;
drop trigger if exists stats_game on public.game_events;
create trigger stats_game after insert on public.game_events for each row execute function public.trg_stats_game();

create or replace function public.trg_stats_quiz()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.slug is null then return null; end if;
  insert into public.organ_stats (student_id, system, slug, quiz_ok, quiz_total)
  values (new.student_id, new.system, new.slug, new.correct::int, 1)
  on conflict (student_id, system, slug) do update set
    quiz_ok = public.organ_stats.quiz_ok + new.correct::int, quiz_total = public.organ_stats.quiz_total + 1;
  return null;
end $$;
drop trigger if exists stats_quiz on public.attempt_answers;
create trigger stats_quiz after insert on public.attempt_answers for each row execute function public.trg_stats_quiz();

-- one-time backfill (only when the table is still empty, so re-running never double-counts)
do $$ begin
  if not exists (select 1 from public.organ_stats) then
    insert into public.organ_stats (student_id, system, slug, game_ok, game_total)
    select student_id, system, slug, count(*) filter (where correct), count(*) from public.game_events group by 1, 2, 3;
    insert into public.organ_stats as os (student_id, system, slug, quiz_ok, quiz_total)
    select student_id, system, slug, count(*) filter (where correct), count(*) from public.attempt_answers
    where slug is not null group by 1, 2, 3
    on conflict (student_id, system, slug) do update set quiz_ok = excluded.quiz_ok, quiz_total = excluded.quiz_total;
  end if;
end $$;

create or replace view public.organ_mastery with (security_invoker = on) as
with k as (
  select student_id, system, slug from public.learn_progress
  union select student_id, system, slug from public.organ_stats
)
select k.student_id, k.system, k.slug,
       coalesce(l.learned, false) as learned,
       coalesce(s.game_ok, 0)::int as game_correct, coalesce(s.game_total, 0)::int as game_total,
       coalesce(s.quiz_ok, 0)::int as quiz_correct, coalesce(s.quiz_total, 0)::int as quiz_total,
       round(100 * (
         0.2 * (case when coalesce(l.learned, false) then 1 else 0 end)
         + 0.4 * coalesce(s.game_ok::numeric / nullif(s.game_total, 0), 0)
         + 0.4 * coalesce(s.quiz_ok::numeric / nullif(s.quiz_total, 0), 0)
       ) / (0.2 + case when coalesce(s.game_total, 0) > 0 then 0.4 else 0 end
                + case when coalesce(s.quiz_total, 0) > 0 then 0.4 else 0 end))::int as mastery
from k
left join public.learn_progress l using (student_id, system, slug)
left join public.organ_stats s using (student_id, system, slug);

-- Weak spots from the summary table (fast, and unaffected by the 12-month log clean-up)
create or replace function public.class_weak_spots(p_class uuid)
returns table (system text, slug text, label text, answers bigint, wrong bigint, wrong_rate numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.owns_class(p_class) then raise exception 'Not your class'; end if;
  return query
  with t as (
    select os.system, os.slug, sum(os.game_total + os.quiz_total)::bigint n,
           sum((os.game_total - os.game_ok) + (os.quiz_total - os.quiz_ok))::bigint w
    from public.organ_stats os join public.class_members cm on cm.student_id = os.student_id and cm.class_id = p_class
    group by os.system, os.slug
  )
  select t.system, t.slug,
    coalesce((select om.label from public.organ_models om where om.system = t.system and om.slug = t.slug limit 1), t.slug),
    t.n, t.w, round(t.w::numeric / t.n, 3)
  from t where t.n >= 3
  order by 6 desc, 5 desc limit 40;
end $$;

-- ---------------------------------------------------------------------
-- 10. Data retention: detailed per-answer game logs older than 12 months are deleted.
-- Summaries (organ_stats, game_sessions, test attempts) are kept until the account is deleted.
-- ---------------------------------------------------------------------
create or replace function public.purge_old_activity()
returns void language sql security definer set search_path = public as $$
  delete from public.game_events where created_at < now() - interval '12 months';
  delete from public.rate_limits where window_start < now() - interval '1 day';
  delete from public.student_signup_tickets where created_at < now() - interval '1 hour';
$$;
revoke execute on function public.purge_old_activity() from public, anon, authenticated;

-- Run it every night at 02:30 UTC if pg_cron is available (Dashboard → Database → Extensions → pg_cron).
do $$ begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'sobo-purge-old-activity';
  perform cron.schedule('sobo-purge-old-activity', '30 2 * * *', 'select public.purge_old_activity()');
exception when others then
  raise notice 'pg_cron is not available (%). Enable it, then run this file again, or run select public.purge_old_activity() yourself.', sqlerrm;
end $$;
