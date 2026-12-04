/** mg/dL per mmol/L for glucose (molar mass 180.16 g/mol). */
export const MGDL_PER_MMOLL = 18.0182;

export function mgdlToMmol(mgdl: number): number {
  return mgdl / MGDL_PER_MMOLL;
}

export function mmolToMgdl(mmol: number): number {
  return mmol * MGDL_PER_MMOLL;
}
