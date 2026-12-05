# KL Sightings

A community "sightings" web app for Kuala Lumpur. Witnesses upload a photo or video of something
going wrong (a stolen car, a stolen laptop, a break-in), with where and when it happened.
People who lost something **search** for it. There is no public feed.

> **Emergency? Call 999.** This app is not monitored by police.

## What it does

| Rule | How the app does it |
|---|---|
| Search only, no feed | Posts only appear for an **exact plate** search, or **area + item + date range** (max 31 days). You must be logged in to search. |
| Sightings, not accusations | Wording everywhere says "sighting"; posters tick a box confirming it is not an accusation. |
| Faces blurred | Faces are found and pixelated **in the witness's own browser** before upload. The witness can drag extra boxes over anything missed. Other people only ever see the blurred copy, which also has the GPS/EXIF data stripped. |
| Original kept as evidence | The original file is saved byte-for-byte (camera time + GPS intact), with a SHA-256 fingerprint. Only the witness and accounts marked as police can download it, and every download is logged. |
| Anti-spam | Phone-number login, 3 posts per person per day, limits on searches, messages and reports. |
| Report button | One report hides a post straight away until a moderator restores or removes it at `/admin`. |
| Anonymous | Nobody's phone number is ever shown. Witness and searcher talk through in-app messages as "Witness" and "Searcher". There is no search by name or face. |
| 999 | A red "Call 999" bar on every page, plus extra warnings for violence/kidnapping. |

## Run it on your computer

1. Install **Node.js 22 or newer** from https://nodejs.org (choose the "LTS" button).
2. Download this project (green **Code** button on GitHub → **Download ZIP**, then unzip it).
3. Open a terminal in the project folder and run:
   ```
   npm install
   npm start
   ```
4. Open http://localhost:3000 in your browser.

Logging in: type any Malaysian mobile number. Because no SMS service is connected yet, the 6-digit
code is **shown on the screen** ("test mode").

To make yourself the moderator, start it with your number and a staff password:
`ADMIN_PHONES=0123456789 STAFF_PASSWORD=pick-a-long-password npm start`
(Windows PowerShell: `$env:ADMIN_PHONES="0123456789"; $env:STAFF_PASSWORD="pick-a-long-password"; npm start`).
Because anyone can log in as any number in test mode, moderator and police powers only switch on
when you also type the staff password (under "Moderator or police?" on the code screen).
The moderator sees a **Review** link for reported posts and can give police officers access.

## Put it online (free) with Render

1. Sign in at https://render.com with your GitHub account.
2. Click **New → Blueprint**, pick the `kl-sightings` repo, and click **Apply**.
3. When asked for `ADMIN_PHONES`, enter your own phone number. Render also makes a random
   `STAFF_PASSWORD`; find it under **Environment** and type it when you log in as moderator.
4. After a few minutes you get a link like `https://kl-sightings.onrender.com`.

**Important about the free plan:** it has no permanent storage. Posts and uploads are wiped
whenever the app restarts (after ~15 minutes of no visitors, or a new version). That is fine for
trying it out with friends. To keep data, switch the service to the Starter plan and add a Disk
mounted at `/var/data`, then set the setting `DATA_DIR=/var/data`.

## Settings (environment variables)

| Name | What it does | Default |
|---|---|---|
| `PORT` | Web port | `3000` |
| `DATA_DIR` | Where the database and uploaded files are stored | `./data` |
| `ADMIN_PHONES` | Comma-separated phone numbers that become moderators | none |
| `DAILY_POST_LIMIT` | Posts per person per day | `3` |
| `SMS_PROVIDER` | Set this once real SMS sending is added (turns off on-screen codes) | not set = test mode |
| `STAFF_PASSWORD` | In test mode, moderators and police must also type this when logging in (at least 8 characters). Not set = nobody gets moderator/police powers in test mode. | not set |
| `OTP_IP_LIMIT` | Login codes one internet address can request per 15 minutes | `10` |

## Before real users (to-do list)

- **Real SMS codes**: plug an SMS service (e.g. Twilio Verify) into `POST /login` in `src/server.js`.
  Until then anyone can log in as any number.
- **Storage**: move from SQLite + local files to Postgres + private object storage (e.g. Supabase)
  so data survives restarts and can grow.
- **Server-side blur check**: blurring happens in the browser, so a determined bad actor could skip it.
  Add a second face check on the server, and keep the report button.
- **Videos**: only a blurred still frame is shown to others today; full video blurring is not built.
- **Police verification**: a moderator marks an account as police manually (at `/admin`) after checking ID.
  Agree a proper process with PDRM before going public.
- **Legal**: privacy policy and terms under Malaysia's PDPA, plus a takedown process.
- Moderation queue alerts, appeal flow, and a Bahasa Melayu translation.

## Security notes

- Posts have random links (like `/p/H1zlJGXPOiRhIfjP`), so nobody can see posts by counting `/p/1`, `/p/2`...
- Forms posted from other websites are blocked, and pages only run scripts from this site.
- Uploads are checked by their content (not their name), saved to disk under random names, and
  the public blurred copy has any EXIF/GPS removed on the server too.
- Login sessions end after 30 days.

## For developers

- Stack: Node.js + Express, server-rendered HTML, SQLite built into Node (`node:sqlite`), no build step.
- Face detection: Google MediaPipe Face Detector (runs in the browser, served from this server).
- Code: `src/server.js` (routes and rules), `src/views.js` (pages), `src/db.js` (tables),
  `src/constants.js` (areas and item types), `public/blur.js` (face blur + upload).
- Tests: `npm test`.
