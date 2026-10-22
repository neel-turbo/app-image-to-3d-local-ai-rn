export class GatewayError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string,
  ) {
    super(message);
    this.name = 'GatewayError';
  }

  get isAuthError(): boolean {
    return this.status === 401 || this.status === 403;
  }

  get isNetworkError(): boolean {
    return this.status === null;
  }
}

/** Maps transport/HTTP failures to messages a user can act on. */
export function describeGatewayError(error: unknown): string {
  if (error instanceof GatewayError) {
    if (error.code === 'timeout') return 'Your Mac did not answer in time. Is the gateway running?';
    if (error.isNetworkError) return 'Cannot reach your Mac. Check that the phone and Mac are on the same Wi-Fi.';
    if (error.isAuthError) return 'This phone is not paired anymore. Pair again in Profile → Connection.';
    if (error.status === 409) return error.message;
    if (error.status === 503) return 'Your Mac is busy or a service is offline. Try again shortly.';
    return error.message;
  }
  return error instanceof Error ? error.message : 'Unexpected error';
}
