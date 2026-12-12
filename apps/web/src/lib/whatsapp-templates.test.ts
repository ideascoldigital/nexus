import assert from "node:assert/strict";
import test from "node:test";

import { pickWhatsappTemplate, type WaTemplate } from "./whatsapp-templates";

const body = (text: string) => ({ type: "BODY", text });
const tpl = (name: string, text: string, over: Partial<WaTemplate> = {}): WaTemplate => ({
  name,
  language: "es",
  status: "APPROVED",
  category: "UTILITY",
  components: [body(text)],
  ...over,
});

test("plain text goes in the approved template that is just a slot, in the user's language", () => {
  const list = [
    tpl("promo", "¡Oferta! {{1}} con 20% de descuento", { category: "MARKETING" }),
    tpl("aviso_en", "{{1}}", { language: "en" }),
    tpl("aviso", "{{1}}"),
    tpl("pendiente", "Hola, tu pedido {{1}} está en camino", { status: "PENDING" }),
  ];
  const pick = pickWhatsappTemplate(list, { parts: ["Tu factura está lista"], language: "es" });
  assert.deepEqual(pick, { ok: true, name: "aviso", language: "es", parameters: ["Tu factura está lista"], preview: "Tu factura está lista" });
  // Asked for one by name: that one, when it fits.
  const forced = pickWhatsappTemplate(list, { parts: ["x"], prefer: "promo" });
  assert.equal(forced.ok && forced.name, "promo");
});

test("a notice fills as many slots as the template has, the rest joined in the last one", () => {
  const list = [tpl("bot_aviso", "{{1}} {{2}}: {{3}}"), tpl("simple", "Nexus: {{1}}")];
  const three = pickWhatsappTemplate(list, { parts: ["SEO", "terminó su tarea", "AUDIT.md listo"] });
  assert.deepEqual(three.ok && three.parameters, ["SEO", "terminó su tarea", "AUDIT.md listo"]);
  assert.equal(three.ok && three.preview, "SEO terminó su tarea: AUDIT.md listo");
  const one = pickWhatsappTemplate([tpl("simple", "Nexus: {{1}}")], { parts: ["SEO", "terminó", "listo"] });
  assert.deepEqual(one.ok && one.parameters, ["SEO: terminó: listo"]);
});

test("templates that can't be filled from text are skipped; none left says why", () => {
  const list = [
    tpl("con_pdf", "{{1}}", { components: [{ type: "HEADER", format: "DOCUMENT" }, body("{{1}}")] }),
    tpl("con_boton", "{{1}}", { components: [body("{{1}}"), { type: "BUTTONS", buttons: [{ type: "URL", url: "https://x.co/{{1}}" }] }] }),
    tpl("nombrado", "Hola {{nombre}}"),
    tpl("codigo", "Tu código es {{1}}", { category: "AUTHENTICATION" }),
    tpl("dos", "{{1}} y {{2}}"),
  ];
  const pick = pickWhatsappTemplate(list, { parts: ["hola"] });
  assert.equal(pick.ok, false);
  assert.match(!pick.ok ? pick.error : "", /No approved WhatsApp template can carry this message/);
  assert.match(!pick.ok ? pick.error : "", /con_pdf, con_boton, nombrado, codigo, dos/);
  // A fixed text with no slots only for notices that allow it.
  const fixed = [tpl("listo", "Un bot de Nexus terminó. Abre Nexus.")];
  assert.equal(pickWhatsappTemplate(fixed, { parts: ["x"] }).ok, false);
  assert.deepEqual(pickWhatsappTemplate(fixed, { parts: ["x"], allowNoParams: true }), {
    ok: true,
    name: "listo",
    language: "es",
    parameters: [],
    preview: "Un bot de Nexus terminó. Abre Nexus.",
  });
});

test("slots never carry line breaks, and a long text is cut to fit", () => {
  const pick = pickWhatsappTemplate([tpl("aviso", "{{1}}")], { parts: ["línea 1\nlínea 2" + "x".repeat(2000)] });
  assert.ok(pick.ok);
  assert.doesNotMatch(pick.parameters[0]!, /\n/);
  assert.ok(pick.parameters[0]!.length <= 1000);
  assert.ok(pick.parameters[0]!.endsWith("…"));
});
