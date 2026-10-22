import type {AnalyticsParams} from '@threed/store';

export type {AnalyticsParams};

/** One analytics backend (Firebase, Datadog, console, test spy...). */
export interface AnalyticsProvider {
  readonly name: string;
  track(event: string, params: AnalyticsParams): void | Promise<void>;
  screen(name: string, params: AnalyticsParams): void | Promise<void>;
  error(message: string, context: AnalyticsParams): void | Promise<void>;
  identify(userId: string, traits: AnalyticsParams): void | Promise<void>;
  setConsent(granted: boolean): void | Promise<void>;
}
