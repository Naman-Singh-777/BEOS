/*
 * Twinergy room node (ESP32, Arduino core 3.x)
 *
 * Joins the Wi-Fi, listens to the data frames of the access point it is joined to, and every POLL_S seconds
 * sends the phones/laptops it heard (hashed MAC + mean RSSI) to the relay. If nobody was heard it still sends
 * one blank row, because "silence" is what the occupancy model needs to see to call a room empty.
 *
 * Needs: Board "ESP32 Dev Module" (or your board), no extra libraries.
 * Limits: ESP32 is 2.4 GHz only, so devices on 5 GHz are invisible; it hears only the AP's channel.
 */
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include "esp_wifi.h"
#include "mbedtls/sha256.h"

// ---------- edit these ----------
const char* WIFI_SSID  = "YOUR_WIFI";
const char* WIFI_PASS  = "YOUR_PASSWORD";
const char* ROOM       = "E-201";                                   // one node per room
const char* RELAY_URL  = "https://your-relay.onrender.com/ingest";  // http:// also works for a LAN relay
const char* API_KEY    = "same-as-INGEST_KEY";
const char* SALT       = "pick-any-long-random-text";               // MACs are hashed with this before leaving the chip
const int   POLL_S     = 30;                                        // one poll every 30 s, same as the app's demo
const int   MIN_RSSI   = -85;                                       // ignore frames weaker than this (other rooms)
const int   HVAC_PIN   = -1;                                        // optional input: HIGH = AC running. -1 = send HVAC=1
// --------------------------------

struct Dev { uint8_t mac[6]; int32_t sum; uint16_t n; };
static Dev devs[48];
static int nDev = 0;
static uint8_t apBssid[6];
static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;

// Called by the Wi-Fi driver for every frame. Keeps only client<->our-AP data frames.
void onFrame(void* buf, wifi_promiscuous_pkt_type_t type) {
  if (type != WIFI_PKT_DATA) return;
  auto* p = (wifi_promiscuous_pkt_t*)buf;
  int rssi = p->rx_ctrl.rssi;
  if (rssi < MIN_RSSI) return;
  const uint8_t* h = p->payload;
  bool toDS = h[1] & 0x01, fromDS = h[1] & 0x02;
  const uint8_t* client = nullptr;
  if (toDS && !fromDS && !memcmp(h + 4, apBssid, 6))       client = h + 10;  // client -> AP: addr2 is the client
  else if (!toDS && fromDS && !memcmp(h + 10, apBssid, 6)) client = h + 4;   // AP -> client: addr1 is the client
  else return;
  if (client[0] & 0x01) return;                                              // broadcast / multicast
  portENTER_CRITICAL(&mux);
  int i = 0;
  for (; i < nDev; i++) if (!memcmp(devs[i].mac, client, 6)) break;
  if (i == nDev && nDev < 48) { memcpy(devs[nDev].mac, client, 6); devs[nDev].sum = 0; devs[nDev].n = 0; nDev++; }
  if (i < nDev) { devs[i].sum += rssi; devs[i].n++; }
  portEXIT_CRITICAL(&mux);
}

String hashMac(const uint8_t* mac) {                       // salted SHA-256, first 6 bytes: stable id, not the real MAC
  uint8_t out[32];
  mbedtls_sha256_context c; mbedtls_sha256_init(&c); mbedtls_sha256_starts(&c, 0);
  mbedtls_sha256_update(&c, (const uint8_t*)SALT, strlen(SALT));
  mbedtls_sha256_update(&c, mac, 6);
  mbedtls_sha256_finish(&c, out); mbedtls_sha256_free(&c);
  char s[13]; for (int i = 0; i < 6; i++) sprintf(s + i * 2, "%02x", out[i]);
  return String(s);
}

void connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) { delay(500); Serial.print('.'); }
  memcpy(apBssid, WiFi.BSSID(), 6);
  Serial.printf("\nconnected, AP %s ch %d\n", WiFi.BSSIDstr().c_str(), WiFi.channel());
}

void setup() {
  Serial.begin(115200);
  if (HVAC_PIN >= 0) pinMode(HVAC_PIN, INPUT_PULLDOWN);
  connectWifi();
  wifi_promiscuous_filter_t f = { .filter_mask = WIFI_PROMIS_FILTER_MASK_DATA };
  esp_wifi_set_promiscuous_filter(&f);
  esp_wifi_set_promiscuous_rx_cb(&onFrame);
  esp_wifi_set_promiscuous(true);
}

void loop() {
  delay(POLL_S * 1000);
  if (WiFi.status() != WL_CONNECTED) { connectWifi(); return; }
  memcpy(apBssid, WiFi.BSSID(), 6);                                          // follow the AP if we roamed

  Dev snap[48]; int n;
  portENTER_CRITICAL(&mux); n = nDev; memcpy(snap, devs, sizeof(Dev) * n); nDev = 0; portEXIT_CRITICAL(&mux);

  int hvac = HVAC_PIN >= 0 ? digitalRead(HVAC_PIN) : 1;
  String ap = WiFi.BSSIDstr();
  String body = "{\"rows\":[";
  if (n == 0) {
    body += "{\"Room\":\"" + String(ROOM) + "\",\"RSSI\":null,\"AP\":\"" + ap + "\",\"HVAC\":" + hvac + "}";
  } else {
    for (int i = 0; i < n; i++) {
      if (i) body += ",";
      body += "{\"Room\":\"" + String(ROOM) + "\",\"MAC\":\"" + hashMac(snap[i].mac) + "\",\"RSSI\":" +
              String((int)(snap[i].sum / snap[i].n)) + ",\"AP\":\"" + ap + "\",\"HVAC\":" + hvac + "}";
    }
  }
  body += "]}";

  HTTPClient http;
  WiFiClientSecure tls;
  if (String(RELAY_URL).startsWith("https")) { tls.setInsecure(); http.begin(tls, RELAY_URL); }  // setInsecure: encrypts, skips cert check
  else http.begin(RELAY_URL);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-api-key", API_KEY);
  int code = http.POST(body);
  Serial.printf("sent %d device(s) -> HTTP %d\n", n, code);
  http.end();
}
