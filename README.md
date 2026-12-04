# Twinergy

A web app for spotting hostel rooms that are empty while the air conditioning is still running, and for working out how many units and rupees that wasted. It is built for the CoE | DSAI energy project at Thapar Institute and works on phones, tablets and desktop monitors. Occupancy comes from Wi-Fi access-point RSSI. The electricity bill for a hostel is mapped onto the rooms to give units and rupees.

Live site: https://naman-singh-777.github.io/BEOS/

The app is plain HTML, CSS and JavaScript with no build step. The occupancy pipeline from the notebook is ported to JavaScript and runs in your browser, so uploaded files never leave your device.

## What you can do

- **Sign in as Admin, Security Guard or Student.** Each role has its own screens.
- **Admin:** Overview, Wi-Fi, Savings, Alerts and Reports tabs. The Overview lists the 18 hostels and the latest savings result.
- **Savings tab:** upload a hostel's Wi-Fi occupancy file and its electricity bill (daily units, meter readings or monthly bills; Excel or CSV). The report shows the rupees that could have been saved, units wasted, rooms flagged, units per day with the wasted part, a running rupee total, the rooms and floors wasting the most, a room-by-day occupancy map, and whether the bill follows occupancy. A CSV of every room-day can be exported.
- **Wi-Fi tab (hostel rooms, Wi-Fi occupancy):**
  - **Monitor** lists every room as Waste Detected, Under Observation or Clear. Each card shows a waste-odds gauge, device count, signal strength, the share of sightings on the room's access point, the rupees, kg of CO₂ and kWh being lost, and a breakdown of the Wi-Fi indicators behind the call. Mark a room resolved or notify its guard from the card.
  - **Scenarios** replays four situations (class ends with the AC on, class ends with the AC off, AC stuck on, people coming and going) as Wi-Fi polls through the same engine.
  - **Data** takes typed RSSI values or an Excel/CSV upload, shows per-room and per-window results, and sends them to the dashboard. It also holds the model controls.
  - **Live** connects the built-in demo stream, an HTTP endpoint that is polled, or a WebSocket.
- **Guard:** the alert queue with Acknowledge and Resolve (each alert shows the Wi-Fi evidence), plus Inspect Floor, Floor Map, View Routes and Report Issue.
- **Student:** hostel list and the savings figures.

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
python python/train_model.py your_data.xlsx    # writes models/model.json
```

`python/beos_pipeline.py` holds the same preprocessing and features as the JavaScript engine. `tests/compare_engines.py` checks that the two agree.

## Live feed format

HTTP mode polls your URL and adds `?since=<last timestamp>`. WebSocket mode listens for messages. Either can return one object or an array of objects with the same fields as the upload columns:

```json
[
  { "Timestamp": "2026-03-02 09:00:30", "Room": "H-201", "MAC": "aa:bb:cc:00:00:01", "RSSI": -52, "AP": "AP-H-201", "HVAC": 1 }
]
```

The server must allow cross-origin requests (CORS). If the site is served over HTTPS, the endpoint must be HTTPS too.

## How the savings are worked out

1. For each day that is in both files, **units billed ÷ rooms in the hostel** is what one room is assumed to draw that day. The highest of those is the most a room used all day can draw (the baseline).
2. A room with enough data that day (default 6 hours) that was **never occupied and had its AC on** is flagged and charged that day's share. Those are the whole-day wasted units.
3. On days a room was used, the share of its time spent empty with the AC on is charged as idle-hours waste.
4. Units wasted × the price per unit gives the rupees (the default is ₹8.5; it is a setting, and a bill that lists amounts shows its own rate).

Set **Rooms in hostel** to the real room count. On auto it uses only the rooms present in the Wi-Fi file, which makes each room's share too large. The bill is for the whole hostel, so per-room figures are estimates, not meter readings. The Wi-Fi file's HVAC column is used when present; otherwise the AC is assumed to be on.

The bill reader finds the table and its header row in a CSV or Excel file, keeps any text above the table as bill details, and picks the date and units columns. A "from / to" pair is read as a billing period spread evenly over its days, and a meter-reading column is differenced into daily units. The columns and type can be changed on the page.

## Hostel feed relay

`relay/server.js` is a small dependency-free server that receives Wi-Fi rows (`POST /ingest`, header `x-api-key`) and serves them back (`GET /feed?since=`) for the Wi-Fi tab's Live panel. Deploy it anywhere that runs Node, and use HTTPS if the site is served over HTTPS.

## Run locally

```
python3 -m http.server 8000
```

Then open http://localhost:8000. Opening `index.html` directly also works, but the background worker is replaced by the main thread.

## Layout

```
index.html        app shell
manifest.webmanifest, sw.js   install and offline support
css/app.css       styles, light and dark
js/engine.js      pipeline and features
js/model.js       gradient-boosted trees: predict, train, cross-validate
js/worker.js      runs parsing, scoring and training off the main thread
js/live.js        hostel Wi-Fi feeds: demo, HTTP and WebSocket
js/energy.js      Savings tab: bill reader, unit mapping and charts
js/views.js       screens
js/wifi.js        Wi-Fi tab (hostel rooms): monitor and scenarios
js/sim.js         data upload, model controls and live feed panels
relay/            small server that passes hostel Wi-Fi rows to the app
python/           reference pipeline, training and prediction scripts
tests/            synthetic data generator and parity checks
```
