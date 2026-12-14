/**
 * The free-space floor of the file store, in one place. The API and the worker both build their stores from
 * `freeSpaceFloorOptions`, and the volume driver decides a put with `effectiveFloor`, so the two processes can never
 * hold different floors for the same configuration.
 *
 * The default is an absolute floor: a percentage of the disk punishes big disks (10 percent of 468 GB is 46.8 GB, which
 * refused every upload with 44 GB free). The percentage floor stays configurable and is off by default.
 */

/** 2 GiB. */
export const DEFAULT_FREE_FLOOR_BYTES = 2147483648;
/** Off: only the absolute floor applies unless STORAGE_FREE_FLOOR_PERCENT is set. */
export const DEFAULT_FREE_FLOOR_PERCENT = 0;

export interface FreeFloorSettings {
  freeSpaceFloorBytes?: number;
  freeSpaceFloorPercent?: number;
}

/** The two floor settings as the configuration slice of the storage package reads them. */
export interface FreeFloorConfig {
  STORAGE_FREE_FLOOR_BYTES: number;
  STORAGE_FREE_FLOOR_PERCENT: number;
}

/** The floor settings of a store built from the parsed storage configuration; the API and the worker both call this. */
export function freeSpaceFloorOptions(config: FreeFloorConfig): Required<FreeFloorSettings> {
  return {
    freeSpaceFloorBytes: config.STORAGE_FREE_FLOOR_BYTES,
    freeSpaceFloorPercent: config.STORAGE_FREE_FLOOR_PERCENT,
  };
}

/** The free bytes a volume must keep: the larger of the absolute floor and the percentage of the volume size. */
export function effectiveFloor(totalBytes: number, settings: FreeFloorSettings = {}): number {
  const bytes = settings.freeSpaceFloorBytes ?? DEFAULT_FREE_FLOOR_BYTES;
  const percent = settings.freeSpaceFloorPercent ?? DEFAULT_FREE_FLOOR_PERCENT;
  return Math.max(bytes, Math.ceil((totalBytes * percent) / 100));
}
