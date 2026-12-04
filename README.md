# Twinergy

A web app for spotting hostel rooms that are empty while the air conditioning is still running, and for working out how many units and rupees that wasted. It is built for the CoE | DSAI energy project at Thapar Institute and works on phones, tablets and desktop monitors. Occupancy comes from Wi-Fi access-point RSSI. The electricity bill for a hostel is mapped onto the rooms to give units and rupees.

Live site: https://naman-singh-777.github.io/BEOS/

The app is plain HTML, CSS and JavaScript with no build step. The occupancy pipeline from the notebook is ported to JavaScript and runs in your browser, so uploaded files never leave your device.

## What you can do

Sign in with Google. The role menu then offers **Administrator** (only the three listed emails) or **Student** (everyone else). There is no Security Guard role.

- **Student:** signs in with the official thapar.edu account; the room allocation list gives the room (for example 755). The server maps it to the electrical block (Floor 7, Block 7, rooms 749 to 756) and from then on the student sees only that block: **My Block**, electricity consumed, wasted, potential savings (₹10 a unit), daily wastage for a chosen day, monthly wastage for a chosen month, and a chart. Nothing else is reachable.
- **Administrator:** Overview, Wi-Fi, Savings, Floors, Alerts and Reports.
  - **Savings** (Hostel A only): upload the Wi-Fi occupancy file and the hostel's electricity bill; the page shows units used and wasted, rupees that could be saved, and every group of 8 wired rooms as a drop-down with its occupancy blocks and a used/wasted bar chart. **Publish to students** sends the block figures to the student dashboards.
  - **Floors:** Inspect Floor, Report Issue, Routes & Floor Map, and the one-time floor map upload (below).
  - **Alerts:** Acknowledge and Resolve.
  - **Wi-Fi:** Monitor of every room. Live feeds are a future step that needs Wi-Fi API access from the hostel.

## Install it as an app

Twinergy is a progressive web app. Open the site in Chrome or Edge on a laptop or desktop and use the install icon in the address bar (or Settings, then Install). On a phone, use Add to Home Screen. It opens in its own window and keeps working offline, because every file is cached. Live HTTP and WebSocket feeds still need a connection.

The layout adapts to the screen:

- **Phones:** one column with the tab bar across the top.
- **Tablets:** a fluid two-column grid.
- **Laptops and monitors:** a sidebar for navigation and a multi-column workspace. Keys 1 to 5 switch tabs. Settings and other dialogs open as centered panels.

## Uploading a file

The file needs a header row. Column names are matched loosely (case and spaces ignored).

| Column | Required | Notes |
| --- | --- | --- |
| Timestamp | yes | Any common date and time format |
| Room | yes | For example `E-201` or `755` |
| RSSI_dBm | yes | Blank means the device was not seen |
| MAC | no | Used to count distinct devices |
| AP | no | Access point name, used to check the device is on the room's AP |
| HVAC | no | 1 or 0. If missing, the Wi-Fi tab can assume HVAC is on |
| GT_Room_Status | no | 1 or 0. Enables accuracy, F1, FNR and FPR |
| Building, Floor | no | Override where the room appears on the dashboard |

`sample-data/sample_rssi.xlsx` is a ready-made example with four rooms.

## How the pipeline works

It follows the notebook step by step:

1. Missing RSSI is filled with the sentinel value of -72 dBm.
2. Outliers are removed with an IQR filter. This is skipped when a room has fewer than 8 real readings.
3. Optional rolling-mean smoothing with a window of 3 (on by default).
4. Readings are grouped into 5 or 10 minute windows per room.
5. Thirteen features are computed for each window.
6. A model scores each window as occupied or empty.
7. A room with HVAC on and an empty window raises a waste estimate. In live mode an alert fires after two empty evaluations in a row. Per-room waste on the Wi-Fi tab is priced at ₹8.5 per kWh and 0.82 kg CO₂ per kWh, the factors the original app used, on a 1.5 kW unit.

### The model

Out of the box the app uses a built-in logistic scoring rule. It is a hand-set stand-in, good enough to demo the flow (about 93% accuracy on the sample file) but not tuned to your building. Train a real model to get better results:

- **In the browser:** upload a file with a `GT_Room_Status` column and press **Train on upload**. It runs 4-fold stratified cross-validation and uses the fitted gradient-boosted trees for everything in the app.
- **With Python:** `python python/train_model.py your_data.xlsx` trains an XGBoost model and writes `models/model.json`. Commit that file and the site loads it on startup. You can also load any `model.json` from the Data view of the Wi-Fi tab.

## Python scripts

```
pip install -r requirements.txt
python python/predict.py your_data.xlsx        # occupancy per room and window
python python/train_model.py your_data.xlsx    # writes models/model.json (run once, offline)
python tools/make_hostel_data.py Combined.xlsx out/   # synthetic Hostel A bill + Wi-Fi window features for all 464 rooms (May)
```

`python/beos_pipeline.py` holds the same preprocessing and features as the JavaScript engine. `tests/compare_engines.py` checks that the two agree.

## Live feed (future)

A live Wi-Fi pipeline is not part of this release. It needs real-time Wi-Fi API access from the hostel network. `relay/server.js` is a starting point for that: it receives Wi-Fi rows (`POST /ingest`, header `x-api-key`) and serves them back (`GET /feed?since=`). Today the Savings tab works from uploaded files.

## How the savings are worked out

Hostel A has 8 floors of 58 rooms. Rooms are wired in groups of 8, so electricity can only be read for a whole group (7 groups of 8 and one of 2 per floor). The sample file covers every room, one row per room per 5-minute window (the 13 features the notebook builds, written by `tools/make_hostel_data.py`; raw polls for 464 rooms would be about 3.4 million rows). If an uploaded file covers only some rooms, a group is judged from its own sampled rooms when it has any, otherwise from the sampled rooms on its floor.

1. The saved model (`models/model.json`, never retrained in the browser) scores each room's Wi-Fi windows as occupied or empty.
2. Each room-day becomes the fraction of the day it was occupied, averaged over four parts of the day (morning, afternoon, evening, night).
3. The bill is for the whole hostel: units billed ÷ 464 rooms is one room's share that day.
4. One room can use at most **28 units a day** (all appliances, occupied all day). A block's maximum is 28 × its rooms. Because a real bill rarely reaches that, waste is measured against the busiest billed day (never above 28), so the page does not claim more waste than the bill can support.
5. People present for a fraction of the day explain about baseline × that fraction. The share above it, times the rooms in the group, is the estimated waste. It is an estimate: the bill is for the whole hostel and each room is given an equal share.
6. A group is flagged when on at least 1 day in 4 the bill stayed 5% of the baseline above what occupancy explains, and its waste per room is clearly above the typical flagged group. Flagged groups raise the Alerts.
7. Waste × **₹10 a unit** gives the rupees. The price, the 464 rooms and the groups of 8 are fixed settings shown on the Savings page (view only).

The bill reader finds the table and its header row in a CSV or Excel file, keeps any text above the table as bill details, and picks the date and units columns. A "from / to" pair is read as a billing period spread evenly over its days, and a meter-reading column is differenced into daily units. The columns and type can be changed on the page.

## Run it

Needs Node 20 or newer. There are no dependencies to install.

```
DEV_LOGIN=1 npm start        # local testing: http://localhost:8080 with a "sign in without Google" box
npm test                     # server and savings-maths tests
python3 tests/e2e_ui.py      # browser tests, desktop and phone (needs playwright)
```

The server (`server/server.js`) serves the site and the API from one origin, so cookies stay same-site. GitHub Pages cannot run it: host it somewhere that runs Node and has a disk that persists (Render, Railway, Fly.io, a VPS). Without the backend, sign-in does not work.

| Setting | Meaning |
| --- | --- |
| `GOOGLE_CLIENT_ID` | OAuth web client ID from Google Cloud. Add the site's address as an authorized JavaScript origin. Required for Google sign-in. |
| `ADMIN_EMAILS` | Optional comma-separated list that replaces the three built-in administrators. |
| `ROSTER_FILE` | The institute's room allocation CSV (`name,email,room,password_hash`). Defaults to `server/roster/hostelA-roster.csv`, which holds made-up names. Point this at the real file (on Render, a Secret File) and keep real data out of git. |
| `DATA_DIR` | Where `db.json` and the floor map live. Put it on the persistent disk. |
| `NODE_ENV=production` | Secure cookies, HSTS. Also turns the dev login off. |
| `ALLOWED_ORIGINS` | Optional. Addresses of a front end that proxies `/api` to this server (for example the Vercel site), so its requests pass the same-origin check. |
| `TRUST_PROXY=1` | When behind a proxy, so the client address and https are read from its headers. |
| `PORT`, `HOST` | Listen address. |
| `DEV_LOGIN=1` | Local only. Never set it in production. |

### Rooms, roles and rules

- **Room to block:** rooms are `FRR` (floor 1 to 8, room 01 to 58). Rooms 1 to 8 on a floor are Block 1, 9 to 16 Block 2, and so on; 57 and 58 form a block of 2. 755 is Floor 7, Block 7, rooms 749 to 756.
- **Who can sign in:** the administrators, and students whose official `@thapar.edu` address is on the allocation list (exact domain; `thapar.edu.evil.com`, `sub.thapar.edu` and Gmail are refused). A `@thapar.edu` address that is not on the list is refused with a message to contact the hostel office. Taking someone off the list ends their session.
- **Room allocation:** the roster maps each email to a room (2 students per room for rooms 101 to 858 in the sample, 928 rows). At sign-in the room comes from the roster, always, so a student never types or changes it and cannot see another block. `python3 tools/make_roster.py` regenerates the sample (names are invented). An administrator who is not on the list still picks a room once to preview the student screen.
- **Student:** the block is taken from the signed-in account on the server, never from the request, so changing a URL shows nothing else.
- **Email and password:** the sign-in page also offers the institute's email and password. Passwords are never stored in the clear: put a scrypt hash in the roster's `password_hash` column (`node tools/hash_password.js '<password>'` prints one). Until any hash exists the option explains that it is not switched on. Five wrong passwords lock that account for 15 minutes, unknown and known accounts get the same answer, and the IP address is rate limited too.
- **Behaviour categories:** the bill is split equally, so blocks are told apart by the units that occupancy cannot explain (waste per room per day). Step 1: below 90% of the hostel average is **good / outstanding**. Step 2: at or above it is a **repeat offender** if on 7 or more days the unexplained draw reached 25% of the 28-unit room baseline, otherwise an **averager**. The thresholds are constants at the top of the category code in `js/energy.js`. Each block opens into a room table (hours in the room, empty days, billed units, wasted units) and students see only their own block's category.
- **Administrator:** only the listed emails. Students are refused on every admin route.
- **Floor map:** an administrator uploads it once (PNG, JPEG or WebP, 1 KB to 8 MB, checked by content, not file name). After that it is view-only with zoom: the server refuses a second upload, replace or delete (PUT, PATCH and DELETE get 405). Only administrators can fetch it. It survives refreshes and sign-ins because it is stored on the server disk.
- **Sessions:** random id in an HttpOnly, SameSite=Strict cookie (Secure when served over https), 2 hours idle and 12 hours at most; a fresh id at every sign-in. Changing requests need an `X-Twinergy` header and a matching Origin. Sign-in is rate limited. There is a strict Content-Security-Policy and the usual security headers.
- **Publishing:** the administrator's browser computes the Savings result and **Publish to students** sends each block's daily used, wasted and occupancy figures and its category. The server checks and stores only those figures.
- **Future sensors:** the publish format is per block per day (`[date, unitsUsed, unitsWasted, occupancy%]`), so real meter readings can replace the estimate later without changing the student screens.

### Front end on Vercel, backend on Render

`vercel.json` serves the static site from Vercel and rewrites `/api/*` to the Render service, so the browser still sees one address and the cookies, checks and CSP stay the same. Put the Render address in the rewrite, set `ALLOWED_ORIGINS` on Render to the Vercel address, and add the Vercel address as an authorized JavaScript origin for the Google client ID. On Render, use a plan with a persistent disk and point `DATA_DIR` at it; the free plan forgets saved data when it restarts.

## Hostel feed relay

`relay/server.js` is a small dependency-free server for the future live feed, see above.

## Layout

```
index.html        app shell
server/server.js  backend: sign-in, roster, roles, room to block, publishing, floor map
server/roster/    room allocation CSV (not served to browsers)
tools/make_roster.py, tools/hash_password.js  roster generator, password hash helper
manifest.webmanifest, sw.js   install and offline support
css/app.css       styles, light and dark
js/api.js         calls to the backend
js/app.js         sign-in flow, sheets, tab handling
js/student.js     student dashboard
js/floors.js      admin Floors tab (inspect, report, routes, floor map)
js/engine.js      pipeline and features
js/model.js       gradient-boosted trees: predict, train, cross-validate
js/worker.js      runs parsing, scoring and training off the main thread
js/energy.js      Savings tab: bill reader (CSV, Excel, PDF, typed), unit mapping and charts
js/views.js       screens
js/wifi.js        Wi-Fi tab (hostel rooms): monitor
sample-data/      sample bill and the precomputed sample results
vendor/pdfjs/     PDF reader, loaded only when a PDF bill is chosen
relay/            starting point for a future live feed
python/           reference pipeline, training and prediction scripts
tests/            server, savings and browser tests, plus parity checks
```
