import { installLanceNative, lanceNativeSpec } from "@nexux/embeddings/lance-native";

export const runtime = "nodejs";

/**
 * Downloads LanceDB's native module into the data folder, for a build that
 * leaves it out (the Bun-compiled server). Streams progress as install-model
 * does: {total, completed} lines, then {done} or {error}.
 */
export async function POST() {
  const spec = lanceNativeSpec();
  if (!spec) {
    return Response.json({ error: "This build ships LanceDB already" }, { status: 400 });
  }
  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      const send = (line: object) => controller.enqueue(encoder.encode(JSON.stringify(line) + "\n"));
      try {
        await installLanceNative(spec, send);
        send({ done: true });
      } catch (err) {
        send({ error: err instanceof Error ? err.message : "Download failed" });
      }
      controller.close();
    },
  });
  return new Response(readable, {
    headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache, no-transform" },
  });
}
