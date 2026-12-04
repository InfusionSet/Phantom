/** mg/dL per mmol/L of glucose (180.16 g/mol), model spec §2. */
export const MGDL_PER_MMOLL = 18.016;

/** mmol of glucose per gram of carbohydrate. */
export const MMOL_PER_G = 1000.0 / 180.16;

/** The glucose (mg/dL) the true basal holds unless a patient is given another value (spec §4.3). */
export const G_REF = 100.0;

export function mgdlToMmol(mgdl: number): number {
  return mgdl / MGDL_PER_MMOLL;
}

export function mmolToMgdl(mmol: number): number {
  return mmol * MGDL_PER_MMOLL;
}
