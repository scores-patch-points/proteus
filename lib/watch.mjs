// watch.mjs: keep each edit's virtual file current WITHOUT anyone asking. An editor weaves `placement` entries; Proteus notices that the live
// picture (V1) or sound (A1) of a sequence changed, waits until it has stopped changing, and records and builds the recipe as `record --build`
// would. Nothing is called and nothing new is declared: it reads `placement` by kind and writes only what record writes (`vfile`).
//
//   changed    the live V1/A1 placements of a sequence, compared by content (track, s, e, in, path), not by entry id
//   settle     it builds only after that has held still for `settleMs` (an editor mid-drag weaves many steps)
//   settings   a sequence that already has a vfile keeps its sound, fold and frame rate; otherwise the caller's
//   keep       with a folder, ONE real file per sequence is kept there and replaced in place; never a second copy, never over a file it did not write
//   failure    reported once with its code, and not retried until the placements change again (a missing source does not become a busy loop)
// The pharos is folded only when a file in its folder changed.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { clipsFromPlacements } from "./placements.mjs";
import * as VFL from "./vfile.mjs";
import * as PF from "./pfile.mjs";
import * as LGF from "./lgfold.mjs";
import { livePath } from "./serve.mjs";
import { keepExport } from "./export.mjs";

const folderStamp = (dir) => { try { return fs.readdirSync(dir).sort().map((f) => { const s = fs.statSync(path.join(dir, f)); return `${f}:${s.size}:${s.mtimeMs}`; }).join("|"); } catch { return ""; } };

/** the live picture and sound of every sequence -> Map("project\0sequence" -> { project, sequence, signature }) */
export function sequencesOf(ph, { project = null, sequence = null } = {}) {
  const by = new Map();
  for (const e of ph.L.P.fold(ph.reader(), { kind: "placement" }).entries) {
    const b = e.body || {}, track = String(b.track || "").toUpperCase();
    if (!b.path || (track !== "V1" && track !== "A1") || (project && b.project !== project) || (sequence && String(b.sequence) !== sequence)) continue;
    const key = `${b.project}\0${b.sequence}`; if (!by.has(key)) by.set(key, { project: b.project, sequence: b.sequence, rows: [] });
    by.get(key).rows.push([track, +b.s, +b.e, +b.in, String(b.path)]);
  }
  for (const v of by.values()) { v.picture = v.rows.some((r) => r[0] === "V1"); v.signature = crypto.createHash("sha256").update(JSON.stringify(v.rows.map((r) => JSON.stringify(r)).sort())).digest("hex"); delete v.rows; }
  return by;
}

/** what a sequence is already recorded with; null when it has never been */
export function recordedSettings(ph, q) {
  const cur = PF.live(ph, q.project, q.sequence).at(-1); if (!cur) return null; const name = String(cur.body.projector || "");
  const lg = name.startsWith("lgfold"), { fit, w, h, fps } = cur.body; return { lg, audio: name.includes("-av"), fps: lg ? fps ?? null : null, ...(fit && w && h ? { size: `${w}x${h}` } : {}) };   // the all-intra fold has one rate, 24
}

export async function buildOne(ph, by, q, { root = null, lg = true, audio = true, fps = null, size = null } = {}) {
  const s = recordedSettings(ph, q) || { lg, audio, fps, ...(size ? { size } : {}) };
  // a fold that cannot set a frame size would take the option, say nothing, and stretch a vertical picture to 16:9
  if (s.size && typeof LGF.parseSize !== "function") throw new PF.VfileError("bad_size", `this Proteus has no frame size option, so ${s.size} cannot be made`);
  const c = clipsFromPlacements(ph, { project: q.project, sequence: q.sequence, root, fps: s.fps, detect: s.lg });
  const r = await VFL.record(ph, by, { project: q.project, sequence: q.sequence, clips: c.clips, aclips: c.aclips, total: c.total, ...(s.lg ? { fps: c.fps } : {}), ...(s.size ? { size: s.size } : {}), cite: c.cites }, { lg: s.lg, audio: s.audio, build: true });
  return { ...r, settings: { ...s, fps: s.lg ? c.fps : s.fps } };
}

/** one looker. tick() looks once and builds at most the sequences that are due; it returns the events it caused. */
export function watcher(ph, by, { project = null, sequence = null, settleMs = 1500, onEvent = () => {}, now = () => Date.now(), build = buildOne, keep = null, ...opts } = {}) {
  const state = new Map(); let stamp = null, seen = new Map();
  const say = (e) => { onEvent(e); return e; };
  return {
    async tick() {
      const st = folderStamp(ph.dir); if (st !== stamp) { stamp = st; seen = sequencesOf(ph, { project, sequence }); }
      const out = [];
      for (const [key, v] of seen) {
        const q = { project: v.project, sequence: v.sequence }; let s = state.get(key);
        if (!s || s.signature !== v.signature) { s = { signature: v.signature, since: now(), done: false }; state.set(key, s); }
        if (s.done || now() - s.since < settleMs) continue;
        s.done = true;
        if (!v.picture) { out.push(say({ event: "waiting", ...q, why: "no picture on V1 to build" })); continue; }
        try {
          const r = await build(ph, by, q, opts);
          out.push(say({ event: r.unchanged ? "current" : "built", ...q, recipe: r.recipe, live: livePath(q.project, q.sequence), url: `/v/${r.recipe.slice(0, 16)}.mp4`, size: r.size, frames: r.frames, made: r.made, ms: r.ms, settings: r.settings }));
          if (keep) { const k = await keepExport(ph, by, { ...q, dir: keep }); out.push(say({ event: k.unchanged ? "file-current" : "file-written", ...q, path: k.path, size: k.size, replaced: !!k.replaced, recipe: k.recipe })); }
        } catch (e) { out.push(say({ event: "failed", ...q, code: e.code || "error", why: String(e.message || e).slice(0, 300) })); }
      }
      return out;
    },
    /** true when something has changed and is still settling */
    pending() { return [...state.values()].some((s) => !s.done); },
    sequences() { return seen.size; },
  };
}

export async function watch(ph, by, { intervalMs = 1000, once = false, signal = null, ...opts } = {}) {
  const w = watcher(ph, by, once ? { ...opts, settleMs: 0 } : opts), all = [];
  for (;;) {
    all.push(...(await w.tick()));
    if (once && !w.pending()) return all;
    if (signal?.aborted) return all;
    await new Promise((ok) => { const t = setTimeout(ok, intervalMs); signal?.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true }); });
  }
}
