# Twinergy

Live site: https://twinergy-naman-c4fe.vercel.app

Twinergy is a web app from the CoE | DSAI energy project at Thapar Institute. It finds hostel rooms that are empty while the lights and air conditioning stay on, works out how many units and rupees that wastes, and sends reminders to the students who can fix it. It runs on phones, tablets and desktop monitors.

Occupancy comes from Wi-Fi access-point signal strength. The hostel's electricity bill is shared out over the rooms to give units and rupees. The figures on screen are modelled from those two sources, since the bill covers whole blocks and not single rooms.

The front end is plain HTML, CSS and JavaScript with no build step. The back end is a small Node server with no dependencies.

## What you can do

Sign in with your institute email and password, or with Google. Administrators then pick Administrator or Student. Everyone else goes straight to the student screen.

Students see only their own block of 8 rooms: electricity used, wastage, potential savings at the bill's price per unit, a daily and a monthly view, a chart, and the block's current status (Normal, Watch or Repeat offender).

Administrators get Overview, Wi-Fi, Savings, Floors, Alerts and Reports.

- Savings: it opens with random sample data so the page is never empty. Add one Wi-Fi occupancy file and one electricity bill, press Process data (it stays grey until both are in), check the results, and press Publish to students. Each box takes one file and a new file replaces the old one. A bill with one row per block per day (Date, Block, Room_Count, Units_Consumed_kWh) gives the daily hostel total and the Normal, Watch and Repeat offender labels from the same file. The page lists every block with its rooms and status, and offers the block table and the over-limit days as CSV.
- Floors: inspect a floor, report a room or block (the report is also emailed to the administrators) and see the hostel layout image.
- Alerts: acknowledge and resolve.
- Wi-Fi: a monitor for every room.

Every page ends with a centred footer: Report an issue opens a Gmail message to wifi.administrator@gmail.com. Install app appears only on the sign-in page, in the bottom right corner. Settings also has a Report an issue row.

Twinergy is also an installable app. In Chrome or Edge use the install icon in the address bar. On a phone use Add to Home Screen. It keeps working offline for the pages it has already loaded.

## Repeat offender rules

The rules live in `js/offenders.js` and read the electricity bill when it has one row per block per day (`Date`, `Floor`, `Block`, `Room_Count`, `Units`). All constants are in `window.CFG.OFFENDER` in `js/config.js`.

1. For each block, take its daily median over the whole file.
2. A day is flagged when that day's units are more than 1.2 times the block's median. A tie is not a flag.
3. Look at the last 30 days, ending on the latest date in the file.
4. A date on which more than 30% of all blocks are flagged counts as a fault date and is dropped from every block's count.
5. Count each block's flags in the window. 0 to 2 is Normal, 3 to 4 is Watch, 5 or more is Repeat offender.
6. The consecutive flag streak is the number of flagged days in a row ending on the latest date.
7. A separate check lists any block above 20 units per room on a day.

The module can group by block or by room. Rows with a zero room count, a bad date or bad units are skipped and logged. The result holds a per-block table, a summary, the fault dates and a CSV (`Block,Floor,Rooms,flags_in_window,label,flagged_dates,consecutive_flag_streak`). Dates in the CSVs are written as text with the weekday, such as `22 May 2026 (Fri)`, because Excel turns a bare `2026-05-22` into a number and shows ##### in a narrow column.

```
node --test tests/offenders.test.js
```

## Reminder emails

Reminders run on the server only. There is no screen for them in the app.

When an administrator presses Publish to students, the server mails every student on the allowlist at once, every time. There are no timed rounds. A room counts as empty when its occupancy on the latest day is under 10%.

- Repeat offender block and the room is empty: "please turn off lights and AC when you leave the room".
- Watch block and the room is empty: the same reminder.
- Everyone else in a Watch or Repeat offender block: "PLEASE SAVE ELECTRICITY AND SWITCH OFF LIGHTS AND ACS WHEN U LEAVE THE ROOM."
- Normal block: a note on how much electricity the block saved per day, with a request to keep it up. Saved per day is the block's baseline (the most a room used in a day in the bill, times its rooms) minus its average daily units, priced at the unit rate.

A report from the Floors page is also mailed to nsingh1_be23@thapar.edu and wifi.administrator@gmail.com.

Mail goes out from wifi.administrator@gmail.com through the Gmail API, which works over HTTPS, so it runs on Render's free plan (that plan blocks SMTP). Set these on the server:

| Setting | Meaning |
| --- | --- |
| `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` | The OAuth client secret and a refresh token for wifi.administrator@gmail.com with the `gmail.send` scope. The client ID is `GOOGLE_CLIENT_ID`, or set `GMAIL_CLIENT_ID`. |
| `GMAIL_USER` | Optional. The sending address, wifi.administrator@gmail.com by default. |
| `RESEND_API_KEY`, `MAIL_FROM` | Used instead when the Gmail settings are missing. |
| `MAIL_ALLOWLIST` | Comma separated addresses that may receive real mail. It defaults to the administrators. A `*` here is ignored. |

To get the refresh token, sign in as wifi.administrator@gmail.com in the Google OAuth Playground, use your own OAuth client (gear icon), authorize the `https://www.googleapis.com/auth/gmail.send` scope and exchange the code. Until these settings exist every message is only written to the server's outbox. With them set, mail goes only to addresses on `MAIL_ALLOWLIST`, so the invented student addresses are never mailed.

## Rooms, sign-in and roles

- Rooms are numbered `FRR`: floor 1 to 8, room 01 to 58. Rooms 1 to 8 are Block 1, 9 to 16 Block 2, and so on. Room 755 is Floor 7, Block 7. Rooms 57 and 58 form a block of 2.
- Students sign in with a `@thapar.edu` address that is on the allocation list. The address is the first initial and the full surname, then `_be23` (for example `akansal_be23`). When two students share an initial and surname, the first keeps the plain form and the next ones get 1, 2 and so on in roll number order. The room comes from the list, so a student cannot pick or change it.
- The allocation list also has a `roll_number` column (`1023xxxxx`). The app never reads it. It is there for the office.
- Administrators are the listed emails only: nsingh1_be23@thapar.edu (Naman Singh), akansal_be23@thapar.edu (Abhishek Kansal), ananyasingh1852004@gmail.com and wifi.administrator@gmail.com (the office mailbox that sends the reminders, shown as Admin). They do not need a `@thapar.edu` address. They can sit on the allocation list under any domain, and then they preview the student screen for that room.
- Test rooms: akansal_be23 has room 334, an empty room in a Repeat offender block. nsingh1_be23 has room 108, in a Normal block. ananyasingh1852004 has room 224, an occupied room in a Watch block.
- Passwords are stored only as scrypt hashes in `server/roster/hostelA-roster.csv`. Five wrong passwords lock the account for 15 minutes.
- `node tools/make_credentials.js <file.csv>` gives each roster row a random password, writes the hashes into the roster and the plain passwords (with the roll numbers) into a separate file. Keep that file out of git and outside this folder.
- Sessions use a signed HttpOnly, SameSite=Strict cookie, expire after 2 hours idle or 12 hours in total, and survive a server restart when `SESSION_SECRET` is set. Changing requests need an `X-Twinergy` header and a matching Origin. Sign-in is rate limited and there is a strict Content-Security-Policy.
- The hostel layout image is `assets/hostel_floor_layout_sharp.png`. The Floors tab shows it with zoom.
- Publishing sends the server only per-block daily figures, each block's status and the latest room occupancy. Students never receive occupancy for other rooms.

## Data files

`sample-data/hostelA_May2026_block_bill_detail.csv` is the electricity bill for May 2026, one row per block per day. `sample-data/demo-hostelA.json` is a saved result that the tests use. The Savings tab makes its own random sample in `js/synth.js` on every load, until you add your files.

The Wi-Fi file needs a header row. Column names are matched loosely.

| Column | Required | Notes |
| --- | --- | --- |
| Timestamp | yes | Any common date and time format |
| Room | yes | For example `E-201` or `755` |
| RSSI_dBm | yes | Blank means the device was not seen |
| MAC | no | Used to count distinct devices |
| AP | no | Access point name |
| HVAC | no | 1 or 0 |
| GT_Room_Status | no | 1 or 0, enables accuracy, F1, FNR and FPR |

The occupancy pipeline follows the original notebook: fill missing RSSI with -72 dBm, drop outliers with an IQR filter, smooth with a rolling mean, group into 5 or 10 minute windows, compute 13 features, and score each window with the model in `models/model.json`. Python versions are in `python/` (`predict.py`, `train_model.py`), and `tests/compare_engines.py` checks that the two engines agree.

## System design

The browser holds the user interface and all the analysis. The Node server holds accounts, sessions and the published results.

```
Wi-Fi RSSI file + block bill (CSV, Excel, PDF)
        |  read in the browser (js/wifi.js, js/energy.js, vendor parsers)
        v
Occupancy per 5 minute window (js/engine.js, models/model.json)
        |  mapped onto the bill by day and block (js/energy.js)
        v
Waste, rupees, labels (js/offenders.js)  ->  Savings page, Alerts
        |  Publish to students
        v
Node server (server/server.js)  ->  student view, reminder mail (server/notify.js)
```

- Front end: HTML, CSS and plain JavaScript, a service worker for offline use, a web app manifest for installing, no build step.
- Occupancy model: 13 window features scored by a model exported to JSON, with Python training and prediction scripts in `python/`.
- Back end: Node 22 standard library only. Sign-in by Google ID token or institute password (scrypt), signed session cookies, rate limits, a strict Content-Security-Policy.
- Mail: Gmail API over HTTPS from wifi.administrator@gmail.com, sent when results are published and when a room report is filed.
- Hosting: static files on Vercel, API on Render, with `/api/*` rewritten to Render.
- Tests: Node's built-in test runner for the server, savings maths, labels and mail, and a Playwright script for the browser.

## Run it

You need Node 20 or newer. There is nothing to install.

```
DEV_LOGIN=1 npm start        # http://localhost:8080 with a "sign in without Google" box
npm test                     # all unit tests (offenders, reminders, allocations, server, savings)
python3 tests/e2e_ui.py      # browser tests on desktop and phone (needs playwright)
```

| Setting | Meaning |
| --- | --- |
| `GOOGLE_CLIENT_ID` | OAuth web client ID for Google sign-in. |
| `ADMIN_EMAILS` | Optional list that replaces the four built-in administrators. |
| `SESSION_SECRET` | Random string that signs the session cookie. Set it so sign-ins survive a restart. |
| `ROSTER_FILE` | The institute's allocation CSV (`name,email,room,password_hash`). Keep real data out of git. |
| `DATA_DIR` | Where `db.json` and the floor map live. Point it at a persistent disk. |
| `NODE_ENV=production` | Secure cookies and HSTS, and turns the dev login off. |
| `ALLOWED_ORIGINS` | The front end that proxies `/api` to this server, so its requests pass the origin check. |
| `TRUST_PROXY=1` | Read the client address and https from proxy headers. |
| `PORT`, `HOST` | Listen address. |
| `DEV_LOGIN=1` | Local use only. |

## Hosting

`vercel.json` serves the static site from Vercel and rewrites `/api/*` to the Render service, so the browser sees one address. The Render service redeploys on every push to its branch. Set `ALLOWED_ORIGINS` on Render to the Vercel address and add that address as an authorized JavaScript origin for the Google client ID.

The Render free plan forgets saved data when the service restarts, which includes published results and the stored layout. Use a plan with a persistent disk and set `DATA_DIR` to it if you need them to last. The old GitHub Pages address redirects to the live site.

## Savings maths

Hostel A has 8 floors of 58 rooms, wired in groups of 8. The baseline is the most one room used in a day in the uploaded bill (the busiest day's units divided by the 464 rooms), so a group of 8 can use at most 8 times that. For each day and each group of 8 rooms, the expected use is the baseline times the share of the day the group was occupied. Waste is the group's billed units above that, never below zero. Rupees are units times the price per unit. When the bill has a total amount column the price is that total divided by the units (₹11 for the Hostel A bill: ₹10 energy charge plus 10% duty); without one it is ₹10. CO₂ uses 0.727 kg per unit, the CEA figure for the Indian grid in FY 2023-24. The page also shows the room table for each block, with hours in the room, empty days, billed units and wasted units.

`relay/server.js` is a small starting point for a future live Wi-Fi feed. It is not used today.
