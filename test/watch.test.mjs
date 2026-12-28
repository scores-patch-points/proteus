// watch.mjs: an edit woven by another writer is folded and served with no call to Proteus; a change to it folds anew; what cannot be folded is said on the log.
import { test } from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execFileSync, spawnSync } from "node:child_process";
const d = fs.mkdtempSync(path.join(os.tmpdir(), "watch-")); process.env.SLATE_VFOLD_CACHE = path.join(d, "cache");
const { loadLib, Pharos } = await import("../lib/door.mjs"); const { pass } = await import("../lib/watch.mjs"); const { createServer } = await import("../lib/serve.mjs");
test.after(() => fs.rmSync(d, { recursive: true, force: true }));
const media = path.join(d, "a.mp4"); execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24:duration=8", "-f", "lavfi", "-i", "sine=duration=8:sample_rate=48000", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", media]);
test("placements woven by an editor become a file served from the log alone", async () => {
  const ph = new Pharos({ dir: path.join(d, "edits"), lib: await loadLib() }), ed = ph.L.P.open("edits", { dir: ph.dir, writer: "hyphae" });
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

const serve = async (ph, recipe, ext) => { const srv = createServer(ph); await new Promise((ok) => srv.listen(0, "127.0.0.1", ok)); try { const u = `http://127.0.0.1:${srv.address().port}/v/${recipe.slice(0, 16)}.${ext}`, r = await fetch(u); assert.equal(r.status, 200, await r.clone().text().then((t) => t.slice(0, 200))); const all = Buffer.from(await r.arrayBuffer()), part = Buffer.from(await (await fetch(u, { headers: { range: "bytes=100-299" } })).arrayBuffer()); assert.deepEqual(part, all.subarray(100, 300)); return all; } finally { srv.close(); } };
const writer = async (name) => { const ph = new Pharos({ dir: path.join(d, name), lib: await loadLib() }), ed = ph.L.P.open("pharos", { dir: ph.dir, writer: "hyphae" }); for (const k of ["placement", "doc-block"]) ph.L.P.weave(ed, { cell: "DEF·Figure", kind: "kind", addr: `kind:${k}`, body: { name: k, cell: "INS·Figure" }, basis: {} }); return { ph, weave: (kind, addr, body) => ph.L.P.weave(ed, { cell: "INS·Figure", kind, addr, body, of: [], basis: {} }) }; };
const raw = (file, ...more) => execFileSync("ffmpeg", ["-v", "error", "-i", file, ...more, "-f", "s16le", "-ar", "48000", "-ac", "2", "-"], { maxBuffer: 1 << 27 });

test("sound alone folds to a WAV, cut to the exact sample", async () => {
  const wav = path.join(d, "s.wav"); execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "anoisesrc=sample_rate=48000:duration=9:seed=3", "-ac", "2", wav]);
  const { ph, weave } = await writer("sound"); [[0, 5.5, 6.75], [1.25, 1, 2]].forEach(([s, from, to], i) => weave("placement", `placement:d:s:${i}`, { project: "d", sequence: "s", track: "A1", s, e: s + (to - from), in: from, out: to, clip: String(i), source: "s", path: wav }));
  const [one] = await pass(ph, "proteus", new Map()); assert.ok(one.recipe, one.why); const out = path.join(d, "o.wav"); fs.writeFileSync(out, await serve(ph, one.recipe, "wav"));
  const src = raw(wav), cut = (a, b) => src.subarray(a * 48000 * 4, b * 48000 * 4); assert.deepEqual(raw(out), Buffer.concat([cut(5.5, 6.75), cut(1, 2)]));
});
test("a picture is held as a still for its time, among video, keeping its shape", async () => {
  const still = path.join(d, "p.png"); execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=red:size=200x400", "-frames:v", "1", still]);
  const { ph, weave } = await writer("stills"); weave("placement", "placement:d:p:0", { project: "d", sequence: "p", track: "V1", s: 0, e: 2, in: 0, out: 2, clip: "0", source: "p", path: still }); weave("placement", "placement:d:p:1", { project: "d", sequence: "p", track: "V1", s: 2, e: 3, in: 1, out: 2, clip: "1", source: "a", path: media });
  const [one] = await pass(ph, "proteus", new Map()); assert.ok(one.recipe, one.why); const out = path.join(d, "p.mp4"); fs.writeFileSync(out, await serve(ph, one.recipe, "mp4"));
  const bad = spawnSync("ffmpeg", ["-v", "error", "-i", out, "-f", "null", "-"], { encoding: "utf8" }); assert.equal(bad.stderr.trim(), "");
  const px = (t, x) => [...execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", out, "-frames:v", "1", "-vf", `crop=2:2:${x}:200`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).subarray(0, 3)];
  const mid = px(1, 160), side = px(1, 10); assert.ok(mid[0] > 180 && mid[1] < 60, `red in the middle ${mid}`); assert.ok(side[0] < 40, `black beside ${side}`);
  assert.ok(Math.abs(Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out], { encoding: "utf8" }).stdout) - 3) < 0.2);
});
test("paragraphs woven for a document fold to a Word document that says them in order", async () => {
  const { ph, weave } = await writer("docs"), doc = "d/n@1"; [["h1", "A title"], ["p", "First line."], ["li", "An item"]].forEach(([style, text], i) => weave("doc-block", `doc:${doc}:${i}`, { doc, id: `${doc}:${i}`, after: i ? `${doc}:${i - 1}` : null, style, text, lc: i }));
  const done = new Map(), [one] = await pass(ph, "proteus", done); assert.ok(one.recipe, one.why); assert.deepEqual(await pass(ph, "proteus", done), []); assert.deepEqual(await pass(ph, "proteus", new Map()), [], "nor after a restart");
  const out = path.join(d, "n.docx"); fs.writeFileSync(out, await serve(ph, one.recipe, "docx")); const xml = execFileSync("unzip", ["-p", out, "word/document.xml"], { encoding: "utf8" });
  const at = ["A title", "First line.", "An item"].map((t) => xml.indexOf(t)); assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], String(at)); assert.ok(!xml.includes("w:del"), "nothing struck out");
});
