/**
 * Links out of the desktop app.
 *
 * In a browser `target="_blank"` opens a tab and a cross-origin link
 * navigates — both are the browser's job and nothing here runs. Inside the
 * desktop shell there is no tab to open: the webview answers a new-window
 * request with nothing at all, so every outward link in the app was dead on
 * click (a release note in the status bar, a sandbox preview, and the links a
 * bot writes in its replies, which is where this was noticed). The webview's
 * own "open in new tab" is gone too — `NativeMenuGuard` takes the context
 * menu away — so there was no way out of the app by hand either.
 *
 * So inside the shell the page catches those clicks and hands the URL to the
 * opener plugin, which opens it in the real browser. The capability that
 * allows it (`external-links.json`) carries the plugin's default scope:
 * mailto, tel, http and https, and nothing else. Keeping the decision here
 * rather than at each link means a link written at runtime — by a bot, in
 * Markdown — is covered by the same rule as one in the source.
 */

type ShellInvoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function shell(): ShellInvoke | null {
  if (typeof window === "undefined") return null;
  const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke: ShellInvoke } })
    .__TAURI_INTERNALS__;
  return internals?.invoke ?? null;
}

/** Schemes the webview cannot act on itself; the OS has an app for each. */
const HANDED_OVER = new Set(["mailto:", "tel:"]);

export type LinkIntent = {
  href: string | null | undefined;
  target?: string | null;
};

/**
 * The URL this click should open outside the app, or null to leave the click
 * alone.
 *
 * Out: anything the author sent to a new window, anything on another origin,
 * and mailto/tel. Stays in: this app's own pages, and schemes the opener will
 * not take (blob:, data:, javascript:) — those are the page's business.
 */
export function externalUrl(link: LinkIntent, pageUrl: string): string | null {
  if (!link.href) return null;
  let url: URL;
  try {
    url = new URL(link.href, pageUrl);
  } catch {
    return null;
  }
  if (HANDED_OVER.has(url.protocol)) return url.href;
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (link.target === "_blank") return url.href;
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return null;
  }
  return url.origin === page.origin ? null : url.href;
}

/** Why a link could not be opened, for the page to show. */
export const LINK_FAILED_EVENT = "nexux:link-failed";

/**
 * Opens a URL outside the app: the shell's opener first, then Nexus's own
 * server (`/api/open-url`, which runs the OS opener itself), so a refused or
 * missing IPC call never leaves a dead link. When both fail the page hears why
 * (LINK_FAILED_EVENT) instead of the click doing nothing.
 */
export async function openOutside(
  url: string,
  invoke: ShellInvoke | null,
  post: (url: string) => Promise<Response> = (u) =>
    fetch("/api/open-url", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: u }) }),
): Promise<"shell" | "server" | "failed"> {
  const problems: string[] = [];
  // Nexus's own server first: it runs the OS opener itself, and answers for
  // certain — the shell's opener can resolve without anything opening.
  // mailto/tel go only through the shell; the server opens http(s).
  if (/^https?:/i.test(url)) {
    try {
      const res = await post(url);
      if (res.ok) return "server";
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      problems.push(`Nexus: ${body.error ?? res.status}`);
    } catch (err) {
      problems.push(`Nexus: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (invoke) {
    try {
      await invoke("plugin:opener|open_url", { url });
      return "shell";
    } catch (err) {
      problems.push(`app: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    problems.push("app: the desktop shell is not reachable");
  }
  const error = problems.join("; ");
  console.warn(`[links] could not open ${url}: ${error}`);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LINK_FAILED_EVENT, { detail: { url, error } }));
  }
  return "failed";
}

/**
 * Sends outward clicks to the system browser, for as long as the page lives.
 * A no-op in a browser, where the link already works.
 *
 * `native` is the server saying this is the desktop app. The shell's IPC alone
 * is not a reliable sign: when the webview does not inject it into the
 * sidecar's page, waiting for it left every outward link dead — the very thing
 * this exists to prevent.
 */
export function installExternalLinkBridge(
  opts: {
    native?: boolean;
    /**
     * First say on a link: true when something else took it (the integrated
     * browser, or a question to the user), so it is not sent to the system's.
     * Only http(s) is asked; mailto and tel always go to the system.
     */
    intercept?: (url: string) => boolean;
  } = {},
): () => void {
  const invoke = shell();
  if (!invoke && !opts.native) return () => {};
  const onClick = (event: MouseEvent) => {
    // Someone's own handler already took this click (a router, a menu).
    if (event.defaultPrevented || event.button !== 0) return;
    const anchor = (event.target as Element | null)?.closest?.("a[href]") as
      | HTMLAnchorElement
      | null;
    if (!anchor) return;
    // A download is the webview's to fetch and save, not the browser's.
    if (anchor.hasAttribute("download")) return;
    const url = externalUrl(
      { href: anchor.getAttribute("href"), target: anchor.getAttribute("target") },
      window.location.href,
    );
    if (!url) return;
    event.preventDefault();
    if (/^https?:/i.test(url) && opts.intercept?.(url)) return;
    void openOutside(url, invoke);
  };
  // Capture: no handler below can swallow the click before it is seen.
  document.addEventListener("click", onClick, true);
  return () => document.removeEventListener("click", onClick, true);
}
