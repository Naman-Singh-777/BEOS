/*
 * Twinergy classroom CO2 node (ESP32, Arduino core 3.x)
 *
 * Reads a Sensirion SCD40/SCD41 over I2C, averages the readings for POST_S seconds and posts them to the relay.
 * Use ONE of these per classroom that gets a CO2 sensor (other classrooms get the ToF door counter instead).
 *
 * Wiring (default ESP32 DevKit):  SCD4x VDD -> 3V3, GND -> GND, SDA -> GPIO21, SCL -> GPIO22
 * Libraries (Library Manager):    "Sensirion I2C SCD4x"  (installs "Sensirion Core" too)
 *
 * Note: the SCD4x self-calibrates by assuming the room reaches fresh air (about 400 ppm) at least once a week.
 * Classrooms that are empty overnight or at weekends are fine. If a room is never empty, turn it off with
 * scd.setAutomaticSelfCalibrationEnabled(0) and calibrate by hand.
 */
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <Wire.h>
#include <SensirionI2cScd4x.h>

// ---------- edit these ----------
const char* WIFI_SSID = "YOUR_WIFI";
const char* WIFI_PASS = "YOUR_PASSWORD";
const char* ROOM      = "E-201";                                   // the classroom this node sits in
const char* RELAY_URL = "https://your-relay.onrender.com/ingest";  // http:// also works for a relay on your LAN
const char* API_KEY   = "same-as-INGEST_KEY";
const int   POST_S    = 30;                                        // one post per 30 s
const int   ALTITUDE_M = 250;                                      // metres above sea level (Patiala is about 250), improves accuracy
const int   HVAC_PIN  = -1;                                        // optional input, HIGH = AC running. -1 = report HVAC as on
const int   I2C_SDA = 21, I2C_SCL = 22;
// --------------------------------

SensirionI2cScd4x scd;
double sumCo2 = 0, sumT = 0, sumRh = 0; int n = 0;
uint32_t lastPost = 0;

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
  Wire.begin(I2C_SDA, I2C_SCL);
  scd.begin(Wire, SCD41_I2C_ADDR_62);                // same address for SCD40
  scd.stopPeriodicMeasurement();                     // in case it was running before a reset
  scd.setSensorAltitude(ALTITUDE_M);
  int16_t err = scd.startPeriodicMeasurement();      // a new reading every 5 s
  if (err) Serial.printf("SCD4x start failed (%d): check wiring\n", err);
  connectWifi();
  lastPost = millis();
}

void loop() {
  bool ready = false;
  if (scd.getDataReadyStatus(ready) == 0 && ready) {
    uint16_t co2 = 0; float t = 0, rh = 0;
    if (scd.readMeasurement(co2, t, rh) == 0 && co2 > 0) { sumCo2 += co2; sumT += t; sumRh += rh; n++; }
  }
  if (millis() - lastPost >= (uint32_t)POST_S * 1000) {
    lastPost = millis();
    if (WiFi.status() != WL_CONNECTED) { connectWifi(); return; }
    if (n == 0) { Serial.println("no CO2 reading yet"); return; }
    int hvac = HVAC_PIN >= 0 ? digitalRead(HVAC_PIN) : 1;
    char body[200];
    snprintf(body, sizeof body, "{\"rows\":[{\"Room\":\"%s\",\"Sensor\":\"co2\",\"CO2_ppm\":%d,\"Temp_C\":%.1f,\"RH\":%d,\"HVAC\":%d}]}",
             ROOM, (int)(sumCo2 / n + 0.5), sumT / n, (int)(sumRh / n + 0.5), hvac);
    HTTPClient http; WiFiClientSecure tls;
    if (String(RELAY_URL).startsWith("https")) { tls.setInsecure(); http.begin(tls, RELAY_URL); }   // setInsecure: encrypted, certificate not checked
    else http.begin(RELAY_URL);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("x-api-key", API_KEY);
    int code = http.POST(body);
    Serial.printf("%s -> HTTP %d\n", body, code);
    http.end();
    sumCo2 = sumT = sumRh = 0; n = 0;
  }
  delay(200);
}
