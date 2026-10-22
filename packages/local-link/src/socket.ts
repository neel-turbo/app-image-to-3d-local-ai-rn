import type {GatewayEvent} from '@threed/contracts';

export interface SocketLike {
  onopen: ((ev?: unknown) => void) | null;
  onmessage: ((ev: {data: unknown}) => void) | null;
  onclose: ((ev?: unknown) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  close(): void;
}

export type SocketFactory = (url: string) => SocketLike;

export interface BackoffOptions {
  initialMs?: number;
  maxMs?: number;
  random?: () => number;
}

/** Exponential backoff with "full jitter": 1s, 2s, 4s ... capped at 30s. */
export function backoffDelay(attempt: number, {initialMs = 1000, maxMs = 30_000, random = Math.random}: BackoffOptions = {}): number {
  const ceiling = Math.min(maxMs, initialMs * 2 ** Math.max(0, attempt));
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}

/**
 * Keeps a WebSocket to the gateway open (reconnecting with backoff) and
 * forwards parsed events. Returns an unsubscribe function.
 */
export function subscribeEvents(
  url: string,
  onEvent: (event: GatewayEvent) => void,
  createSocket: SocketFactory = u => new WebSocket(u) as unknown as SocketLike,
  backoff: BackoffOptions = {},
): () => void {
  let socket: SocketLike | null = null;
  let attempt = 0;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    if (closed) return;
    socket = createSocket(url);
    socket.onopen = () => {
      attempt = 0;
    };
    socket.onmessage = ev => {
      if (typeof ev.data !== 'string') return;
      try {
        const parsed = JSON.parse(ev.data) as GatewayEvent;
        if (parsed && typeof parsed === 'object' && 'type' in parsed) onEvent(parsed);
      } catch {
        // ignore malformed frames
      }
    };
    socket.onerror = () => {};
    socket.onclose = () => {
      if (closed) return;
      timer = setTimeout(connect, backoffDelay(attempt++, backoff));
    };
  };

  connect();
  return () => {
    closed = true;
    if (timer) clearTimeout(timer);
    socket?.close();
  };
}
