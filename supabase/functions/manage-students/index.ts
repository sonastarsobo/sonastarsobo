// Supabase Edge Function: manage-students
// Actions:
//   join            (public)  { class_code, username, display_name, password, guardian_consent, captcha_token? }
//   bulk_create     (teacher) { class_id, school_consent, students: [{ display_name }] }
//                     → username = first name + 3 digits (e.g. aarav417), password = "word-word-number" (tiger-moon-42)
//   reset_password  (teacher) { student_id }  → returns a new password (shown once, never stored)
//   delete_student  (teacher) { student_id }  → deletes the account and ALL of its data
//
// Secrets (Dashboard → Edge Functions → Secrets, or `supabase secrets set NAME=value`):
//   ALLOWED_ORIGINS       comma-separated site addresses, e.g. https://sobo.example.org,http://127.0.0.1:5500
//   TURNSTILE_SECRET      optional: Cloudflare Turnstile secret. When set, "join" needs a CAPTCHA token.
//   STUDENT_EMAIL_DOMAIN  optional (default students.bodyquest.app)
//
// Needs supabase/migrations/005_production_hardening.sql.
// Deploy:  supabase functions deploy manage-students --no-verify-jwt
// (We check the teacher's login ourselves below, so the public "join" action can work without a session.)
import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

const DOMAIN = Deno.env.get('STUDENT_EMAIL_DOMAIN') ?? 'students.bodyquest.app';
const ALLOWED = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
const TURNSTILE_SECRET = Deno.env.get('TURNSTILE_SECRET') ?? '';
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,23}$/;
const MAX_BULK = 60;

// short, friendly words for "word-word-number" passwords (100 × 100 × 90 = 900,000 combinations)
const WORDS = ['apple', 'bear', 'bird', 'cake', 'cat', 'cloud', 'comet', 'corn', 'deer', 'dog', 'duck', 'fish',
  'frog', 'gem', 'grape', 'heart', 'kite', 'koala', 'leaf', 'lemon', 'lion', 'mango', 'moon', 'owl',
  'panda', 'pearl', 'rain', 'robot', 'rose', 'seal', 'ship', 'star', 'sun', 'tiger', 'tree', 'wave',
  'whale', 'wolf', 'zebra', 'drum', 'acorn', 'banjo', 'beach', 'berry', 'brick', 'cactus', 'candle', 'castle',
  'cherry', 'cookie', 'coral', 'crab', 'crown', 'daisy', 'dolphin', 'dragon', 'eagle', 'feather', 'flute', 'forest',
  'garden', 'ginger', 'glove', 'honey', 'igloo', 'island', 'jelly', 'jungle', 'kettle', 'ladder', 'lamp', 'lily',
  'llama', 'maple', 'melon', 'mint', 'nest', 'ocean', 'olive', 'orange', 'otter', 'parrot', 'peach', 'pepper',
  'piano', 'pickle', 'pillow', 'planet', 'pony', 'puzzle', 'rabbit', 'river', 'rocket', 'salad', 'shell', 'snow',
  'spoon', 'tulip', 'violin', 'yoyo'];

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** An error whose message is safe to show to the user. Anything else becomes a generic message. */
class UserError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = (req.headers.get('Origin') ?? '').replace(/\/$/, '');
  const allow = ALLOWED.length === 0 ? '*' : (ALLOWED.includes(origin) ? origin : ALLOWED[0]);
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

function rand(n: number) {
  // rejection sampling: no modulo bias
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % n;
}

const makePassword = () => `${WORDS[rand(WORDS.length)]}-${WORDS[rand(WORDS.length)]}-${10 + rand(90)}`;

/** Tidy a typed name: trimmed, single spaces. */
const cleanName = (n: unknown) => String(n ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);

/** The login key behind a username (same rules as public.username_key and usernameKey() in js/auth.js). */
function usernameKey(u: string) {
  const s = u.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, '.');
  let out = '';
  for (const ch of s) out += /[a-z0-9._-]/.test(ch) ? ch : `x${ch.codePointAt(0)!.toString(16)}`;
  return out.replace(/\.{2,}/g, '.');
}

/** "Aarav K" → "aarav" (letters a–z only; falls back to "student"). */
function usernameBase(name: string) {
  const first = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().split(' ')[0].replace(/[^a-z]/g, '');
  return (first.length >= 2 ? first : 'student').slice(0, 12);
}

async function takenNames(names: string[]) {
  if (!names.length) return new Set<string>();
  const { data, error } = await admin.rpc('usernames_taken', { p_names: names });
  if (error) throw error;
  return new Set<string>((data ?? []) as string[]);
}

/** Pick `count` unused usernames for these names (base + 3 random digits). */
async function pickUsernames(names: string[]) {
  const result: string[] = new Array(names.length).fill('');
  const used = new Set<string>();
  for (let round = 0; round < 6 && result.some((u) => !u); round++) {
    const candidates = names.map((n, i) => {
      if (result[i]) return '';
      let u = '';
      do u = `${usernameBase(n)}${100 + rand(900)}`; while (used.has(u));
      used.add(u);
      return u;
    });
    const taken = await takenNames(candidates.filter(Boolean));
    candidates.forEach((u, i) => { if (u && !taken.has(u)) result[i] = u; });
  }
  if (result.some((u) => !u)) throw new Error('could not find free usernames');
  return result;
}

async function createStudent(username: string, password: string, displayName: string, classCode: string, consent: 'guardian' | 'school') {
  const email = `${usernameKey(username)}@${DOMAIN}`;
  // one-time ticket checked by public.handle_new_user(): proves the account comes from this function
  const { error: tErr } = await admin.from('student_signup_tickets').upsert({ email, consent, created_at: new Date().toISOString() });
  if (tErr) throw tErr;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,   // no email is ever sent to students
    user_metadata: { role: 'student', username, display_name: displayName, class_code: classCode },
  });
  if (error) {
    await admin.from('student_signup_tickets').delete().eq('email', email);
    throw error;
  }
  return data.user;
}

async function limit(key: string, max: number, windowSec: number) {
  const { data, error } = await admin.rpc('hit_rate_limit', { p_key: key, p_max: max, p_window_sec: windowSec });
  if (error) throw error;
  if (data !== true) throw new UserError('Too many tries. Please wait a while and try again.', 429);
}

async function verifyCaptcha(token: unknown, ip: string) {
  if (!TURNSTILE_SECRET) return;
  const form = new FormData();
  form.append('secret', TURNSTILE_SECRET);
  form.append('response', String(token ?? ''));
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const out = await res.json().catch(() => ({ success: false }));
  if (!out.success) throw new UserError('Please complete the "I am human" check and try again.');
}

async function requireTeacher(req: Request) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) throw new UserError('Please log in as a teacher', 401);
  const { data: { user }, error } = await admin.auth.getUser(token);
  if (error || !user) throw new UserError('Please log in as a teacher', 401);
  const { data: profile } = await admin.from('profiles').select('role, approved').eq('id', user.id).single();
  if (!profile || !['teacher', 'admin'].includes(profile.role)) throw new UserError('Only teachers can do this', 403);
  if (!profile.approved) throw new UserError('Your teacher account is waiting for approval.', 403);
  return user;
}

/** The student is in one of this teacher's classes. Returns that class id. */
async function requireMyStudent(teacherId: string, studentId: string) {
  const { data: link } = await admin.from('class_members').select('class_id, classes!inner(teacher_id)')
    .eq('student_id', studentId).eq('classes.teacher_id', teacherId).limit(1);
  if (!link?.length) throw new UserError('This student is not in one of your classes', 403);
  return link[0].class_id as string;
}

/** Run `fn` over `items` with at most `n` at a time, keeping order. */
async function pool<T, R>(items: T[], n: number, fn: (item: T, i: number) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

Deno.serve(async (req) => {
  const CORS = corsHeaders(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
  const fail = (error: string, status = 400) => json({ ok: false, error }, status);

  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fail('Use POST', 405);
  const origin = (req.headers.get('Origin') ?? '').replace(/\/$/, '');
  if (ALLOWED.length && origin && !ALLOWED.includes(origin)) return fail('Not allowed', 403);

  const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail('Invalid request'); }

  try {
    // ------------------------------------------------------------ student joins with a class code
    if (body.action === 'join') {
      await limit(`join:ip:${ip}`, 10, 3600);
      await verifyCaptcha(body.captcha_token, ip);
      const code = String(body.class_code ?? '').trim().toUpperCase().slice(0, 12);
      const username = String(body.username ?? '').trim().toLowerCase();
      const displayName = cleanName(body.display_name);
      const password = String(body.password ?? '');
      if (body.guardian_consent !== true) return fail('Please ask a parent or guardian, then tick the box.');
      if (!USERNAME_RE.test(username)) return fail('Usernames need 3–24 letters or numbers (no spaces).');
      if (password.length < 8 || password.length > 72) return fail('Passwords need at least 8 characters.');
      if (password.toLowerCase().includes(username)) return fail("Your password can't contain your username.");
      if (!displayName) return fail('Please type your first name.');
      const { data: cls } = await admin.from('classes').select('id').eq('join_code', code).maybeSingle();
      if (!cls) return fail('That class code was not found. Check it with your teacher.');
      await limit(`join:class:${cls.id}`, 80, 3600);
      if ((await takenNames([username])).has(username)) return fail('That username is taken — try adding a number.');
      await createStudent(username, password, displayName, code, 'guardian');
      return json({ ok: true });
    }

    // ------------------------------------------------------------ teacher creates many accounts
    if (body.action === 'bulk_create') {
      const teacher = await requireTeacher(req);
      await limit(`bulk:${teacher.id}`, 20, 3600);
      if (body.school_consent !== true) return fail('Please confirm that you have consent for these students.');
      const { data: cls } = await admin.from('classes').select('id, join_code, teacher_id').eq('id', String(body.class_id ?? '')).maybeSingle();
      if (!cls || cls.teacher_id !== teacher.id) return fail('Not your class', 403);
      const list = (Array.isArray(body.students) ? body.students.slice(0, MAX_BULK) : [])
        .map((s) => cleanName((s as Record<string, unknown>)?.display_name)).filter(Boolean);
      if (!list.length) return fail('Add at least one name.');
      const usernames = await pickUsernames(list);
      type Made = { ok: boolean; display_name: string; username?: string; password?: string; error?: string };
      const results = await pool<string, Made>(list, 6, async (name, i) => {
        const password = makePassword();
        try {
          await createStudent(usernames[i], password, name, cls.join_code, 'school');
          return { ok: true, display_name: name, username: usernames[i], password };
        } catch (e) {
          console.error('bulk_create', (e as Error).message);
          return { ok: false, display_name: name, error: 'could not create this account, please try again' };
        }
      });
      return json({
        ok: true,
        created: results.filter((r) => r.ok).map(({ display_name, username, password }) => ({ display_name, username, password })),
        failed: results.filter((r) => !r.ok).map(({ display_name, error }) => ({ display_name, error })),
      });
    }

    // ------------------------------------------------------------ teacher resets a student's password (shown once)
    if (body.action === 'reset_password') {
      const teacher = await requireTeacher(req);
      await limit(`reset:${teacher.id}`, 100, 3600);
      const studentId = String(body.student_id ?? '');
      await requireMyStudent(teacher.id, studentId);
      const password = makePassword();
      const { error } = await admin.auth.admin.updateUserById(studentId, { password });
      if (error) throw error;
      const { data: p } = await admin.from('profiles').select('username').eq('id', studentId).single();
      return json({ ok: true, username: p?.username, password });
    }

    // ------------------------------------------------------------ teacher deletes a student and all their data
    if (body.action === 'delete_student') {
      const teacher = await requireTeacher(req);
      await limit(`delete:${teacher.id}`, 100, 3600);
      const studentId = String(body.student_id ?? '');
      await requireMyStudent(teacher.id, studentId);
      const { data: other } = await admin.from('class_members').select('class_id, classes!inner(teacher_id)')
        .eq('student_id', studentId).neq('classes.teacher_id', teacher.id).limit(1);
      if (other?.length) throw new UserError('This student is also in another teacher\'s class. Remove them from your class instead, or ask the school administrator.', 409);
      const { data: p } = await admin.from('profiles').select('role').eq('id', studentId).single();
      if (p?.role !== 'student') throw new UserError('Only student accounts can be deleted here.', 403);
      const { error } = await admin.auth.admin.deleteUser(studentId);   // profile + all progress cascade
      if (error) throw error;
      return json({ ok: true });
    }

    return fail('Unknown action');
  } catch (e) {
    if (e instanceof UserError) return fail(e.message, e.status);
    console.error('manage-students', (e as Error)?.message ?? e);
    return fail('Something went wrong. Please try again.', 500);
  }
});
