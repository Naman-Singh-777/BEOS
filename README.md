# Twinergy

A mobile web app for spotting empty rooms that still have the air conditioning running. It is built for the CoE | DSAI energy project at Thapar Institute. Wi-Fi RSSI readings go in, and the app says which rooms are occupied, which are empty, and where HVAC is running for nobody.

Live site: https://naman-singh-777.github.io/BEOS/

The app is plain HTML, CSS and JavaScript with no build step. The occupancy pipeline from the notebook is ported to JavaScript and runs in your browser, so uploaded files never leave your device.

## What you can do

- **Sign in as Admin, Security Guard or Student.** Each role has its own screens.
- **Admin:** Overview, Wi-Fi, Academic, Alerts and Reports tabs. The Overview carries a live Wi-Fi occupancy card.
- **Wi-Fi tab (the core of the app):**
  - **Monitor** lists every room as Waste Detected, Under Observation or Clear. Each card shows a waste-odds gauge, device count, signal strength, the share of sightings on the room's access point, the rupees, kg of CO₂ and kWh being lost, and a breakdown of the Wi-Fi indicators behind the call. Mark a room resolved or notify its guard from the card.
  - **Scenarios** replays four classroom situations (class ends with the AC on, class ends with the AC off, AC stuck on, people coming and going) as Wi-Fi polls through the same engine.
  - **Data** takes typed RSSI values or an Excel/CSV upload, shows per-room and per-window results, and sends them to the dashboard. It also holds the model controls.
  - **Live** connects the built-in demo stream, an HTTP endpoint that is polled, or a WebSocket.
- **Guard:** the alert queue with Acknowledge and Resolve (each alert shows the Wi-Fi evidence), plus Inspect Floor, Floor Map, View Routes and Report Issue.
- **Student:** building and room overview.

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
  { "Timestamp": "2026-03-02 09:00:30", "Room": "E-201", "MAC": "aa:bb:cc:00:00:01", "RSSI": -52, "AP": "AP-E-201", "HVAC": 1 }
]
```

The server must allow cross-origin requests (CORS). If the site is served over HTTPS, the endpoint must be HTTPS too.

## Live sensors (ESP32 over Wi-Fi)

```
ESP32 in each room --POST every 30 s--> relay (relay/server.js, HTTPS) <--poll every 2-10 s-- the web app (Wi-Fi > Live > HTTP)
```

1. **Relay.** Deploy `relay/` anywhere that runs Node (Render web service: root directory `relay`, start command `node server.js`). Set `INGEST_KEY` (and optionally `READ_KEY`). Check `https://<relay>/nodes` to see which rooms are reporting.
2. **Node.** Open `esp32/twinergy_node/twinergy_node.ino`, set the Wi-Fi name and password, `ROOM`, `RELAY_URL`, `API_KEY` and `SALT`, and flash one board per room. When it gets power it joins the Wi-Fi, counts the devices on that access point and posts the result. MACs are hashed on the chip.
3. **App.** Wi-Fi tab, Live, choose HTTP, enter `https://<relay>/feed` (add `?key=<READ_KEY>` if you set one), start.

A node sends one blank row when it hears nobody. That is how the model learns a room is empty, so do not drop it. Set `HVAC_PIN` to read a real AC signal, otherwise the node reports the AC as on. The ESP32 only hears 2.4 GHz devices on its access point's channel.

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
js/live.js        demo, HTTP and WebSocket feeds
js/views.js       screens
js/wifi.js        Wi-Fi tab: monitor and scenarios
js/sim.js         data upload, model controls and live feed panels
python/           reference pipeline, training and prediction scripts
tests/            synthetic data generator and parity checks
```
