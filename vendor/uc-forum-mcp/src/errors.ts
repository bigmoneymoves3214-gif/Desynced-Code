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

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

