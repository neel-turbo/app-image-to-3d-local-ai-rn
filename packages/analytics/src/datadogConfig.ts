import {DatadogProviderConfiguration, TrackingConsent} from '@datadog/mobile-react-native';

export interface DatadogEnv {
  clientToken?: string;
  applicationId?: string;
  env?: string;
  site?: string;
  service?: string;
  version?: string;
  consent?: boolean;
}

/**
 * Builds the <DatadogProvider> configuration, or null when no credentials are
 * configured (local dev without a Datadog account keeps working).
 */
export function createDatadogConfiguration(cfg: DatadogEnv): DatadogProviderConfiguration | null {
  if (!cfg.clientToken || !cfg.applicationId) return null;
  const configuration = new DatadogProviderConfiguration(
    cfg.clientToken,
    cfg.env ?? 'dev',
    cfg.consent === false ? TrackingConsent.NOT_GRANTED : TrackingConsent.GRANTED,
    {
      site: cfg.site ?? 'US1',
      service: cfg.service ?? 'threed-mobile',
      version: cfg.version,
      rumConfiguration: {
        applicationId: cfg.applicationId,
        trackInteractions: true,
        trackResources: true,
        trackErrors: true,
        sessionSampleRate: 100,
      },
    },
  );
  return configuration;
}
