// Every kind of clip, through the watcher and the server: what comes out is read by other programs and held against what went in.
import { test } from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execFileSync, spawnSync } from "node:child_process";
const d = fs.mkdtempSync(path.join(os.tmpdir(), "every-")); process.env.SLATE_VFOLD_CACHE = path.join(d, "cache");
const { loadLib, Pharos } = await import("../lib/door.mjs"); const { pass } = await import("../lib/watch.mjs"); const { createServer } = await import("../lib/serve.mjs"); const PG = await import("../lib/pages.mjs");
test.after(() => fs.rmSync(d, { recursive: true, force: true }));
const at = (n) => path.join(d, n), ff = (...a) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a], { maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
let n = 0;
async function folded(track, clips) {
  const ph = new Pharos({ dir: at(`log${++n}`), lib: await loadLib() }), ed = ph.L.P.open("edits", { dir: ph.dir, writer: "hyphae" });
  ph.L.P.weave(ed, { cell: "DEF·Figure", kind: "kind", addr: "kind:placement", body: { name: "placement", cell: "INS·Figure" }, basis: {} });
  let s = 0; clips.forEach((c, i) => { const long = c.track ? c.e - c.s : track === "V1" || track === "A1" ? c.out - c.in : 1; ph.L.P.weave(ed, { cell: "INS·Figure", kind: "placement", addr: `placement:d:x:${i}`, body: { project: "d", sequence: "x", track: c.track || track, s: c.s ?? s, e: c.e ?? s + long, in: c.in ?? 0, out: c.out ?? null, clip: String(i), source: "x", path: at(c.file) }, of: [], basis: {} }); if (!c.track) s += long; });
  const said = [], [one] = await pass(ph, "proteus", new Map(), { log: (m) => said.push(m) }); assert.ok(one.recipe, one.why);
  const srv = createServer(ph); await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  try { const st = await (await fetch(`http://127.0.0.1:${srv.address().port}/status`)).json(), url = `http://127.0.0.1:${srv.address().port}${st[0].url}`, r = await fetch(url); assert.equal(r.status, 200, await r.clone().text().then((t) => t.slice(0, 300))); const bytes = Buffer.from(await r.arrayBuffer()), file = at(`out${n}${st[0].url.slice(st[0].url.lastIndexOf("."))}`); fs.writeFileSync(file, bytes); return { file, bytes, said: said.join(" ") }; } finally { srv.close(); }
}
const frames = (f) => String(ff("-i", f, "-map", "0:v:0", "-f", "framemd5", "-")).split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split(",").at(-1).trim());
const clean = (f) => assert.equal(spawnSync("ffmpeg", ["-v", "error", "-i", f, "-f", "null", "-"], { encoding: "utf8" }).stderr.trim(), "");
const probe = (f, e) => spawnSync("ffprobe", ["-v", "error", "-show_entries", e, "-of", "csv=p=0", f], { encoding: "utf8" }).stdout.trim();
const movie = (name, hue, size = "640x360", more = ["-g", "1"]) => ff("-f", "lavfi", "-i", `testsrc2=size=${size}:rate=24:duration=6,hue=h=${hue}`, "-f", "lavfi", "-i", `sine=frequency=${300 + hue}:sample_rate=48000:duration=6`, "-c:v", "libx264", ...more, "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", at(name));

test("clips alike and cut on whole frames: the camera's own bytes, not one frame re-encoded", async () => {
  movie("a.mp4", 0); movie("b.mp4", 90);
  const r = await folded("V1", [{ file: "b.mp4", in: 2, out: 3.5 }, { file: "a.mp4", in: 1, out: 2 }]); assert.ok(!r.said.includes("rendering"), r.said); clean(r.file);
  assert.deepEqual(frames(r.file), [...frames(at("b.mp4")).slice(48, 84), ...frames(at("a.mp4")).slice(24, 48)]); const { movieOf } = await import("../lib/original.mjs"), x = movieOf(at("a.mp4")).tracks[0].samples[30]; assert.ok(r.bytes.includes(fs.readFileSync(at("a.mp4")).subarray(x.off, x.off + x.n)), "a frame's own bytes are in it");
});
test("a soundtrack of its own, a still, and clips of another size: rendered at the largest size", async () => {
  movie("small.mp4", 30, "640x360", ["-g", "48"]); movie("big.mp4", 60, "1920x1080", ["-g", "48"]); ff("-f", "lavfi", "-i", "color=c=red:size=400x400", "-frames:v", "1", at("p.png")); ff("-f", "lavfi", "-i", "anoisesrc=sample_rate=48000:duration=8:seed=2", "-ac", "2", at("track.wav"));
  const r = await folded("V1", [{ file: "small.mp4", in: 0.5, out: 1.5 }, { file: "p.png", in: 0, out: 1 }, { file: "big.mp4", in: 1, out: 2 }, { file: "track.wav", track: "A1", s: 0, e: 3, in: 2, out: 5 }]); clean(r.file);
  assert.equal(probe(r.file, "stream=width,height").split("\n")[0], "1920,1080"); assert.ok(Math.abs(Number(probe(r.file, "format=duration")) - 3) < 0.1);
  const loud = (f, ss) => { const b = ff("-ss", String(ss), "-t", "1", "-i", f, "-map", "0:a:0", "-ac", "1", "-f", "s16le", "-"); let z = 0; for (let i = 2; i < b.length; i += 2) if ((b.readInt16LE(i) < 0) !== (b.readInt16LE(i - 2) < 0)) z++; return z; };
  assert.ok(loud(r.file, 1) > 10000, "the noise of the soundtrack, not the clip's tone");
});
test("pages of PDFs", async () => {
  for (const [name, words] of [["one.pdf", ["alpha", "bravo", "charlie"]], ["two.pdf", ["delta", "echo"]]]) { const parts = words.map((w, i) => { fs.writeFileSync(at(`${w}.txt`), `${w} page\n`); execFileSync("mutool", ["convert", "-o", at(`${w}.pdf`), at(`${w}.txt`)], { stdio: "pipe" }); return at(`${w}.pdf`); }); execFileSync("mutool", ["merge", "-o", at(name), ...parts], { stdio: "pipe" }); }
  const r = await folded("P1", [{ file: "two.pdf", in: 1, out: 2 }, { file: "one.pdf", in: 0, out: 2 }]); const said = execFileSync("mutool", ["draw", "-F", "txt", r.file], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const pos = ["echo page", "alpha page", "bravo page"].map((w) => said.indexOf(w)); assert.ok(pos[0] >= 0 && pos[0] < pos[1] && pos[1] < pos[2], said); assert.ok(!said.includes("charlie") && !said.includes("delta"));
});
test("rows of sheets: csv stays csv; with an xlsx among them it is xlsx, and reads back", async () => {
  fs.writeFileSync(at("a.csv"), 'name,n\n"Smith, J",1\nLee,2\nKim,3\n'); const c = await folded("S1", [{ file: "a.csv", in: 0, out: 2 }, { file: "a.csv", in: 3 }]); assert.equal(c.file.endsWith(".csv"), true); assert.equal(String(c.bytes), 'name,n\n"Smith, J",1\nKim,3\n');
  fs.writeFileSync(at("b.xlsx"), PG.writeXlsx([["city", "pop"], ["A & B", 10], ["", 7]])); const x = await folded("S1", [{ file: "a.csv", in: 0, out: 1 }, { file: "b.xlsx", in: 1 }]); assert.equal(x.file.endsWith(".xlsx"), true); assert.deepEqual(PG.xlsxRows(x.bytes), [["name", "n"], ["A & B", 10], ["", 7]]);
});
test("writing: Markdown's bold, links and pictures carry into Word; a Word file made by another program is a clip too", async () => {
  ff("-f", "lavfi", "-i", "color=c=blue:size=300x200", "-frames:v", "1", at("fig.png")); fs.writeFileSync(at("n.md"), "# Title\nsome **bold** and *slant* and [a link](https://example.org/x)\n![figure](fig.png)\n- item\n");
  fs.writeFileSync(at("h.html"), "<html><body><p>from <b>another</b> program</p><p>second line</p></body></html>"); execFileSync("textutil", ["-convert", "docx", at("h.html"), "-output", at("w.docx")]);
  const r = await folded("D1", [{ file: "n.md" }, { file: "w.docx", in: 0, out: 1 }]), z = PG.unzip(r.bytes), xml = String(z.get("word/document.xml")()), rels = String(z.get("word/_rels/document.xml.rels")());
  assert.ok(xml.includes("<w:b/></w:rPr><w:t xml:space=\"preserve\">bold")); assert.ok(xml.includes("<w:i/></w:rPr><w:t xml:space=\"preserve\">slant")); assert.ok(rels.includes("https://example.org/x") && rels.includes("media/image1.png")); assert.ok(z.has("word/media/image1.png")); assert.ok(xml.includes("another") && !xml.includes("second line"));
  const txt = execFileSync("textutil", ["-convert", "txt", "-stdout", r.file], { encoding: "utf8" }); for (const t of ["Title", "some bold and slant and a link", "item", "from another program"]) assert.ok(txt.includes(t), `Apple reads ${t}: ${txt}`);
});
