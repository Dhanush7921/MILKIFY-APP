// Minimal bit-banged HX711 driver (channel A, gain 128). Enabled only with HX711_ENABLED.
#pragma once
#include <Arduino.h>
class Hx711 {
 public:
  Hx711(int dout, int sck) : dout_(dout), sck_(sck) {}
  void begin() { pinMode(dout_, INPUT); pinMode(sck_, OUTPUT); digitalWrite(sck_, LOW); }
  bool ready() { return digitalRead(dout_) == LOW; }
  int32_t read() {
    uint32_t v = 0;
    portDISABLE_INTERRUPTS();
    for (int i = 0; i < 24; i++) {
      digitalWrite(sck_, HIGH); delayMicroseconds(1);
      v = (v << 1) | (digitalRead(dout_) ? 1 : 0);
      digitalWrite(sck_, LOW); delayMicroseconds(1);
    }
    digitalWrite(sck_, HIGH); delayMicroseconds(1); digitalWrite(sck_, LOW);  // gain 128
    portENABLE_INTERRUPTS();
    if (v & 0x800000) v |= 0xFF000000;  // sign extend
    return (int32_t)v;
  }
 private:
  int dout_, sck_;
};
