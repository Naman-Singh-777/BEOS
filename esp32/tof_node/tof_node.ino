/*
 * Twinergy classroom door counter (ESP32, Arduino core 3.x, VL53L1X time-of-flight sensor)
 *
 * Mount the VL53L1X above the doorway pointing straight down. It looks at two zones, A on the outside half and
 * B on the inside half. A person walking in covers A then B, walking out covers B then A. The node keeps running
 * totals IN and OUT since it booted and posts them; the app works out people inside = IN - OUT.
 * Use ONE of these per classroom that gets a door counter (other classrooms get the CO2 node instead).
 *
 * Wiring (default ESP32 DevKit):  VL53L1X VIN -> 3V3, GND -> GND, SDA -> GPIO21, SCL -> GPIO22
 * Libraries (Library Manager):    "VL53L1X" by Pololu
 *
 * At boot the doorway must be CLEAR: the node measures the floor distance in each zone and treats anything
 * DETECT_DEPTH_MM closer than that as a person. If entries show up as exits, set SWAP_ZONES to true.
 */
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <Wire.h>
#include <VL53L1X.h>

// ---------- edit these ----------
const char* WIFI_SSID = "YOUR_WIFI";
const char* WIFI_PASS = "YOUR_PASSWORD";
const char* ROOM      = "E-202";
const char* RELAY_URL = "https://your-relay.onrender.com/ingest";
const char* API_KEY   = "same-as-INGEST_KEY";
const int   POST_S    = 10;                 // totals are tiny, so post often: crossings show up in the app within seconds
const int   HVAC_PIN  = -1;                 // optional input, HIGH = AC running. -1 = report HVAC as on
const int   I2C_SDA = 21, I2C_SCL = 22;
const bool  SWAP_ZONES = false;             // true if the sensor is mounted the other way round
const int   DETECT_DEPTH_MM = 500;          // a zone counts as "occupied" when something is this much closer than the floor
const int   ZONE_CENTER[2] = { 167, 231 };  // SPAD centres of the two 8x16 zones (left and right half of the view)
// --------------------------------

VL53L1X tof;
uint16_t thr[2];
volatile uint32_t inTotal = 0, outTotal = 0;
uint8_t first = 0, lastSingle = 0; bool both = false;
uint32_t lastPost = 0;

uint16_t readZone(int z) {
  tof.setROICenter(ZONE_CENTER[z]);
  uint16_t mm = tof.readSingle();
  return tof.timeoutOccurred() ? 0 : mm;     // 0 = no valid reading
}
uint16_t medianFloor(int z) {
  uint16_t v[25]; int k = 0;
  for (int i = 0; i < 25; i++) { uint16_t m = readZone(z); if (m) v[k++] = m; }
  for (int i = 1; i < k; i++) for (int j = i; j > 0 && v[j] < v[j - 1]; j--) { uint16_t t = v[j]; v[j] = v[j - 1]; v[j - 1] = t; }
  return k ? v[k / 2] : 0;
}

/* s: bit0 = zone A covered, bit1 = zone B covered. A sequence starts when anything is covered and ends when both are clear. */
void step(uint8_t s) {
  if (s) {
    if (!first) first = s;
    if (s == 3) both = true; else lastSingle = s;
  } else if (first) {
    if (both && first != 3 && lastSingle && first != lastSingle) {            // went from one side to the other
      bool aThenB = (first == 1);
      if (aThenB != SWAP_ZONES) inTotal++; else outTotal++;
      Serial.printf("%s  in=%lu out=%lu\n", (aThenB != SWAP_ZONES) ? "ENTER" : "EXIT ", (unsigned long)inTotal, (unsigned long)outTotal);
    }
    first = lastSingle = 0; both = false;
  }
}

void connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("wifi");
  while (WiFi.status() != WL_CONNECTED) { delay(500); Serial.print('.'); }
  Serial.printf("\nconnected, ip %s\n", WiFi.localIP().toString().c_str());
}

void setup() {
  Serial.begin(115200);
  if (HVAC_PIN >= 0) pinMode(HVAC_PIN, INPUT_PULLDOWN);
  Wire.begin(I2C_SDA, I2C_SCL); Wire.setClock(400000);
  tof.setTimeout(200);
  if (!tof.init()) { Serial.println("VL53L1X not found: check wiring"); while (true) delay(1000); }
  tof.setDistanceMode(VL53L1X::Short);                 // short mode is the most reliable under indoor light
  tof.setMeasurementTimingBudget(20000);               // 20 ms per reading
  tof.setROISize(8, 16);
  for (int z = 0; z < 2; z++) {                        // set the size first: sizes above 10 reset the centre
    uint16_t f = medianFloor(z);
    thr[z] = f > DETECT_DEPTH_MM ? f - DETECT_DEPTH_MM : 0;
    Serial.printf("zone %c: floor %u mm, trigger below %u mm\n", 'A' + z, f, thr[z]);
  }
  connectWifi();
  lastPost = millis();
}

void loop() {
  uint8_t s = 0;
  for (int z = 0; z < 2; z++) { uint16_t mm = readZone(z); if (mm && thr[z] && mm < thr[z]) s |= (1 << z); }
  step(s);

  if (millis() - lastPost >= (uint32_t)POST_S * 1000) {
    lastPost = millis();
    if (WiFi.status() != WL_CONNECTED) { connectWifi(); return; }
    int hvac = HVAC_PIN >= 0 ? digitalRead(HVAC_PIN) : 1;
    char body[160];
    snprintf(body, sizeof body, "{\"rows\":[{\"Room\":\"%s\",\"Sensor\":\"tof\",\"In\":%lu,\"Out\":%lu,\"HVAC\":%d}]}", ROOM, (unsigned long)inTotal, (unsigned long)outTotal, hvac);
    HTTPClient http; WiFiClientSecure tls;
    if (String(RELAY_URL).startsWith("https")) { tls.setInsecure(); http.begin(tls, RELAY_URL); }
    else http.begin(RELAY_URL);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("x-api-key", API_KEY);
    int code = http.POST(body);
    Serial.printf("%s -> HTTP %d\n", body, code);
    http.end();
  }
}
