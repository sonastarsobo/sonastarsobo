// Login, sign-up and page guards.
import { supabase, isConfigured, rootUrl } from './supabase.js';
import { STUDENT_EMAIL_DOMAIN } from './config.js';
import { renderTopbar, toast, friendlyError } from './ui.js';

/**
 * The login key behind a username: lower case, spaces become dots, other symbols are spelled out.
 * Must match usernameKey() in supabase/functions/manage-students and public.username_key() in SQL.
 * "Aarav K" → "aarav.k"; plain usernames like "meera123" stay the same.
 */
export function usernameKey(u) {
  const s = String(u || '').trim().normalize('NFKC').toLowerCase().replace(/\s+/g, '.');
  let out = '';
  for (const ch of s) out += /[a-z0-9._-]/.test(ch) ? ch : `x${ch.codePointAt(0).toString(16)}`;
  return out.replace(/\.{2,}/g, '.');
}
export const studentEmail = (username) => `${usernameKey(username)}@${STUDENT_EMAIL_DOMAIN}`;
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,23}$/;

export function dashboardFor(role) {
  return rootUrl(role === 'teacher' || role === 'admin' ? 'teacher/dashboard.html' : 'student/dashboard.html');
}

let cachedProfile = null;

export async function getProfile(force = false) {
  if (cachedProfile && !force) return cachedProfile;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  const { data, error } = await supabase.from('profiles').select('*').eq('id', session.user.id).single();
  if (error) throw error;
  cachedProfile = data;
  return data;
}

/**
 * Call at the top of every protected page.
 * roles: ['student'] | ['teacher'] | ['student','teacher']
 * Returns the profile (and renders the top bar) or redirects.
 */
export async function requireRole(roles, { topbar = true } = {}) {
  if (!isConfigured) {
    document.body.innerHTML = `<div class="container"><div class="card"><h1>Almost there!</h1>
      <p>Add your Supabase URL and anon key to <code>js/config.js</code> (copy <code>js/config.example.js</code>). See README.md.</p></div></div>`;
    throw new Error('Supabase is not configured');
  }
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    location.replace(rootUrl(`login.html?next=${encodeURIComponent(location.pathname + location.search)}`));
    return new Promise(() => {});   // page is navigating away
  }
  let profile;
  try {
    profile = await getProfile();
  } catch (e) {
    toast(friendlyError(e), 'error');
    throw e;
  }
  if (!profile) { await logout(); throw new Error('no profile'); }
  const role = profile.role === 'admin' ? 'teacher' : profile.role;
  if (role === 'teacher' && profile.approved === false) {
    showPendingApproval(profile);
    return new Promise(() => {});   // nothing else to show until approved
  }
  if (!roles.includes(role)) {
    location.replace(dashboardFor(role));
    return new Promise(() => {});   // page is navigating away
  }
  if (role === 'student') {
    const touched = await touchActivityOncePerDay(profile.id);   // daily streak
    if (touched) profile = cachedProfile = touched;
  }
  if (topbar) renderTopbar(profile);
  return profile;
}

/** Update the streak at most once per day per browser tab session (not on every page load). */
async function touchActivityOncePerDay(userId) {
  let tz = 'Asia/Kolkata';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || tz; } catch { /* keep default */ }
  const key = `bq-touch-${userId}-${new Date().toLocaleDateString('en-CA')}`;
  try { if (sessionStorage.getItem(key)) return null; } catch { /* storage blocked: just call */ }
  const { data, error } = await supabase.rpc('touch_activity', { p_tz: tz });
  if (error) { console.warn('touch_activity:', error.message); return null; }
  try { sessionStorage.setItem(key, '1'); } catch { /* ignore */ }
  return data;
}

function showPendingApproval(profile) {
  document.body.innerHTML = '';
  const main = document.createElement('main');
  main.className = 'container';
  main.innerHTML = `<div class="card center" style="max-width:560px;margin:60px auto;padding:32px">
    <div style="font-size:3em">⏳</div>
    <h1>Waiting for approval</h1>
    <p>Thanks for signing up, <strong></strong>. To keep students safe, every new teacher account is checked
      by the SOBO team before it can create classes.</p>
    <p class="muted">You'll be able to use SOBO as soon as your account is approved. Please contact your school's SOBO administrator if this takes long.</p>
    <button class="btn ghost" type="button" id="pending-logout">Log out</button></div>`;
  main.querySelector('strong').textContent = profile.display_name || 'teacher';
  document.body.append(main);
  main.querySelector('#pending-logout').addEventListener('click', logout);
}

export async function logout() {
  await supabase.auth.signOut();
  cachedProfile = null;
  location.replace(rootUrl('login.html'));
}

export async function signInStudent(username, password) {
  const { error } = await supabase.auth.signInWithPassword({ email: studentEmail(username), password });
  if (error) throw error;
}

export async function signInTeacher(email, password) {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw error;
}

export async function signUpTeacher(displayName, email, password) {
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(), password,
    options: { data: { role: 'teacher', display_name: displayName.trim() }, emailRedirectTo: rootUrl('login.html') },
  });
  if (error) throw error;
  return { needsConfirmation: !data.session };
}

/**
 * A student joins with a class code. Only the manage-students Edge Function can create student accounts
 * (migration 005 refuses any other student sign-up).
 */
export async function joinWithClassCode({ classCode, username, displayName, password, guardianConsent, captchaToken = null }) {
  const body = { action: 'join', class_code: classCode.trim().toUpperCase(), username: username.trim().toLowerCase(),
    display_name: displayName.trim(), password, guardian_consent: guardianConsent === true, captcha_token: captchaToken };
  const { data, error } = await supabase.functions.invoke('manage-students', { body });
  if (error) {
    if (error.name === 'FunctionsFetchError' || error.context?.status === 404) {
      throw new Error('Joining a class is not available right now. Ask your teacher for a username and password.');
    }
    let msg = error.message;
    try { msg = (await error.context.json()).error || msg; } catch { /* keep message */ }
    throw new Error(msg);
  }
  if (!data?.ok) throw new Error(data?.error || 'Could not join the class');
  await signInStudent(username, password);
}

export { supabase };
