/** What the exception filter knows about a failed request. */
interface FailedRequest {
  status: number;
  message: string | string[];
  code?: string;
  extra: Record<string, unknown>;
  requestId: string | null;
}

/** The storefront's codes for errors that don't carry one (thrown by Nest or shared services). */
const CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  416: 'RANGE_NOT_SATISFIABLE',
  422: 'VALIDATION_FAILED',
  429: 'RATE_LIMITED',
  503: 'UNAVAILABLE',
};

/** `{ error: { status, code, message, fieldErrors?, meta?, requestId } }`: every error of the storefront API. */
export function storeErrorBody({
  status,
  message,
  code,
  extra,
  requestId,
}: FailedRequest) {
  return {
    error: {
      status,
      code: code ?? CODES[status] ?? 'INTERNAL',
      message: Array.isArray(message) ? message.join('; ') : message,
      ...(extra.fieldErrors !== undefined && {
        fieldErrors: extra.fieldErrors,
      }),
      ...(extra.meta !== undefined && { meta: extra.meta }),
      requestId,
    },
  };
}
