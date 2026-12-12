import { GatewayError } from './errors';
import type { GatewayConfig } from './types';

// Messages carry the field name only, never a value.
function invalid(field: string): never {
  throw new GatewayError('invalid_config', `invalid config field: ${field}`);
}

export function assertConfig(config: GatewayConfig): void {
  const { timeoutMs, retries, backoffMs, capMicros, model, prices, provider, fencedWrite } = config;
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) invalid('timeoutMs');
  if (typeof retries !== 'number' || !Number.isSafeInteger(retries) || retries < 0) invalid('retries');
  if (typeof backoffMs !== 'number' || !Number.isFinite(backoffMs) || backoffMs < 0) invalid('backoffMs');
  if (typeof capMicros !== 'number' || !Number.isSafeInteger(capMicros) || capMicros < 0) invalid('capMicros');
  if (typeof model !== 'string' || model.length === 0) invalid('model');
  if (typeof prices !== 'object' || prices === null || !Object.prototype.hasOwnProperty.call(prices, model)) invalid('prices');
  if (provider !== null && (typeof provider !== 'object' || typeof provider.complete !== 'function')) invalid('provider');
  if (typeof fencedWrite !== 'function') invalid('fencedWrite');
}
