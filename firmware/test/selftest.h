// Runs the real check-in, download, storage and switching code on the board against a small pretend website, also on
// the board, that hangs up mid-download and sends damaged data. Needs no hotspot. It uses its own settings, but saved
// clips may be overwritten; they are fetched again later. Build with: pio run -e selftest
#include <WiFiServer.h>
#include "selftest_clip.h"   // TEST_CLIP, TEST_ID, TEST_CRC: any clip saved by the website

struct Fake { char id[17]; uint32_t size, crc; int kind; };      // kind 0 is the real animation, others are made-up photos
static Fake fakes[12]; static int fakeCount = 0;
static volatile int offered[12], listed[12], offeredCount = 0, playing_ = -1, favorite_ = -1, rev_ = 1;
static volatile uint32_t hangUpAfter = 0, served = 0, firstByte = 0, clipRequests = 0, hangUpIdle = 0;
static volatile bool damage = false, breakOne = false;
static String lastBody;

// A photo of any size: a real frame, then padding that decoders ignore.
static void fakeBytes(const Fake &f, uint32_t off, uint8_t *to, uint32_t n) {
  if (!f.kind) { memcpy(to, TEST_CLIP + off, n); return; }
  uint32_t at = 16 + 48 * 8, len; for (int i = 0; i < f.kind * 4; i++) { memcpy(&len, TEST_CLIP + 16 + i * 8, 4); at += len; }
  memcpy(&len, TEST_CLIP + 16 + f.kind * 4 * 8, 4);
  uint8_t head[24] = {'K', 'C', 'L', '1', 240, 0, 240, 0, 1}; uint32_t body = f.size - 24; uint16_t ms = 1000;
  memcpy(head + 12, &f.size, 4); memcpy(head + 16, &body, 4); memcpy(head + 20, &ms, 2);
  for (uint32_t i = 0; i < n; i++) { uint32_t p = off + i; to[i] = p < 24 ? head[p] : p - 24 < len ? TEST_CLIP[at + p - 24] : (uint8_t)(p * 7 + f.kind); }
}
static int addFake(uint32_t size) {
  Fake &f = fakes[fakeCount]; f.kind = fakeCount; f.size = size; f.crc = 0; snprintf(f.id, sizeof f.id, "%016x", 0xabc0 + fakeCount);
  if (!f.kind) { strcpy(f.id, TEST_ID); f.size = sizeof TEST_CLIP; }
  static uint8_t buf[2048]; for (uint32_t at = 0; at < f.size; at += sizeof buf) { uint32_t n = min<uint32_t>(sizeof buf, f.size - at); fakeBytes(f, at, buf, n); f.crc = crc32_le(f.crc, buf, n); }
  return fakeCount++;
}
static void offer(std::initializer_list<int> list, int play, int fav = -1) {   // in the order the real website uses
  int n = 0; if (play >= 0) offered[n++] = play; if (fav >= 0 && fav != play) offered[n++] = fav;
  for (int i : list) if (i != play && i != fav) offered[n++] = i;
  n = 0; for (int i : list) listed[n++] = i;                                    // and as the page shows them
  offeredCount = n; if (play != playing_) rev_ = rev_ + 1; playing_ = play; favorite_ = fav;
}

static void answer(WiFiClient &c) {
    uint8_t *buf = (uint8_t *)ps_malloc(4096); uint32_t quiet = millis();
    while (c.connected() && !(hangUpIdle && millis() - quiet > hangUpIdle)) {
      String head; uint32_t t = millis();
      if (!c.available()) { delay(1); continue; }
      while (c.connected() && millis() - t < 3000 && !head.endsWith("\r\n\r\n")) { if (c.available()) head += (char)c.read(); else delay(1); }
      if (head.startsWith("POST /api/sync")) {
        int want = head.substring(head.indexOf("Content-Length: ") + 16).toInt(); String b;
        while (c.connected() && (int)b.length() < want && millis() - t < 3000) { if (c.available()) b += (char)c.read(); else delay(1); }
        lastBody = b;
        int p = b.indexOf("\"pick\":\"");                          // like the real one: a switch on the keychain counts until someone chooses here
        if (p > 0 && b.substring(b.indexOf("\"rev\":") + 6).toInt() == rev_) for (int i = 0; i < fakeCount; i++) if (b.substring(p + 8, p + 24) == fakes[i].id) playing_ = i;
        String r = "{\"play\":" + (playing_ < 0 ? String("null") : "\"" + String(fakes[playing_].id) + "\"") + ",\"favorite\":" + (favorite_ < 0 ? String("null") : "\"" + String(fakes[favorite_].id) + "\"") +
                   ",\"rev\":" + rev_ + ",\"poll\":2,\"clips\":[";
        for (int i = 0; i < offeredCount; i++) { Fake &f = fakes[offered[i]]; r += String(i ? "," : "") + "{\"id\":\"" + f.id + "\",\"size\":" + f.size + ",\"crc\":" + f.crc + "}"; }
        r += "],\"order\":["; for (int i = 0; i < offeredCount; i++) r += String(i ? "," : "") + "\"" + fakes[listed[i]].id + "\"";
        r += "]}"; c.printf("HTTP/1.1 200 OK\r\nContent-Length: %u\r\n\r\n%s", r.length(), r.c_str());
      } else if (head.startsWith("GET /shared.js")) c.print("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi");
      else {
        if (hangUpAfter && served >= hangUpAfter) break;               // the hotspot is still gone
        clipRequests = clipRequests + 1;
        int which = -1; for (int i = 0; i < fakeCount; i++) if (head.indexOf(fakes[i].id) > 0) which = i;
        int at = head.indexOf("bytes="), dash = head.indexOf('-', at); if (which < 0 || at < 0) { c.print("HTTP/1.1 404 No\r\nContent-Length: 0\r\n\r\n"); continue; }
        uint32_t from = head.substring(at + 6).toInt(), to = min<uint32_t>(head.substring(dash + 1).toInt(), fakes[which].size - 1), n = to - from + 1, sent = 0; if (from < firstByte) firstByte = from;
        c.printf("HTTP/1.1 206 Partial Content\r\nContent-Length: %u\r\n\r\n", n);
        bool cut = false;
        while (sent < n && c.connected()) {
          if (hangUpAfter && served >= hangUpAfter) { cut = true; break; }
          if (breakOne && sent >= 12288) { breakOne = false; cut = true; break; }
          uint32_t k = min<uint32_t>(4096, n - sent); fakeBytes(fakes[which], from + sent, buf, k);
          if (damage && sent == 0) buf[k / 2] ^= 0x55;
          if (c.write(buf, k) != k) break; sent += k; served = served + k;
        }
        if (cut) { delay(20); break; }
      }
      quiet = millis();
    }
    c.stop(); free(buf);
}
static void fakeSite(void *) {
  WiFiServer server(8080, 8); server.begin(); server.setNoDelay(true);
  static QueueHandle_t callers = xQueueCreate(8, sizeof(WiFiClient *));
  for (int i = 0; i < HELPERS + 2; i++) xTaskCreatePinnedToCore([](void *) { for (;;) { WiFiClient *c; xQueueReceive(callers, &c, portMAX_DELAY); answer(*c); delete c; } }, "answer", 5120, nullptr, 2, nullptr, 0);
  for (;;) { WiFiClient c = server.available(); if (!c) { delay(2); continue; } WiFiClient *p = new WiFiClient(c); xQueueSend(callers, &p, portMAX_DELAY); }
}
static int failures = 0;
static void check(const char *what, bool ok) { Serial.printf("[test] %s  %s\n", ok ? "PASS" : "FAIL", what); if (!ok) failures++; }
static bool onScreen(int f) { return !strcmp(playId, fakes[f].id); }
static void forgetAll() { for (int i = 0; i < MAX_SAVED; i++) forget(i); }
static void reread() {                                              // what a restart does
  for (int i = 0; i < MAX_SAVED; i++) { char k[4]; snprintf(k, sizeof k, "c%d", i); shelf[i] = Saved(); if (prefs.isKey(k)) prefs.getBytes(k, &shelf[i], sizeof(Saved)); }
}

static int visit(const char *path, const char *form, String &out) {
  esp_http_client_config_t c = {}; String url = site + path; c.url = url.c_str(); c.timeout_ms = 5000; c.disable_auto_redirect = true; c.method = form ? HTTP_METHOD_POST : HTTP_METHOD_GET;
  auto h = esp_http_client_init(&c); int n = form ? strlen(form) : 0, code = -1;
  if (form) esp_http_client_set_header(h, "Content-Type", "application/x-www-form-urlencoded");
  if (esp_http_client_open(h, n) == ESP_OK) {
    if (n) esp_http_client_write(h, form, n);
    esp_http_client_fetch_headers(h); out = ""; char b[256]; int r; while ((r = esp_http_client_read(h, b, sizeof b)) > 0) out.concat(b, r);
    code = esp_http_client_get_status_code(h);
  }
  esp_http_client_close(h); esp_http_client_cleanup(h); return code;
}

static void selftest(void *) {
  delay(1500);
  WiFi.mode(WIFI_AP); WiFi.softAP("Keychain-test", apPass.c_str());
  String keepSite = site; site = "http://" + WiFi.softAPIP().toString() + ":8080";
  addFake(0); for (int i = 1; i <= 5; i++) addFake(18000 + i * 9000); for (int i = 6; i <= 9; i++) addFake((i == 6 ? 32 : 31) * 65536 - i); addFake(48 * 65536); addFake(46 * 65536 - 5);   // the tests leave 3 blocks alone, so three of 32 would not fit here
  xTaskCreatePinnedToCore(fakeSite, "site", 8192, nullptr, 2, nullptr, 0); delay(500);
  bool changed; uint32_t t;
  forgetAll(); playId[0] = lastId[0] = 0;

  Serial.println("[test] -- downloading");
  offer({0}, -1); check("nothing chosen yet: nothing happens", syncOnce(changed) && !changed && !playId[0]);
  offer({0}, 0); hangUpAfter = 300000; served = 0;
  check("hotspot drops mid-download: reported as unfinished", !syncOnce(changed) && !changed);
  uint32_t got = shelf[findSaved(TEST_ID)].done; reread(); uint32_t kept = shelf[findSaved(TEST_ID)].done;
  check("  after a flat battery it still has the finished blocks", got && got < 330000 && kept == got / BLOCK * BLOCK);
  served = 0; firstByte = 0xffffffff; check("drops a second time", !syncOnce(changed));
  check("  after resuming, not starting over", firstByte == kept);
  hangUpAfter = 0; firstByte = 0xffffffff; t = millis();
  check("third try finishes and plays", syncOnce(changed) && changed && onScreen(0)); Serial.printf("[test] resumed at %u of %u, %lu ms\n", firstByte, (unsigned)sizeof TEST_CLIP, millis() - t);
  check("checking again changes nothing", syncOnce(changed) && !changed);
  offer({0, 1}, 1); damage = true;
  check("damaged download is refused", !syncOnce(changed) && onScreen(0) && findSaved(fakes[1].id) < 0);
  damage = false; check("  and the next try is clean", syncOnce(changed) && changed && onScreen(1));
  forget(findSaved(TEST_ID)); offer({0, 1}, 0); while (crew.open() < HELPERS - 1) delay(20); breakOne = true;
  check("one connection breaking does not stop the others", syncOnce(changed) && changed && onScreen(0) && !breakOne);
  offer({0, 1}, 1); syncOnce(changed);

  Serial.println("[test] -- one open connection");
  uint32_t open = site_.opened, slow = 0; for (int i = 0; i < 10; i++) { t = millis(); syncOnce(changed); slow = max<uint32_t>(slow, millis() - t); }
  check("ten check-ins share one connection", site_.opened == open); Serial.printf("[test] slowest check-in %u ms\n", slow);
  hangUpIdle = 300; delay(700); check("a connection the website closed is replaced without a failure", syncOnce(changed) && site_.opened == open + 1); hangUpIdle = 0;

  Serial.println("[test] -- the whole library, ahead of time");
  offer({0, 1, 2, 3, 4, 5}, 1, 3); syncOnce(changed); while (fetchAhead()) delay(1);
  bool all = true; for (int i = 0; i <= 5; i++) all &= isHere(fakes[i].id); check("every clip is on the keychain", all);
  uint32_t asks = clipRequests; offer({0, 1, 2, 3, 4, 5}, 4, 3); t = millis();
  check("switching to one needs no download", syncOnce(changed) && changed && onScreen(4) && clipRequests == asks); Serial.printf("[test] switched in %lu ms, check-in included\n", millis() - t);
  check("the website hears what is here", (syncOnce(changed), lastBody.indexOf(fakes[5].id) > 0 && lastBody.indexOf(String("\"playing\":\"") + fakes[4].id) > 0));

  Serial.println("[test] -- with no network at all");
  String real = site; site = "http://" + WiFi.softAPIP().toString() + ":9"; site_.close();
  check("website down: keeps playing", !syncOnce(changed) && onScreen(4));
  t = millis(); swap(); uint32_t took = millis() - t; check("two presses switch to the favorite", onScreen(3)); Serial.printf("[test] switched in %u ms\n", took);
  swap(); check("two more switch back", onScreen(4)); swap();
  site = real; site_.close();
  check("back online: the website hears about it and does not undo it", syncOnce(changed) && !changed && onScreen(3) && playing_ == 3);
  offer({0, 1, 2, 3, 4, 5}, 2, 3); check("a new choice on the website wins", syncOnce(changed) && changed && onScreen(2) && !pick[0]);

  Serial.println("[test] -- previous and next");
  t = millis(); step(1); Serial.printf("[test] next one in %lu ms\n", millis() - t); check("next", onScreen(3)); step(1); step(1); check("and on to the last", onScreen(5));
  step(1); check("after the last comes the first", onScreen(0)); step(-1); check("before the first comes the last", onScreen(5)); step(-3); check("three at once", onScreen(2));
  check("the website hears about it", syncOnce(changed) && !changed && onScreen(2) && playing_ == 2);
  tapped(2, 1); check("one tap on switch 2: next", onScreen(3)); tapped(1, 1); check("one tap on switch 1: previous", onScreen(2));
  tapped(1, 1); tapped(1, 2); check("a double tap on switch 1: the favorite", onScreen(3)); tapped(2, 2); check("a double tap on switch 2: and back", onScreen(1)); tapped(2, 1);
  forget(findSaved(fakes[3].id)); step(1); check("one that has not arrived is left out", onScreen(4)); step(-1); check("  both ways", onScreen(2));

  Serial.println("[test] -- the biggest clips");
  forgetAll(); site_.close();
  offer({0, 10, 11}, 10); t = millis(); check("a 3 MB clip downloads", syncOnce(changed) && onScreen(10)); Serial.printf("[test] in %lu ms\n", millis() - t); delay(300);
  offer({0, 10, 11}, 11); check("another one, while the first plays", syncOnce(changed) && onScreen(11) && isHere(fakes[10].id)); delay(300);
  bool quick = true; for (int i = 0; i < 12; i++) { quick &= jump(fakes[i % 2 ? 11 : 10].id); delay(i < 6 ? 250 : 0); } check("back and forth between them", quick && onScreen(11));
  t = millis(); jump(fakes[10].id); Serial.printf("[test] switched to a 3 MB clip in %lu ms, free psram %u\n", millis() - t, ESP.getFreePsram()); delay(300);

  Serial.println("[test] -- running out of room");
  forgetAll(); site_.close();
  offer({0, 6, 7, 8, 1}, 6, 7); check("a 2 MB clip downloads", syncOnce(changed) && onScreen(6)); t = millis();
  while (fetchAhead()) delay(1); Serial.printf("[test] filled up in %lu ms\n", millis() - t);
  check("the favorite is here", isHere(fakes[7].id)); check("small ones that fit are here too", isHere(fakes[0].id) && isHere(fakes[1].id)); check("the one that does not fit is left out", !isHere(fakes[8].id));
  asks = clipRequests; for (int i = 0; i < 20; i++) fetchAhead(); check("  and it does not keep trying", clipRequests == asks);
  offer({0, 6, 7, 8, 1, 9}, 9, 7); check("a new 2 MB clip still fits, by dropping what matters least", syncOnce(changed) && changed && onScreen(9) && isHere(fakes[7].id));
  t = millis(); swap(); Serial.printf("[test] switched to a 2 MB favorite in %lu ms\n", millis() - t); check("switching to a full-size favorite works", onScreen(7));

  Serial.println("[test] -- adding phones");
  site_.close(); WiFi.mode(WIFI_OFF); delay(200); phoneCount = 0;
  startSetup(); site = "http://" + WiFi.softAPIP().toString();
  xTaskCreatePinnedToCore([](void *) { while (setupMode) { web.handleClient(); delay(2); } vTaskDelete(nullptr); }, "portal", 8192, nullptr, 1, nullptr, 0);
  String page;
  check("phones are sent to the add-a-phone page by themselves", visit("/hotspot-detect.html", nullptr, page) == 200 && page.indexOf("Hotspot password") > 0);
  check("a password that is too short is not saved", visit("/save", "s=Phone&p=short", page) == 303 && phoneCount == 0);
  int code = visit("/save", "s=Sam%E2%80%99s+iPhone&p=first-password", page); for (int i = 0; i < 200 && !phoneAdded; i++) delay(10);
  check("adding a phone works", code == 200 && phoneAdded && phoneCount == 1 && !strcmp(phones[0].name, "Sam\u2019s iPhone"));
  check("the same phone typed with a plain ' and new password replaces it", visit("/save", "s=sam%27s+iphone&p=second-password", page) == 200 && phoneCount == 1 && !strcmp(phones[0].pass, "second-password"));
  delay(700); endSetup(); delay(50);
  for (int i = 1; i <= 7; i++) addPhone("Other " + String(i), "password" + String(i));
  check("keeps the 6 newest phones", phoneCount == MAX_PHONES && !strcmp(phones[0].name, "Other 7") && !strcmp(phones[5].name, "Other 2"));
  t = millis(); Join j = joinPhone(); check("no saved phone nearby: says so and does not hang", j == NONE_NEAR && millis() - t < 6000);

  prefs.clear(); WiFi.mode(WIFI_OFF);
  Serial.printf("[test] DONE %d failures, free ram %u, lowest %u, free psram %u\n", failures, ESP.getFreeHeap(), ESP.getMinFreeHeap(), ESP.getFreePsram());
  vTaskDelete(nullptr);
}
