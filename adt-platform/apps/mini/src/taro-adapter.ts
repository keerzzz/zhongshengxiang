export interface TaroRequestOptions {
  url: string;
  method?: "GET" | "POST" | "PUT" | "DELETE";
  header?: Record<string, string>;
  data?: unknown;
}

export interface TaroRequestResult {
  statusCode: number;
  header?: Record<string, string>;
  data: unknown;
}

export type TaroRequestFn = (options: TaroRequestOptions) => Promise<TaroRequestResult>;

/**
 * Adapts Taro.request into standard Fetch signature consumed by @adt/api-client,
 * keeping API requests isomorphic between browsers and WeChat Mini Program runtime.
 */
export function createTaroFetchAdapter(taroRequest: TaroRequestFn): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const rawHeaders: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          rawHeaders[k] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) rawHeaders[k] = v;
      } else {
        Object.assign(rawHeaders, init.headers);
      }
    }

    const res = await taroRequest({
      url,
      method: (init?.method as TaroRequestOptions["method"]) ?? "GET",
      header: rawHeaders,
      data: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
    });

    const responseHeaders = new Headers();
    for (const [k, v] of Object.entries(res.header ?? {})) {
      if (v !== undefined) responseHeaders.set(k, String(v));
    }

    return new Response(JSON.stringify(res.data ?? {}), {
      status: res.statusCode,
      headers: responseHeaders,
    });
  }) as typeof fetch;
}

export interface MiniUnionSession {
  unionId: string;
  openId: string;
  accessToken: string;
  boundWebPhoneMasked?: string;
}

export async function wxLoginToUnionSession(input: {
  wxCode: string;
  exchangeFn: (code: string) => Promise<MiniUnionSession>;
}): Promise<MiniUnionSession> {
  if (!input.wxCode.trim()) {
    throw new Error("WeChat login requires a non-empty js_code");
  }
  return input.exchangeFn(input.wxCode.trim());
}
