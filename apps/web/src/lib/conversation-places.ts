// Where a project conversation works (spec 44): the rules that need no
// database. A place is a kind plus, for a sandbox, which machine's Docker.

export const PLACE_KINDS = ["host", "sandbox", "computer", "civo", "aws"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

export type Place = { kind: PlaceKind; endpointId: string | null };

export type PlaceOption = Place & {
  label: string;
  /** Costs money while it is up. */
  paid: boolean;
  /** Why it cannot be used right now; null when it can. */
  unavailable: Unavailable | null;
};

export type Unavailable = "needsDocker" | "notAnswering" | "needsKey" | "needsTerraform";

export function isPlaceKind(v: unknown): v is PlaceKind {
  return typeof v === "string" && (PLACE_KINDS as readonly string[]).includes(v);
}

/** Anything but this Mac works in a dedicated sandbox of its own. */
export function usesSandbox(kind: string): boolean {
  return kind !== "host";
}

/** A sandbox with a desktop and a Chromium the user watches (spec 23's browser). */
export function hasScreen(kind: string): boolean {
  return kind === "computer";
}

/** The provider launchSandbox takes for a place. */
export function providerFor(kind: PlaceKind): "local" | "civo" | "aws" | null {
  if (kind === "host") return null;
  return kind === "sandbox" || kind === "computer" ? "local" : kind;
}

export function samePlace(a: Place, b: Place): boolean {
  return a.kind === b.kind && (a.kind !== "sandbox" || (a.endpointId ?? null) === (b.endpointId ?? null));
}

export function placeLabel(p: Place, endpoints: Array<{ id: string; name: string }>): string {
  if (p.kind === "host") return "This Mac";
  if (p.kind === "computer") return "With screen";
  if (p.kind === "civo") return "Civo";
  if (p.kind === "aws") return "AWS";
  const ep = p.endpointId ? endpoints.find((e) => e.id === p.endpointId) : null;
  return ep?.name ?? "Sandbox";
}

/**
 * Every place this install offers, in the order the menu shows them: this Mac,
 * a sandbox here, each Docker endpoint, then the clouds. A cloud with no key
 * or no terraform is listed with the reason rather than dropped, so the user
 * learns it exists.
 */
export function placeOptions(o: {
  dockerHere: boolean;
  endpoints: Array<{ id: string; name: string; lastError?: string | null }>;
  civo: boolean;
  aws: boolean;
  terraform: boolean;
}): PlaceOption[] {
  const cloud = (kind: "civo" | "aws", hasKey: boolean): PlaceOption => ({
    kind,
    endpointId: null,
    label: kind === "civo" ? "Civo" : "AWS",
    paid: true,
    unavailable: !hasKey ? "needsKey" : !o.terraform ? "needsTerraform" : null,
  });
  return [
    { kind: "host", endpointId: null, label: "This Mac", paid: false, unavailable: null },
    { kind: "sandbox", endpointId: null, label: "Sandbox", paid: false, unavailable: o.dockerHere ? null : "needsDocker" },
    { kind: "computer", endpointId: null, label: "With screen", paid: false, unavailable: o.dockerHere ? null : "needsDocker" },
    ...o.endpoints.map(
      (e): PlaceOption => ({
        kind: "sandbox",
        endpointId: e.id,
        label: e.name,
        paid: false,
        unavailable: e.lastError ? "notAnswering" : null,
      }),
    ),
    cloud("civo", o.civo),
    cloud("aws", o.aws),
  ];
}

/**
 * What a sandbox conversation is told before its first message there: which
 * branch is its own, and that its work only survives on that branch once
 * pushed: Done destroys the sandbox.
 */
export function renderSandboxBranchNote(branch: string): string {
  return `[Nexus] This conversation works in a sandbox of its own. Its git branch is \`${branch}\`: if you change code, create it from the current branch when it does not exist yet (\`git switch -c ${branch}\`, or \`git switch ${branch}\` when it does), and commit there, never on the base branch. Push the branch before you finish a reply that changed code: when this conversation is marked done its sandbox is destroyed, and only what was pushed survives.`;
}

/** What a conversation with a screen is told: the browser the user watches is the one to use. */
export function renderScreenNote(): string {
  return "[Nexus] This sandbox has a screen the user watches: a Chromium on display :99, with its DevTools protocol on 127.0.0.1:9222. When you use a browser — opening the app, clicking through it, checking a page — drive that one (`agent-browser --cdp 9222 …`; run `agent-browser --help` if unsure), never a separate headless browser, so the user sees what you do. If it is not running, say so instead of starting another.";
}

/** A one-line chat notice when a conversation changes place. */
export function movedNotice(from: string, to: string): string {
  return `↪ Moved from **${from}** to **${to}**. It keeps what was said; its next message starts there.`;
}
