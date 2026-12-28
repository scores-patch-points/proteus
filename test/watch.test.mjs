// watch.mjs: an edit woven by another writer is folded and served with no call to Proteus; a change to it folds anew; what cannot be folded is said on the log.
import { test } from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execFileSync, spawnSync } from "node:child_process";
const d = fs.mkdtempSync(path.join(os.tmpdir(), "watch-")); process.env.SLATE_VFOLD_CACHE = path.join(d, "cache");
const { loadLib, Pharos } = await import("../lib/door.mjs"); const { pass } = await import("../lib/watch.mjs"); const { createServer } = await import("../lib/serve.mjs");
test.after(() => fs.rmSync(d, { recursive: true, force: true }));
const media = path.join(d, "a.mp4"); execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24:duration=8", "-f", "lavfi", "-i", "sine=duration=8:sample_rate=48000", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", media]);
test("placements woven by an editor become a file served from the log alone", async () => {
  const ph = new Pharos({ dir: path.join(d, "pharos"), lib: await loadLib() }), ed = ph.L.P.open("pharos", { dir: ph.dir, writer: "hyphae" });
  ph.L.P.weave(ed, { cell: "DEF·Figure", kind: "kind", addr: "kind:placement", body: { name: "placement", cell: "INS·Figure" }, basis: {} });
  const put = (i, s, from, to, p = media) => ph.L.P.weave(ed, { cell: "INS·Figure", kind: "placement", addr: `placement:d:cut:${i}`, body: { project: "d", sequence: "cut", track: "V1", s, e: s + (to - from), in: from, out: to, clip: String(i), source: "a", path: p }, of: [], basis: {} });
  put(0, 0, 5, 7); put(1, 2, 1, 2);
  const done = new Map(), [one] = await pass(ph, "proteus", done); assert.ok(one.recipe, one.why); assert.deepEqual(await pass(ph, "proteus", done), [], "nothing new, nothing done"); assert.deepEqual(await pass(ph, "proteus", new Map()), [], "nor after a restart");
  const srv = createServer(ph); await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  try {
    const bytes = Buffer.from(await (await fetch(`http://127.0.0.1:${srv.address().port}/v/${one.recipe.slice(0, 16)}.mp4`)).arrayBuffer()), out = path.join(d, "out.mp4"); fs.writeFileSync(out, bytes);
    const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "csv=p=0", out], { encoding: "utf8" }); assert.match(r.stdout, /video[\s\S]*audio/); assert.ok(Math.abs(Number(r.stdout.trim().split("\n").at(-1)) - 3) < 0.2, r.stdout);
  } finally { srv.close(); }
  put(2, 3, 0, 1, path.join(d, "missing.mp4")); const [two] = await pass(ph, "proteus", done); assert.match(two.why, /missing\.mp4/); assert.equal(ph.L.P.fold(ph.reader(), { kind: "vfile-refused" }).entries.length, 1);
});
