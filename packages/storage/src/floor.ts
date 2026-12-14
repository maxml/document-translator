/**
 * The free-space floor of the file store, in one place. The API and the worker both build their stores from
 * `freeSpaceFloorOptions`, and the volume driver decides a put with `effectiveFloor`, so the two processes can never
 * hold different floors for the same configuration. The driver has no floor of its own: `createFileStore` requires
 * both settings, so a store built without the configured floor is a type error and a runtime error, not a silent
 * default.
 *
 * The default is an absolute floor: a percentage of the disk punishes big disks (10 percent of 468 GB is 46.8 GB, which
 * refused every upload with 44 GB free). The percentage floor stays configurable and is off by default.
 */

/** 2 GiB. The configuration slice and `.env.example` carry this same value; a test ties them together. */
export const DEFAULT_FREE_FLOOR_BYTES = 2147483648;
/** Off: only the absolute floor applies unless STORAGE_FREE_FLOOR_PERCENT is set. */
export const DEFAULT_FREE_FLOOR_PERCENT = 0;

export interface FreeFloorSettings {
  freeSpaceFloorBytes: number;
  freeSpaceFloorPercent: number;
}

/** The two floor settings as the configuration slice of the storage package reads them. */
export interface FreeFloorConfig {
  STORAGE_FREE_FLOOR_BYTES: number;
  STORAGE_FREE_FLOOR_PERCENT: number;
}

/** The floor settings of a store built from the parsed storage configuration; the API and the worker both call this. */
export function freeSpaceFloorOptions(config: FreeFloorConfig): FreeFloorSettings {
  return {
    freeSpaceFloorBytes: config.STORAGE_FREE_FLOOR_BYTES,
    freeSpaceFloorPercent: config.STORAGE_FREE_FLOOR_PERCENT,
  };
}

/** A value that would silently turn the floor off (NaN, negative, fractional, missing, a percent over 100) is refused. */
export function assertFloorSettings(settings: Partial<FreeFloorSettings> | undefined): asserts settings is FreeFloorSettings {
  const bytes = settings?.freeSpaceFloorBytes;
  const percent = settings?.freeSpaceFloorPercent;
  // At least 1, as the configuration slice requires: a floor of 0 bytes would be no floor at all.
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1) {
    throw new Error('freeSpaceFloorBytes must be a safe integer of at least 1');
  }
  if (typeof percent !== 'number' || !Number.isSafeInteger(percent) || percent < 0 || percent > 100) {
    throw new Error('freeSpaceFloorPercent must be an integer from 0 to 100');
  }
}

/** The free bytes a volume must keep: the larger of the absolute floor and the percentage of the volume size. */
export function effectiveFloor(totalBytes: number, settings: FreeFloorSettings): number {
  assertFloorSettings(settings);
  return Math.max(settings.freeSpaceFloorBytes, Math.ceil((totalBytes * settings.freeSpaceFloorPercent) / 100));
}
