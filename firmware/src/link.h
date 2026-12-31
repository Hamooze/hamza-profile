#pragma once
// One connection to the website, kept open between questions. Setting up a secure connection takes the chip over a
// second, so doing it once instead of every time is most of what makes check-ins quick.
#include <Arduino.h>
#include <esp_http_client.h>
#include <functional>
#include <mbedtls/sha256.h>
#include <mbedtls/ssl.h>

// From ESP-IDF. Declared here because an Arduino header with the same file name hides the real one.
extern "C" esp_err_t esp_crt_bundle_attach(void *conf);

// Setting up a secure connection from nothing keeps the chip busy for almost three seconds. Two things make the next ones to the
// same website quick, and are remembered here: the keys agreed on last time, which the website often lets us carry on
// from, and the certificate that was checked, so that the very same one is not checked again. The library has no setting
// for either, so the linker sends it through here (see --wrap in platformio.ini).
static SemaphoreHandle_t knownLock = xSemaphoreCreateMutex();
static mbedtls_ssl_session known; static String knownHost, checkedHost; static uint8_t checked[32];
struct Known { Known() { xSemaphoreTake(knownLock, portMAX_DELAY); } ~Known() { xSemaphoreGive(knownLock); } };

extern "C" int __real_mbedtls_ssl_handshake(mbedtls_ssl_context *ssl);
extern "C" int __wrap_mbedtls_ssl_handshake(mbedtls_ssl_context *ssl) {
  if (ssl->state == MBEDTLS_SSL_HANDSHAKE_OVER || !ssl->hostname) return __real_mbedtls_ssl_handshake(ssl);
  if (ssl->state == MBEDTLS_SSL_HELLO_REQUEST) {
    // The website takes the first kind of key we name. Left alone, that is the biggest there is, which takes the chip many times longer.
    static const mbedtls_ecp_group_id KEYS[] = {MBEDTLS_ECP_DP_SECP256R1, MBEDTLS_ECP_DP_CURVE25519, MBEDTLS_ECP_DP_SECP384R1, MBEDTLS_ECP_DP_NONE};
    mbedtls_ssl_conf_curves((mbedtls_ssl_config *)ssl->conf, KEYS);
    Known k; if (knownHost == ssl->hostname) mbedtls_ssl_set_session(ssl, &known);
  }
  int e = __real_mbedtls_ssl_handshake(ssl);
  if (e == MBEDTLS_ERR_SSL_WANT_READ || e == MBEDTLS_ERR_SSL_WANT_WRITE) return e;
  Known k; mbedtls_ssl_session_free(&known); mbedtls_ssl_session_init(&known);     // if it went wrong, the next one starts from nothing
  knownHost = !e && !mbedtls_ssl_get_session(ssl, &known) ? ssl->hostname : "";
  return e;
}
typedef int (*Verify)(void *, mbedtls_x509_crt *, int, uint32_t *);
extern "C" int __real_mbedtls_x509_crt_verify_restartable(mbedtls_x509_crt *, mbedtls_x509_crt *, mbedtls_x509_crl *, const mbedtls_x509_crt_profile *, const char *, uint32_t *, Verify, void *, mbedtls_x509_crt_restart_ctx *);
extern "C" int __wrap_mbedtls_x509_crt_verify_restartable(mbedtls_x509_crt *crt, mbedtls_x509_crt *ca, mbedtls_x509_crl *crl, const mbedtls_x509_crt_profile *profile, const char *host, uint32_t *flags, Verify f, void *arg, mbedtls_x509_crt_restart_ctx *rs) {
  uint8_t sum[32]; bool summed = host && !mbedtls_sha256_ret(crt->raw.p, crt->raw.len, sum, 0);
  if (summed) { Known k; if (checkedHost == host && !memcmp(sum, checked, sizeof sum)) { *flags = 0; return 0; } }
  int e = __real_mbedtls_x509_crt_verify_restartable(crt, ca, crl, profile, host, flags, f, arg, rs);
  if (summed && !e && !*flags) { Known k; checkedHost = host; memcpy(checked, sum, sizeof sum); }
  return e;
}
// One at a time. Setting up is nearly all thinking, so two at once would not be quicker, and the chip needs a breather in
// between: it restarts when it gets none for five seconds.
static SemaphoreHandle_t gate = xSemaphoreCreateBinary(); static bool gateOpen = xSemaphoreGive(gate);

struct Link {
  typedef std::function<bool(const uint8_t *, int)> Sink;
  esp_http_client_handle_t h = nullptr;
  Sink sink; int wanted = 200; bool good = true, atGate = false; volatile bool live = false; uint32_t opened = 0;

  static esp_err_t event(esp_http_client_event_t *e) {
    Link *l = (Link *)e->user_data;
    if (e->event_id == HTTP_EVENT_ON_CONNECTED) { l->opened++; l->live = true; l->through(); }
    if (e->event_id == HTTP_EVENT_ON_DATA && l->good && l->sink && esp_http_client_get_status_code(e->client) == l->wanted) l->good = l->sink((const uint8_t *)e->data, e->data_len);
    return ESP_OK;
  }
  void through() { if (atGate) { atGate = false; xSemaphoreGive(gate); } }
  void close() { live = false; if (h) { esp_http_client_cleanup(h); h = nullptr; } }

  // Returns the website's status number, or 0 if it could not be reached. Data only goes to the sink if the status is
  // the wanted one.
  int ask(const String &url, const String &auth, const char *body, int want, Sink to, const char *range = nullptr) {
    for (int attempt = 0; attempt < 2; attempt++) {
      bool reused = h;
      if (!h) {
        esp_http_client_config_t c = {};
        c.url = url.c_str(); c.timeout_ms = 8000; c.buffer_size = 4608; c.buffer_size_tx = 1024; c.crt_bundle_attach = esp_crt_bundle_attach;
        c.keep_alive_enable = true; c.disable_auto_redirect = true; c.event_handler = event; c.user_data = this;
        h = esp_http_client_init(&c);
        if (!h) return 0;
      }
      esp_http_client_set_url(h, url.c_str());
      esp_http_client_set_method(h, body ? HTTP_METHOD_POST : HTTP_METHOD_GET);
      esp_http_client_set_header(h, "Authorization", auth.c_str());
      if (body) esp_http_client_set_header(h, "Content-Type", "application/json"); else esp_http_client_delete_header(h, "Content-Type");
      if (range) esp_http_client_set_header(h, "Range", range); else esp_http_client_delete_header(h, "Range");
      esp_http_client_set_post_field(h, body, body ? strlen(body) : 0);
      wanted = want; good = true;
      bool got = false; sink = [&](const uint8_t *d, int n) { got = true; return to ? to(d, n) : true; };
      if (!reused) { xSemaphoreTake(gate, portMAX_DELAY); atGate = true; }
      esp_err_t e = esp_http_client_perform(h); through();
      int code = esp_http_client_get_status_code(h);
      sink = nullptr;
      if (e == ESP_OK && good) return code;
      close();
      if (e == ESP_ERR_HTTP_MAX_REDIRECT) return code;   // what the library makes of every answer but a yes: it did get one
      if (!reused || got || !good) return e == ESP_OK ? code : 0;   // an old connection may simply have expired: try once on a new one
    }
    return 0;
  }
};
