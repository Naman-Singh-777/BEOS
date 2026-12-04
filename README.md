# Twinergy

A web app for spotting hostel rooms that are empty while the air conditioning is still running, and for working out how many units and rupees that wasted. It is built for the CoE | DSAI energy project at Thapar Institute and works on phones, tablets and desktop monitors. Occupancy comes from Wi-Fi access-point RSSI. The electricity bill for a hostel is mapped onto the rooms to give units and rupees.

Live site: https://naman-singh-777.github.io/BEOS/

The app is plain HTML, CSS and JavaScript with no build step. The occupancy pipeline from the notebook is ported to JavaScript and runs in your browser, so uploaded files never leave your device.

## What you can do

- **Sign in as Admin, Security Guard or Student.** Each role has its own screens.
- **Admin:** Overview, Wi-Fi, Savings, Alerts and Reports tabs. The Overview lists the hostels (only Hostel A, Agira Hall, has data; tapping it opens Savings). Overview, Wi-Fi, Alerts and Reports all read the latest Savings result.
- **Savings tab (Hostel A only):** opens with sample results made from the synthetic Hostel A files. Upload the Wi-Fi occupancy file and the hostel's electricity bill (CSV, Excel or PDF, or type the units in; daily or monthly) to replace them. The report gives units used and wasted per day (or per month), rupees that could be saved, the baseline per room, waste by floor and by group of wired rooms, a closer look at one day, floor-by-floor occupancy maps, and a plain-language check that the bill follows occupancy.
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
python python/train_model.py your_data.xlsx    # writes models/model.json (run once, offline)
python tools/make_hostel_data.py Combined.xlsx out/   # synthetic Hostel A bill + Wi-Fi window features for all 464 rooms (May)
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

Hostel A has 8 floors of 58 rooms. Rooms are wired in groups of 8, so electricity can only be read for a whole group (7 groups of 8 and one of 2 per floor). The sample file covers every room, one row per room per 5-minute window (the 13 features the notebook builds, written by `tools/make_hostel_data.py`; raw polls for 464 rooms would be about 3.4 million rows). If an uploaded file covers only some rooms, a group is judged from its own sampled rooms when it has any, otherwise from the sampled rooms on its floor.

1. The saved model (`models/model.json`, never retrained in the browser) scores each room's Wi-Fi windows as occupied or empty.
2. Each room-day becomes the fraction of the day it was occupied, averaged over four parts of the day (morning, afternoon, evening, night).
3. The bill is for the whole hostel: units billed ÷ 464 rooms is one room's share that day.
4. The baseline is the highest share over the bill's days (per month for a monthly bill), capped at the rated maximum of a fully loaded room (2-ton AC, 20 L geyser, fan, exhaust fan, lights, chargers, 24 h). It is the most a room occupied all day can use.
5. People present for a fraction of the day explain about baseline × that fraction. The share above it, times the rooms in the group, is the estimated waste. The AC state is not assumed; the estimate says only that the bill was higher than occupancy explains.
6. A group is flagged when on at least 1 day in 4 the bill stayed 5% of the baseline above what occupancy explains. Flagged groups raise the Alerts.
7. Waste × price per unit gives the rupees. The price comes from the bill's amount column when it has one (else ₹8.1) and can be overridden.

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
js/energy.js      Savings tab: bill reader (CSV, Excel, PDF, typed), unit mapping and charts
sample-data/      sample bill and the precomputed sample results shown before an upload (the 24 MB sample Wi-Fi file is generated with tools/)
vendor/pdfjs/     PDF reader, loaded only when a PDF bill is chosen
js/views.js       screens
js/wifi.js        Wi-Fi tab (hostel rooms): monitor and scenarios
js/sim.js         data upload, model controls and live feed panels
relay/            small server that passes hostel Wi-Fi rows to the app
python/           reference pipeline, training and prediction scripts
tests/            synthetic data generator and parity checks
```
