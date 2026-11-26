// Privacy notice for students, parents/guardians, teachers and schools.
// Keep this page in step with what the database actually stores (supabase/migrations).
import { rootUrl, isConfigured } from '../supabase.js';
import { getProfile } from '../auth.js';
import { renderTopbar, renderPublicBar, esc } from '../ui.js';
import { PRIVACY_CONTACT_EMAIL } from '../config.js';

let profile = null;
if (isConfigured) { try { profile = await getProfile(); } catch { profile = null; } }
if (profile) renderTopbar(profile); else renderPublicBar('credits');

const contact = PRIVACY_CONTACT_EMAIL
  ? `email <a href="mailto:${esc(PRIVACY_CONTACT_EMAIL)}">${esc(PRIVACY_CONTACT_EMAIL)}</a>`
  : 'contact your school, which manages your SOBO account';

document.getElementById('app').innerHTML = `
<h1 style="margin-top:6px">🔒 Privacy notice</h1>
<p class="muted" style="max-width:760px">SOBO is a learning website for school students in grades 4–7. This page explains, in plain words,
  what we keep, why, who can see it and how to delete it. If you have a question, ${contact}.</p>

<div class="grid cols-2" style="align-items:start">
  <section class="card">
    <h2>👧 For students (the short version)</h2>
    <ul>
      <li>You don't need an email address. You use a username and password.</li>
      <li>SOBO saves what you learn, your game scores and your test answers, so you and your teacher can see how you're doing.</li>
      <li>Only <strong>you</strong> and <strong>your teachers</strong> can see your progress.</li>
      <li>Your classmates can see your <strong>first name and best Organ Blaster score</strong> on the class leaderboard.</li>
      <li>No adverts, no chat, no strangers.</li>
      <li>Don't put your full name, address or phone number anywhere in SOBO.</li>
    </ul>
  </section>

  <section class="card">
    <h2>✅ Consent</h2>
    <p>A student can only get a SOBO account in one of two ways:</p>
    <ul>
      <li><strong>Their teacher creates it.</strong> The teacher confirms that the school has consent from the student's parent or guardian.</li>
      <li><strong>They join with a class code.</strong> The student confirms that a parent or guardian has read this notice and agreed.</li>
    </ul>
    <p class="small muted">We record when and how consent was given. A parent or guardian can withdraw consent at any time by asking the school to delete the account.</p>
  </section>

  <section class="card">
    <h2>📦 What we store</h2>
    <h3>Students</h3>
    <ul>
      <li>First name (or name with an initial), username, class and grade.</li>
      <li>Password, stored only in a scrambled (hashed) form that nobody, not even teachers, can read.</li>
      <li>Learning: which organs were opened and marked as learned, guided-tour quick-check scores.</li>
      <li>Games: each game played (score, accuracy, time) and each answer given in a game, including how long it took.</li>
      <li>Tests: each test attempt and every answer.</li>
      <li>XP, daily streak and badges. The consent record described above.</li>
    </ul>
    <h3>Teachers</h3>
    <ul><li>Name, email address, the classes, tests and assignments they create.</li></ul>
    <h3>On this device only (never sent to us)</h3>
    <ul><li>Accessibility and sound settings, the last organ you looked at, and the login session.</li></ul>
    <p class="small muted">We do <strong>not</strong> use advertising, analytics or tracking cookies, and we do not load fonts or code from other websites.
      Your device's time zone is used only to work out the date for your streak; it is not stored.</p>
  </section>

  <section class="card">
    <h2>👀 Who can see it</h2>
    <ul>
      <li><strong>The student</strong>: all of their own data.</li>
      <li><strong>Their teachers</strong>: progress, scores and test answers of students in their classes. Teachers never see passwords.</li>
      <li><strong>Classmates</strong>: first name and best Organ Blaster score (class leaderboard) only.</li>
      <li><strong>Service providers</strong> who run SOBO for us: Supabase (database and logins) and our web host.
        They store the data for us and may not use it for anything else.</li>
    </ul>
    <p>We never sell student data or use it for advertising or profiling. It is used only for learning and teaching in SOBO.</p>
  </section>

  <section class="card">
    <h2>🗓 How long we keep it</h2>
    <ul>
      <li>The detailed answer-by-answer game log is deleted automatically after <strong>12 months</strong>.
        Summaries (scores, mastery, test results) are kept so progress still makes sense.</li>
      <li>Everything else is kept until the account is deleted.</li>
      <li>Deleting an account removes the student's profile and <strong>all</strong> their progress, game and test data permanently.</li>
    </ul>
  </section>

  <section class="card">
    <h2>🙋 Your rights</h2>
    <p>Students, parents and guardians can ask to <strong>see</strong>, <strong>correct</strong> or <strong>delete</strong> the student's data,
      or to withdraw consent. Ask the student's teacher (teachers can delete an account from their class page), or ${contact}.</p>
    <p class="small muted">Teachers can delete their own account by contacting the SOBO team.</p>
  </section>

  <section class="card">
    <h2>🛡 How we keep it safe</h2>
    <ul>
      <li>All connections are encrypted (HTTPS).</li>
      <li>Database rules make sure each person can only read what they are allowed to.</li>
      <li>Scores and XP are worked out on the server, so they can't be faked.</li>
      <li>New teacher accounts are checked before they can create classes.</li>
    </ul>
  </section>
</div>
<p class="muted small" style="margin-top:18px">Last updated: 26 November 2026 · <a href="${rootUrl('credits.html')}">Credits &amp; licences</a></p>`;
