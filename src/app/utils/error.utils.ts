/**
 * Extracts a human-readable error message from Error instances, Supabase PostgrestError
 * plain objects ({ message, details, hint, code }), or unknown thrown values.
 */
export function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (err && typeof err === 'object') {
    const e = err as { message?: string; details?: string; hint?: string; error_message?: string };
    const parts = [e.message || e.error_message, e.details, e.hint].filter(
      (part): part is string => typeof part === 'string' && part.trim().length > 0,
    );
    if (parts.length > 0) {
      return parts.join(' — ');
    }
  }
  if (typeof err === 'string' && err.trim().length > 0) {
    return err;
  }
  return fallback;
}

/**
 * Unwraps Supabase FunctionsHttpError / FunctionsRelayError context responses so the user sees
 * the real JSON error payload instead of "Edge Function returned a non-2xx status code".
 */
export async function extractEdgeFunctionError(err: unknown, fallback: string): Promise<string> {
  if (err && typeof err === 'object' && 'context' in err) {
    const ctx = (err as { context?: unknown }).context;
    if (ctx && typeof ctx === 'object') {
      const resp = ctx as {
        status?: number;
        clone?: () => { json?: () => Promise<unknown>; text?: () => Promise<string> };
        json?: () => Promise<unknown>;
        text?: () => Promise<string>;
      };
      try {
        const reader = typeof resp.clone === 'function' ? resp.clone() : resp;
        if (typeof reader.json === 'function') {
          const payload = (await reader.json()) as {
            error?: unknown;
            error_message?: unknown;
            message?: unknown;
          } | null;
          const bodyMsg = payload?.error ?? payload?.error_message ?? payload?.message;
          if (typeof bodyMsg === 'string' && bodyMsg.trim().length > 0) {
            return bodyMsg.trim();
          }
        }
      } catch {
        // Fall through to plain-text reading
      }
      try {
        const textReader = typeof resp.clone === 'function' ? resp.clone() : resp;
        if (typeof textReader.text === 'function') {
          const text = (await textReader.text()).trim();
          if (text.length > 0 && !text.startsWith('<')) {
            return text;
          }
        }
      } catch {
        // Fall through to generic extractor
      }
      if (typeof resp.status === 'number' && resp.status > 0) {
        const base = extractErrorMessage(err, '');
        if (!base || base.includes('non-2xx status code')) {
          return `Edge Function request failed (HTTP ${resp.status})`;
        }
      }
    }
  }
  return extractErrorMessage(err, fallback);
}

/**
 * Converts any thrown Supabase/unknown error into a standard Error instance
 * preserving PostgrestError message, details, and hint.
 */
export function toAppError(err: unknown, fallback: string): Error {
  if (err instanceof Error) return err;
  return new Error(extractErrorMessage(err, fallback));
}
