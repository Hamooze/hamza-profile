#pragma once
// The screen's type and wiring live in saved settings, so changing the screen needs no rebuild.
#include <LovyanGFX.hpp>
#include <Preferences.h>

struct ScreenConfig {
  char driver[12] = "none";
  int16_t w = 240, h = 240;
  int8_t round = 1, sck = 7, mosi = 9, dc = -1, cs = -1, rst = -1, bl = -1, invert = 1, bgr = 0, rotation = 0, offx = 0, offy = 0;
  uint8_t mhz = 40;
};

class Screen : public lgfx::LGFX_Device {
  lgfx::Bus_SPI bus;
  lgfx::Light_PWM light;
  static lgfx::Panel_Device *make(const char *d) {
    if (!strcmp(d, "gc9a01")) return new lgfx::Panel_GC9A01();
    if (!strcmp(d, "gc9107")) return new lgfx::Panel_GC9107();
    if (!strcmp(d, "st7789")) return new lgfx::Panel_ST7789();
    if (!strcmp(d, "st7735s")) return new lgfx::Panel_ST7735S();
    if (!strcmp(d, "ili9341")) return new lgfx::Panel_ILI9341();
    if (!strcmp(d, "st7796")) return new lgfx::Panel_ST7796();
    return nullptr;
  }
public:
  static bool known(const char *d) { auto p = make(d); bool ok = p; delete p; return ok; }
  bool start(const ScreenConfig &c) {
    lgfx::Panel_Device *panel = make(c.driver);
    if (!panel || c.dc < 0) return false;
    { auto b = bus.config();
      b.spi_host = SPI2_HOST; b.spi_mode = c.cs < 0 ? 3 : 0;   // screens without a CS pin need mode 3
      b.freq_write = c.mhz * 1000000UL; b.freq_read = 8000000; b.spi_3wire = true; b.use_lock = true;
      b.dma_channel = SPI_DMA_CH_AUTO; b.pin_sclk = c.sck; b.pin_mosi = c.mosi; b.pin_miso = -1; b.pin_dc = c.dc;
      bus.config(b); panel->setBus(&bus); }
    { auto p = panel->config();
      p.pin_cs = c.cs; p.pin_rst = c.rst; p.pin_busy = -1; p.panel_width = c.w; p.panel_height = c.h;
      p.offset_x = c.offx; p.offset_y = c.offy; p.readable = false; p.invert = c.invert; p.rgb_order = c.bgr; p.bus_shared = false;
      panel->config(p); }
    if (c.bl >= 0) {
      auto l = light.config(); l.pin_bl = c.bl; l.invert = false; l.freq = 12000; l.pwm_channel = 7;
      light.config(l); panel->setLight(&light);
    }
    setPanel(panel);
    if (!init()) return false;
    setRotation(c.rotation); setBrightness(160); fillScreen(TFT_BLACK);
    return true;
  }
};
