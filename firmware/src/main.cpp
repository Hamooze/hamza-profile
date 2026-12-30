// Keychain screen for the XIAO ESP32-S3.
// Core 1 plays the saved clip from flash forever and needs no network. Core 0 looks for the hotspot now and then,
// asks the website what should be playing, and downloads it into the slot that is not on screen.
#include <Arduino.h>
#include <DNSServer.h>
#include <JPEGDEC.h>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>
#include <cJSON.h>
#include <esp_http_client.h>
#include <esp_partition.h>
#include <rom/crc.h>
#include "screen.h"

// From ESP-IDF. Declared here because an Arduino header with the same file name hides the real one.
extern "C" esp_err_t esp_crt_bundle_attach(void *conf);

static const int BUTTON = 0;                          // the BOOT button on the XIAO
static const uint32_t LINGER = 120000;                // stay online this long after a button press or a new clip
static const uint32_t POLL = 10000;                   // while online
static const uint32_t IDLE = 5 * 60000;               // between quick checks otherwise
static const uint32_t SAVE_EVERY = 65536;             // how often a download notes how far it got
static const uint32_t SETUP_CODE = 60000;             // the add-a-phone code gives way to the clip after this
static const uint32_t HUNT_BUTTON = 20000;            // how long to look for a saved phone after a button press
static const uint32_t HUNT_ADDED = 180000;            // and after adding one: time to go and switch its hotspot on
static const int MAX_PHONES = 6;
static const uint32_t SETUP_LIMIT = 10 * 60000;       // the setup Wi-Fi turns itself off after this, to save the battery

struct Clip { char id[17] = ""; uint32_t size = 0, crc = 0; };
struct Phone { char name[33]; char pass[65]; };

static Preferences prefs;
static Screen lcd;
static ScreenConfig sc;
static bool lcdOk = false;
static JPEGDEC jpeg;
static const esp_partition_t *slotPart[2];
static const uint8_t *slotMem[2];
static Clip slotClip[2];
static volatile int playSlot = -1, wantSlot = -1;     // wantSlot is set by the network side, playSlot by the player
static volatile bool syncNow = true, setupMode = false, showCode = false;
static volatile bool wantSetup = false, phoneAdded = false, closeSetup = false;
static volatile uint32_t codeUntil = 0, noteUntil = 0;   // 0 = off
static volatile bool asked = false;                   // a person is waiting, so tell them if something fails
static const char *volatile noteA = "", *volatile noteB = "";
static volatile int noteSeq = 0;
static Phone phones[MAX_PHONES];
static volatile int phoneCount = 0;
static String site, deviceId, deviceKey, apName, apPass;

static void startTimer(volatile uint32_t &t, uint32_t ms) { t = (millis() + ms) | 1; }
static bool running(volatile uint32_t &t) {           // switches itself off, so it stays right after weeks of running
  if (t && (int32_t)(t - millis()) <= 0) t = 0;
  return t;
}

// ---------------------------------------------------------------- the phones it knows

static void savePhones() { prefs.putBytes("phones", phones, sizeof(Phone) * phoneCount); }
static void loadPhones() {
  size_t n = prefs.getBytesLength("phones");
  if (n && n % sizeof(Phone) == 0 && n <= sizeof phones) { prefs.getBytes("phones", phones, n); phoneCount = n / sizeof(Phone); }
}
// iPhone names have a curly apostrophe that people type as a straight one, so names are compared loosely.
static String loose(String s) { s.replace("\u2019", "'"); s.replace("\u2018", "'"); s.trim(); s.toLowerCase(); return s; }
static void addPhone(const String &name, const String &pass) {   // newest first; the oldest drops off the end
  int at = 0; while (at < phoneCount && loose(phones[at].name) != loose(name)) at++;
  if (at == phoneCount) { if (phoneCount < MAX_PHONES) phoneCount = phoneCount + 1; else at = MAX_PHONES - 1; }
  memmove(phones + 1, phones, at * sizeof(Phone));
  memset(phones, 0, sizeof(Phone));
  strlcpy(phones[0].name, name.c_str(), sizeof phones[0].name); strlcpy(phones[0].pass, pass.c_str(), sizeof phones[0].pass);
  savePhones();
}

// ---------------------------------------------------------------- clips in flash

static bool clipOk(int s) {
  const Clip &c = slotClip[s]; const uint8_t *m = slotMem[s];
  if (!m || c.size < 24 || c.size > slotPart[s]->size || memcmp(m, "KCL1", 4)) return false;
  uint32_t total; memcpy(&total, m + 12, 4);
  uint16_t n; memcpy(&n, m + 8, 2);
  if (total != c.size || !n || 16u + n * 8u >= c.size) return false;
  uint64_t at = 16 + n * 8;
  for (int i = 0; i < n; i++) { uint32_t len; memcpy(&len, m + 16 + i * 8, 4); at += len; if (at > c.size) return false; }
  return at == c.size && crc32_le(0, m, c.size) == c.crc;
}
static void loadSlots() {
  for (int s = 0; s < 2; s++) {
    slotPart[s] = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, (esp_partition_subtype_t)(0x40 + s), nullptr);
    spi_flash_mmap_handle_t h; const void *p = nullptr;
    if (slotPart[s] && esp_partition_mmap(slotPart[s], 0, slotPart[s]->size, SPI_FLASH_MMAP_DATA, &p, &h) == ESP_OK) slotMem[s] = (const uint8_t *)p;
    char k[8]; snprintf(k, sizeof k, "slot%d", s);
    prefs.getBytes(k, &slotClip[s], sizeof(Clip));
  }
  int a = prefs.getInt("active", -1);
  if (a >= 0 && a < 2 && clipOk(a)) wantSlot = a;
  else for (int s = 0; s < 2; s++) if (clipOk(s)) wantSlot = s;
}

// ---------------------------------------------------------------- what is on the screen

static int drawMcu(JPEGDRAW *d) { lcd.pushImage(d->x, d->y, d->iWidth, d->iHeight, (lgfx::swap565_t *)d->pPixels); return 1; }

static void message(const char *a, const char *b, const String &qr) {
  if (!lcdOk) return;
  int w = lcd.width(), h = lcd.height(), side = min(w, h) * (sc.round ? 66 : 80) / 100;
  lcd.fillScreen(TFT_WHITE);
  lcd.setTextColor(TFT_BLACK, TFT_WHITE); lcd.setTextDatum(textdatum_t::middle_center); lcd.setFont(&fonts::Font2);
  if (qr.length()) lcd.qrcode(qr, (w - side) / 2, (h - side) / 2, side, 1);
  lcd.drawString(a, w / 2, qr.length() ? (h - side) / 2 - 11 : h / 2 - 10);
  lcd.drawString(b, w / 2, qr.length() ? (h + side) / 2 + 11 : h / 2 + 10);
}
static String codeUrl() { return site + "/#" + deviceId + "." + deviceKey; }

static void player() {
  static int frame = 0, still = -1; static uint32_t due = 0, frames = 0, bad = 0, busy = 0, since = 0;
  static int notice = -1;

  bool code = running(codeUntil), clip = wantSlot >= 0 || playSlot >= 0;
  if (!code) showCode = false;
  int n = running(noteUntil) ? 4 : setupMode && (code || !clip) ? 1 : showCode && !setupMode ? 2 : 0;
  if (!n && !clip) n = site.length() && phoneCount ? 2 : 3;
  int seen = n == 4 ? 100 + noteSeq : n;
  if (seen != notice) {
    notice = seen; still = -1; frame = 0;
    if (n == 1) message("Scan to add your phone", apName.c_str(), "WIFI:T:WPA;S:" + apName + ";P:" + apPass + ";;");
    if (n == 2) message("Scan to add clips", "", site.length() ? codeUrl() : "");
    if (n == 3) message("Ready", "Press the button to start", "");
    if (n == 4) message(noteA, noteB, "");
    static const char *names[] = {"clip", "add-a-phone code", "website code", "ready", ""};
    if (n == 4) Serial.printf("[screen] \"%s / %s\"\n", noteA, noteB); else Serial.printf("[screen] %s\n", names[n]);
    if (!n && lcdOk) lcd.fillScreen(TFT_BLACK);
  }
  if (wantSlot >= 0 && wantSlot != playSlot) { playSlot = wantSlot; frame = 0; still = -1; due = millis(); }
  if (n || playSlot < 0) { delay(30); return; }

  const uint8_t *m = slotMem[playSlot];
  uint16_t count; memcpy(&count, m + 8, 2);
  if (count == 1 && still == playSlot) { delay(50); return; }     // a photo only needs drawing once
  static uint32_t at = 0; if (frame == 0) at = 16 + count * 8;
  uint32_t len; uint16_t ms; memcpy(&len, m + 16 + frame * 8, 4); memcpy(&ms, m + 20 + frame * 8, 2);

  int32_t wait = (int32_t)(due - millis());
  if (wait > 0) delay(min<int32_t>(wait, 50));
  if ((int32_t)(due - millis()) > 0) return;
  uint32_t t = micros();
  if (jpeg.openRAM((uint8_t *)m + at, len, drawMcu)) {
    jpeg.setPixelType(RGB565_BIG_ENDIAN);
    if (lcdOk) lcd.startWrite();
    if (!jpeg.decode((lcdOk ? lcd.width() - jpeg.getWidth() : 0) / 2, (lcdOk ? lcd.height() - jpeg.getHeight() : 0) / 2, 0)) bad++;
    if (lcdOk) lcd.endWrite();
    jpeg.close();
  } else bad++;
  busy += micros() - t; frames++;
  due += ms; if ((int32_t)(millis() - due) > 500) due = millis();   // fell behind: carry on from now
  at += len; if (++frame >= count) { frame = 0; still = playSlot; }
  if (millis() - since > 10000) {
    Serial.printf("[play] %s %u frames in %u ms, %u us each, %u bad\n", slotClip[playSlot].id, frames, millis() - since, busy / frames, bad);
    since = millis(); frames = busy = 0;
  }
}

// ---------------------------------------------------------------- talking to the website

struct Http {
  esp_http_client_handle_t h = nullptr;
  Http(const String &path, esp_http_client_method_t method) {
    esp_http_client_config_t c = {};
    static String url; url = site + path;
    c.url = url.c_str(); c.method = method; c.timeout_ms = 15000; c.buffer_size = 4096; c.buffer_size_tx = 1024;
    c.crt_bundle_attach = esp_crt_bundle_attach; c.keep_alive_enable = true; c.disable_auto_redirect = true;
    h = esp_http_client_init(&c);
    if (h) esp_http_client_set_header(h, "Authorization", ("Bearer " + deviceId + "." + deviceKey).c_str());
  }
  ~Http() { if (h) { esp_http_client_close(h); esp_http_client_cleanup(h); } }
};

static void note(const char *a, const char *b, uint32_t ms = 6000) { noteA = a; noteB = b; noteSeq = noteSeq + 1; startTimer(noteUntil, ms); }

static bool askSite(Clip &want) {
  Http c("/api/sync", HTTP_METHOD_POST);
  if (!c.h) return false;
  char body[160];
  int n = snprintf(body, sizeof body, "{\"w\":%d,\"h\":%d,\"round\":%s,\"playing\":\"%s\"}", lcdOk ? lcd.width() : sc.w, lcdOk ? lcd.height() : sc.h,
                   sc.round ? "true" : "false", playSlot >= 0 ? slotClip[playSlot].id : "");
  esp_http_client_set_header(c.h, "Content-Type", "application/json");
  if (esp_http_client_open(c.h, n) != ESP_OK || esp_http_client_write(c.h, body, n) != n) { Serial.println("[net] website not reachable"); return false; }
  esp_http_client_fetch_headers(c.h);
  char reply[512]; int got = 0, r;
  while (got < (int)sizeof reply - 1 && (r = esp_http_client_read(c.h, reply + got, sizeof reply - 1 - got)) > 0) got += r;
  reply[got] = 0;
  int code = esp_http_client_get_status_code(c.h);
  if (code != 200) { Serial.printf("[net] website said %d\n", code); return false; }
  want = Clip();
  cJSON *j = cJSON_Parse(reply); if (!j) return false;
  cJSON *k = cJSON_GetObjectItem(j, "clip"), *id = cJSON_GetObjectItem(k, "id"), *size = cJSON_GetObjectItem(k, "size"), *crc = cJSON_GetObjectItem(k, "crc");
  if (cJSON_IsString(id) && strlen(id->valuestring) == 16 && cJSON_IsNumber(size) && cJSON_IsNumber(crc)) {
    strcpy(want.id, id->valuestring); want.size = (uint32_t)size->valuedouble; want.crc = (uint32_t)crc->valuedouble;
  }
  cJSON_Delete(j);
  return true;
}

// Downloads into the spare slot. How far it got is saved, so it carries on after a dropout or a flat battery.
static bool download(const Clip &want, int s) {
  if (want.size > slotPart[s]->size) return false;
  char key[8]; snprintf(key, sizeof key, "slot%d", s);
  uint32_t off = 0;
  if (prefs.getString("dlId", "") == want.id && prefs.getInt("dlSlot", -1) == s) off = prefs.getUInt("dlOff", 0);
  else {
    prefs.remove(key); slotClip[s] = Clip();
    prefs.putUInt("dlOff", 0); prefs.putInt("dlSlot", s); prefs.putString("dlId", want.id);
  }
  if (off > want.size) off = 0;
  Serial.printf("[net] downloading %s from %u of %u\n", want.id, off, want.size);
  static uint8_t page[4096];
  Http c(String("/api/clip?id=") + want.id, HTTP_METHOD_GET);
  if (!c.h) return false;
  char range[32]; snprintf(range, sizeof range, "bytes=%u-", off);
  esp_http_client_set_header(c.h, "Range", range);
  if (esp_http_client_open(c.h, 0) != ESP_OK) return false;
  esp_http_client_fetch_headers(c.h);
  if (esp_http_client_get_status_code(c.h) != 206) return false;
  while (off < want.size) {
    int fill = 0, need = min<uint32_t>(sizeof page, want.size - off);
    while (fill < need) {
      int r = esp_http_client_read(c.h, (char *)page + fill, need - fill);
      if (r <= 0) { Serial.printf("[net] connection lost at %u, will resume\n", off); return false; }
      fill += r;
    }
    if (esp_partition_erase_range(slotPart[s], off, 4096) != ESP_OK || esp_partition_write(slotPart[s], off, page, fill) != ESP_OK) return false;
    off += fill;
    if (off % SAVE_EVERY == 0) prefs.putUInt("dlOff", off);
    vTaskDelay(1);
  }
  prefs.remove("dlId");
  slotClip[s] = want;
  if (!clipOk(s)) { Serial.println("[net] download was damaged, starting again"); slotClip[s] = Clip(); return false; }
  prefs.putBytes(key, &slotClip[s], sizeof(Clip));
  return true;
}
static void activate(int s) {
  prefs.putInt("active", s); wantSlot = s;
  while (playSlot != s) delay(10);                    // the old slot may only be reused once the player has left it
  Serial.printf("[net] now playing %s\n", slotClip[s].id);
}
static bool syncOnce(bool &changed) {
  Clip want; changed = false;
  if (!askSite(want)) return false;
  if (!want.id[0] || (playSlot >= 0 && !strcmp(slotClip[playSlot].id, want.id))) return true;
  int spare = playSlot == 0 ? 1 : 0;
  if (strcmp(slotClip[spare].id, want.id) && !download(want, spare)) return false;
  activate(spare); changed = true;
  Clip again; askSite(again);                         // tells the website it has arrived
  return true;
}

// ---------------------------------------------------------------- first-time setup page

static WebServer web(80);
static DNSServer dns;
static const char PAGE[] PROGMEM = R"HTML(<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Add your phone</title>
<style>body{font:17px/1.45 ui-rounded,system-ui,sans-serif;margin:0;padding:28px 22px;background:#dfe9ec;color:#12262d;max-width:440px}
h1{font-size:26px;margin:0 0 6px}label{display:block;margin:18px 0 6px;font-weight:600}input{width:100%;box-sizing:border-box;font:inherit;padding:13px;border:1.5px solid #7b949c;border-radius:12px;background:#fff}
button{width:100%;margin-top:24px;font:inherit;font-weight:700;padding:15px;border:0;border-radius:14px;background:#12262d;color:#fff}p{margin:0 0 10px}small{display:block;margin-top:6px;color:#48616a}form+small{margin-top:20px}</style>
<h1>Add your phone</h1><p>Do this once. After that the keychain joins this phone’s hotspot by itself.</p>
<form method=post action=/save><label for=s>Hotspot name</label><input id=s name=s required maxlength=32 autocapitalize=off autocorrect=off autocomplete=off><small>On an iPhone this is the phone’s name, in Settings, General, About.</small>
<label for=p>Hotspot password</label><input id=p name=p required minlength=8 maxlength=63 autocapitalize=off autocorrect=off autocomplete=off><small>It’s in Settings, under Personal Hotspot.</small>%SITE%<button>Add this phone</button></form>
<small>On an iPhone, also turn on Maximize Compatibility on that page. The keychain can’t see the hotspot without it.</small>)HTML";

static void startSetup() {
  if (setupMode) return;
  apName = "Keychain-" + deviceId.substring(8);
  WiFi.disconnect(true); WiFi.mode(WIFI_AP);
  WiFi.softAP(apName.c_str(), apPass.c_str());
  dns.start(53, "*", WiFi.softAPIP());                // every address leads to the page, so phones open it by themselves
  static bool routes = false;
  if (!routes) {
    routes = true;
    web.on("/save", HTTP_POST, [] {
      String s = web.arg("s"), p = web.arg("p"), u = web.arg("u"); s.trim(); u.trim();
      if (!s.length() || (p.length() && p.length() < 8)) { web.sendHeader("Location", "/"); web.send(303); return; }
      addPhone(s, p);
      if (u.startsWith("http")) { while (u.endsWith("/")) u.remove(u.length() - 1); prefs.putString("site", u); site = u; }
      web.send(200, "text/html; charset=utf-8", "<!doctype html><meta name=viewport content='width=device-width'><body style='font:18px/1.45 system-ui;padding:28px;background:#dfe9ec;color:#12262d'><h1>Added</h1><p>Now turn on your hotspot and keep its settings page open. The keychain will connect by itself.</p>");
      delay(600); phoneAdded = true;
    });
    web.onNotFound([] {
      String page = FPSTR(PAGE);
      page.replace("%SITE%", site.length() ? "" : "<label for=u>Website address</label><input id=u name=u type=url placeholder='https://'>");
      web.send(200, "text/html; charset=utf-8", page);
    });
  }
  web.begin(); setupMode = true; startTimer(codeUntil, SETUP_CODE);
  Serial.printf("[setup] join Wi-Fi \"%s\" from a phone\n", apName.c_str());
}
static void endSetup() { web.stop(); dns.stop(); WiFi.softAPdisconnect(true); WiFi.mode(WIFI_OFF); codeUntil = 0; phoneAdded = closeSetup = false; setupMode = false; }

enum Join { NONE_NEAR, REFUSED, JOINED };
// One look around: joins the strongest hotspot it has saved. Going straight to its channel keeps this quick.
static Join joinPhone() {
  uint32_t t = millis();
  WiFi.mode(WIFI_STA); WiFi.setSleep(true);
  int n = WiFi.scanNetworks(false, false, false, 120), net = -1, who = -1;
  for (int i = 0; i < n; i++) for (int k = 0; k < phoneCount; k++)
    if (loose(WiFi.SSID(i)) == loose(phones[k].name) && (net < 0 || WiFi.RSSI(i) > WiFi.RSSI(net))) { net = i; who = k; }
  if (net < 0) { WiFi.scanDelete(); Serial.printf("[net] no saved phone nearby, looked for %lu ms\n", millis() - t); return NONE_NEAR; }
  String name = WiFi.SSID(net); uint8_t mac[6]; memcpy(mac, WiFi.BSSID(net), 6); int ch = WiFi.channel(net);
  WiFi.scanDelete();
  WiFi.begin(name.c_str(), phones[who].pass, ch, mac);
  for (int i = 0; i < 120 && WiFi.status() != WL_CONNECTED; i++) delay(100);
  bool ok = WiFi.status() == WL_CONNECTED;
  Serial.printf("[net] %s a saved phone, %lu ms\n", ok ? "joined" : "was refused by", millis() - t);
  return ok ? JOINED : REFUSED;
}

static void network(void *) {
  uint32_t next = 0, setupAt = 0, hunt = 0; bool added = false;
  for (;;) {
    if (setupMode) {
      dns.processNextRequest(); web.handleClient();
      if (phoneAdded) { endSetup(); added = syncNow = true; hunt = HUNT_ADDED; note("Phone added", "Now turn on its hotspot", HUNT_ADDED); }
      else if (closeSetup || (millis() - setupAt > SETUP_LIMIT && !WiFi.softAPgetStationNum())) endSetup();
      delay(5); continue;
    }
    if (wantSetup) { wantSetup = false; noteUntil = 0; startSetup(); setupAt = millis(); continue; }
    if (!phoneCount || (!syncNow && (int32_t)(next - millis()) > 0)) { delay(50); continue; }
    bool linger = syncNow, person = asked; syncNow = asked = false;
    if (person) hunt = HUNT_BUTTON;

    Join j = NONE_NEAR; uint32_t since = millis();
    for (int refused = 0; site.length() && !wantSetup;) {
      j = joinPhone();
      if (j == JOINED || (j == REFUSED && ++refused == 2)) break;     // phones sometimes refuse the first try
      if (j == NONE_NEAR && millis() - since >= hunt) break;
      delay(200);
    }
    if (added) noteUntil = 0;
    if (wantSetup) { added = false; hunt = 0; continue; }
    if (person || added) {
      if (!site.length()) note("No website set", "Press the button to add it");
      else if (j == NONE_NEAR) note("No saved phone nearby", "Press twice to add this one");
      else if (j == REFUSED) note("Wrong password?", "Press twice to add it again");
      else if (added) { showCode = true; startTimer(codeUntil, 45000); }   // straight on to the website
    }
    if (j == JOINED) {
      bool tell = person || added; uint32_t until = millis() + (linger ? LINGER : 0);
      do {
        bool changed, ok = syncOnce(changed);
        if (!ok && tell) note("Website not reachable", "Will try again");
        tell = false;
        if (changed || syncNow) { until = millis() + LINGER; syncNow = asked = false; }
        if (!ok && WiFi.status() != WL_CONNECTED) break;
        for (uint32_t t = millis(); millis() - t < POLL && (int32_t)(until - millis()) > 0 && !syncNow && !wantSetup;) delay(50);
      } while ((int32_t)(until - millis()) > 0 && !wantSetup);
    }
    added = false; hunt = 0;
    WiFi.disconnect(true); WiFi.mode(WIFI_OFF);       // the radio is the biggest drain on the battery
    next = millis() + IDLE;
  }
}

// ---------------------------------------------------------------- button, USB commands, start-up

static void press() {
  noteUntil = 0;
  if (setupMode && !running(codeUntil)) startTimer(codeUntil, SETUP_CODE);   // setup is still on but its code timed out: show it again
  else if (setupMode) closeSetup = true;
  else if (showCode || !phoneCount || !site.length()) { showCode = false; codeUntil = 0; wantSetup = true; }
  else { showCode = true; startTimer(codeUntil, 45000); syncNow = asked = true; }
}
static void button() {
  static uint32_t down = 0; static bool longDone = false;
  bool pressed = !digitalRead(BUTTON);
  if (pressed && !down) { down = millis(); longDone = false; }
  if (pressed && down && !longDone && millis() - down > 5000) { longDone = true; prefs.remove("phones"); ESP.restart(); }
  if (!pressed && down) {
    if (!longDone && millis() - down > 40) press();
    down = 0;
  }
}
static void info() {
  Serial.printf("[info] id=%s site=%s phones=%d screen=%s %dx%d %s\n", deviceId.c_str(), site.length() ? site.c_str() : "(not set)",
                phoneCount, sc.driver, sc.w, sc.h, lcdOk ? "running" : "not running");
  Serial.printf("[info] crc check %s, playing=%s, free ram %u, free psram %u\n", crc32_le(0, (const uint8_t *)"123456789", 9) == 0xCBF43926 ? "ok" : "WRONG",
                playSlot >= 0 ? slotClip[playSlot].id : "nothing", ESP.getFreeHeap(), ESP.getFreePsram());
}
static void command(String s) {
  s.trim();
  if (s == "info") info();
  else if (s == "sync") syncNow = true;
  else if (s == "press") press();
  else if (s.startsWith("site ")) { site = s.substring(5); site.trim(); prefs.putString("site", site); syncNow = true; info(); }
  else if (s.startsWith("screen ")) {
    // screen <driver> <w> <h> <round> <sck> <mosi> <dc> <cs> <rst> <bl> <invert> <bgr> <rotation> <offx> <offy> <mhz>   (GPIO numbers, -1 = not wired)
    ScreenConfig c; int v[15];
    int n = sscanf(s.c_str(), "screen %11s %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d", c.driver, v, v + 1, v + 2, v + 3, v + 4, v + 5, v + 6, v + 7, v + 8, v + 9, v + 10, v + 11, v + 12, v + 13, v + 14);
    if (n != 16 || (strcmp(c.driver, "none") && !Screen::known(c.driver))) { Serial.println("[screen] not understood"); return; }
    c.w = v[0]; c.h = v[1]; c.round = v[2]; c.sck = v[3]; c.mosi = v[4]; c.dc = v[5]; c.cs = v[6]; c.rst = v[7]; c.bl = v[8]; c.invert = v[9]; c.bgr = v[10]; c.rotation = v[11]; c.offx = v[12]; c.offy = v[13]; c.mhz = v[14];
    prefs.putBytes("screen", &c, sizeof c); Serial.println("[screen] saved, restarting"); delay(200); ESP.restart();
  } else if (s.length()) Serial.println("[usb] commands: info, sync, press, site <address>, screen <...>");
}

#ifdef SELFTEST
#include "../test/selftest.h"
#endif

void setup() {
  Serial.begin(115200); Serial.setTxTimeoutMs(0);     // never wait for a computer that is not there
  pinMode(BUTTON, INPUT_PULLUP);
  prefs.begin("keychain");
  uint64_t mac = ESP.getEfuseMac(); uint8_t *b = (uint8_t *)&mac; char id[13];
  snprintf(id, sizeof id, "%02x%02x%02x%02x%02x%02x", b[0], b[1], b[2], b[3], b[4], b[5]); deviceId = id;
  if (!prefs.isKey("key")) {
    WiFi.mode(WIFI_STA);                              // the hardware random numbers are only truly random with the radio on
    uint8_t r[21]; esp_fill_random(r, sizeof r); char k[33], p[11];
    for (int i = 0; i < 16; i++) sprintf(k + i * 2, "%02x", r[i]);
    for (int i = 0; i < 5; i++) sprintf(p + i * 2, "%02x", r[16 + i]);
    prefs.putString("key", k); prefs.putString("ap", p); WiFi.mode(WIFI_OFF);
  }
  deviceKey = prefs.getString("key"); apPass = prefs.getString("ap"); site = prefs.getString("site", SITE_URL);
  if (prefs.getBytesLength("screen") == sizeof sc) prefs.getBytes("screen", &sc, sizeof sc);
  lcdOk = sc.driver[0] && strcmp(sc.driver, "none") && lcd.start(sc);
  loadSlots(); loadPhones();
  if (!phoneCount) { wantSetup = true; syncNow = false; }
  delay(300); Serial.println("\n[start] keychain screen"); info();
#ifdef SELFTEST
  xTaskCreatePinnedToCore(selftest, "selftest", 12288, nullptr, 1, nullptr, 0); return;
#endif
  xTaskCreatePinnedToCore(network, "network", 12288, nullptr, 1, nullptr, 0);
}
void loop() {
  static String line;
  while (Serial.available()) { char c = Serial.read(); if (c == '\n' || c == '\r') { command(line); line = ""; } else if (line.length() < 200) line += c; }
  button(); player();
}
