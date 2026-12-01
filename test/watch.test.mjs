// Proteus watch: the virtual file follows the edit without being asked. Each test names the way the claim could be false. Run: node --test test/watch.test.mjs
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawnSync } from "node:child_process";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "watch-test-")); process.env.SLATE_VFOLD_CACHE = path.join(tmp, "chunks");
const { loadLib, Pharos } = await import("../lib/door.mjs"); const W = await import("../lib/watch.mjs"); const PF = await import("../lib/pfile.mjs");
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
const ff = (...a) => { const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...a], { maxBuffer: 1 << 28 }); if (r.status !== 0) throw new Error("ffmpeg: " + r.stderr); };
fs.mkdirSync(path.join(tmp, "src"), { recursive: true });
const A = path.join(tmp, "src", "a.mp4"); ff("-f", "lavfi", "-i", "testsrc2=s=320x180:r=24:d=8", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "24", "-c:a", "aac", "-shortest", A);
const lib = await loadLib();
const editor = (name) => {
  const ph = new Pharos({ dir: path.join(tmp, name), lib }), w = ph.L.P.open(ph.name, { dir: ph.dir, writer: "slate-gui" });
  ph.L.P.weave(w, { cell: "DEF·Figure", kind: "kind", addr: "kind:placement", body: { name: "placement", cell: "INS·Figure" }, basis: {} });
  const put = (clip, s, e, inn, extra = {}) => ph.L.P.weave(w, { cell: "INS·Figure", kind: "placement", addr: `clip:p:${clip}`, body: { project: "p", sequence: "Main", track: "V1", clip, s, e, in: inn, out: inn + e - s, path: A, ...extra }, basis: {} });
  const drop = (id) => ph.L.P.weave(w, { cell: "NUL·Figure", kind: "retract", addr: `retract:${id.slice(0, 16)}`, body: { why: "moved" }, of: [id], basis: {} });
  return { ph, put, drop };
};

test("FALSE IF: an edit does not reach the file: one tick builds it, an unchanged log builds nothing more, a moved cut is rebuilt and the old recipe is retired", async () => {
  const { ph, put, drop } = editor("a"); put("c1", 0, 2, 1); const c2 = put("c2", 2, 4, 5);
  const w = W.watcher(ph, "proteus", { settleMs: 0 });
  const [first] = await w.tick(); assert.equal(first.event, "built", JSON.stringify(first)); assert.equal(first.frames, 96); assert.match(first.url, /^\/v\/[0-9a-f]{16}\.mp4$/); assert.deepEqual([first.settings.lg, first.settings.audio], [true, true]);
  assert.deepEqual(await w.tick(), [], "nothing changed, nothing done");
  drop(c2.id); put("c2", 2, 3.5, 5.5);
  const [second] = await w.tick(); assert.equal(second.event, "built"); assert.equal(second.frames, 84); assert.notEqual(second.recipe, first.recipe); assert.equal(second.made, 0, "the source's chunks were already there");
  assert.deepEqual(PF.live(ph, "p", "Main").map((e) => e.body.recipe), [second.recipe]);
});

test("FALSE IF: it builds while the editor is still moving: nothing happens until the placements have held still for the settle time", async () => {
  const { ph, put, drop } = editor("b"); let t = 1000; const calls = [];
  const w = W.watcher(ph, "proteus", { settleMs: 1500, now: () => t, build: async () => { calls.push(t); return { recipe: "r".repeat(64), frames: 1, made: 0, ms: 0 }; } });
  let last = put("c1", 0, 2, 1); await w.tick(); t += 1000; drop(last.id); last = put("c1", 0, 2.5, 1); await w.tick(); t += 1000; await w.tick();
  assert.deepEqual(calls, [], "still inside the settle time after the last move"); assert.equal(w.pending(), true);
  t += 600; await w.tick(); assert.equal(calls.length, 1); t += 5000; await w.tick(); assert.equal(calls.length, 1);
});

test("FALSE IF: a failure loops: a missing source is reported once and tried again only after the placements change", async () => {
  const { ph, put, drop } = editor("c"); const bad = put("c1", 0, 2, 1, { path: path.join(tmp, "src", "gone.mp4") });
  const w = W.watcher(ph, "proteus", { settleMs: 0 });
  const [e] = await w.tick(); assert.deepEqual([e.event, e.code], ["failed", "no_file"]); assert.deepEqual(await w.tick(), []);
  drop(bad.id); put("c1", 0, 2, 1); const [ok] = await w.tick(); assert.equal(ok.event, "built");
});

test("FALSE IF: it overrides what a person chose: a sequence already recorded all-intra without sound stays so; sound alone is not a picture", async () => {
  const { ph, put } = editor("d"); put("c1", 0, 2, 1);
  const VFL = await import("../lib/vfile.mjs"), { clipsFromPlacements } = await import("../lib/placements.mjs"), c = clipsFromPlacements(ph, { project: "p", sequence: "Main" });
  await VFL.record(ph, "operator:t", { project: "p", sequence: "Main", clips: c.clips, total: c.total, cite: c.cites }, { build: true });
  assert.deepEqual(W.recordedSettings(ph, { project: "p", sequence: "Main" }), { lg: false, audio: false, fps: null });
  const [r] = await W.watcher(ph, "proteus", { settleMs: 0 }).tick(); assert.equal(r.event, "current", JSON.stringify(r)); assert.deepEqual([r.settings.lg, r.settings.audio], [false, false]);
  const sound = editor("e"); sound.put("s1", 0, 2, 1, { track: "A1" }); const [n] = await W.watcher(sound.ph, "proteus", { settleMs: 0 }).tick(); assert.equal(n.event, "waiting");
});

test("FALSE IF: the command is not wired: `proteus watch --once` builds what is there and says so as one JSON line each", () => {
  const { ph, put } = editor("f"); put("c1", 0, 2, 1);
  const r = spawnSync(process.execPath, ["bin/proteus.mjs", "watch", "--pharos", ph.dir, "--once"], { encoding: "utf8", env: process.env });
  assert.equal(r.status, 0, r.stderr); const lines = r.stdout.trim().split("\n").map((l) => JSON.parse(l)); assert.deepEqual(lines.map((l) => [l.event, l.project, l.sequence]), [["built", "p", "Main"]]);
});

test("FALSE IF: a frame size is silently ignored: a fold without the option refuses it by name instead of stretching the picture", async () => {
  const LGF = await import("../lib/lgfold.mjs"), { ph, put } = editor("g"); put("c1", 0, 2, 1);
  const [e] = await W.watcher(ph, "proteus", { settleMs: 0, size: "1080x1920" }).tick();
  if (typeof LGF.parseSize === "function") assert.equal(e.event, "built", JSON.stringify(e)); else assert.deepEqual([e.event, e.code], ["failed", "bad_size"]);
});

test("FALSE IF: exports pile up, or a person's file is overwritten: one kept file follows the edit, the ledger shows one live export, and a changed or foreign file is left alone", async () => {
  const EX = await import("../lib/export.mjs"), { ph, put, drop } = editor("h"), out = path.join(tmp, "out"); fs.mkdirSync(out);
  const c1 = put("c1", 0, 2, 1); const w = W.watcher(ph, "proteus", { settleMs: 0, keep: out });
  const first = await w.tick(); assert.deepEqual(first.map((e) => e.event), ["built", "file-written"], JSON.stringify(first)); const file = path.join(out, "p-Main.mp4"); assert.equal(first[1].path, file);
  const a = fs.readFileSync(file);
  drop(c1.id); const c2 = put("c1", 0, 3, 1); const second = await w.tick(); assert.deepEqual([second[1].event, second[1].replaced], ["file-written", true]);
  assert.deepEqual(fs.readdirSync(out), ["p-Main.mp4"], "one file, no copies, no temp file"); assert.notEqual(fs.readFileSync(file).length, a.length);
  const live = EX.listExports(ph, { project: "p", verify: true }); assert.deepEqual(live.map((x) => [x.path, x.state, x.stale]), [[file, "present", false]]);
  const again = await EX.keepExport(ph, "proteus", { project: "p", sequence: "Main", dir: out }); assert.equal(again.unchanged, true);
  fs.writeFileSync(file, "someone's own work"); drop(c2.id); put("c1", 0, 2.5, 1); const third = await w.tick(); assert.deepEqual([third[1].event, third[1].code], ["failed", "not_ours"]); assert.equal(fs.readFileSync(file, "utf8"), "someone's own work");
  assert.equal(EX.keptName("a b/c", "../x"), "a-b-c-x.mp4");
});

test("FALSE IF: the one address does not follow the edit, or it hands out a replaced version", async () => {
  const { createServer, livePath } = await import("../lib/serve.mjs"), { ph, put, drop } = editor("i"); const w = W.watcher(ph, "proteus", { settleMs: 0 });
  const srv = createServer(ph); await new Promise((ok) => srv.listen(0, "127.0.0.1", ok)); const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await fetch(base + livePath("p", "Main"), { redirect: "manual" })).status, 404);
    const c1 = put("c1", 0, 2, 1); await w.tick(); const one = await fetch(base + livePath("p", "Main"), { redirect: "manual" }); assert.equal(one.status, 302); const v1 = one.headers.get("location");
    const bytes1 = Buffer.from(await (await fetch(base + v1)).arrayBuffer());
    drop(c1.id); put("c1", 0, 3, 1); await w.tick(); const two = await fetch(base + livePath("p", "Main"), { redirect: "manual" }); const v2 = two.headers.get("location"); assert.notEqual(v2, v1);
    assert.equal((await fetch(base + v1)).status, 404, "the replaced version no longer serves, as before");
    const followed = await fetch(base + livePath("p", "Main")); assert.equal(followed.status, 200); assert.notEqual((await followed.arrayBuffer()).byteLength, bytes1.length);
  } finally { srv.close(); }
});
