/**
 * @phantom/model — the simulated patient.
 *
 * The physiology (insulin, carbs, liver), the body's own variability (drift and disturbances),
 * the sensor and the seeded random generator. This package stays pure: no clocks, no network,
 * no files. The server feeds it time and inputs.
 */
export * from './curves.js';
export * from './fit.js';
export * from './history.js';
export * from './life.js';
export { clamp, compensatedSum, roundHalfEven } from './num.js';
export * from './patient.js';
export * from './rng.js';
export * from './scenarios.js';
export * from './script.js';
export * from './sensor.js';
export * from './sim.js';
export * from './units.js';
export * from './variability.js';

export const MODEL_VERSION = '1.0.0';
