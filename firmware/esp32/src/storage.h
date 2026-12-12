#pragma once
#include <Arduino.h>
#include "job_controller.h"

struct NetConfig {
  char ssid[33] = "";
  char pass[64] = "";
  char url[121] = "";     // wss://host/mqtt
  char secret[65] = "";   // per-device credential issued by the backend
  bool valid() const { return ssid[0] && url[0] && secret[0]; }
};

namespace storage {
void begin();
bool loadCalibration(mk::Calibration& c);   // false => defaults kept (CRC mismatch or empty)
bool saveCalibration(const mk::Calibration& c);
bool loadNet(NetConfig& n);
bool saveNet(const NetConfig& n);
void clearNet();
uint32_t blePasskey();                       // random 6-digit passkey generated on first boot
float benchTargetC();
void setBenchTargetC(float c);
}  // namespace storage
