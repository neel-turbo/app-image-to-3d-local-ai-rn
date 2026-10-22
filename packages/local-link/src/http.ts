import {AUTH_HEADER, type ApiError} from '@threed/contracts';
import {GatewayError} from './errors';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  token?: string | null;
  json?: unknown;
  body?: FormData;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export async function request<T>(fetchImpl: FetchLike, url: string, opts: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 10_000);
  const headers: Record<string, string> = {accept: 'application/json', ...opts.headers};
  if (opts.token) headers[AUTH_HEADER] = `Bearer ${opts.token}`;
  let body: RequestInit['body'] | undefined;
  if (opts.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.body) {
    body = opts.body; // fetch sets the multipart boundary
  }
  let response: Response;
  try {
    response = await fetchImpl(url, {method: opts.method ?? 'GET', headers, body, signal: controller.signal});
  } catch (e) {
    const aborted = (e as {name?: string})?.name === 'AbortError';
    throw new GatewayError(aborted ? 'Request timed out' : `Network error: ${(e as Error)?.message ?? e}`, null, aborted ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  const data = text ? safeJson(text) : null;
  if (!response.ok) {
    const err = (data ?? {}) as Partial<ApiError>;
    throw new GatewayError(err.message ?? `HTTP ${response.status}`, response.status, err.error ?? 'http');
  }
  return data as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {message: text};
  }
}
