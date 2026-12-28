// wavfold.mjs: an edit of SOUND alone folds to a WAV: one computed header over the same cached 4 s chunks of source sound the picture folds use (48 kHz, stereo, 16-bit), cut to the exact sample.
import fs from "node:fs"; import crypto from "node:crypto";
import * as VF from "./vfold.mjs"; import * as AVF from "./avfold.mjs"; 

export const WAV_PROJECTOR = `wavfold@v1.${AVF.AV}`;
const r6 = (x) => Math.round(+x * 1e6) / 1e6, sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const norm = (clips) => clips.map((c) => ({ ...c, s: r6(c.s), e: r6(c.e), in: r6(c.in) }));

export async function wavfold(clips, total, { workers = 6 } = {}) {
  const t0 = Date.now(), ap = AVF.planAudio(clips, total, AVF.AR);   // at one "frame" a sample, every cut is where it was asked
  const todo = [...ap.need.values()].filter((c) => !fs.existsSync(AVF.audioChunkPath(c.media, c.k))), q = [...todo];
  await Promise.all(Array.from({ length: workers }, async () => { while (q.length) { const c = q.shift(); await AVF.makeAudioChunk(c.src, c.media, c.k); } }));
  const bytes = ap.N * AVF.BPF; if (bytes + 44 >= 2 ** 32) throw new Error("longer than a WAV file can be");
  const header = Buffer.alloc(44); header.write("RIFF", 0); header.writeUInt32LE(36 + bytes, 4); header.write("WAVEfmt ", 8); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(AVF.CH, 22); header.writeUInt32LE(AVF.AR, 24); header.writeUInt32LE(AVF.AR * AVF.BPF, 28); header.writeUInt16LE(AVF.BPF, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(bytes, 40);
  const quiet = ap.runs.some((r) => r.silence) ? AVF.silenceChunk() : null; let at = 44;
  const pieces = ap.runs.map((r) => { const len = r.n * AVF.BPF, p = { file: r.silence ? quiet : AVF.audioChunkPath(r.key.split("|")[0], Number(r.key.split("|")[1])), at, off: r.off, len }; at += len; return p; });
  return { size: at, header, pieces, ms: Date.now() - t0, made: todo.length, chunks: ap.need.size, audio_samples: ap.N };
}

export const wavProjector = {
  name: WAV_PROJECTOR,
  identity: ({ clips, total }) => ({ projector: WAV_PROJECTOR, total: r6(total), clips: norm(clips).map(({ s, e, in: i, media }) => ({ s, e, in: i, media })).sort((a, b) => a.s - b.s) }),
  where: ({ clips }) => Object.fromEntries(clips.map((c) => [c.media, c.path])),
  inputsFromBody: (body, resolve) => { const missing = [], clips = body.clips.map((c) => { const path = resolve(c.media, body.where?.[c.media]); if (!path || !fs.existsSync(path)) missing.push(c.media); return { ...c, path }; }); return { inputs: { clips, total: body.total }, missing }; },
  async build({ clips, total }, opts = {}) { const v = await wavfold(norm(clips), total, opts); return { v, size: v.size, chunks: v.chunks, header_sha256: sha(v.header), ms: v.ms, made: v.made, frames: v.audio_samples }; },
};
