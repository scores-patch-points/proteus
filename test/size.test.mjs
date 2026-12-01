// A frame size of the edit's own (vertical video). Each test names the way the claim could be false. Run: node --test test/size.test.mjs
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawnSync } from "node:child_process";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "size-test-")); process.env.SLATE_VFOLD_CACHE = path.join(tmp, "chunks"); process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
const { loadLib, Pharos } = await import("../lib/door.mjs"); const VFL = await import("../lib/vfile.mjs"); const MG = await import("../lib/manage.mjs"); const LGF = await import("../lib/lgfold.mjs"); const EX = await import("../lib/export.mjs"); const W = await import("../lib/watch.mjs"); const { essence } = await import("../lib/essence.mjs");
const run = (cmd, a) => { const r = spawnSync(cmd, a, { maxBuffer: 1 << 28 }); if (r.status !== 0) throw new Error(cmd + ": " + r.stderr); return r.stdout; };
fs.mkdirSync(path.join(tmp, "src"), { recursive: true });
const A = path.join(tmp, "src", "wide.mp4"); run("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=320x180:r=24:d=8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "24", A]);
const lib = await loadLib(), by = "proteus"; let n = 0; const fresh = () => new Pharos({ dir: path.join(tmp, `ph${++n}`), lib });
const clip = () => ({ s: 0, e: 2, in: 1, path: A, media: essence(A, { persist: false }), crop: "" });
const dims = (file) => String(run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=width,height,nb_read_frames", "-of", "csv=p=0", file])).trim();
/** luma of one pixel of the first frame */
const luma = (file, x, y) => run("ffmpeg", ["-v", "error", "-i", file, "-frames:v", "1", "-vf", `format=gray,crop=1:1:${x}:${y}`, "-f", "rawvideo", "-"])[0];
const rec = (ph, sequence, o = {}) => VFL.record(ph, by, { project: "p", sequence, clips: [clip()], total: 2, ...o }, { lg: true, build: true });
const body = (ph, r) => ph.entry(r.id).body;

test("FALSE IF: the file is not the size asked for, or a wide picture is stretched to fill a tall frame instead of fitted and padded black", async () => {
  const ph = fresh(), r = await rec(ph, "tall", { size: "180x320" }), out = path.join(tmp, "tall.mp4");
  await EX.keepExport(ph, by, { project: "p", sequence: "tall", to: out });
  assert.equal(dims(out), "180,320,48");
  assert.ok(luma(out, 90, 160) > 200, "the middle is the picture"); assert.ok(luma(out, 90, 20) < 20 && luma(out, 90, 300) < 20, "above and below it is black");
  const b = body(ph, r); assert.deepEqual([b.w, b.h, b.frame, b.fit], [180, 320, "180x320", "pad"]);
  const c = await VFL.check(ph, by, { project: "p", sequence: "tall" }); assert.equal(c.status, "identical", JSON.stringify(c));
});

test("FALSE IF: a bad size, or a size on the fold that has only one, is taken and ignored", async () => {
  for (const bad of ["181x320", "180", "8x320", "180x9000"]) await assert.rejects(rec(fresh(), "b", { size: bad }), (e) => e.code === "bad_size", bad);
  await assert.rejects(VFL.record(fresh(), by, { project: "p", sequence: "i", clips: [clip()], total: 2, size: "180x320" }, {}), (e) => e.code === "bad_size");
});

test("FALSE IF: sizes share a cache, or eviction misses a sized file's chunks: evicting it removes its own chunk and never the 1280x720 chunk of the same clip", async () => {
  const ph = fresh(), small = await rec(ph, "S", { size: "180x320" }); await rec(ph, "Wide");
  const media = clip().media, mine = LGF.chunkPath(media, "", 0, 24, "180x320"), plain = LGF.chunkPath(media, "", 0, 24);
  assert.notEqual(mine, plain); assert.ok(fs.existsSync(mine) && fs.existsSync(plain));
  assert.deepEqual(MG.chunkPaths(body(ph, small)), [mine]);
  const w = lib.P.open(ph.name, { dir: ph.dir, writer: "eodb" }); lib.P.weave(w, { cell: "DEF·Figure", kind: "kind", addr: "kind:vfile-evict", body: { name: "vfile-evict", cell: "SEG·Figure" }, basis: {} });
  lib.P.weave(w, { cell: "SEG·Figure", kind: "vfile-evict", addr: "vfile-evict:s", body: { recipe: small.recipe, why: "test" }, of: [small.id], basis: {} });
  const r = MG.sweep(ph, by); assert.equal(r.results[0].chunks_removed, 1, JSON.stringify(r)); assert.ok(!fs.existsSync(mine) && fs.existsSync(plain));
});

test("FALSE IF: the watcher forgets the size: after an edit, a sequence recorded tall is rebuilt tall without being told again", async () => {
  const ph = fresh(), w = lib.P.open(ph.name, { dir: ph.dir, writer: "slate-gui" });
  lib.P.weave(w, { cell: "DEF·Figure", kind: "kind", addr: "kind:placement", body: { name: "placement", cell: "INS·Figure" }, basis: {} });
  const put = (e) => lib.P.weave(w, { cell: "INS·Figure", kind: "placement", addr: "clip:p:c1", body: { project: "p", sequence: "Main", track: "V1", clip: "c1", s: 0, e, in: 1, out: 1 + e, path: A }, basis: {} });
  const drop = (id) => lib.P.weave(w, { cell: "NUL·Figure", kind: "retract", addr: `retract:${id.slice(0, 16)}`, body: { why: "moved" }, of: [id], basis: {} });
  const c1 = put(2); const [first] = await W.watcher(ph, by, { settleMs: 0, size: "180x320" }).tick(); assert.equal(first.event, "built", JSON.stringify(first)); assert.equal(first.settings.size, "180x320");
  drop(c1.id); put(3); const [second] = await W.watcher(ph, by, { settleMs: 0 }).tick(); assert.equal(second.event, "built"); assert.equal(second.settings.size, "180x320"); assert.notEqual(second.recipe, first.recipe);
  const out = path.join(tmp, "main.mp4"); await EX.keepExport(ph, by, { project: "p", sequence: "Main", to: out }); assert.equal(dims(out), "180,320,72");
});
