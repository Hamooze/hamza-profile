#pragma once
// Downloads a clip over several connections at once. The chip's network code never has more than 5.6 KB on its way per
// connection, so with a website 200 ms off one connection gets stuck at about 28 KB/s, however good the hotspot is.
#include <WiFi.h>
#include <esp_heap_caps.h>
#include "link.h"

extern "C" int mbedtls_platform_set_calloc_free(void *(*)(size_t, size_t), void (*)(void *));

class Crew {
 public:
  static const int MOST = 8;
  static const uint32_t PART = 112 * 1024, SMALL = 32 * 1024;
  typedef std::function<bool(const uint8_t *, uint32_t)> Keep;

  // The first helper borrows the connection that check-ins use, which is open already. Only one of the two is ever busy.
  void start(Link &main, int many) {
    // Every secure connection has 32 KB of buffers. The chip's own memory has no room for that many, the PSRAM does.
    mbedtls_platform_set_calloc_free([](size_t n, size_t size) -> void * {
      void *m = n * size >= 512 ? heap_caps_calloc(n, size, MALLOC_CAP_SPIRAM) : nullptr;
      return m ? m : heap_caps_calloc(n, size, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    }, heap_caps_free);
    lock = xSemaphoreCreateMutex(); todo = xQueueCreate(MOST + 2, sizeof(Part *)); back = xQueueCreate(MOST + 2, sizeof(Part *));
    for (int i = 0; i < min(many, MOST) + 2; i++) if (!(parts[i].mem = (uint8_t *)ps_malloc(PART))) break; else count = i + 1;
    for (int i = 0; i < min(many, MOST); i++) {
      Helper &h = helpers[i]; h.crew = this; h.link = i ? new Link() : &main; h.shared = !i;
      if (xTaskCreatePinnedToCore(work, "helper", 6656, &h, 1, nullptr, 0) != pdPASS) break;
      size = i + 1;
    }
  }
  // Opening them all takes several seconds, so that happens ahead of time. They stay open for as long as this keeps being called.
  void ready(const String &small, uint32_t ms) {     // small: any small file of the website
    xSemaphoreTake(lock, portMAX_DELAY); hello = small; xSemaphoreGive(lock);
    warmUntil = (millis() + ms) | 1;
  }
  void rest() { warmUntil = 0; }                     // until the next check-in: that goes first after a break
  bool isReady() { uint32_t t = warmUntil; return t && (int32_t)(t - millis()) > 0; }
  // Gets the bytes from "at" up to "to" and hands them over in order. "at" says how far it got. Returns the website's
  // status number: 206 when all is well, 0 if it could not be reached.
  int get(const String &from, const String &who, uint32_t &at, uint32_t to, Keep keep) {
    if (!count || !size) return 0;
    // Everyone gets the same number of equal parts, as few as possible, because the website takes a moment to start on each.
    // If some connections are still opening the parts are small, so that there is something left for the late ones.
    uint32_t next = at, all = to - at, many = open() + 1, rounds = (all + many * PART - 1) / (many * PART);
    uint32_t each = many < size ? SMALL : max(SMALL, (all + many * rounds - 1) / (many * rounds)); int out = 0, code = 206; bool good = true;
    url = from; auth = who; stop = false;
    for (;;) {
      for (int i = 0; i < count && good && next < to; i++) if (parts[i].state == FREE) {
        Part *p = &parts[i]; p->from = next; p->len = min(each, to - next); p->got = 0; p->state = OUT; next += p->len; out++;
        xQueueSend(todo, &p, portMAX_DELAY);
      }
      if (!out) break;
      Part *p; xQueueReceive(back, &p, portMAX_DELAY); out--; p->state = BACK;
      if (p->got != p->len) { if (good) code = p->code == 206 ? 0 : p->code; good = false; stop = true; }
      for (int i = 0; i < count; i++) {               // whatever comes next, which may have been waiting here for a while
        Part &q = parts[i]; if (q.state != BACK || q.from != at) continue;
        if (q.got && !keep(q.mem, q.got)) { good = false; stop = true; code = 0; at = to; break; }
        at += q.got; q.state = FREE; i = -1;
      }
    }
    for (int i = 0; i < count; i++) parts[i].state = FREE;
    return code;
  }
  uint32_t opened() { uint32_t n = 0; for (uint32_t i = 1; i < size; i++) n += helpers[i].link->opened; return n; }
  int open() { int n = 0; for (uint32_t i = 1; i < size; i++) n += helpers[i].link->live; return n; }

 private:
  enum State : uint8_t { FREE, OUT, BACK };
  struct Part { uint32_t from = 0, len = 0, got = 0; int code = 0; State state = FREE; uint8_t *mem = nullptr; };
  struct Helper { Crew *crew; Link *link; bool shared; };
  Part parts[MOST + 2]; Helper helpers[MOST]; int count = 0; uint32_t size = 0;
  QueueHandle_t todo, back; SemaphoreHandle_t lock;
  String url, auth, hello; volatile bool stop = false; volatile uint32_t warmUntil = 0;

  static bool here() {
#ifdef SELFTEST
    return WiFi.getMode() == WIFI_AP;                 // its website is on the board itself
#endif
    return WiFi.status() == WL_CONNECTED;
  }
  void fetch(Link &link, Part &p) {
    for (int tries = 0; tries < 2 && p.got < p.len && !stop && here(); tries++) {   // one connection breaking is no reason to start over
      char range[40]; snprintf(range, sizeof range, "bytes=%u-%u", p.from + p.got, p.from + p.len - 1);
      p.code = link.ask(url, auth, nullptr, 206, [&](const uint8_t *d, int n) { if (stop || p.got + n > p.len) return false; memcpy(p.mem + p.got, d, n); p.got += n; return true; }, range);
      if (p.code && p.code != 206) return;
    }
  }
  void knock(Link &link) {
    xSemaphoreTake(lock, portMAX_DELAY); String to = hello; xSemaphoreGive(lock);
    link.ask(to, "", nullptr, 200, nullptr);
  }
  static void work(void *arg) {
    Helper &h = *(Helper *)arg; Crew &c = *h.crew; uint32_t again = 0, used = 0;
    for (;;) {
      if (!h.shared && !h.link->live) {               // it takes no work until it is connected
        if (!c.isReady() || !here() || (int32_t)(millis() - again) < 0) { h.link->close(); delay(200); continue; }
        again = millis() + 5000; c.knock(*h.link); used = millis(); continue;
      }
      Part *p;
      if (xQueueReceive(c.todo, &p, pdMS_TO_TICKS(200))) { p->code = 0; c.fetch(*h.link, *p); used = millis(); xQueueSend(c.back, &p, portMAX_DELAY); }
      else if (h.shared) continue;
      else if (!c.isReady() || !here()) h.link->close();
      else if (millis() - used > 60000) { c.knock(*h.link); used = millis(); }   // phones forget connections that stay quiet
    }
  }
};
