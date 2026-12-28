// watch.mjs: Proteus takes up edits off the log by itself. Nobody calls it: whoever edits weaves `placement` entries, and each pass folds what changed, building its chunks ahead of being asked.
// One pass: for every (project, sequence) with live placements on V1 whose set of entries is new, weave its recipe (long-GOP picture, with sound). What cannot be folded is said on the log as `vfile-refused`.
import { clipsFromPlacements } from "./placements.mjs";
import fs from "node:fs"; import { original, originalProjector } from "./original.mjs"; import { renderProjector } from "./render.mjs"; import * as PG from "./pages.mjs"; import { isStill } from "./still.mjs"; import * as PF from "./pfile.mjs"; import { wavProjector } from "./wavfold.mjs"; import * as DF from "./docfold.mjs";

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
      const mine = ph.L.P.fold(ph.reader(), { kind: "placement" }).entries.filter((e) => e.body?.project === project && e.body?.sequence === sequence), doc = PG.projectorOfTrack(String(mine[0]?.body.track || "").toUpperCase());
      let r;
      if (doc) {   // pages, rows or paragraphs, in the order woven
        const clips = mine.sort((a, b) => a.body.s - b.body.s).map((e) => { if (!fs.existsSync(e.body.path)) throw new Error(`${e.body.path} is not there`); return { path: e.body.path, media: PG.contentId(e.body.path), in: e.body.in, out: e.body.out }; });
        r = await PF.record(ph, by, { project, sequence, inputs: { clips }, cite: mine.map((e) => e.id) }, { projector: PG.pagesProjector(doc), build });
      } else {
        const got = clipsFromPlacements(ph, { project, sequence, detect: true }), inputs = { clips: got.clips, aclips: got.aclips, total: got.total };
        if (got.sound) r = await PF.record(ph, by, { project, sequence, inputs, cite: got.cites }, { projector: wavProjector, build });
        else {
          // the camera's own samples where they can be; otherwise rendered once at full size
          const why = got.aclips ? "a soundtrack of its own" : got.clips.some((c) => isStill(c.path)) ? "a still" : original([...got.clips].sort((a, b) => a.s - b.s)).why;
          if (why) log(`${project}/${sequence}: rendering (${why})`);
          r = await PF.record(ph, by, { project, sequence, inputs, cite: got.cites }, { projector: why ? renderProjector : originalProjector, build });
        }
      }
      out.push({ project, sequence, recipe: r.recipe }); log(`${project}/${sequence}: ${r.recipe.slice(0, 16)} ${r.unchanged ? "as it was" : "folded"}`);
    } catch (e) {
      ph.weave(by, "vfile-refused", `vfile-refused:${project}:${sequence}`, { project, sequence, why: String(e.message).slice(0, 300) }, ids);
      out.push({ project, sequence, why: e.message }); log(`${project}/${sequence}: not folded: ${e.message}`);
    }
    done.set(k, stamp);
  }
  // documents: the paragraphs woven for each, folded to a Word document
  const docs = new Map();
  for (const e of ph.L.P.fold(ph.reader(), { kind: "doc-block" }).entries) if (e.body?.doc) { const d = docs.get(e.body.doc) || docs.set(e.body.doc, { ids: [], owner: e.by }).get(e.body.doc); d.ids.push(e.id); }
  for (const [doc, { ids, owner }] of docs) {
    const k = JSON.stringify(["doc", doc]), stamp = ids.sort().join(",");
    if (done.get(k) === stamp || (!done.has(k) && settled.has(stamp))) { done.set(k, stamp); continue; }
    try { const r = await DF.recordDoc(ph, by, { doc, owner }); out.push({ project: doc, sequence: "main", recipe: r.recipe }); log(`${doc}: ${r.recipe.slice(0, 16)} folded`); }
    catch (e) { ph.weave(by, "vfile-refused", `vfile-refused:${doc}:main`, { project: doc, sequence: "main", why: String(e.message).slice(0, 300) }, ids); out.push({ project: doc, why: e.message }); log(`${doc}: not folded: ${e.message}`); }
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
