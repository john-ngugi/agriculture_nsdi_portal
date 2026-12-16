/** Calls to the Agric CoP API (backend/). Same origin: Vite forwards /api in development. */

/** `detail` is whether the API answered: false when it can't be reached, true once it can again */
export const API_STATUS = 'kadh:api-status';
let reachable = true;
function setReachable(ok: boolean) {
  if (ok === reachable) return;
  reachable = ok;
  window.dispatchEvent(new CustomEvent(API_STATUS, { detail: ok }));
}

/** An error whose message can be shown to the user */
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Sends JSON, or multipart when `body` is FormData. */
export async function api<T = void>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const form = opts.body instanceof FormData;
  let res: Response | undefined;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? 'GET',
      headers: opts.body === undefined || form ? undefined : { 'Content-Type': 'application/json' },
      body: opts.body === undefined ? undefined : form ? (opts.body as FormData) : JSON.stringify(opts.body),
    });
  } catch {
    /* handled below */
  }
  const json = !!res?.headers.get('content-type')?.includes('json');
  // The API always explains its errors in JSON; anything else comes from a proxy that couldn't reach it
  if (!res || (res.status >= 500 && !json)) {
    if (!res || res.headers.get('server') !== 'uvicorn') setReachable(false);
    throw new ApiError(res?.status ?? 0, "Can't reach the Agric CoP server. Try again in a moment.");
  }
  setReachable(true);
  const data: unknown = json ? await res.json() : undefined;
  if (!res.ok) {
    const detail = (data as { detail?: unknown } | undefined)?.detail;
    throw new ApiError(res.status, typeof detail === 'string' ? detail : 'Something went wrong. Try again.');
  }
  return data as T;
}

export const fetchConfig = () => api<{ demoMode: boolean }>('/config');
