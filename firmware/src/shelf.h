#pragma once
// The clips saved on the keychain. Flash is handed out in 64 KB blocks, in any order, so nothing is wasted on gaps.
// The clip on screen is copied to PSRAM first, so its flash can be reused and switching never waits for the network.
#include <Arduino.h>
#include <Preferences.h>
#include <esp_partition.h>
#include <rom/crc.h>

static const uint32_t BLOCK = 65536, SECTOR = 4096;
static const int MAX_BLOCKS = 48, MAX_SAVED = 28, MAX_LIST = 24;

struct Clip { char id[17] = ""; uint32_t size = 0, crc = 0; };
struct Saved { Clip c; uint32_t done = 0, crcSoFar = 0; uint8_t block[MAX_BLOCKS] = {}; };   // done == size: all here
struct Playing { char id[17]; uint8_t *mem; uint32_t size; };

static Preferences prefs;
static const esp_partition_t *flash;
static int blockCount = 0;
static Saved shelf[MAX_SAVED];
static SemaphoreHandle_t shelfLock;
struct Hold { Hold() { xSemaphoreTakeRecursive(shelfLock, portMAX_DELAY); } ~Hold() { xSemaphoreGiveRecursive(shelfLock); } };

static char playId[17] = "", lastId[17] = "", favId[17] = "";   // on screen, on screen before that, and the favorite
static Playing *nextUp = nullptr;                                // handed from whoever switches clips to the player

static int blocksFor(uint32_t size) { return (size + BLOCK - 1) / BLOCK; }
static bool blockAllowed(int b) {
#ifdef SELFTEST
  return b > 0 && b != 48 && b != 49;                            // leaves real clips from the first firmware alone
#endif
  return true;
}
static void saveEntry(int i) {
  char k[4]; snprintf(k, sizeof k, "c%d", i);
  if (shelf[i].c.id[0]) prefs.putBytes(k, &shelf[i], sizeof(Saved)); else prefs.remove(k);
}
static int findSaved(const char *id) {
  if (id[0]) for (int i = 0; i < MAX_SAVED; i++) if (!strcmp(shelf[i].c.id, id)) return i;
  return -1;
}
static bool isHere(const char *id) { Hold h; int i = findSaved(id); return i >= 0 && shelf[i].done == shelf[i].c.size; }
static volatile bool untidy = true;                              // some unused blocks may still need wiping
static void forget(int i) { shelf[i] = Saved(); saveEntry(i); untidy = true; }
static void usedBlocks(bool *used) {
  for (int b = 0; b < blockCount; b++) used[b] = !blockAllowed(b);
  for (auto &s : shelf) if (s.c.id[0]) for (int k = 0; k < blocksFor(s.c.size); k++) used[s.block[k]] = true;
}
static bool isBlank(int b, uint32_t from = 0, uint32_t len = BLOCK) {
  static uint32_t buf[256];
  for (uint32_t at = from; at < from + len; at += sizeof buf) {
    if (esp_partition_read(flash, b * BLOCK + at, buf, sizeof buf) != ESP_OK) return false;
    for (uint32_t v : buf) if (v != 0xffffffff) return false;
  }
  return true;
}

static bool looksRight(const uint8_t *m, const Clip &c) {
  if (c.size < 24 || memcmp(m, "KCL1", 4)) return false;
  uint32_t total; memcpy(&total, m + 12, 4);
  uint16_t n; memcpy(&n, m + 8, 2);
  if (total != c.size || !n || 16u + n * 8u >= c.size) return false;
  uint64_t at = 16 + n * 8;
  for (int i = 0; i < n; i++) { uint32_t len; memcpy(&len, m + 16 + i * 8, 4); at += len; if (at > c.size) return false; }
  return at == c.size && crc32_le(0, m, c.size) == c.crc;
}

// The clip on screen and the one coming next each have a room of their own, both as big as a clip can get. Asking for just
// enough each time could leave gaps after a few long clips that the next one does not fit in.
static uint8_t *room[2] = {}; static bool taken[2] = {};
static void leaveRoom(uint8_t *m) { for (int i = 0; i < 2; i++) if (room[i] == m) __atomic_store_n(&taken[i], false, __ATOMIC_RELEASE); }
static uint8_t *takeRoom() {
  for (int tries = 0; tries < 100; tries++) {
    for (int i = 0; i < 2; i++) { bool no = false; if (room[i] && __atomic_compare_exchange_n(&taken[i], &no, true, false, __ATOMIC_ACQ_REL, __ATOMIC_RELAXED)) return room[i]; }
    if (Playing *missed = __atomic_exchange_n(&nextUp, (Playing *)nullptr, __ATOMIC_ACQ_REL)) { uint8_t *m = missed->mem; delete missed; return m; }   // nobody saw that one yet
    delay(5);                                                      // the player is just about to leave one
  }
  return nullptr;
}

// Puts a saved clip on screen. Works from either core and needs no network.
static bool playClip(const char *id) {
  Hold h;
  int i = findSaved(id);
  if (i < 0 || shelf[i].done != shelf[i].c.size) return false;
  Clip &c = shelf[i].c;
  uint8_t *m = takeRoom();
  if (!m) return false;
  bool ok = true;
  for (uint32_t at = 0; ok && at < c.size; at += BLOCK) ok = esp_partition_read(flash, shelf[i].block[at / BLOCK] * BLOCK, m + at, min(BLOCK, c.size - at)) == ESP_OK;
  if (!ok || !looksRight(m, c)) { Serial.printf("[shelf] %s is damaged, removed\n", c.id); leaveRoom(m); forget(i); return false; }
  Playing *p = new Playing; strcpy(p->id, c.id); p->mem = m; p->size = c.size;
  if (Playing *missed = __atomic_exchange_n(&nextUp, p, __ATOMIC_ACQ_REL)) { leaveRoom(missed->mem); delete missed; }
  if (strcmp(playId, id)) { if (playId[0]) strcpy(lastId, playId); strcpy(playId, c.id); prefs.putString("play", playId); prefs.putString("last", lastId); }
  return true;
}

// Makes a place for list[at], giving up only things that matter less: clips no longer in the library first, then the
// end of the list. What is on screen stays, so it is still there after a flat battery.
static int makeRoom(const Clip *list, int n, int at) {
  Hold h;
  int need = blocksFor(list[at].size);
  if (!list[at].size || need > MAX_BLOCKS) return -1;
  auto rankOf = [&](const Saved &s) { for (int k = 0; k < n; k++) if (!strcmp(list[k].id, s.c.id)) return k; return 1000; };
  auto mayGo = [&](const Saved &s) { return s.c.id[0] && strcmp(s.c.id, playId) && rankOf(s) > at; };
  // Checked before giving anything up: otherwise a clip that can never fit would push out one that does, over and over.
  { bool used[256]; usedBlocks(used); int could = 0; for (int b = 0; b < blockCount; b++) could += !used[b];
    for (auto &s : shelf) if (mayGo(s)) could += blocksFor(s.c.size);
    if (could < need) return -1; }
  for (;;) {
    bool used[256]; usedBlocks(used);
    int spare = 0, slot = -1; for (int b = 0; b < blockCount; b++) spare += !used[b];
    for (int i = 0; i < MAX_SAVED && slot < 0; i++) if (!shelf[i].c.id[0]) slot = i;
    if (spare >= need && slot >= 0) {
      Saved &s = shelf[slot] = Saved(); s.c = list[at];
      for (int pass = 0, k = 0; pass < 2 && k < need; pass++)          // blocks that are already blank first: they need no erasing
        for (int b = 0; b < blockCount && k < need; b++) if (!used[b] && isBlank(b, 0, 1024) == !pass) { s.block[k++] = b; used[b] = true; }
      saveEntry(slot); return slot;
    }
    int worst = -1;
    for (int i = 0; i < MAX_SAVED; i++) if (mayGo(shelf[i]) && (worst < 0 || rankOf(shelf[i]) > rankOf(shelf[worst]))) worst = i;
    if (worst < 0) return -1;
    forget(worst);
  }
}

// Adds the next bytes of a download. Progress is saved after every full block, so it
// survives a flat battery. The block it was in the middle of is then wiped and started again. Goes through the chip's own
// memory, because saving straight from the PSRAM is several times slower.
static bool append(int i, const uint8_t *data, uint32_t len) {
  static uint8_t quick[8192];
  Saved &s = shelf[i];
  while (len) {
    uint32_t in = s.done % BLOCK, n = min(min(len, BLOCK - in), (uint32_t)sizeof quick), base = s.block[s.done / BLOCK] * BLOCK;
    if (!in && !isBlank(base / BLOCK) && esp_partition_erase_range(flash, base, BLOCK) != ESP_OK) return false;
    memcpy(quick, data, n);
    if (esp_partition_write(flash, base + in, quick, n) != ESP_OK) return false;
    s.crcSoFar = crc32_le(s.crcSoFar, quick, n); s.done += n; data += n; len -= n;
    if (s.done % BLOCK == 0) saveEntry(i);
  }
  return true;
}
// Erasing is what makes saving slow, so unused blocks are wiped ahead of time, a little at a time so playback stays smooth.
static bool tidy() {
  if (!untidy) return false;
  static int b = 0; static uint32_t at = 0;
  bool used[256]; { Hold h; usedBlocks(used); }
  if (b >= blockCount) { b = 0; at = 0; untidy = false; return false; }
  if (used[b] || (at == 0 && isBlank(b))) { b++; at = 0; return true; }
  { Hold h; usedBlocks(used); if (!used[b]) esp_partition_erase_range(flash, b * BLOCK + at, SECTOR); }
  at += SECTOR; if (at >= BLOCK) { b++; at = 0; }
  return true;
}

// The first firmware kept two clips in fixed halves. Brings them along so an update does not leave the screen empty.
static void upgrade() {
  if (!prefs.isKey("slot0") && !prefs.isKey("slot1")) return;
  int active = prefs.getInt("active", 0);
  Clip c[2]; uint8_t *m[2] = {};
  for (int n = 0; n < 2; n++) {                       // both are read before anything is written
    char k[8]; snprintf(k, sizeof k, "slot%d", n);
    if (prefs.getBytes(k, &c[n], sizeof(Clip)) == sizeof(Clip) && c[n].size && c[n].size <= 0x308000) m[n] = (uint8_t *)ps_malloc(c[n].size);
    if (m[n] && (esp_partition_read(flash, n * 0x308000, m[n], c[n].size) != ESP_OK || !looksRight(m[n], c[n]))) { free(m[n]); m[n] = nullptr; }
  }
  for (int n = 0; n < 2; n++) {
    char k[8]; snprintf(k, sizeof k, "slot%d", n);
    int i = m[n] ? makeRoom(&c[n], 1, 0) : -1;
    if (i >= 0 && append(i, m[n], c[n].size)) { saveEntry(i); if (n == active || !prefs.isKey("play")) prefs.putString("play", c[n].id); Serial.printf("[shelf] kept %s\n", c[n].id); }
    free(m[n]); if (prefs.isKey(k)) prefs.remove(k);
  }
  for (const char *k : {"active", "dlId", "dlSlot", "dlOff"}) if (prefs.isKey(k)) prefs.remove(k);
}

static void openShelf() {
  shelfLock = xSemaphoreCreateRecursiveMutex();
  flash = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, (esp_partition_subtype_t)0x40, nullptr);
  if (!flash) { Serial.println("[shelf] no room for clips on this chip"); return; }
  blockCount = min<int>(flash->size / BLOCK, 255);
  for (int i = 0; i < MAX_SAVED; i++) {
    char k[4]; snprintf(k, sizeof k, "c%d", i);
    if (prefs.isKey(k) && prefs.getBytes(k, &shelf[i], sizeof(Saved)) != sizeof(Saved)) shelf[i] = Saved();
  }
#ifndef SELFTEST
  upgrade();
#endif
  for (auto &r : room) if (!(r = (uint8_t *)ps_malloc(MAX_BLOCKS * BLOCK))) Serial.println("[shelf] not enough memory for clips");
  strlcpy(favId, prefs.getString("fav", "").c_str(), sizeof favId);
  strlcpy(lastId, prefs.getString("last", "").c_str(), sizeof lastId);
  String id = prefs.getString("play", "");
  if (playClip(id.c_str()) || playClip(favId)) return;
  for (auto &s : shelf) if (s.c.id[0] && playClip(String(s.c.id).c_str())) return;
}
