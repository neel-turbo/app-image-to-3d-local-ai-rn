/**
 * Talks to the mock gateway (pnpm gateway:mock) from the Detox test process.
 * The gateway must already be running; tests fail fast with a clear message otherwise.
 */
export const GATEWAY = process.env.THREED_E2E_GATEWAY ?? 'http://localhost:8787';

export async function assertGatewayUp(): Promise<void> {
  try {
    const res = await fetch(`${GATEWAY}/health`);
    if (!res.ok) throw new Error(String(res.status));
  } catch (e) {
    throw new Error(`Mock gateway not reachable at ${GATEWAY}. Start it with "pnpm gateway:mock". (${e})`);
  }
}

export async function pairingCode(): Promise<string> {
  const res = await fetch(`${GATEWAY}/__e2e/pairing-code`);
  if (!res.ok) throw new Error('Gateway is not in mock mode (THREED_MOCK_SERVICES=1 required for E2E)');
  return ((await res.json()) as {code: string}).code;
}

export async function otaVersion(app: 'profile' | 'gallery', platform: 'ios' | 'android'): Promise<string | undefined> {
  const res = await fetch(`${GATEWAY}/ota/v1/manifest?platform=${platform}&host=1.0.0&device=e2e`);
  const body = (await res.json()) as {apps: Record<string, {version: string}>};
  return body.apps[app]?.version;
}
