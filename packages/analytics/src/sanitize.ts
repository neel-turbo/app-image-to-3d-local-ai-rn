import type {AnalyticsParams} from './types';

/**
 * Firebase rules: event names <= 40 chars, alphanumeric + underscore, start
 * with a letter, no reserved prefixes; <= 25 params; string values <= 100 chars.
 * Datadog is far more lenient, so we normalise once to the strictest rules.
 */
const RESERVED_PREFIXES = ['firebase_', 'google_', 'ga_'];

export function sanitizeEventName(raw: string): string {
  let name = raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase();
  if (!/^[a-z]/.test(name)) name = `e_${name}`;
  for (const prefix of RESERVED_PREFIXES) {
    if (name.startsWith(prefix)) name = `app_${name}`;
  }
  return name.slice(0, 40).replace(/_$/, '') || 'event';
}

export function sanitizeParams(params: AnalyticsParams = {}): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [rawKey, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    const key = sanitizeEventName(rawKey);
    out[key] = typeof value === 'string' ? value.slice(0, 100) : value;
    if (Object.keys(out).length >= 25) break;
  }
  return out;
}
