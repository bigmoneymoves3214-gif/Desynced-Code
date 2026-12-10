export class UcError extends Error {
  constructor(message: string, readonly hint?: string) {
    super(message);
    this.name = 'UcError';
  }
}

export class CloudflareError extends UcError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = 'CloudflareError';
  }
}

export class LoginRequiredError extends UcError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = 'LoginRequiredError';
  }
}

export class BrowserUnavailableError extends UcError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = 'BrowserUnavailableError';
  }
}

export class NotFoundError extends UcError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = 'NotFoundError';
  }
}

export class DownloadCooldownError extends UcError {
  constructor(readonly retryAfterMs: number) {
    super(`UnknownCheats download cooldown: wait ${Math.ceil(retryAfterMs / 1000)} seconds before retrying.`,
      'This is a download rate limit, not a sign-in failure.');
    this.name = 'DownloadCooldownError';
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

