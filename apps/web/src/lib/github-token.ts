/**
 * A GitHub token for talking to the Nexus repo itself, used only as a
 * fallback by githubFetch. Prefer env (CI, Docker), else any saved GitHub
 * credential — the same ones the repo pickers use. Never throws.
 */
export async function githubToken(): Promise<string | null> {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    const { resolveGitCredential } = await import("@/lib/sandbox-manager");
    const cred = await resolveGitCredential(null, { provider: "github" });
    return cred?.token ?? null;
  } catch {
    return null;
  }
}

/**
 * fetch() against the Nexus repo. The repo is public, so updates need no
 * GitHub account: the call goes out anonymously first, and a saved token is
 * only tried when that fails in a way a token can fix — 404 (a private repo
 * hides itself) or 403/429 (the anonymous 60-an-hour limit, e.g. many installs
 * behind one office IP). So a token that died in Settings can never stop an
 * update, and users without one are never asked for it.
 */
export async function githubFetch(
  url: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
  deps: { token?: () => Promise<string | null>; fetch?: typeof fetch } = {},
): Promise<Response> {
  const doFetch = deps.fetch ?? fetch;
  const send = (t: string | null) =>
    doFetch(url, { ...init, headers: { ...init.headers, ...(t ? { Authorization: `Bearer ${t}` } : {}) } });
  const res = await send(null);
  if (res.status !== 404 && res.status !== 403 && res.status !== 429) return res;
  const token = await (deps.token ?? githubToken)();
  if (!token) return res;
  const authed = await send(token);
  // A dead token answers 401: the anonymous answer is the better one to report.
  return authed.status === 401 ? res : authed;
}
