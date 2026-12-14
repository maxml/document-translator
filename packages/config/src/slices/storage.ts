// Storage settings for the file store (packages/storage).
// The first version keeps files on one host, on Docker named volumes, with no replication:
// a lost host or a lost volume means lost files. STORAGE_DRIVER is the setting that selects
// another backend later; today "volume" is the only value the parser accepts.
import { defineSlice } from './slice';

const asDriver = (raw: string): 'volume' => {
  if (raw !== 'volume') {
    throw new Error(`Invalid STORAGE_DRIVER "${raw}": only "volume" is supported`);
  }
  return 'volume';
};

const asInteger = (name: string, raw: string, min: number, max: number): number => {
  const value = Number(raw);
  if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name} "${raw}": expected an integer from ${min} to ${max}`);
  }
  return value;
};

const asRoot = (name: string, raw: string): string => {
  if (raw.trim() === '') {
    throw new Error(`Invalid ${name}: expected a non-empty directory path`);
  }
  return raw;
};

export const storageSlice = defineSlice({
  STORAGE_DRIVER: {
    comment: 'File store backend: "volume" keeps files on a Docker volume of one host, no replication',
    parse: asDriver,
    local: 'volume',
  },
  STORAGE_FREE_FLOOR_BYTES: {
    comment: 'Smallest free space in bytes the volume must keep; a put that would go under it is refused',
    parse: (raw: string): number => asInteger('STORAGE_FREE_FLOOR_BYTES', raw, 1, Number.MAX_SAFE_INTEGER),
    local: '2147483648',
  },
  STORAGE_FREE_FLOOR_PERCENT: {
    comment: 'Smallest free space as a percent of the volume size (0 to 100), 0 means off; the larger of the two floors applies',
    parse: (raw: string): number => asInteger('STORAGE_FREE_FLOOR_PERCENT', raw, 0, 100),
    local: '0',
  },
  STORAGE_UPLOAD_ROOT: {
    comment: 'Directory where uploaded files are stored (mount point of the uploaded files volume)',
    parse: (raw: string): string => asRoot('STORAGE_UPLOAD_ROOT', raw),
    local: '/data/uploads',
  },
  STORAGE_RESULT_ROOT: {
    comment: 'Directory where produced files are stored (mount point of the produced files volume)',
    parse: (raw: string): string => asRoot('STORAGE_RESULT_ROOT', raw),
    local: '/data/results',
  },
});
