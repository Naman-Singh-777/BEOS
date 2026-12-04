# Twinergy

Live site: https://twinergy-naman-c4fe.vercel.app

Twinergy is a web app from the CoE | DSAI energy project at Thapar Institute. It finds hostel rooms that are empty while the lights and air conditioning stay on, works out how many units and rupees that wastes, and sends reminders to the students who can fix it. It runs on phones, tablets and desktop monitors.

Occupancy comes from Wi-Fi access-point signal strength. The hostel's electricity bill is shared out over the rooms to give units and rupees. The figures on screen are modelled from those two sources, since the bill covers whole blocks and not single rooms.

The front end is plain HTML, CSS and JavaScript with no build step. The back end is a small Node server with no dependencies.

## What you can do

Sign in with your institute email and password, or with Google. Administrators then pick Administrator or Student. Everyone else goes straight to the student screen.

Students see only their own block of 8 rooms: electricity used, wastage, potential savings at ₹10 a unit, a daily and a monthly view, a chart, and the block's current status (Normal, Watch or Repeat offender).

Administrators get Overview, Wi-Fi, Savings, Floors, Alerts and Reports.

- Savings: load the Wi-Fi occupancy file and the block bill, check the results, and press Publish to students. The page shows every block, its status, the rooms in it, and a Reminder emails card.
- Floors: inspect a floor, report an issue, open the routes sheet and the hostel layout image.
- Alerts: acknowledge and resolve.
- Wi-Fi: a monitor for every room.

Twinergy is also an installable app. In Chrome or Edge use the install icon in the address bar. On a phone use Add to Home Screen. It keeps working offline for the pages it has already loaded.

## Repeat offender rules

The rules live in `js/offenders.js` and read the block bill, one row per block per day (`Date`, `Floor`, `Block`, `Room_Count`, `Units`). All constants are in `window.CFG.OFFENDER` in `js/config.js`.

1. For each block, take its daily median over the whole file.
2. A day is flagged when that day's units are more than 1.2 times the block's median. A tie is not a flag.
3. Look at the last 30 days, ending on the latest date in the file.
4. A date on which more than 30% of all blocks are flagged counts as a fault date and is dropped from every block's count.
5. Count each block's flags in the window. 0 to 2 is Normal, 3 to 4 is Watch, 5 or more is Repeat offender.
6. The consecutive flag streak is the number of flagged days in a row ending on the latest date.
7. A separate check lists any block above 20 units per room on a day.

The module can group by block or by room. Rows with a zero room count, a bad date or bad units are skipped and logged. The result holds a per-block table, a summary, the fault dates and a CSV (`Block,Floor,flags_in_window,label,flagged_dates,consecutive_flag_streak`).

```
node --test tests/offenders.test.js
```

## Reminder emails

After you publish, the server sends three rounds a day, at 09:00, 14:00 and 19:00 India time. A room counts as empty when its occupancy on the latest day is under 10%.

- Repeat offender block and the room is empty: "please turn off lights and AC when you leave the room", three times a day.
- Watch block and the room is empty: the same reminder, once a day.
- Everyone else in a Watch or Repeat offender block: "PLEASE SAVE ELECTRICITY AND SWITCH OFF LIGHTS AND ACS WHEN U LEAVE THE ROOM." once a day.
- Normal block: a note on how much electricity the block saved per day, with a request to keep it up, once a day at 19:00. Saved per day is the block's cap (28 units a room) minus its average daily units over the window, and the rupee value uses the unit rate.

Mail does not leave the server until you turn it on. Without a mail service every message goes to an outbox that the Reminder emails card shows. When a service is set, mail goes only to addresses on `MAIL_ALLOWLIST`, which defaults to the three administrators. Set it to `*` to mail every student. The Render free plan blocks SMTP, so the sender uses an HTTPS provider (Resend).

| Setting | Meaning |
| --- | --- |
| `RESEND_API_KEY`, `MAIL_FROM` | Turn real sending on. |
| `MAIL_ALLOWLIST` | Comma separated addresses that may receive real mail, or `*`. |
| `NOTIFY_AUTO=1` | The server checks the clock every minute and sends what is due. |
| `NOTIFY_TOKEN` | At least 16 characters. Lets a scheduler call `POST /api/notify/tick` with `Authorization: Bearer <token>`. |

`.github/workflows/notify.yml` calls that endpoint at the three times when the repository secret `NOTIFY_TOKEN` is set. It does nothing without it.

## Rooms, sign-in and roles

- Rooms are numbered `FRR`: floor 1 to 8, room 01 to 58. Rooms 1 to 8 are Block 1, 9 to 16 Block 2, and so on. Room 755 is Floor 7, Block 7. Rooms 57 and 58 form a block of 2.
- Students sign in with a `@thapar.edu` address that is on the allocation list. The room comes from the list, so a student cannot pick or change it.
- Administrators are the listed emails only: nsingh1_be23@thapar.edu, akansal_be23@thapar.edu and ananyasingh1852004@gmail.com. They do not need a `@thapar.edu` address. They can sit on the allocation list under any domain, and then they preview the student screen for that room.
- Test rooms: akansal_be23 has room 334, an empty room in a Repeat offender block. nsingh1_be23 has room 108, in a Normal block. ananyasingh1852004 has room 224, an occupied room in a Watch block.
- Passwords are stored only as scrypt hashes in `server/roster/hostelA-roster.csv`. Five wrong passwords lock the account for 15 minutes.
- `node tools/make_credentials.js <file.csv>` gives each roster row a random password, writes the hashes into the roster and the plain passwords into a separate file. Keep that file out of git and outside this folder.
- Sessions use an HttpOnly, SameSite=Strict cookie, expire after 2 hours idle, and changing requests need an `X-Twinergy` header and a matching Origin. Sign-in is rate limited and there is a strict Content-Security-Policy.
- The hostel layout image is `assets/hostel_floor_layout_sharp.png`. The Floors tab and the routes sheet open it with zoom.
- Publishing sends the server only per-block daily figures, each block's status and the latest room occupancy. Students never receive occupancy for other rooms.

## Data files

`sample-data/hostelA_May2026_block_bill_detail.csv` is the block bill for May 2026. `sample-data/demo-hostelA.json` holds the Wi-Fi occupancy windows that the Savings tab loads for the demo. You can drop in new files on the Savings tab.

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
| `ADMIN_EMAILS` | Optional list that replaces the three built-in administrators. |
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

Hostel A has 8 floors of 58 rooms, wired in groups of 8. One room can use at most 28 units a day, so a block's cap is 28 times its rooms. Wasted units are the share of a block's daily units that its occupancy does not explain, and rupees are units times ₹10. The page also shows the room table for each block, with hours in the room, empty days, billed units and wasted units.

`relay/server.js` is a small starting point for a future live Wi-Fi feed. It is not used today.
