// watch.mjs: Proteus takes up edits off the log by itself. Nobody calls it: whoever edits weaves `placement` entries, and each pass folds what changed, building its chunks ahead of being asked.
// One pass: for every (project, sequence) with live placements on V1 whose set of entries is new, weave its recipe (long-GOP picture, with sound). What cannot be folded is said on the log as `vfile-refused`.
import { clipsFromPlacements } from "./placements.mjs";
import * as VFL from "./vfile.mjs";

export async function pass(ph, by, done = new Map(), { build = true, log = () => {} } = {}) {
  const sets = new Map();
  for (const e of ph.L.P.fold(ph.reader(), { kind: "placement" }).entries) { const b = e.body; if (!b?.project || !b?.sequence) continue; const k = JSON.stringify([b.project, b.sequence]); (sets.get(k) || sets.set(k, []).get(k)).push(e.id); }
  // what an earlier run already folded or refused, for the very same placements, is left: a restart reads no footage again
  const settled = new Set(); for (const kind of ["vfile", "vfile-refused"]) for (const e of ph.L.P.fold(ph.reader(), { kind }).entries) settled.add([...(e.of || [])].sort().join(","));
  const out = [];
  for (const [k, ids] of sets) {
    const [project, sequence] = JSON.parse(k), stamp = ids.sort().join(",");
    if (done.get(k) === stamp || (!done.has(k) && settled.has(stamp))) { done.set(k, stamp); continue; }
    try {
      let got = clipsFromPlacements(ph, { project, sequence, detect: true }), r;
      const q = () => ({ project, sequence, clips: got.clips, aclips: got.aclips, total: got.total, fps: got.fps, cite: got.cites });
      try { r = await VFL.record(ph, by, q(), { lg: true, audio: true, build }); } catch (e) { if (got.aclips) throw e; log(`${project}/${sequence}: without sound (${e.message})`); r = await VFL.record(ph, by, q(), { lg: true, audio: false, build }); }
      out.push({ project, sequence, recipe: r.recipe }); log(`${project}/${sequence}: ${r.recipe.slice(0, 16)} ${r.unchanged ? "as it was" : "folded"}`);
    } catch (e) {
      ph.weave(by, "vfile-refused", `vfile-refused:${project}:${sequence}`, { project, sequence, why: String(e.message).slice(0, 300) }, ids);
      out.push({ project, sequence, why: e.message }); log(`${project}/${sequence}: not folded: ${e.message}`);
    }
    done.set(k, stamp);
  }
  return out;
}

/** pass, and pass again whenever the log may have changed; until `stop()` */
export function watch(ph, by, { every = 300, ...opts } = {}) {
  const done = new Map(); let live = true, timer = null;
  const turn = async () => { try { await pass(ph, by, done, opts); } catch (e) { (opts.log || (() => {}))(`a pass failed: ${e.message}`); } if (live) timer = setTimeout(turn, every); };
  turn(); return { stop() { live = false; clearTimeout(timer); } };
}
