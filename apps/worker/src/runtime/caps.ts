import type { Caps } from './counts';

function readCap(
  name: string,
  raw: string | undefined,
  fallback: number,
): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }

  const value = raw.trim();
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} "${raw}": expected a positive integer`);
  }

  return parsed;
}

export function loadCaps(env: Record<string, string | undefined>): Caps {
  return {
    unitFailureMax: readCap('UNIT_FAILURE_MAX', env.UNIT_FAILURE_MAX, 3),
    itemDeliveryCap: readCap('ITEM_DELIVERY_CAP', env.ITEM_DELIVERY_CAP, 20),
  };
}
