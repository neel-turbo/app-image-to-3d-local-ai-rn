import type {AnalyticsPort} from '@threed/store';
import {sanitizeEventName, sanitizeParams} from './sanitize';
import type {AnalyticsParams, AnalyticsProvider} from './types';

export interface AnalyticsOptions {
  /** Initial user consent (persisted in the store's user slice). */
  consent?: boolean;
  /** Called when a provider throws — analytics must never crash the app. */
  onProviderError?: (provider: string, error: unknown) => void;
  /** Extra params merged into every event (app version, mini app versions...). */
  globalParams?: AnalyticsParams;
}

/**
 * Fan-out facade: one call reaches Firebase Analytics AND Datadog RUM.
 * Mini apps get it through the shared `@threed/analytics` singleton, so their
 * events carry the same user, session and consent as the shell.
 */
export class Analytics implements AnalyticsPort {
  private consent: boolean;
  private globals: AnalyticsParams;

  constructor(
    private readonly providers: AnalyticsProvider[],
    private readonly options: AnalyticsOptions = {},
  ) {
    this.consent = options.consent ?? true;
    this.globals = options.globalParams ?? {};
  }

  setGlobalParams(params: AnalyticsParams): void {
    this.globals = {...this.globals, ...params};
  }

  get hasConsent(): boolean {
    return this.consent;
  }

  track(event: string, params: AnalyticsParams = {}): void {
    if (!this.consent) return;
    const name = sanitizeEventName(event);
    const clean = sanitizeParams({...this.globals, ...params});
    this.each(p => p.track(name, clean));
  }

  screen(name: string, params: AnalyticsParams = {}): void {
    if (!this.consent) return;
    const clean = sanitizeParams({...this.globals, ...params});
    this.each(p => p.screen(name, clean));
  }

  error(message: string, context: AnalyticsParams = {}): void {
    // Crash/error reporting stays on (legitimate interest) but without user params.
    this.each(p => p.error(message.slice(0, 500), sanitizeParams(context)));
  }

  identify(userId: string, traits: AnalyticsParams = {}): void {
    if (!this.consent) return;
    this.each(p => p.identify(userId, sanitizeParams(traits)));
  }

  setConsent(granted: boolean): void {
    this.consent = granted;
    this.each(p => p.setConsent(granted));
  }

  private each(fn: (p: AnalyticsProvider) => void | Promise<void>) {
    for (const provider of this.providers) {
      try {
        const result = fn(provider);
        if (result && typeof (result as Promise<void>).catch === 'function') {
          (result as Promise<void>).catch(e => this.options.onProviderError?.(provider.name, e));
        }
      } catch (e) {
        this.options.onProviderError?.(provider.name, e);
      }
    }
  }
}
