// Runs the real check-in and download code on the board against a small pretend website, also on the board, that
// hangs up mid-download and sends damaged data. Needs no hotspot. Build with: pio run -e selftest
#include <WiFiServer.h>
#include "selftest_clip.h"   // TEST_CLIP, TEST_ID, TEST_CRC: any clip saved by the website

static volatile uint32_t hangUpAfter = 0, firstByte = 0, served = 0;
static volatile bool damage = false, offerClip = true;

static void fakeSite(void *) {
  WiFiServer server(8080); server.begin();
  for (;;) {
    WiFiClient c = server.available(); if (!c) { delay(2); continue; }
    String head; uint32_t t = millis();
    while (c.connected() && millis() - t < 3000 && !head.endsWith("\r\n\r\n")) { if (c.available()) head += (char)c.read(); else delay(1); }   // let the client run
    if (head.startsWith("POST /api/sync")) {
      char b[160]; int n = offerClip ? snprintf(b, sizeof b, "{\"clip\":{\"id\":\"%s\",\"size\":%u,\"crc\":%u}}", TEST_ID, (unsigned)sizeof TEST_CLIP, TEST_CRC) : snprintf(b, sizeof b, "{\"clip\":null}");
      c.printf("HTTP/1.1 200 OK\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", n, b);
    } else {
      int r = head.indexOf("bytes="); uint32_t from = r < 0 ? 0 : head.substring(r + 6).toInt(), sent = 0; firstByte = from;
      c.printf("HTTP/1.1 206 Partial Content\r\nContent-Length: %u\r\nConnection: close\r\n\r\n", (unsigned)(sizeof TEST_CLIP - from));
      uint8_t buf[1024];
      while (from + sent < sizeof TEST_CLIP && c.connected() && !(hangUpAfter && sent >= hangUpAfter)) {
        uint32_t n = min<uint32_t>(sizeof buf, sizeof TEST_CLIP - from - sent); memcpy(buf, TEST_CLIP + from + sent, n);
        if (damage && sent == 0) buf[n / 2] ^= 0x55;
        if (c.write(buf, n) != n) break; sent += n;
      }
      served = sent;
    }
    delay(20); c.stop();
  }
}
static int failures = 0;
static void check(const char *what, bool ok) { Serial.printf("[test] %s  %s\n", ok ? "PASS" : "FAIL", what); if (!ok) failures++; }

static int fetch(const char *path, const char *form, String &out) {
  Http c(path, form ? HTTP_METHOD_POST : HTTP_METHOD_GET); int n = form ? strlen(form) : 0;
  if (form) esp_http_client_set_header(c.h, "Content-Type", "application/x-www-form-urlencoded");
  if (esp_http_client_open(c.h, n) != ESP_OK) return -1;
  if (n) esp_http_client_write(c.h, form, n);
  esp_http_client_fetch_headers(c.h);
  out = ""; char b[256]; int r; while ((r = esp_http_client_read(c.h, b, sizeof b)) > 0) out.concat(b, r);
  return esp_http_client_get_status_code(c.h);
}

static void selftest(void *) {
  delay(1500);
  WiFi.mode(WIFI_AP); WiFi.softAP("Keychain-test", apPass.c_str());
  String keepSite = site; site = "http://" + WiFi.softAPIP().toString() + ":8080";
  xTaskCreatePinnedToCore(fakeSite, "site", 8192, nullptr, 2, nullptr, 0); delay(500);
  bool changed; int before = playSlot; String was = before >= 0 ? slotClip[before].id : "";
  check("starts with a saved clip playing", before >= 0 && was != TEST_ID);

  offerClip = false;
  check("website with no clip chosen leaves the old one playing", syncOnce(changed) && !changed && playSlot == before);
  offerClip = true; hangUpAfter = 200000;
  check("hotspot drops mid-download: reported as unfinished", !syncOnce(changed));
  check("  and the old clip is still playing", playSlot == before && clipOk(before));
  uint32_t saved = prefs.getUInt("dlOff", 0);
  check("  and its progress is saved", saved >= 131072 && saved <= 200000);
  check("drops a second time", !syncOnce(changed));
  check("  after resuming, not starting over", firstByte == saved);
  hangUpAfter = 0; uint32_t t = millis();
  check("third try finishes", syncOnce(changed) && changed);
  Serial.printf("[test] resumed at %u of %u, took %u ms\n", firstByte, (unsigned)sizeof TEST_CLIP, millis() - t);
  check("  new clip is playing and intact", playSlot == 1 - before && !strcmp(slotClip[playSlot].id, TEST_ID) && !memcmp(slotMem[playSlot], TEST_CLIP, sizeof TEST_CLIP));
  check("  old clip is kept as a spare", clipOk(before));
  check("checking again downloads nothing", syncOnce(changed) && !changed);

  // Same again with damaged data, after making the board forget this clip.
  wantSlot = before; while (playSlot != before) delay(10);
  char k[8]; snprintf(k, sizeof k, "slot%d", 1 - before); prefs.remove(k); slotClip[1 - before] = Clip();
  damage = true;
  check("damaged download is refused", !syncOnce(changed) && playSlot == before && !slotClip[1 - before].id[0]);
  damage = false;
  check("  and the next try is clean", syncOnce(changed) && changed && !strcmp(slotClip[playSlot].id, TEST_ID));
  site = "http://" + WiFi.softAPIP().toString() + ":9";
  check("website down: keeps playing", !syncOnce(changed) && playSlot >= 0);

  // Adding phones through the real setup page.
  WiFi.mode(WIFI_OFF); delay(200); phoneCount = 0; prefs.remove("phones");
  startSetup(); site = "http://" + WiFi.softAPIP().toString();
  xTaskCreatePinnedToCore([](void *) { while (setupMode) { web.handleClient(); delay(2); } vTaskDelete(nullptr); }, "portal", 8192, nullptr, 1, nullptr, 0);
  String page;
  check("phones are sent to the add-a-phone page by themselves", fetch("/hotspot-detect.html", nullptr, page) == 200 && page.indexOf("Hotspot password") > 0);
  check("a password that is too short is not saved", fetch("/save", "s=Phone&p=short", page) == 303 && phoneCount == 0);
  int code = fetch("/save", "s=Sam%E2%80%99s+iPhone&p=first-password", page);
  for (int i = 0; i < 200 && !phoneAdded; i++) delay(10);   // it replies first, then closes the page
  check("adding a phone works", code == 200 && phoneAdded && phoneCount == 1 && !strcmp(phones[0].name, "Sam\u2019s iPhone"));
  check("the same phone typed with a plain ' and new password replaces it", fetch("/save", "s=sam%27s+iphone&p=second-password", page) == 200 && phoneCount == 1 && !strcmp(phones[0].pass, "second-password"));
  endSetup(); delay(50);
  for (int i = 1; i <= 7; i++) addPhone("Other " + String(i), "password" + String(i));
  check("keeps the 6 newest phones", phoneCount == MAX_PHONES && !strcmp(phones[0].name, "Other 7") && !strcmp(phones[5].name, "Other 2"));
  Phone was6[MAX_PHONES]; memcpy(was6, phones, sizeof phones); memset(phones, 0, sizeof phones); phoneCount = 0; loadPhones();
  check("  and still has them after a restart", phoneCount == MAX_PHONES && !memcmp(was6, phones, sizeof phones));
  uint32_t look = millis(); Join j = joinPhone(); look = millis() - look;
  check("no saved phone nearby: says so and does not hang", j == NONE_NEAR && look < 6000);
  Serial.printf("[test] one look around takes %u ms\n", look);
  for (int i = 0; i < 3; i++) {
    uint32_t a = millis(); WiFi.mode(WIFI_OFF); uint32_t b = millis(); WiFi.mode(WIFI_STA); uint32_t c = millis();
    int n = WiFi.scanNetworks(false, false, false, 120); uint32_t d = millis(); WiFi.scanDelete();
    int m = WiFi.scanNetworks(false, false, false, 120, 6); uint32_t e = millis(); WiFi.scanDelete();
    Serial.printf("[test] radio off %u, on %u, all channels %u (%d found), one channel %u (%d found)\n", b - a, c - b, d - c, n, e - d, m);
  }
  phoneCount = 0; prefs.remove("phones");
  site = keepSite; WiFi.mode(WIFI_OFF);
  Serial.printf("[test] DONE %d failures, free ram %u, lowest %u\n", failures, ESP.getFreeHeap(), ESP.getMinFreeHeap());
  vTaskDelete(nullptr);
}
