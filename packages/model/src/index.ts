/**
 * @phantom/model — the simulated patient.
 *
 * The physiology itself (insulin, carbs, liver, daily insulin resistance and
 * disturbances) lands here per the model spec in docs/. This package stays pure:
 * no clocks, no network, no files. The server feeds it time and inputs.
 */
export { createRng, type Rng } from './rng.js';
export { MGDL_PER_MMOLL, mgdlToMmol, mmolToMgdl } from './units.js';

export const MODEL_VERSION = '0.0.0';
