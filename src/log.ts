// Logging and optional error reporting.
// If SENTRY_DSN is set, errors are also sent to Sentry. If not, they only go to the log.

import * as Sentry from "@sentry/node";

let sentryOn = false;

export function startErrorReporting(dsn: string): void {
  if (!dsn) return;
  Sentry.init({ dsn });
  sentryOn = true;
}

export function logInfo(message: string, details?: Record<string, unknown>): void {
  console.log(JSON.stringify({ level: "info", message, ...details }));
}

export function logError(message: string, error: unknown, details?: Record<string, unknown>): void {
  const text = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ level: "error", message, error: text, ...details }));
  if (sentryOn) Sentry.captureException(error, { extra: { message, ...details } });
}
