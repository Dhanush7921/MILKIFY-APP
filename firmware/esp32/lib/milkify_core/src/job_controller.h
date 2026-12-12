// MILKIFY job controller: non-blocking finite-state machine for the water and
// powder mechanisms. Hardware independent (see Hal) so the safety logic is
// unit-tested on the host (tests/firmware-host). The ESP32 owns every
// deadline; the app is never needed for automatic OFF.
#pragma once
#include <stdint.h>
#include <string.h>
#include "calibration.h"

namespace mk {

enum Channel : uint8_t { CH_WATER1 = 0, CH_WATER2 = 1, CH_POWDER = 2, CH_COUNT = 3 };
enum class JobState : uint8_t { IDLE, VALIDATING, AWAIT_CONFIRM, RUNNING, VERIFYING, COMPLETED, STOPPED, REJECTED, TIMEOUT, FAULT };
enum class Mode : uint8_t { NONE, TIME, VOLUME, ROT, MASS };
enum class Ack : uint8_t { ACCEPTED, DONE, DUPLICATE, EXPIRED, INVALID, BUSY, INTERLOCK, UNAUTHORIZED, LIMIT, NOT_FITTED, FAULT_LATCHED, TIME_UNSYNCED, UNKNOWN_OP };
enum class PowderDriver : uint8_t { NONE, STEPPER, DC_RELAY };

const char* channelName(Channel c);
const char* stateName(JobState s);
const char* modeName(Mode m);
const char* ackName(Ack a);
bool parseChannel(const char* s, Channel& out);
bool parseMode(const char* s, Mode& out);
inline bool isActive(JobState s) { return s == JobState::VALIDATING || s == JobState::AWAIT_CONFIRM || s == JobState::RUNNING || s == JobState::VERIFYING; }

// Hardware abstraction implemented by hal_esp32 (and by a fake in host tests).
class Hal {
 public:
  virtual ~Hal() {}
  virtual uint64_t nowMs() = 0;               // monotonic
  virtual int64_t epochMs() = 0;              // wall clock, 0 if not synchronised
  virtual void setOutput(Channel ch, bool on, bool reverse) = 0;  // water relays / DC powder relay
  virtual void armAutoOff(Channel ch, uint32_t ms) = 0;           // independent hardware-timer OFF
  virtual void cancelAutoOff(Channel ch) = 0;
  virtual bool outputReadback(Channel ch) = 0;                    // pin level actually driven
  virtual int outputFeedback(Channel ch) = 0;                     // physical feedback: -1 unavailable
  virtual void stepperStart(uint32_t pulses, double hz, bool reverse) = 0;
  virtual void stepperStop() = 0;
  virtual uint32_t stepperDone() = 0;
  virtual bool stepperRunning() = 0;
  virtual bool estopActive() = 0;             // true when E-stop open/pressed or wiring broken
  virtual bool confirmPressedEdge() = 0;      // consumed press event of local confirm button
  virtual bool scaleValid() = 0;
  virtual double scaleGrams() = 0;
  virtual bool tempValid() = 0;
  virtual double tempC() = 0;
};

struct Calibration {
  double flow[2] = {10.0, 10.0};  // ml/s per water channel (editable example values)
  double gpr = 1.2;               // grams per auger revolution (example)
  double rpm = 60;                // auger rpm (stepper command speed / DC calibrated speed)
  double fsr = 200, micro = 16, gear = 1;
  double toff = 0;                // temperature offset C
  double sf = 0;                  // load-cell counts per gram (0 = uncalibrated)
  int32_t tare = 0;
  uint32_t ver = 0;
  int64_t ts = 0;
  char op[25] = "factory-example";
};

struct Limits {
  uint32_t waterMaxMs = 60000;    // firmware hard limits (config.h may lower)
  uint32_t powderMaxMs = 120000;
  double maxRotations = 100;
  double maxRpm = 200;
  uint32_t confirmWindowMs = 15000;
  uint32_t verifyMs = 300;
  double tempInterlockC = 60;     // reject water start above this reading (scald protection)
  uint8_t maxConcurrent = 1;      // exclusive operation by default
};

struct StartRequest {
  char id[33];
  int64_t ts;
  uint32_t ttl;
  Channel ch;
  Mode mode;
  double value;
  double rpm;       // 0 = use calibration
  bool reverse;     // powder maintenance reverse
  bool trustedTime; // request carries a time that may be compared with epoch
};

struct ChannelStatus {
  JobState st = JobState::IDLE;
  char job[33] = "";
  Mode mode = Mode::NONE;
  double target = 0;
  bool out = false;
  uint64_t startMs = 0, confirmDeadline = 0, verifyUntil = 0, endMs = 0;
  uint32_t durationMs = 0;   // planned run time
  uint32_t pulses = 0;       // stepper
  bool useStepper = false;
  bool reverse = false;
  bool measuredStop = false; // stop when scale increment reaches target
  double scaleStart = 0;
  double estRate = 0;        // estimate per ms (ml or g)
  const char* estUnit = "";
  const char* why = "";
  bool dirty = true;
};

class JobController {
 public:
  JobController(Hal& hal) : hal_(hal) {}
  void begin(bool abnormalReset, const char* resetReason);
  Ack start(const StartRequest& r, const char** detail);
  void stop(Channel ch, const char* why = "USER_STOP");
  void stopAll(const char* why = "USER_STOP");
  void tick();
  Ack clearFault();
  void latchFault(const char* code, const char* msg);

  bool faultLatched() const { return fault_; }
  const char* faultCode() const { return faultCode_; }
  const char* faultMsg() const { return faultMsg_; }
  bool anyActive() const;
  const ChannelStatus& status(Channel ch) const { return ch_[ch]; }
  ChannelStatus& mutableStatus(Channel ch) { return ch_[ch]; }
  uint32_t elapsedMs(Channel ch) const;
  uint32_t remainingMs(Channel ch) const;
  double estimate(Channel ch) const;
  bool measurement(Channel ch, double& out) const;

  bool requireLocalConfirm = true;
  bool requireTimeSync = true;
  bool waterFitted[2] = {true, true};
  PowderDriver powder = PowderDriver::STEPPER;
  Calibration cal;
  Limits lim;

  // Replay protection: remembers recently seen command ids.
  bool seen(const char* id) const;
  void remember(const char* id);

 private:
  void beginRun(Channel ch);
  void finishRun(Channel ch, JobState st, const char* why);
  void outputsOff(Channel ch);
  Hal& hal_;
  ChannelStatus ch_[CH_COUNT];
  bool fault_ = false;
  char faultCode_[24] = "";
  char faultMsg_[64] = "";
  static const int kSeen = 48;
  char seen_[kSeen][33] = {};
  int seenPos_ = 0;
};

}  // namespace mk
