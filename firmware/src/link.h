#pragma once
// One connection to the website, kept open between questions. Setting up a secure connection takes the chip over a
// second, so doing it once instead of every time is most of what makes check-ins quick.
#include <Arduino.h>
#include <esp_http_client.h>
#include <functional>

// From ESP-IDF. Declared here because an Arduino header with the same file name hides the real one.
extern "C" esp_err_t esp_crt_bundle_attach(void *conf);

struct Link {
  typedef std::function<bool(const uint8_t *, int)> Sink;
  esp_http_client_handle_t h = nullptr;
  Sink sink; int wanted = 200; bool good = true; uint32_t opened = 0;

  static esp_err_t event(esp_http_client_event_t *e) {
    Link *l = (Link *)e->user_data;
    if (e->event_id == HTTP_EVENT_ON_CONNECTED) l->opened++;
    if (e->event_id == HTTP_EVENT_ON_DATA && l->good && l->sink && esp_http_client_get_status_code(e->client) == l->wanted) l->good = l->sink((const uint8_t *)e->data, e->data_len);
    return ESP_OK;
  }
  void close() { if (h) { esp_http_client_cleanup(h); h = nullptr; } }

  // Returns the website's status number, or 0 if it could not be reached. Data only goes to the sink if the status is
  // the wanted one.
  int ask(const String &url, const String &auth, const char *body, int want, Sink to, const char *range = nullptr) {
    for (int attempt = 0; attempt < 2; attempt++) {
      bool reused = h;
      if (!h) {
        esp_http_client_config_t c = {};
        c.url = url.c_str(); c.timeout_ms = 8000; c.buffer_size = 4096; c.buffer_size_tx = 1024; c.crt_bundle_attach = esp_crt_bundle_attach;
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
      esp_err_t e = esp_http_client_perform(h);
      int code = esp_http_client_get_status_code(h);
      sink = nullptr;
      if (e == ESP_OK && good) return code;
      close();
      if (!reused || got || !good) return e == ESP_OK ? code : 0;   // an old connection may simply have expired: try once on a new one
    }
    return 0;
  }
};
