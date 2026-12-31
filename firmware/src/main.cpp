// Keychain screen for the XIAO ESP32-S3.
// Core 1 plays clips from memory and watches the switches. It never waits for the network, so everything on the keychain
// keeps working with no hotspot at all. Core 0 stays on the hotspot whenever there is one, asks the website what should
// be playing, and quietly fills the shelf (shelf.h) with the rest of the library so that switching is instant.
#include <Arduino.h>
#include <DNSServer.h>
#include <JPEGDEC.h>
#include <WebServer.h>
#include <WiFi.h>
#include <cJSON.h>
#include <driver/rtc_io.h>
#include <esp_sleep.h>
#include <esp_wifi.h>
#include "crew.h"
#include "link.h"
#include "screen.h"
#include "shelf.h"

static const int SWITCH_1 = 5, SWITCH_2 = 6;           // wired from D4 and D5 to GND
static const int BOOT = 0;                            // the small button on the XIAO does the same as switch 2
static const int LIGHT = 8;                           // D9: where the screen's BL pin goes, so that sleeping can turn its light off
static const uint32_t CLICK_GAP = 350, HOLD = 2000;   // presses closer together than this count as one go; longer is a hold
static const uint32_t SETUP_CODE = 60000;             // the add-a-phone code gives way to the clip after this
static const uint32_t CODE_WAIT = 35000;              // how long to try to get the page code before giving up
static const uint32_t SETUP_LIMIT = 10 * 60000;       // the setup Wi-Fi turns itself off after this, to save the battery
static const uint32_t LOOK_ASKED = 20000;             // how long to look for a phone before saying there is none
static const uint32_t LOOK_ADDED = 180000;            // and after adding one: time to go and switch its hotspot on
static const uint32_t LOOK_NUDGED = 20000;            // and this long after a tap
static const uint32_t LOOK_HARD = 90000;              // keep looking this long after losing a phone or starting up
static const uint32_t PIECE = 512 * 1024;             // clips fetched ahead of time come in pieces, with a check-in between
static const int MAX_PHONES = 6;

struct Phone { char name[33]; char pass[65]; };

// The longest each half has gone without coming round, for "info": a half that got stuck shows up here.
enum Half { SCREEN, NETWORK };
static volatile uint32_t beat[2], longest[2];
static void alive(Half h) { uint32_t t = millis(); if (beat[h] && t - beat[h] > longest[h]) longest[h] = t - beat[h]; beat[h] = t; }

static Screen lcd;
static ScreenConfig sc;
static bool lcdOk = false;
static JPEGDEC jpeg;
static volatile bool setupMode = false, showCode = false, wantSetup = false, phoneAdded = false, closeSetup = false;
static volatile bool asked = false;                   // someone pressed the button and is waiting, so say how it goes
static volatile bool online = false, tellSite = false;
static volatile uint32_t codeUntil = 0, noteUntil = 0, toastUntil = 0;   // 0 = off
static const char *volatile noteA = "", *volatile noteB = "", *volatile toastText = "";
static volatile int noteSeq = 0, toastSeq = 0, switches = 0;
static Phone phones[MAX_PHONES];
static volatile int phoneCount = 0;
static String site, deviceId, apName, apPass;
static char deviceKey[33] = "";                       // fixed size: it can change while the code is being drawn
static char pick[17] = ""; static int pickRev = -1;   // a switch made here, for the website to hear about
static int libraryRev = -1;
static char myName[33] = "", mySerial[9] = "";         // what the website calls this one. Read and changed under Hold
static char order[MAX_LIST][17] = {};                 // the clips as the page lists them, for going to the previous and next one
static volatile bool nudge = false;                   // someone is holding it, so have a quiet look for the hotspot

static void startTimer(volatile uint32_t &t, uint32_t ms) { t = (millis() + ms) | 1; }
static bool running(volatile uint32_t &t) {           // switches itself off, so it stays right after weeks of running
  if (t && (int32_t)(t - millis()) <= 0) t = 0;
  return t;
}
static bool past(uint32_t t) { return (int32_t)(millis() - t) >= 0; }
static void note(const char *a, const char *b, uint32_t ms = 6000) { noteA = a; noteB = b; noteSeq = noteSeq + 1; startTimer(noteUntil, ms); }
// A line along the bottom of the clip, for things that need no more than a glance.
static void toast(const char *text, uint32_t ms = 2500) { toastText = text; startTimer(toastUntil, ms); toastSeq = toastSeq + 1; Serial.printf("[toast] %s\n", text); }
static const char *any(std::initializer_list<const char *> l) { return l.begin()[esp_random() % l.size()]; }   // so it does not always say the same thing

// The page code: four digits that the website makes up. They work once, for about a minute. Empty while asking for them.
static char pageCode[5] = "";
static volatile bool wantCode = false; static volatile int codeSeq = 0; static volatile uint32_t codeLasts = 1;
static void askCode() { pageCode[0] = 0; codeSeq = codeSeq + 1; startTimer(codeUntil, CODE_WAIT); showCode = wantCode = true; if (!online) asked = true; }
static void closeCode() { codeUntil = 0; showCode = wantCode = false; }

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

// ---------------------------------------------------------------- what is on the screen

static int drawMcu(JPEGDRAW *d) { lcd.pushImage(d->x, d->y, d->iWidth, d->iHeight, (lgfx::swap565_t *)d->pPixels); return 1; }

static const uint32_t PINK = 0xFF5FC4u, LIME = 0xB8FF2Eu, NIGHT = 0x1D1140u;

static void message(const char *a, const char *b, const String &qr) {
  if (!lcdOk) return;
  int w = lcd.width(), h = lcd.height(), side = min(w, h) * (sc.round ? 66 : 80) / 100; uint32_t back = qr.length() ? 0xFFFFFFu : PINK;
  lcd.fillScreen(back);
  lcd.setTextColor(0x000000u, back); lcd.setTextDatum(textdatum_t::middle_center); lcd.setFont(&fonts::Font2);
  if (qr.length()) lcd.qrcode(qr, (w - side) / 2, (h - side) / 2, side, 1);
  lcd.drawString(a, w / 2, qr.length() ? (h - side) / 2 - 11 : h / 2 - 10);
  lcd.drawString(b, w / 2, qr.length() ? (h + side) / 2 + 11 : h / 2 + 10);
}
// The pink guy. He looks left and right, blinks, or sleeps.
enum Eyes { OPEN, BLINK, ASLEEP };
static void face(int look, Eyes eyes) {
  int w = lcd.width(), h = lcd.height(), y = h * 2 / 5, r = w / 9;
  for (int s = -1; s <= 1; s += 2) {
    int x = w / 2 + s * w / 6;
    lcd.fillCircle(x, y, r, eyes == OPEN ? 0xFFFFFFu : PINK);
    if (eyes == OPEN) lcd.fillCircle(x + look * w / 24, y, w / 18, 0x000000u);
    else if (eyes == BLINK) lcd.fillRect(x - r, y - 3, r * 2, 6, 0x000000u);
    else lcd.fillArc(x, y - r / 4, r, r - 6, 20, 160, 0x000000u);
  }
  if (eyes == ASLEEP) lcd.fillCircle(w / 2, h * 13 / 20, w / 26, 0x000000u);
  else lcd.fillArc(w / 2, h * 11 / 20, r, r - 6, 20, 160, 0x000000u);
}
static void caption(const char *text, int y) {
  lcd.setTextColor(0x000000u, PINK); lcd.setTextDatum(textdatum_t::middle_center); lcd.setFont(&fonts::Font2);
  lcd.drawString(text, lcd.width() / 2, y);
}

// He is there until the first clip arrives, and while the page code is on its way. He wipes the screen when he takes over
// from something else, and a toast goes in the bottom line.
static void hello(bool fresh, const char *line) {
  static uint32_t due = 0; static int step = 0; static const char *shown = "";
  const char *say = running(toastUntil) ? toastText : line;
  if (fresh) step = 0;
  if (!lcdOk || (!fresh && say == shown && !past(due))) { delay(20); return; }
  int w = lcd.width(), h = lcd.height(); bool blink = step % 8 == 4;
  lcd.startWrite();
  if (!step) lcd.fillScreen(PINK);
  face((int[]){0, 0, 1, 1, 0, -1, -1, 0}[step % 8], blink ? BLINK : OPEN);
  if (say != shown) lcd.fillRect(0, h * 9 / 10 - 9, w, 18, PINK);   // the lines differ in length
  caption(say, h * 9 / 10); shown = say;
  lcd.endWrite();
  step++; due = millis() + (blink ? 140 : 600);
}
static void nightNight() {
  int w = lcd.width(), h = lcd.height();
  lcd.fillScreen(PINK); face(0, ASLEEP);
  caption(any({"nighty night", "brb, dreaming in pixels", "sudo sleep", "going dark, mwah", "bye, i'm a sleepy boi"}), h * 81 / 100);
  caption("press switch 1 to wake me", h * 9 / 10);
  for (int i = 0; i < 3; i++) { delay(330); lcd.setFont(i < 2 ? &fonts::Font2 : &fonts::Font4); lcd.drawString("Z", w * (72 + i * 8) / 100, h * (24 - i * 7) / 100); }
  delay(520);
}

// The four digits, with a bar that shrinks as their time runs out.
static int barWas = 0;
static void codeScreen() {
  Serial.printf("[screen] page code %s\n", pageCode); barWas = 0;
  if (!lcdOk) return;
  int w = lcd.width(), h = lcd.height(), tw = w * 19 / 100, th = w * 28 / 100, gap = w * 3 / 100, x = (w - tw * 4 - gap * 3) / 2, y = (h - th) / 2;
  int at = site.indexOf("://"); String where = at < 0 ? site : site.substring(at + 3);
  lcd.startWrite(); lcd.fillScreen(NIGHT); lcd.setTextDatum(textdatum_t::middle_center);
  char who[sizeof myName + sizeof mySerial + 2] = ""; { Hold hold; if (myName[0]) snprintf(who, sizeof who, "%s  %s", myName, mySerial); }
  lcd.setFont(&fonts::Font2); lcd.setTextColor(PINK, NIGHT); lcd.drawString(where, w / 2, h * (who[0] ? 14 : 17) / 100);
  if (who[0]) { lcd.setTextColor(LIME, NIGHT); lcd.drawString(who, w / 2, h * 25 / 100); }
  lcd.setTextColor(0xFFFFFFu, NIGHT); lcd.drawString("type me on the page", w / 2, h * 75 / 100);
  lcd.setFont(w < 200 ? &fonts::Font4 : &fonts::Font7); lcd.setTextColor(NIGHT, LIME);
  for (int i = 0; i < 4; i++, x += tw + gap) { lcd.fillRect(x + 4, y + 4, tw, th, PINK); lcd.fillRect(x, y, tw, th, LIME); char d[2] = {pageCode[i], 0}; lcd.drawString(d, x + tw / 2, y + th / 2); }
  lcd.endWrite();
}
static void codeBar() {
  if (!lcdOk) return;
  int w = lcd.width(), y = lcd.height() * 85 / 100, whole = w * 60 / 100, x = (w - whole) / 2, left = (int32_t)(codeUntil - millis());
  int is = constrain((int)((int64_t)whole * left / (int32_t)codeLasts), 0, whole);
  if (is == barWas) return;
  if (is > barWas) lcd.fillRect(x, y, is, 6, PINK); else lcd.fillRect(x + is, y, barWas - is, 6, NIGHT);
  barWas = is;
}

static void player() {
  static Playing *now = nullptr;
  static int frame = 0, shownToast = 0, notice = -1; static bool still = false, band = false;
  static uint32_t at = 0, due = 0, frames = 0, bad = 0, busy = 0, since = 0;

  bool code = running(codeUntil), clip = now || nextUp;
  if (!code) showCode = wantCode = false;
  int n = running(noteUntil) ? 4 : setupMode && (code || !clip) ? 1 : showCode && !setupMode ? 2 : !clip ? 3 : 0;
  int seen = n == 4 ? 100 + noteSeq : n == 2 ? -10 - codeSeq : n; bool fresh = seen != notice;
  if (fresh) {
    notice = seen; still = false; frame = 0; band = false; if (lcdOk) lcd.clearClipRect();   // the code needs the whole screen
    if (n == 1) message("scan me with your camera", apName.c_str(), "WIFI:T:WPA;S:" + apName + ";P:" + apPass + ";;");
    if (n == 2 && pageCode[0]) codeScreen();
    if (n == 4) message(noteA, noteB, "");
    static const char *names[] = {"clip", "add-a-phone code", "website code", "hello", ""};
    if (n == 4) Serial.printf("[screen] \"%s / %s\"\n", noteA, noteB); else Serial.printf("[screen] %s\n", names[n]);
    if (!n && lcdOk) lcd.fillScreen(TFT_BLACK);
  }
  if (n == 3) return hello(fresh, "hold switch 2 for a code");
  if (n == 2 && !pageCode[0]) return hello(fresh, online ? "cooking up a code..." : "looking for your hotspot...");
  if (n) { if (n == 2) codeBar(); delay(30); return; }
  if (nextUp) {
    Playing *p = __atomic_exchange_n(&nextUp, (Playing *)nullptr, __ATOMIC_ACQ_REL);
    if (now) { leaveRoom(now->mem); delete now; }
    now = p; frame = 0; still = false; due = millis();
    Serial.printf("[play] %s\n", now->id);
  }

  bool talk = running(toastUntil);
  int w = lcdOk ? lcd.width() : sc.w, h = lcdOk ? lcd.height() : sc.h, line = sc.round ? h / 4 : 26;
  if (lcdOk && (talk != band || (talk && shownToast != toastSeq))) {   // the clip is kept out of the strip while it shows
    if (talk) {
      lcd.clearClipRect(); lcd.fillRect(0, h - line, w, line, TFT_BLACK); lcd.fillRect(0, h - line, w, 2, lcd.color565(255, 95, 196));
      lcd.setTextColor(lcd.color565(184, 255, 46), TFT_BLACK); lcd.setTextDatum(textdatum_t::middle_center); lcd.setFont(&fonts::Font2);
      lcd.drawString(toastText, w / 2, h - line + (sc.round ? 14 : line / 2 + 1));
      lcd.setClipRect(0, 0, w, h - line);
    } else { lcd.clearClipRect(); still = false; }
    band = talk; shownToast = toastSeq;
  }

  const uint8_t *m = now->mem;
  uint16_t count; memcpy(&count, m + 8, 2);
  if (still) { delay(20); return; }                   // a photo only needs drawing once
  if (frame == 0) at = 16 + count * 8;
  uint32_t len; uint16_t ms; memcpy(&len, m + 16 + frame * 8, 4); memcpy(&ms, m + 20 + frame * 8, 2);
  int32_t wait = (int32_t)(due - millis());
  if (wait > 0) delay(min<int32_t>(wait, 20));
  if (!past(due)) return;
  uint32_t t = micros();
  if (jpeg.openRAM((uint8_t *)m + at, len, drawMcu)) {
    jpeg.setPixelType(RGB565_BIG_ENDIAN);
    if (lcdOk) lcd.startWrite();
    if (!jpeg.decode((w - jpeg.getWidth()) / 2, (h - jpeg.getHeight()) / 2, 0)) bad++;
    if (lcdOk) lcd.endWrite();
    jpeg.close();
  } else bad++;
  busy += micros() - t; frames++;
  due += ms; if ((int32_t)(millis() - due) > 500) due = millis();   // fell behind: carry on from now
  at += len; if (++frame >= count) { frame = 0; still = count == 1; }
  if (millis() - since > 10000) {
    if (count > 1) Serial.printf("[play] %s %u frames in %u ms, %u us each, %u bad\n", now->id, frames, millis() - since, busy / frames, bad);
    since = millis(); frames = busy = 0;
  }
}

// ---------------------------------------------------------------- talking to the website

static Link site_;
static Crew crew;                                     // for downloads
#ifndef HELPERS
#define HELPERS 8
#endif
struct Want { Clip list[MAX_LIST]; int n = 0, rev = -1, poll = 15; char play[17] = "", fav[17] = ""; };
static Want want;                                     // what the website said last

static String auth() { return "Bearer " + deviceId + "." + deviceKey; }
static void copyId(char *to, cJSON *j) { to[0] = 0; if (cJSON_IsString(j) && strlen(j->valuestring) == 16) strcpy(to, j->valuestring); }

// After a reset the page code changes too, as soon as the website can be told. Until then the old one keeps working, so
// the keychain can never lock itself out.
static void useNextKey() {
  strlcpy(deviceKey, prefs.getString("next").c_str(), sizeof deviceKey);
  prefs.putString("key", deviceKey); prefs.remove("next"); Serial.println("[net] the page has a new code");
}
static void changeKey() {
  static uint32_t again = 0;
  if ((again && !past(again)) || !prefs.isKey("next")) return;
  String body = "{\"key\":\"" + prefs.getString("next") + "\"}";
  if (site_.ask(site + "/api/key", auth(), body.c_str(), 200, nullptr) == 200) useNextKey(); else again = (millis() + 600000) | 1;
}

static bool pageOpen = false;                         // on some phone, so a clip may be on its way
static bool askSite(Want &w) {
  static char body[900], reply[4096];
  int n;
  { Hold h;                                           // a button press may be changing these right now
    n = snprintf(body, sizeof body, "{\"w\":%d,\"h\":%d,\"round\":%s,\"playing\":\"%s\",", lcdOk ? lcd.width() : sc.w, lcdOk ? lcd.height() : sc.h, sc.round ? "true" : "false", playId);
    if (pick[0]) n += snprintf(body + n, sizeof body - n, "\"pick\":\"%s\",\"rev\":%d,", pick, pickRev);
    n += snprintf(body + n, sizeof body - n, "\"have\":[");
    const char *comma = "";
    for (auto &s : shelf) if (s.c.id[0] && s.done == s.c.size && n < (int)sizeof body - 24) { n += snprintf(body + n, sizeof body - n, "%s\"%s\"", comma, s.c.id); comma = ","; }
    snprintf(body + n, sizeof body - n, "]}"); }
  int got = 0;
  int code = site_.ask(site + "/api/sync", auth(), body, 200, [&](const uint8_t *d, int len) { if (got + len >= (int)sizeof reply) return false; memcpy(reply + got, d, len); got += len; return true; });
  if (code == 403 && prefs.isKey("next")) { useNextKey(); return false; }   // it did change, but we never got to hear so
  if (code != 200) { if (code) Serial.printf("[net] website said %d\n", code); else Serial.println("[net] website not reachable"); return false; }
  reply[got] = 0;
  cJSON *j = cJSON_Parse(reply); if (!j) return false;
  w = Want();
  copyId(w.play, cJSON_GetObjectItem(j, "play")); copyId(w.fav, cJSON_GetObjectItem(j, "favorite"));
  if (cJSON *r = cJSON_GetObjectItem(j, "rev")) w.rev = r->valueint;
  if (cJSON *hi = cJSON_GetObjectItem(j, "hi")) {      // changes when someone typed the code
    static double last = 0; bool now = hi->valuedouble != last; last = hi->valuedouble;
    if (now && showCode) { closeCode(); toast(any({"hi new phone!", "new phone, who dis?", "besties now!"}), 4000); }
  }
  if (cJSON *p = cJSON_GetObjectItem(j, "poll")) w.poll = constrain(p->valueint, 1, 600);
  crew.ready(site + "/shared.js", (w.poll + 45) * 1000);
  pageOpen = w.poll < 10;
  cJSON *c; cJSON_ArrayForEach(c, cJSON_GetObjectItem(j, "clips")) {
    cJSON *size = cJSON_GetObjectItem(c, "size"), *crc = cJSON_GetObjectItem(c, "crc");
    if (w.n == MAX_LIST) break;
    Clip &to = w.list[w.n]; copyId(to.id, cJSON_GetObjectItem(c, "id"));
    if (to.id[0] && cJSON_IsNumber(size) && cJSON_IsNumber(crc)) { to.size = (uint32_t)size->valuedouble; to.crc = (uint32_t)crc->valuedouble; w.n++; }
  }
  // Which of the family this is, to show with its code.
  auto called = [&](const char *what, char *is, size_t size) {
    cJSON *v = cJSON_GetObjectItem(j, what); if (!cJSON_IsString(v) || !strncmp(v->valuestring, is, size - 1)) return;
    { Hold h; strlcpy(is, v->valuestring, size); } prefs.putString(what, is);
  };
  called("name", myName, sizeof myName); called("serial", mySerial, sizeof mySerial);
  static char now[MAX_LIST][17]; int k = 0; memset(now, 0, sizeof now); cJSON *o = cJSON_GetObjectItem(j, "order");
  cJSON_ArrayForEach(c, o) if (k < MAX_LIST) copyId(now[k++], c);
  if (o && memcmp(now, order, sizeof order)) { Hold h; memcpy(order, now, sizeof order); prefs.putBytes("order", order, sizeof order); }
  cJSON_Delete(j);
  return true;
}

// Asks the website for four digits to show.
static bool getCode() {
  char reply[100]; int got = 0;
  int code = site_.ask(site + "/api/code", auth(), "{}", 200, [&](const uint8_t *d, int len) { if (got + len >= (int)sizeof reply) return false; memcpy(reply + got, d, len); got += len; return true; });
  if (code != 200) { Serial.printf("[net] no page code, website said %d\n", code); return false; }
  reply[got] = 0; cJSON *j = cJSON_Parse(reply), *c = cJSON_GetObjectItem(j, "code"), *s = cJSON_GetObjectItem(j, "secs");
  bool ok = cJSON_IsString(c) && strlen(c->valuestring) == 4 && cJSON_IsNumber(s);
  if (ok && wantCode) {                               // unless someone closed it meanwhile
    codeLasts = constrain(s->valueint, 10, 300) * 1000; strcpy(pageCode, c->valuestring);
    startTimer(codeUntil, codeLasts); wantCode = false; codeSeq = codeSeq + 1;
  }
  cJSON_Delete(j); return ok;
}

// To save the battery, the radio naps whenever it has a moment. It would do that at every round trip of a download, and then
// each takes half as long again.
static void stayAwake(bool yes) { if ((WiFi.getSleep() == WIFI_PS_NONE) != yes) WiFi.setSleep(!yes); }

// Fetches list[at], or the next piece of it. What has arrived is kept, so it carries on after a dropout.
enum Fetch { FAILED, PART, DONE, NO_ROOM };
static Fetch fetch(const Want &w, int at, bool all) {
  const Clip &c = w.list[at];
  int i = findSaved(c.id);
  if (i >= 0 && shelf[i].done == c.size) return DONE;
  if (i < 0 && (i = makeRoom(w.list, w.n, at)) < 0) return NO_ROOM;
  Saved &s = shelf[i];
  uint32_t from = s.done, upTo = from, to = all ? c.size : min(c.size, from + PIECE), t = millis();
  stayAwake(true);
  int code = crew.get(site + "/api/clip?id=" + c.id, auth(), upTo, to, [&](const uint8_t *d, uint32_t len) { return s.done + len <= c.size && append(i, d, len); });
  if (code == 404 || code == 416) { Hold h; forget(i); return FAILED; }
  Serial.printf("[net] %s: %u to %u of %u, %lu ms\n", c.id, from, s.done, c.size, millis() - t);
  if (s.done < c.size) return s.done == to ? PART : FAILED;
  if (s.crcSoFar != c.crc) { Serial.println("[net] download was damaged, starting again"); Hold h; forget(i); return FAILED; }
  saveEntry(i);
  return DONE;
}

// One check-in. "changed" says whether something new went on screen.
static bool syncOnce(bool &changed) {
  static Want w; int before = switches; changed = false;
  if (!askSite(w)) return false;
  Hold *h = new Hold();
  if (strcmp(favId, w.fav)) { strcpy(favId, w.fav); prefs.putString("fav", favId); }
  bool mine = before != switches;                     // switched here while the question was on its way: this answer is out of date
  if (!mine) {
    if (w.rev != libraryRev) { libraryRev = w.rev; prefs.putInt("rev", w.rev); if (pick[0]) { pick[0] = 0; prefs.remove("pick"); } }
    want = w;
  }
  delete h;
  if (mine || !w.play[0] || !strcmp(w.play, playId)) return true;
  int at = 0; while (at < w.n && strcmp(w.list[at].id, w.play)) at++;
  if (at == w.n) return true;
  if (!isHere(w.play)) {
    if (asked) toast(any({"nom nom, fresh clip...", "unboxing your clip...", "ooh, incoming..."}), 60000);
    Fetch f = fetch(w, at, true);
    if (f != DONE) return f == NO_ROOM;
  }
  if (before == switches) changed = playClip(w.play);
  return true;
}
// Gets one more piece of the rest of the library. Returns false when there is nothing left to do.
static bool fetchAhead() {
  static uint32_t holdOff = 0;
  if (!past(holdOff)) return false;
  for (int i = 0; i < want.n; i++) {
    if (isHere(want.list[i].id)) continue;
    Fetch f = fetch(want, i, false);
    if (f == FAILED) holdOff = millis() + 5000;
    if (f != NO_ROOM) return f != FAILED;
  }
  return false;
}

// ---------------------------------------------------------------- first-time setup page

static WebServer web(80);
static DNSServer dns;
static const char PAGE[] PROGMEM = R"HTML(<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Add your phone</title>
<style>body{font:16px/1.5 ui-monospace,Menlo,Consolas,monospace;margin:0;padding:18px;background:#5b2be0;color:#1d1140}
main{max-width:420px;margin:0 auto;background:#fff8dc;border:3px solid #1d1140;box-shadow:6px 6px 0 #1d1140}header{padding:9px 14px;background:#ff5fc4;border-bottom:3px solid #1d1140;font-weight:700}
div{padding:16px}h1{font-size:22px;margin:0 0 6px}label{display:block;margin:18px 0 6px;font-weight:700}input{width:100%;box-sizing:border-box;font:inherit;padding:12px;border:3px solid #1d1140;border-radius:0;background:#fff;color:#1d1140}
button{width:100%;margin-top:24px;font:inherit;font-weight:700;padding:14px;border:3px solid #1d1140;background:#b8ff2e;color:#1d1140;box-shadow:4px 4px 0 #1d1140}p{margin:0 0 10px}small{display:block;margin-top:6px;color:#5d4f86}form+small{margin-top:20px}</style>
<main><header>add_phone.exe</header><div><h1>Add your phone</h1><p>Do this once. After that the keychain joins this phone’s hotspot by itself.</p>
<form method=post action=/save><label for=s>Hotspot name</label><input id=s name=s required maxlength=32 autocapitalize=off autocorrect=off autocomplete=off><small>On an iPhone this is the phone’s name, in Settings, General, About.</small>
<label for=p>Hotspot password</label><input id=p name=p required minlength=8 maxlength=63 autocapitalize=off autocorrect=off autocomplete=off><small>It’s in Settings, under Personal Hotspot.</small>%SITE%<button>Add this phone</button></form>
<small>On an iPhone, also turn on Maximize Compatibility on that page. The keychain can’t see the hotspot without it.</small></div></main>)HTML";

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
      web.send(200, "text/html; charset=utf-8", "<!doctype html><meta name=viewport content='width=device-width'><body style='font:17px/1.5 ui-monospace,Menlo,monospace;padding:28px;background:#fff8dc;color:#1d1140'><h1>Added</h1><p>Now turn on your hotspot and keep its settings page open. The keychain will connect by itself.</p>");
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
static void endSetup() { delay(20); web.stop(); dns.stop(); WiFi.softAPdisconnect(true); WiFi.mode(WIFI_OFF); codeUntil = 0; phoneAdded = closeSetup = false; setupMode = false; }

enum Join { NONE_NEAR, REFUSED, JOINED };
// One look around: joins the strongest hotspot it has saved. It tries the last phone's channel first, which is ten times
// quicker than looking everywhere.
static Join joinPhone() {
  static int lastChannel = 0;
  uint32_t t = millis();
  if (WiFi.getMode() != WIFI_STA) { WiFi.mode(WIFI_STA); WiFi.setSleep(true); WiFi.setAutoReconnect(false); }
  int net = -1, who = -1;
  for (int pass = lastChannel ? 0 : 1; pass < 2 && net < 0; pass++) {
    WiFi.scanDelete();
    int n = WiFi.scanNetworks(false, false, false, 120, pass ? 0 : lastChannel);
    for (int i = 0; i < n; i++) for (int k = 0; k < phoneCount; k++)
      if (loose(WiFi.SSID(i)) == loose(phones[k].name) && (net < 0 || WiFi.RSSI(i) > WiFi.RSSI(net))) { net = i; who = k; }
  }
  if (net < 0) { WiFi.scanDelete(); return NONE_NEAR; }
  String name = WiFi.SSID(net); uint8_t mac[6]; memcpy(mac, WiFi.BSSID(net), 6); int ch = lastChannel = WiFi.channel(net);
  WiFi.scanDelete();
  WiFi.begin(name.c_str(), phones[who].pass, ch, mac);
  for (int i = 0; i < 120 && WiFi.status() != WL_CONNECTED && WiFi.status() != WL_CONNECT_FAILED; i++) delay(100);
  bool ok = WiFi.status() == WL_CONNECTED;
  Serial.printf("[net] %s a saved phone, %lu ms\n", ok ? "joined" : "was refused by", millis() - t);
  if (!ok) WiFi.disconnect();
  return ok ? JOINED : REFUSED;
}

static uint32_t awayUntil = 0;                        // for testing: behave as if every hotspot is gone
static void network(void *) {
  uint32_t setupAt = 0, askedAt = 0, lookHard = millis() + LOOK_HARD, nextLook = 0, nextAsk = 0, patience = LOOK_ASKED;
  int refused = 0, misses = 0, noCode = 0; bool person = false, added = false;
  for (;;) {
    alive(NETWORK);
    if (setupMode) {
      dns.processNextRequest(); web.handleClient();
      if (phoneAdded) { endSetup(); person = false; added = asked = true; patience = LOOK_ADDED; note("ooh, a new phone!", "now turn on its hotspot", LOOK_ADDED); }
      else if (closeSetup || (millis() - setupAt > SETUP_LIMIT && !WiFi.softAPgetStationNum())) { endSetup(); lookHard = millis() + LOOK_HARD; }
      delay(5); continue;
    }
    if (wantSetup) { wantSetup = false; noteUntil = 0; online = false; site_.close(); crew.rest(); startSetup(); setupAt = millis(); continue; }
    if (!phoneCount || !site.length()) { delay(50); continue; }
    if (asked && !person) { person = true; askedAt = millis(); refused = 0; nextLook = nextAsk = millis(); lookHard = millis() + max(LOOK_HARD, patience); }

    if (awayUntil && !past(awayUntil)) { if (WiFi.status() == WL_CONNECTED) WiFi.disconnect(); } else awayUntil = 0;
    if (WiFi.status() != WL_CONNECTED) {
      if (online) { online = false; site_.close(); crew.rest(); lookHard = millis() + LOOK_HARD; nextLook = millis(); Serial.println("[net] hotspot gone, clips keep playing"); }
      if (nudge) { nudge = false; if (past(lookHard)) { lookHard = millis() + LOOK_NUDGED; nextLook = millis(); } }
      if (past(nextLook)) {
        Join j = awayUntil ? NONE_NEAR : joinPhone();
        if (j == JOINED) { online = true; refused = 0; nextAsk = millis(); continue; }
        if (j == REFUSED) refused++;
        bool hard = !past(lookHard);
        nextLook = millis() + (hard ? 500 : 45000);
        if (!hard) WiFi.mode(WIFI_OFF);               // between looks the radio is off: it is the biggest drain on the battery
      }
      if (person && (refused >= 3 || millis() - askedAt > patience)) {
        noteUntil = 0; if (showCode) closeCode();
        if (refused >= 3) note("that password is a no", "hold switch 2 twice to redo it"); else toast(any({"no hotspot, still cute", "no wifi, still a vibe"}), 4000);
        person = added = asked = false; patience = LOOK_ASKED;
      }
      if (!person) tidy();
      delay(30); continue;
    }

    if (past(nextAsk) || tellSite) {
      tellSite = false;
      bool changed, ok = syncOnce(changed);
      if (ok) { misses = 0; changeKey(); } else misses++;
      if (person && (ok || misses >= 3)) {
        noteUntil = 0;
        if (added && ok) askCode();                   // straight on to the website
        else toast(!ok ? "website's napping, try later" : changed ? any({"ooh, shiny!", "new look, who dis?", "slay, got it!"}) : any({"all synced, still cute", "nothing new, still iconic", "up to date, bestie"}), 2500);
        person = added = asked = false; patience = LOOK_ASKED;
      }
      if (misses >= 3) { misses = 0; WiFi.disconnect(); continue; }                  // connected, but nothing gets through: join again
      if (changed && showCode) closeCode();
      nextAsk = millis() + (changed ? 0 : !ok ? 1000 : showCode ? 2000 : want.poll * 1000);   // after a change it checks in at once, to say so
      continue;
    }
    if (wantCode) {
      if (getCode()) { noCode = 0; nextAsk = millis() + 2000; }   // someone is about to type it
      else if (++noCode >= 3) { noCode = 0; closeCode(); toast("website's napping, try later", 3000); }
      else delay(500);
      continue;
    }
    bool more = fetchAhead(); stayAwake(more || pageOpen);
    if (!more && !tidy()) delay(30); else delay(5);
  }
}

// ---------------------------------------------------------------- switches, USB commands, start-up

static void reconnect() { asked = true; toast(online ? any({"sniffing for new clips...", "anything new for me?", "checking the vibes..."}) : any({"looking for your hotspot...", "where's my hotspot human?"}), LOOK_ASKED + 5000); }

// Switches clips from here. Everything it needs is already on the keychain, and the website hears about it when it can.
static bool jump(const char *id) {
  Hold h;
  if (!playClip(id)) return false;
  switches = switches + 1; tellSite = true; strcpy(pick, playId); pickRev = libraryRev; prefs.putString("pick", pick);
  return true;
}
// Goes along the clips in the page's order, round and round, leaving out any that have not arrived yet.
static void step(int by) {
  static char said[24]; char ids[MAX_LIST][17]; int n = 0, at = 0;
  { Hold h; for (auto &id : order) if (id[0] && isHere(id)) strcpy(ids[n++], id);
    if (!n) for (auto &s : shelf) if (s.c.id[0] && s.done == s.c.size && n < MAX_LIST) strcpy(ids[n++], s.c.id); }
  if (!n) return toast("no clips yet. send me one!", 3000);
  while (at < n && strcmp(ids[at], playId)) at++;
  if (n == 1 && !at) return toast("i only know one clip", 2500);
  int to = at == n ? 0 : ((at + by) % n + n) % n;
  if (to == at) to = (at + (by < 0 ? n - 1 : 1)) % n;
  if (jump(ids[to])) { snprintf(said, sizeof said, "%d of %d", to + 1, n); toast(said, 1000); }
}
// Swaps between the favorite and whatever was on before it.
static void swap() {
  const char *to = favId[0] && strcmp(playId, favId) && isHere(favId) ? favId : lastId;
  char id[17]; strcpy(id, to);
  if (!id[0] || !strcmp(id, playId) || !isHere(id)) return toast(favId[0] ? "your fave is all i've got" : "star a clip first, bestie", 3000);
  if (jump(id)) toast(!strcmp(id, favId) ? any({"the favorite child", "your fave, obviously"}) : "back to the other one", 1500);
}
// The page's code. Again while it shows: the code for adding a phone.
static void codes() {
  noteUntil = 0;
  if (setupMode) { if (running(codeUntil)) closeSetup = true; else startTimer(codeUntil, SETUP_CODE); }
  else if (showCode || !phoneCount || !site.length()) { closeCode(); wantSetup = true; }
  else askCode();
}
// A tap closes a code. Otherwise switch 1 goes back a clip and switch 2 goes on one. Two quick ones on either go to the
// favorite, and more than that is someone in a hurry: as many clips further.
static void tapped(int which, int n) {
  noteUntil = 0;
  Serial.printf("[switch] %d, %d\n", which, n);
  if (!online) nudge = true;
  if (setupMode && (running(codeUntil) || !playId[0])) closeSetup = true;
  else if (running(codeUntil)) closeCode();
  else if (n == 2 && favId[0]) swap();
  else step(which == 1 ? -n : n);
}
static void restart() { prefs.putBool("again", true); Serial.println("[switch] both, restarting"); delay(100); ESP.restart(); }

static uint32_t pushed[2] = {0, 0}, testWake = 0;     // for testing: a switch pressed over USB, until this time
static void push(int which, uint32_t ms) {            // pulls the pin down from inside, just like the switch does from outside
  for (int k = 0; k < 2; k++) if (which & (1 << k)) { pinMode(k ? SWITCH_2 : SWITCH_1, INPUT_PULLDOWN); pushed[k] = (millis() + ms) | 1; }
  testWake = 8000;                                    // and nobody may be there to wake it up again
}
static void letGo() { for (int k = 0; k < 2; k++) if (pushed[k] && past(pushed[k])) { pushed[k] = 0; pinMode(k ? SWITCH_2 : SWITCH_1, INPUT_PULLUP); } }

// Sleep is as off as it gets with a switch that can turn it on again: only the part of the chip that watches it stays on. Coming back
// is a fresh start, and the clip comes from the shelf, so it is there in about a second.
static void goToSleep(uint32_t wakeAfter = 0) {
  Serial.println("[switch] 1 held, off");
  if (lcdOk) {
    lcd.clearClipRect(); nightNight();
    lcd.fillScreen(TFT_BLACK); lcd.sleep();
  }
  for (int i = 0; i < 6000 && !digitalRead(SWITCH_1); i++) { delay(10); letGo(); }   // still down would start it straight away
  delay(50);
  xSemaphoreTakeRecursive(shelfLock, pdMS_TO_TICKS(1000));                 // not in the middle of saving something
  esp_wifi_stop();
  if (sc.bl >= 0) { gpio_hold_en((gpio_num_t)sc.bl); gpio_deep_sleep_hold_en(); }   // keeps the light off
  rtc_gpio_pullup_en((gpio_num_t)SWITCH_1); rtc_gpio_pulldown_dis((gpio_num_t)SWITCH_1);
  esp_sleep_pd_config(ESP_PD_DOMAIN_RTC_PERIPH, ESP_PD_OPTION_ON);
  esp_sleep_enable_ext0_wakeup((gpio_num_t)SWITCH_1, 0);
  if (wakeAfter) esp_sleep_enable_timer_wakeup(wakeAfter * 1000ULL);
  esp_deep_sleep_start();
}

// A timer looks at the switches every 5 ms and notes each change with its time. Drawing a frame of a busy clip takes longer
// than a quick tap, so looking between frames missed some.
struct Press { int down; uint32_t t; };                // 1 and 2 for the switches, 3 for both, 0 for neither
static QueueHandle_t presses;
static void watchSwitches(void *) {
  static int raw = 0, now = -1; static uint32_t since = 0;
  uint32_t t = millis();
  letGo();
  int r = (digitalRead(SWITCH_1) ? 0 : 1) | (digitalRead(SWITCH_2) && digitalRead(BOOT) ? 0 : 2);
  if (r != raw) { raw = r; since = t; }
  else if (r != now && t - since > 20) { now = r; Press p = {r, since}; xQueueSend(presses, &p, 0); }
}
static void startSwitches() {
  presses = xQueueCreate(32, sizeof(Press));
  esp_timer_create_args_t a = {}; a.callback = watchSwitches; a.name = "switches"; a.skip_unhandled_events = true;
  esp_timer_handle_t timer; ESP_ERROR_CHECK(esp_timer_create(&a, &timer)); ESP_ERROR_CHECK(esp_timer_start_periodic(timer, 5000));
}

// A press counts on letting go, a hold as soon as it is long enough. Restarting waits for letting go, because BOOT means
// something else while it starts.
//   switch 1: previous clip, held for off     switch 2: next clip, held for the code     either, twice: the favorite
//   both held: restart
static void readSwitches() {
  static int now = -1, seen = 0, clicks = 0, who = 0; static uint32_t began = 0, last = 0; static bool held = false;
  auto done = []() { if (clicks) { int n = clicks; clicks = 0; tapped(who, n); } };
  auto holding = [](uint32_t t) {
    if (now <= 0 || now != seen || held || t - began <= HOLD) return;
    held = true; clicks = 0;
    if (now == 1) goToSleep(testWake);
    else if (now == 2) { Serial.println("[switch] 2, held"); codes(); }
    else toast("let go, i'll reboot", 60000);
  };
  Press p;
  while (xQueueReceive(presses, &p, 0)) {
    if (now < 0) { if (!p.down) now = 0; continue; }  // down since it started, like the press that woke it up: not meant for us
    holding(p.t);
    if (!now) { if (p.t - last > CLICK_GAP) done(); began = p.t; seen = 0; held = false; }
    if ((seen | p.down) == 3 && seen != 3) { began = p.t; held = false; }
    seen |= p.down; now = p.down;
    if (now) continue;
    if (seen == 3) { if (held) restart(); clicks = 0; }
    else if (!held) {
      if (who != seen) done();
      who = seen; clicks++; last = p.t;
      if (!favId[0] || running(codeUntil)) { clicks = 0; tapped(who, 1); }   // no second tap to wait for
    }
  }
  uint32_t t = millis();
  holding(t);
  if (!now && t - last > CLICK_GAP) done();
}
static void info() {
  Serial.printf("[info] id=%s name=%s serial=%s site=%s phones=%d screen=%s %dx%d %s\n", deviceId.c_str(), myName[0] ? myName : "(none yet)", mySerial[0] ? mySerial : "(none yet)", site.length() ? site.c_str() : "(not set)",
                phoneCount, sc.driver, sc.w, sc.h, lcdOk ? "running" : "not running");
  Hold h; bool used[256]; usedBlocks(used); int saved = 0, spare = 0; for (auto &s : shelf) saved += s.c.id[0] && s.done == s.c.size; for (int b = 0; b < blockCount; b++) spare += !used[b];
  Serial.printf("[info] %s, playing=%s favorite=%s last=%s, %d clips saved, %d of %d blocks free, connections=%u, free ram %u, free psram %u\n", online ? "online" : "offline",
                playId[0] ? playId : "nothing", favId[0] ? favId : "none", lastId[0] ? lastId : "none", saved, spare, blockCount, site_.opened, ESP.getFreeHeap(), ESP.getFreePsram());
  Serial.printf("[info] up %lu s, last restart reason %d, longest pause: screen %lu ms, network %lu ms\n", millis() / 1000, esp_reset_reason(), longest[SCREEN], longest[NETWORK]);
}
// For finding out how a switch was wired: which free pins are joined to GND or to 3V3 at this moment.
static void pins() {
  static const int8_t GPIO[] = {1, 2, 3, 4, 5, 6, 43, 44, 7, 8, 9};      // D0 to D10 on the XIAO
  String said;
  for (int d = 0; d < 11; d++) {
    int g = GPIO[d]; bool screen = false, button = g == SWITCH_1 || g == SWITCH_2;
    for (int p : {(int)sc.sck, (int)sc.mosi, (int)sc.dc, (int)sc.cs, (int)sc.rst, (int)sc.bl}) screen |= p == g;
    if (screen) continue;
    pinMode(g, INPUT_PULLUP); delay(1); bool up = digitalRead(g);
    pinMode(g, INPUT_PULLDOWN); delay(1); bool down = digitalRead(g);
    pinMode(g, button ? INPUT_PULLUP : INPUT);
    said += " D" + String(d) + (!up ? "=GND" : down ? "=3V3" : "=open");
  }
  Serial.printf("[pins]%s\n", said.c_str());
}
static void command(String s) {
  s.trim();
  if (s == "info") info();
  else if (s == "pins") pins();
  else if (s.startsWith("tap ")) tapped(s.substring(4).toInt() == 1 ? 1 : 2, max(1, (int)s.substring(6).toInt()));
  else if (s == "code") codes();
  else if (s == "hold") restart();
  else if (s == "sleep") goToSleep();
  else if (s.startsWith("sleep ")) goToSleep(s.substring(6).toInt() * 1000);
  else if (s.startsWith("push ")) push(s.substring(5).toInt(), s.substring(7).toInt());
  else if (s.startsWith("away ")) { awayUntil = (millis() + s.substring(5).toInt() * 1000) | 1; Serial.println("[usb] pretending there is no hotspot"); }
  else if (s == "forget phones") { prefs.remove("phones"); ESP.restart(); }
  else if (s == "reset everything") { prefs.putBool("wipe", true); Serial.println("[usb] erasing everything"); delay(100); ESP.restart(); }
  else if (s.startsWith("site ")) { site = s.substring(5); site.trim(); prefs.putString("site", site); site_.close(); crew.rest(); asked = true; info(); }
  else if (s.startsWith("screen ")) {
    // screen <driver> <w> <h> <round> <sck> <mosi> <dc> <cs> <rst> <bl> <invert> <bgr> <rotation> <offx> <offy> <mhz>   (GPIO numbers, -1 = not wired)
    ScreenConfig c; int v[15];
    int n = sscanf(s.c_str(), "screen %11s %d %d %d %d %d %d %d %d %d %d %d %d %d %d %d", c.driver, v, v + 1, v + 2, v + 3, v + 4, v + 5, v + 6, v + 7, v + 8, v + 9, v + 10, v + 11, v + 12, v + 13, v + 14);
    if (n != 16 || (strcmp(c.driver, "none") && !Screen::known(c.driver))) { Serial.println("[screen] not understood"); return; }
    c.w = v[0]; c.h = v[1]; c.round = v[2]; c.sck = v[3]; c.mosi = v[4]; c.dc = v[5]; c.cs = v[6]; c.rst = v[7]; c.bl = v[8]; c.invert = v[9]; c.bgr = v[10]; c.rotation = v[11]; c.offx = v[12]; c.offy = v[13]; c.mhz = v[14];
    prefs.putBytes("screen", &c, sizeof c); Serial.println("[screen] saved, restarting"); delay(200); ESP.restart();
  } else if (s.length()) Serial.println("[usb] commands: info, pins, tap <1 or 2> <times>, code, hold, sleep <seconds>, push <1, 2 or 3 for both> <ms>, away <seconds>, forget phones, reset everything, site <address>, screen <...>");
}

#ifdef SELFTEST
#include "../test/selftest.h"
#endif

static String secret(int bytes) {
  WiFi.mode(WIFI_STA);                                // the hardware random numbers are only truly random with the radio on
  uint8_t r[16]; esp_fill_random(r, sizeof r); char k[33];
  for (int i = 0; i < bytes; i++) sprintf(k + i * 2, "%02x", r[i]);
  WiFi.mode(WIFI_OFF); return k;
}
// Back to how it was when new, apart from how the screen is wired. Runs before anything else has started. If the power
// goes halfway it starts over, because "wipe" is the last thing to go.
static void wipe() {
  message("forgetting everything...", "don't pull the plug", "");
  const esp_partition_t *clips = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, (esp_partition_subtype_t)0x40, nullptr);
  bool ok = clips && esp_partition_erase_range(clips, 0, clips->size) == ESP_OK;
  for (int i = 0; i < MAX_SAVED; i++) { char k[4]; snprintf(k, sizeof k, "c%d", i); if (prefs.isKey(k)) prefs.remove(k); }
  for (const char *k : {"phones", "play", "last", "fav", "pick", "rev", "again", "order", "name", "serial"}) if (prefs.isKey(k)) prefs.remove(k);
  prefs.putString("ap", secret(5)); prefs.putString("next", secret(16));
  if (ok) prefs.remove("wipe");
  Serial.printf("[start] wiped, %s\n", ok ? "ok" : "but the clips could not be erased");
}

void setup() {
  // Messages for a computer must never hold up the keychain. Not 0: the USB code counts this down before checking it, so
  // 0 means about 49 days, and whoever was printing froze once a computer had stopped listening.
  Serial.setTxBufferSize(1024); Serial.begin(115200); Serial.setTxTimeoutMs(5);
  rtc_gpio_deinit((gpio_num_t)SWITCH_1);              // it was lent to the part that stays awake
  for (int b : {SWITCH_1, SWITCH_2, BOOT}) pinMode(b, INPUT_PULLUP);
  prefs.begin("keychain");
  uint64_t mac = ESP.getEfuseMac(); uint8_t *b = (uint8_t *)&mac; char id[13];
  snprintf(id, sizeof id, "%02x%02x%02x%02x%02x%02x", b[0], b[1], b[2], b[3], b[4], b[5]); deviceId = id;
  if (!prefs.isKey("key")) { prefs.putString("ap", secret(5)); prefs.putString("key", secret(16)); }
  if (prefs.getBytesLength("screen") == sizeof sc) prefs.getBytes("screen", &sc, sizeof sc);
  if (sc.bl < 0 && sc.sck != LIGHT && sc.mosi != LIGHT && sc.dc != LIGHT && sc.cs != LIGHT && sc.rst != LIGHT) sc.bl = LIGHT;   // harmless if nothing is wired there
  if (sc.bl >= 0) { gpio_hold_dis((gpio_num_t)sc.bl); gpio_deep_sleep_hold_dis(); }
  lcdOk = sc.driver[0] && strcmp(sc.driver, "none") && lcd.start(sc);
  if (prefs.getBool("wipe", false)) wipe();
  strlcpy(deviceKey, prefs.getString("key").c_str(), sizeof deviceKey); apPass = prefs.getString("ap"); site = prefs.getString("site", SITE_URL);
#ifdef SELFTEST
  prefs.end(); prefs.begin("selftest"); prefs.clear();   // real phones and settings are left alone
#endif
  startSwitches();
  openShelf(); loadPhones(); crew.start(site_, HELPERS);
  libraryRev = pickRev = prefs.getInt("rev", -1); strlcpy(pick, prefs.getString("pick", "").c_str(), sizeof pick);
  strlcpy(myName, prefs.getString("name", "").c_str(), sizeof myName); strlcpy(mySerial, prefs.getString("serial", "").c_str(), sizeof mySerial);
  if (prefs.getBytesLength("order") == sizeof order) prefs.getBytes("order", order, sizeof order);
  if (!phoneCount) wantSetup = true;
  if (prefs.getBool("again", false)) { prefs.remove("again"); if (phoneCount) reconnect(); }
  else if (esp_reset_reason() == ESP_RST_DEEPSLEEP) toast(any({"i'm up, i'm up", "good morning, sunshine", "back from the void"}), 3000);
  delay(300); Serial.println("\n[start] keychain screen"); info();
#ifdef SELFTEST
  xTaskCreatePinnedToCore(selftest, "selftest", 16384, nullptr, 1, nullptr, 0); return;
#endif
  xTaskCreatePinnedToCore(network, "network", 16384, nullptr, 1, nullptr, 0);
}
void loop() {
  alive(SCREEN);
  static String line;
  while (Serial.available()) { char c = Serial.read(); if (c == '\n' || c == '\r') { command(line); line = ""; } else if (line.length() < 200) line += c; }
  readSwitches(); player();
}
