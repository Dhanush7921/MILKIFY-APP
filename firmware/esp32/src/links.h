#pragma once
#include <Arduino.h>
#include "storage.h"

enum class Src : uint8_t { BLE = 0, MQTT = 1 };

struct InMsg {
  Src src;
  uint16_t len;
  char data[640];
};

namespace links {
void begin(const char* deviceId, uint32_t passkey, const NetConfig& net);
bool receive(InMsg& out);                  // next queued inbound command (main loop)
bool bleConnected();
bool bleAuthenticated();
void bleSend(const char* json);           // NDJSON framed notify, only to authenticated peer
void mqttPublish(const char* subtopic, const char* json, bool retain);
bool mqttConnected();
const char* wifiState();
int wifiRssi();
String wifiIp();
void restartNet(const NetConfig& net);    // apply new provisioning
void stopNet();
void loop();
}  // namespace links
