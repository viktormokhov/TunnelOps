/** HTTP JSON-клиент админки. 401 → /login, иначе null. */

export async function api(path: string, opts: RequestInit = {}): Promise<unknown | null> {
  const r = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  if (r.status === 401) {
    location.href = "/login";
    return null;
  }
  if (!r.ok) {
    const text = await r.text();
    let msg = text || `HTTP ${r.status}`;
    try {
      const j = JSON.parse(text) as {
        detail?: string | { msg?: string }[];
        message?: string;
      };
      if (typeof j.detail === "string") msg = j.detail;
      else if (Array.isArray(j.detail)) {
        msg = j.detail.map((d) => d.msg || JSON.stringify(d)).join("; ");
      } else if (typeof j.message === "string") msg = j.message;
    } catch {
      /* keep raw text */
    }
    throw new Error(msg);
  }
  return r.json();
}
