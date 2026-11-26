# SOBO

A 3D human-anatomy learning website for school students (grades 4–7), built with **plain HTML, CSS and JavaScript**, **three.js** and **Supabase**.

- **Students:** Learn mode (3D model, about / location / function / fun fact, read-aloud, guided tour + quick check), **Organ Blaster**, **System Builder**, tests, XP, streaks and badges.
- **Teachers:** classes with join codes, bulk student accounts with printable login cards, a progress table, a weak-spot heatmap, assignments, tests (random or hand-picked questions, plus your own), per-student printable reports and CSV export.
- **Three levels everywhere:** Explorer (grade 4, `simple`), Investigator (grades 5–6, `medium`) and Expert (grade 7, `full`). The 3D models, organ lists and questions all change with the level.
- **Everything is saved:** learning progress, every game session and every answer, and every test attempt and answer.

---

## 1. What's in the folder

```
index.html, login.html, about.html, credits.html, privacy.html, profile.html, launch.html, tests.html
student/   dashboard, learn, games, organ-blaster, system-builder, assessments, take-test
teacher/   dashboard, class, student (report), assessment-builder
css/style.css
assets/img/          web-sized images, icons, share image (made by `npm run images`)
assets/fonts/        Nunito, self-hosted
manifest.webmanifest
js/
  config.example.js   → copy to config.js and add your Supabase keys
  supabase.js         Supabase client
  auth.js             login / sign-up / page guards
  api.js              every database call
  ui.js               top bar, modals, toasts, settings, helpers
  vendor/             three.js + supabase-js bundled locally (made by `npm run vendor`, don't edit)
  three/viewer.js     shared three.js viewer (load GLB, pick, highlight, x-ray, labels, camera)
  games/logic.js      pure game rules (tested in tests.html)
  games/session.js    saves game sessions + answers in batches
  data/pathways.js    flow order for System Builder (food / air / blood / urine)
  pages/*.js          one script per page
  launch.js           launch-day animation for launch.html
models/               22 GLB files (8 systems × simple / medium / full) + MODELS.md
scripts/              build, vendor, image, model-compression and model-upload scripts (Node.js)
supabase/
  migrations/001_schema.sql   tables, security rules (RLS), triggers, server functions
  migrations/002_blaster_leaderboard.sql   Organ Blaster difficulty + class leaderboard
  migrations/003_3d_questions_only.sql     tests use only 3D questions (click the organ / label the model)
  migrations/004_student_logins.sql        username rules
  migrations/005_production_hardening.sql  server-checked scores/XP, teacher approval, consent, rate limits,
                                           no stored passwords, data retention, faster mastery
  seed.sql                    298 organ models, 178 organ texts, 1,262 questions, 10 badges
  functions/manage-students/  Edge Function: join with class code, bulk accounts, password resets, delete student
```

## 2. Set up Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. **Dashboard → SQL Editor → New query.** Run these files **in this order**, one at a time:
   `001_schema.sql`, `seed.sql`, `002_blaster_leaderboard.sql`, `003_3d_questions_only.sql`, `004_student_logins.sql`, `005_production_hardening.sql`.
   All of them except `seed.sql` are safe to run again.
   **Already set up?** Just run `005_production_hardening.sql`, then redeploy the Edge Function (step 5).
   > 005 deletes the old `student_credentials` table (saved plain-text passwords). Existing students keep their passwords; teachers just can't look them up any more. Use “New password” if one is lost.
3. **Data clean-up (recommended):** Database → Extensions → enable **pg_cron**, then run `005_production_hardening.sql` again. It schedules a nightly job that deletes detailed game logs older than 12 months.
4. **Authentication settings** (Dashboard → Authentication):
   - **URL Configuration:** set **Site URL** to your real address (e.g. `https://sobo.example.org`) and add it under **Redirect URLs**. While testing, also add `http://127.0.0.1:5500`.
   - **Providers → Email:** keep **Confirm email ON** (teachers confirm their email; students never need it).
   - **Password security:** minimum length **10**, and turn on **leaked password protection**.
   - **Rate limits:** keep the defaults or lower them.
5. **Edge Function** `manage-students` (students joining with a class code, bulk accounts, password resets, deleting students):
   - **CLI:** `supabase functions deploy manage-students --no-verify-jwt`
   - **or Dashboard:** Edge Functions → Deploy a new function → name `manage-students` → paste `supabase/functions/manage-students/index.ts` → deploy → turn **off** “Enforce JWT verification” (the function checks teacher logins itself).
   - **Secrets** (Edge Functions → Secrets):
     - `ALLOWED_ORIGINS` = your site address(es), comma-separated, e.g. `https://sobo.example.org,http://127.0.0.1:5500`. Other websites can then no longer call the function.
     - `TURNSTILE_SECRET` (optional) = a [Cloudflare Turnstile](https://www.cloudflare.com/products/turnstile/) secret key. This adds an “I am human” check to *Join a class*. Put the matching **site key** in `TURNSTILE_SITE_KEY` in `js/config.js`.
6. **Approve teachers.** New teacher accounts can't create classes until approved:
   - one at a time: Table Editor → `profiles` → set `approved` to `true`, or
   - automatically for your school's email domain: `insert into public.teacher_domains values ('myschool.edu.in');`
7. **Project Settings → API:** copy the **Project URL** and the **anon / publishable** key.

## 3. Configure the website

```bash
cp js/config.example.js js/config.js
```

Edit `js/config.js`:

| Setting | What it is |
|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | from step 2.7. **Never** put the `service_role` key here. |
| `STUDENT_EMAIL_DOMAIN` | the hidden email domain behind student usernames. Change it only before any students exist. |
| `MODELS_BASE_URL` | `''` = the local `models/` folder, or your Supabase Storage URL (see section 6). |
| `MODELS_VERSION` | bump it after uploading new model files so browsers fetch the new ones. |
| `TURNSTILE_SITE_KEY` | optional CAPTCHA site key (step 2.5). |
| `PRIVACY_CONTACT_EMAIL` | who parents and schools can contact about privacy. Shown on `privacy.html`. **Fill this in before launch.** |

## 4. Run it locally

ES modules don't work from `file://`, so use any small web server from the project folder:

- VS Code: **Live Server** extension → "Go Live", or
- `npx serve .`, or
- `python -m http.server 5500`

Open `http://127.0.0.1:5500`. No `npm install` is needed for this, because the libraries are already bundled in `js/vendor/`.

## 5. Build and put it online

The production build bundles and minifies the JavaScript, adds security headers (Content-Security-Policy and others) and long cache times, and leaves out developer files such as `tests.html`.

```bash
npm install
npm run build        # → dist/
npm run serve        # optional: preview dist/ at http://localhost:3000
```

- **Netlify:** connect the repository. `netlify.toml` already says *build `npm run build`, publish `dist`*. Headers come from `dist/_headers`.
- **Cloudflare Pages:** build command `npm run build`, output folder `dist` (uses `dist/_headers`).
- **Vercel:** connect the repository. `vercel.json` (rewritten by every build) sets the build, output folder and headers. Commit it after building.
- **GitHub Pages / plain hosting:** upload `dist/`. These hosts can't send headers, so the build also puts the Content-Security-Policy in a `<meta>` tag on every page. Clickjacking protection (`frame-ancestors`) needs real headers.

Then set the Supabase **Site URL / Redirect URLs** and `ALLOWED_ORIGINS` to the real address. To make link previews use an absolute image address, build with `SITE_URL=https://your-site npm run build`.

**Developer commands**

| Command | What it does |
|---|---|
| `npm run vendor` | re-bundle three.js + supabase-js into `js/vendor/` and copy the font (after changing their versions in `package.json`) |
| `npm run images` | make the web images, icons and share image from `assets/img/originals/` |
| `npm run models` | compress the 3D models (about 4× smaller, checked organ by organ) |
| `npm run models:upload` | upload `models/*.glb` to Supabase Storage with long cache headers |
| `npm run build` | production build into `dist/` |

## 6. 3D models

Each organ is a separate node named with its slug, positioned at its real place in the body (see `models/MODELS.md`).

The models are served from the public Supabase Storage bucket **`models`** (path `models/<system>-<level>.glb`). After changing them:

1. `npm run models`: compresses `models/originals/*.glb` (your untouched files) into `models/*.glb` (51 MB → 13 MB). Every organ's position is checked, and any file that fails the check stays uncompressed.
2. Upload: `npm run models:upload` with the service-role key set **only in your terminal** (PowerShell: `$env:SUPABASE_SERVICE_ROLE_KEY="..."`), or upload in the dashboard.
3. Bump `MODELS_VERSION` in `js/config.js`.

## 7. First steps

1. **Login → New teacher.** Create your account and confirm the email. Wait for approval (step 2.6).
2. **New class.** You get a 6-letter class code.
3. Students go to **Login → Join a class**, type the code, choose a username and password and tick the parent/guardian consent box. Or use **Add students** on the class page: confirm the school has parental consent, and print the login cards. **Passwords are shown only once.**
4. Students learn, play and take tests. You'll see it all on the class page.

## 8. How the data is stored

| Table | What it holds |
|---|---|
| `profiles` | name, role, username, grade, XP, streak, teacher approval, consent record |
| `classes`, `class_members` | classes, join codes and who is in which class |
| `organ_models`, `organ_content` | organs per system/level and their learning text (editable in the Table Editor) |
| `learn_progress`, `quick_checks` | organs viewed and learned, plus guided-tour quiz scores |
| `game_sessions`, `game_events` | every game played and every answer (organ, correct?, response time). Answers are deleted after 12 months. |
| `organ_stats` | per-student, per-organ totals (kept after the detailed answers are cleaned up) |
| `questions` + `question_answers` | question bank. Answers are in a separate table students can never read. |
| `assessments`, `assessment_attempts`, `attempt_answers` | tests, attempts and every answer (marked on the server) |
| `assignments`, `badges`, `student_badges` | to-dos for students and achievements |
| `organ_mastery` (view) | a 0–100 mastery score per student per organ (learning 20% + games 40% + tests 40%) |
| `teacher_domains`, `student_signup_tickets`, `rate_limits` | internal: auto-approval, safe student creation, Edge Function rate limits |

## 9. Security and privacy

- **Row Level Security** on every table: students see only their own data; teachers see only students in their classes.
- **Scores can't be faked.** Students can't write progress tables directly. Every save goes through a server function that checks it: the organ is real, the game belongs to the student, a game's score can't be more than its saved answers could earn, the number of answers fits the time played, and quick checks have at most 3 questions. There is also a daily XP cap (1,500). Test marking, XP and badges all happen on the server.
- **Passwords are never stored** by SOBO. Supabase Auth keeps them hashed; teachers see a new password once.
- **Accounts:** students can only be created by the Edge Function (class code or teacher), which is rate-limited and accepts calls only from `ALLOWED_ORIGINS`. Teachers need approval. Generated usernames are first name + 3 digits, and generated passwords are “word-word-number”.
- **Consent** is recorded for each new student (`consent_source` = `guardian` or `school`).
- **Deletion:** teachers can delete a student's account and all of their data (🗑 on the class page).
- **No third parties in the browser:** fonts and libraries are self-hosted, with no analytics or ads. The production build sends a strict Content-Security-Policy.
- The privacy notice for families is `privacy.html`. Have your school review it, and fill in `PRIVACY_CONTACT_EMAIL`.
- **Streak time zone:** each student's own (from their device), falling back to `Asia/Kolkata`.

## 10. Tests

Open `/tests.html` to run the game-logic tests (scoring, waves, weighted organ picking, System Builder flow and hints). This page is only for developers and is not included in the production build.

## 11. Credits and licence

3D models adapted from **Z-Anatomy** (z-anatomy.com), licensed **CC BY-SA 4.0**. The adapted models must keep that licence and the credit, which is shown on `credits.html` and in the footer. three.js and supabase-js are MIT licensed. Nunito is under the SIL Open Font License. Your own code is yours.
