/**
 * MILKIFY module registry. Each hardware module declares its interface,
 * firmware driver location and validation status. Modules that are not
 * fitted/validated stay DISABLED in the UI and firmware (no simulated data).
 */
export type ModuleStatus = 'active' | 'optional' | 'planned';

export interface ModuleDescriptor {
  id: string;
  name: string;
  status: ModuleStatus;
  firmwareDriver: string; // path in firmware/esp32
  configFlag?: string; // compile-time flag in firmware config.h
  provides: string[];
  validation: string; // what must be validated before enabling for real use
}

export const MODULES: readonly ModuleDescriptor[] = [
  { id: 'water-relay', name: 'Water valve/pump x2 (2-ch relay)', status: 'active', firmwareDriver: 'src/hal_esp32.cpp', configFlag: 'WATER1_RELAY_PIN / WATER2_RELAY_PIN', provides: ['water1', 'water2'], validation: 'Bench flow calibration per channel, relay polarity and flyback protection' },
  { id: 'ds18b20', name: 'DS18B20 temperature (bench)', status: 'active', firmwareDriver: 'src/hal_esp32.cpp', configFlag: 'TEMP_DS18B20_PIN', provides: ['temperature'], validation: 'Offset vs reference thermometer; plausibility' },
  { id: 'powder-stepper', name: 'Auger stepper (STEP/DIR driver)', status: 'optional', firmwareDriver: 'src/hal_esp32.cpp', configFlag: 'POWDER_DRIVER=POWDER_STEPPER', provides: ['powder'], validation: 'g/rev with surrogate powder, missed-step check' },
  { id: 'powder-dc', name: 'Auger DC motor via relay (time-based only)', status: 'optional', firmwareDriver: 'src/hal_esp32.cpp', configFlag: 'POWDER_DRIVER=POWDER_DC_RELAY', provides: ['powder'], validation: 'RPM calibration; rotations are estimates without feedback' },
  { id: 'hx711', name: 'HX711 load cell', status: 'optional', firmwareDriver: 'src/hx711.h', configFlag: 'HX711_ENABLED', provides: ['scale'], validation: 'Tare, span with traceable weights, drift' },
  { id: 'estop', name: 'Emergency-stop input (monitor)', status: 'active', firmwareDriver: 'lib/milkify_core/src/job_controller.cpp', configFlag: 'ESTOP_ENABLED', provides: ['estop'], validation: 'Physical E-stop must cut actuator power in hardware; input is monitoring only' },
  { id: 'max31865', name: 'PT100 + MAX31865', status: 'planned', firmwareDriver: 'reserved: SPI 18/19/23/5', provides: ['temperature'], validation: 'Class A RTD calibration, thermowell' },
  { id: 'level', name: 'Water / powder level sensors', status: 'planned', firmwareDriver: 'reserved', provides: ['level'], validation: 'Dry-run interlock' },
  { id: 'leak', name: 'Leak detection', status: 'planned', firmwareDriver: 'reserved: GPIO36', provides: ['leak'], validation: 'Drip-tray sensor fault injection' },
  { id: 'heater', name: 'Heater safety system', status: 'planned', firmwareDriver: 'not implemented', provides: ['heater'], validation: 'Qualified electrical/thermal design; independent cutoff' },
  { id: 'indexer', name: 'Five-bottle positioning', status: 'planned', firmwareDriver: 'not implemented', provides: ['position'], validation: 'Homing, station confirmation, obstruction' },
  { id: 'capper', name: 'Automatic cap mechanism', status: 'planned', firmwareDriver: 'not implemented', provides: ['cap'], validation: 'Torque/grip tests on one bottle family' },
];

export const activeModules = () => MODULES.filter((m) => m.status !== 'planned');
