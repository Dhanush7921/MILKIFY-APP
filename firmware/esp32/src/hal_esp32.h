#pragma once
#include <Arduino.h>
#include "job_controller.h"

class Esp32Hal : public mk::Hal {
 public:
  void begin();
  void poll();  // sensors + input debouncing, call every loop
  uint64_t nowMs() override;
  int64_t epochMs() override;
  void setOutput(mk::Channel ch, bool on, bool reverse) override;
  void armAutoOff(mk::Channel ch, uint32_t ms) override;
  void cancelAutoOff(mk::Channel ch) override;
  bool outputReadback(mk::Channel ch) override;
  int outputFeedback(mk::Channel ch) override;
  void stepperStart(uint32_t pulses, double hz, bool reverse) override;
  void stepperStop() override;
  uint32_t stepperDone() override;
  bool stepperRunning() override;
  bool estopActive() override;
  bool confirmPressedEdge() override;
  bool scaleValid() override;
  double scaleGrams() override;
  bool tempValid() override;
  double tempC() override;

  // extra telemetry
  bool tempPresent() const { return tempPresent_; }
  uint32_t tempAgeMs();
  uint32_t scaleAgeMs();
  double tempRawC() const { return tempRaw_; }
  int32_t scaleRaw() const { return scaleRaw_; }
  bool scaleRawValid() const { return scaleRawOk_; }
  int estopState();  // -1 not fitted, 0 ok, 1 active
  double tempOffset = 0;
  double scaleFactor = 0;
  int32_t scaleTare = 0;

 private:
  int relayPin(mk::Channel ch);
  void writeRelay(int pin, bool on);
  bool tempPresent_ = false, tempOk_ = false;
  double tempRaw_ = NAN, tempC_ = NAN, lastTemp_ = NAN;
  uint32_t tempAt_ = 0, tempReqAt_ = 0;
  bool tempPending_ = false;
  int32_t scaleRaw_ = 0;
  bool scaleRawOk_ = false;
  uint32_t scaleAt_ = 0;
  bool confirmLast_ = true, confirmEdge_ = false;
  uint32_t confirmChangeAt_ = 0;
  int estopStable_ = 0;
  uint32_t estopChangeAt_ = 0;
};

void relayForceOffFromTimer(int pin);
