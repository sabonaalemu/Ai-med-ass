# MedAssist – AI Medical Assistant (full stack)

A complete web app: patients sign up, check symptoms, chat (text or voice) with an AI assistant, track
medications and vitals, book doctors, keep a health record, upload medical images for AI review, connect
wearables and get diet/wellness plans.

**Zero npm dependencies.** Runs on Node.js ≥ 22.5 using its built-in HTTP server, `node:sqlite`, and `crypto`.

```bash
npm start            # http://localhost:3000
npm test             # 173 end-to-end tests (boots the real server on a temp DB)
```
Demo login (auto-seeded): **demo@medassist.app / Demo1234!**

## Turn on the real AI (optional)
Without a key the app runs in **offline mode** (a rule-based engine over a built-in clinical knowledge base).
With a key, the chatbot and image analysis use Claude:
```bash
export ANTHROPIC_API_KEY=sk-ant-...        # required for LLM chat + image analysis
export ANTHROPIC_MODEL=claude-sonnet-5-5   # optional
npm start
```
**Safety design:** emergencies (chest pain + breathlessness, stroke signs, self-harm, etc.) are *always* answered by
deterministic rules, never left to the model, and the rule-engine triage level is passed to the LLM as a floor.

## Feature map
| Feature | Where |
|---|---|
| AI symptom checker + triage (self-care / doctor / urgent / emergency) | `server/services/symptoms.js`, `knowledge.js` (60 symptoms, 26 conditions, red-flag combos) |
| Text + voice medical chatbot | `services/chat.js`; browser Web Speech API for mic input and spoken replies (`public/js/pages1.js`) |
| Patient triage | severity, duration, age, chronic-condition modifiers on top of red flags |
| Medication reminders | schedules, taken/skipped log, adherence %, in-app + browser notifications, allergy & interaction warnings |
| Appointment scheduling | doctor directory, working-day slots, double-booking prevention (DB unique index), cancel |
| EHR | conditions, allergies, labs, immunizations, procedures, notes; **FHIR R4 Bundle import/export** |
| Medical image analysis | `services/imaging.js` – Claude vision; strict type/size/magic-byte validation; honest "not analysed" in offline mode |
| Chronic disease monitoring | BP, glucose, SpO₂, HR, weight, temperature, sleep, steps; thresholds, trends, alerts, charts |
| Personal health dashboard | `GET /api/dashboard` aggregates everything |
| Diet & wellness | BMI/BMR/TDEE, macros, hydration, condition- and allergy-aware meal plan (incl. Ethiopian dishes) |
| Wearables | Fitbit Web API (access token), demo sync, and a **push ingest endpoint** for Apple Health / Garmin / Health Connect bridges |

## User roles & dashboards
Four account types, each with its own sign-in view and navigation:

| Role | Sign-up | Dashboard |
|---|---|---|
| **Patient** | Self-service, active immediately | Health overview, symptom checker, AI assistant, meds, appointments, records, imaging, monitoring, wellness, wearables, care team |
| **Doctor** | Self-service, **needs admin approval** (specialty + licence no.) | Patients needing attention, today's appointments, patient charts (vitals, notes, prescriptions, records), tasks, appointment management |
| **Nurse** | Self-service, **needs admin approval** (ward + licence no.) | Assigned patients, vitals entry, notes, tasks |
| **Admin** | Created by seed / `ADMIN_EMAIL` + `ADMIN_PASSWORD`, or by another admin | Platform stats and charts, approve/reject sign-ups, create/suspend/delete users, doctor directory, audit log |

Approving a doctor adds them to the booking directory; suspending one hides them and cancels their future bookings.
The last active administrator cannot be demoted, suspended or deleted. Pending and suspended accounts cannot sign in.

**Demo accounts** (created when `SEED_DEMO=1`, the default):
patient `demo@medassist.app` / `Demo1234!` · doctor `doctor@medassist.app` / `Doctor1234!` · nurse `nurse@medassist.app` / `Nurse1234!` · admin `admin@medassist.app` / `Admin1234!`
The login page has one-click buttons for each. **In production** set `SEED_DEMO=0` and `ADMIN_EMAIL` / `ADMIN_PASSWORD` so the first administrator is created with your own credentials.

## Wearable integration
* **Fitbit – real OAuth2 sign-in**: set `FITBIT_CLIENT_ID/SECRET` (redirect URI `PUBLIC_URL/api/oauth/fitbit/callback`) and the Wearables page shows *Sign in with Fitbit*; tokens auto-refresh. A pasted access token also works.
* **Apple Health** lives on-device and **Garmin's** cloud API is partner-only, so they use `POST /api/ingest` with a per-device token (iOS Shortcuts / Health Auto Export / a Garmin Connect bridge can post to it).
* **Demo mode** generates realistic sample data so every screen works out of the box.

## Accounts, email & reminders
* Forgot/reset password (single-use, 1-hour, hashed tokens; no account enumeration), change password, account deletion.
* **Server-side reminders**: users who tick *Email me reminders* get medication and next-day appointment emails even when the app is closed (per-user time zone, no duplicates).
* Email goes out via SMTP (`SMTP_*`), a JSON webhook (`MAIL_WEBHOOK_URL`), or is printed to the console in development.
* Audit trail of security events (logins, failures, exports, uploads, password changes) shown in Profile.
* Appointments can be rescheduled as well as cancelled.
* Installable **PWA** with an offline app shell (API data is never cached).

## Deploy
```bash
cp .env.example .env     # fill in JWT_SECRET, PUBLIC_URL, mail, keys; set SEED_DEMO=0
docker compose up -d --build     # data persists in the medassist-data volume
```
Put it behind an HTTPS reverse proxy (Caddy/nginx) for production.

## Layout
```
server/  index.js (HTTP+static) · router.js · auth.js (scrypt + HS256 JWT) · db.js · routes.js · seed.js
         services/ knowledge · symptoms · chat · ai · imaging · monitoring · wellness · wearables · context
public/  index.html · css/style.css · js/ main.js (router/auth/reminders) · pages1.js · pages2.js · ui.js
test/    run.js
```

## API (all JSON, `Authorization: Bearer <token>` except auth/health/ingest)
`POST /api/auth/register|login` · `GET|PUT|DELETE /api/me` · `POST /api/symptoms/check` · `GET /api/symptoms/list|history`
`POST /api/chat` · `GET|DELETE /api/chat/history` · `GET|POST /api/meds` · `GET /api/meds/today` · `POST /api/meds/log` · `GET /api/reminders/due`
`GET /api/doctors` · `GET /api/doctors/:id/slots?date=` · `GET|POST /api/appointments` · `DELETE /api/appointments/:id`
`GET|POST /api/ehr` · `GET /api/ehr/export` · `POST /api/ehr/import` · `POST /api/imaging` · `GET /api/imaging/history`
`POST /api/readings` · `GET /api/readings` · `GET /api/monitoring/summary` · `GET /api/wellness/plan`
`GET /api/wearables` · `POST /api/wearables/connect` · `POST /api/wearables/:provider/sync` · `POST /api/ingest` · `GET /api/dashboard`

## Security built in
scrypt password hashing · signed expiring JWTs · per-route rate limits (login, register, chat, upload, ingest) · parameterised SQL ·
all user data rendered as text nodes (no `innerHTML`) + strict CSP · per-user data isolation · input validation · account deletion.

## Before real patients use it (important)
This is a complete, tested application, but **not a certified medical device.**
1. Serve over HTTPS and use a strong `JWT_SECRET`; consider PostgreSQL if you need several instances.
2. Have clinicians review and extend `server/services/knowledge.js`, and validate triage against clinical guidelines.
3. Obtain the regulatory/privacy review your jurisdiction requires (HIPAA/GDPR, software-as-a-medical-device rules) and add consent flows.
4. Replace the demo doctor directory with real providers; connect a hospital EHR via SMART-on-FHIR if needed.
