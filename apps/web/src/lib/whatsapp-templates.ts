// Choosing a WhatsApp template on its own (D-122): WhatsApp takes only
// templates Meta approved outside a 24-hour conversation, so a bot that wants
// to "send this text" — or Nexus telling the user a task finished — needs the
// approved template that can carry it. This picks one and fills it.
//
// pickWhatsappTemplate must stay self-contained (no imports, no helpers
// outside its body): the WhatsApp MCP server embeds its source, so a bot's
// computer runs the very same choice.

/** A template as Simplifybot's public API lists it (Meta's components). */
export type WaTemplate = {
  name: string;
  language?: string;
  status?: string;
  category?: string;
  components?: { type?: string; format?: string; text?: string; buttons?: { type?: string; url?: string; text?: string }[] }[];
};

export type WaPick =
  | { ok: true; name: string; language?: string; parameters: string[]; preview: string }
  | { ok: false; error: string };

/**
 * The approved template that best carries `parts` (most important last: the
 * first slots take the first parts, the last slot takes the rest joined), and
 * its parameters. Prefers the user's language, a utility template, one with
 * exactly as many slots as parts, and the least fixed text around them. A
 * template with a media header, a dynamic button or named slots can't be
 * filled from text, so it is skipped. `prefer` names one to use when it fits.
 */
export function pickWhatsappTemplate(
  templates: WaTemplate[],
  opts: { parts: string[]; language?: string; prefer?: string; allowNoParams?: boolean },
): WaPick {
  const clean = (s: string) =>
    String(s)
      .replace(/[\r\n\t]+/g, " · ")
      .replace(/ {4,}/g, "   ")
      .trim();
  const parts = opts.parts.map(clean).filter(Boolean);
  const lang = String(opts.language || "es").toLowerCase();
  const scored: { t: WaTemplate; slots: number; score: number }[] = [];
  for (const t of templates || []) {
    if (!t || !t.name || String(t.status || "").toUpperCase() !== "APPROVED") continue;
    const category = String(t.category || "").toUpperCase();
    if (category === "AUTHENTICATION") continue;
    const comps = t.components || [];
    let usable = true;
    let body = "";
    for (const c of comps) {
      const type = String(c.type || "").toUpperCase();
      if (type === "HEADER") {
        const format = String(c.format || "TEXT").toUpperCase();
        if (format !== "TEXT" || /\{\{/.test(c.text || "")) usable = false;
      } else if (type === "BODY") {
        body = c.text || "";
      } else if (type === "BUTTONS") {
        for (const b of c.buttons || []) if (/\{\{/.test(b.url || "") || String(b.type || "").toUpperCase() === "COPY_CODE") usable = false;
      }
    }
    if (!usable) continue;
    const named = body.match(/\{\{\s*[A-Za-z_][\w]*\s*\}\}/g);
    if (named) continue;
    const numbered = body.match(/\{\{\s*\d+\s*\}\}/g) || [];
    const slots = new Set(numbered.map((m) => m.replace(/\D/g, ""))).size;
    if (slots > parts.length) continue;
    if (slots === 0 && !opts.allowNoParams) continue;
    const fixed = body.replace(/\{\{\s*\d+\s*\}\}/g, "").trim().length;
    const tl = String(t.language || "").toLowerCase();
    let score = 0;
    if (opts.prefer && t.name === opts.prefer) score += 1000;
    if (tl === lang) score += 40;
    else if (tl.split("_")[0] === lang.split("_")[0]) score += 30;
    if (category === "UTILITY") score += 20;
    if (slots === parts.length) score += 15;
    else if (slots > 0) score += 8;
    score -= Math.min(fixed, 400) / 40;
    scored.push({ t, slots, score });
  }
  if (!scored.length) {
    const names = (templates || [])
      .filter((t) => t && String(t.status || "").toUpperCase() === "APPROVED")
      .map((t) => t.name)
      .slice(0, 20);
    return {
      ok: false,
      error:
        "No approved WhatsApp template can carry this message (it needs one with a text body and {{1}}-style slots, no media header or dynamic button). " +
        (names.length ? "Approved ones: " + names.join(", ") + "." : "The account has no approved templates.") +
        " Create one in Simplifybot (e.g. a utility template whose body is just {{1}}) and wait for Meta's approval.",
    };
  }
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0]!;
  const n = best.slots;
  const params: string[] = [];
  if (n > 0) {
    for (let i = 0; i < n - 1; i++) params.push(parts[i]!);
    params.push(parts.slice(n - 1).join(": "));
  }
  // WhatsApp caps a body around 1024 characters: the last slot gives way.
  const fixedLen = (best.t.components || []).filter((c) => String(c.type || "").toUpperCase() === "BODY").map((c) => (c.text || "").length)[0] || 0;
  const room = Math.max(60, 1000 - fixedLen - params.slice(0, -1).join("").length);
  if (params.length && params[params.length - 1]!.length > room) params[params.length - 1] = params[params.length - 1]!.slice(0, room - 1) + "…";
  const bodyText = (best.t.components || []).filter((c) => String(c.type || "").toUpperCase() === "BODY").map((c) => c.text || "")[0] || "";
  const preview = bodyText.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, d) => params[Number(d) - 1] ?? "");
  return { ok: true, name: best.t.name, language: best.t.language, parameters: params, preview };
}
