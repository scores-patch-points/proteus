// render.mjs: an edit that cannot be served from the sources' own samples (different cameras, stills, a separate soundtrack, a cut between whole frames) is rendered once, at the largest source's size,
// near the source's quality (x264 crf 16, AAC 256k). The render is a cache beside the chunks; the recipe is what is kept.
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto"; import { execFileSync, spawn } from "node:child_process";
import * as VF from "./vfold.mjs"; import { isStill } from "./still.mjs";
export const RENDER = "render@v1";
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex"), r6 = (x) => Math.round(+x * 1e6) / 1e6;
const probe = (file) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height,r_frame_rate", "-of", "json", file], { encoding: "utf8" })).streams || [];
const run = (args) => new Promise((ok, no) => { const p = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] }); let e = ""; p.stderr.on("data", (d) => (e = (e + d).slice(-600))); p.on("error", no); p.on("close", (c) => (c ? no(new Error(e)) : ok())); });
const clean = (clips) => clips.map((c) => ({ s: r6(c.s), e: r6(c.e), in: r6(c.in), media: c.media })).sort((a, b) => a.s - b.s);

export async function render(clips, aclips, out) {
  const V = [...clips].sort((a, b) => a.s - b.s), info = new Map(); for (const c of [...V, ...(aclips || [])]) if (!info.has(c.path)) info.set(c.path, probe(c.path));
  const pictures = V.map((c) => info.get(c.path).find((s) => s.codec_type === "video")), even = (n) => n - (n % 2);
  const W = even(Math.max(...pictures.map((p) => p.width))), H = even(Math.max(...pictures.map((p) => p.height)));
  const rate = V.map((c, i) => (isStill(c.path) ? null : pictures[i].r_frame_rate)).find(Boolean) || "24/1";
  const inputs = [], graph = []; let n = 0;
  const add = (args) => { inputs.push(...args); return n++; };
  const total = V.reduce((m, c) => Math.max(m, c.e), 0), own = !aclips;
  V.forEach((c, i) => {
    const d = r6(c.e - c.s), k = add(isStill(c.path) ? ["-loop", "1", "-framerate", rate, "-t", String(d), "-i", c.path] : ["-ss", String(c.in), "-t", String(d), "-i", c.path]);
    graph.push(`[${k}:v:0]fps=${rate},scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,trim=duration=${d},setpts=PTS-STARTPTS[v${i}]`);
    if (own) { const has = !isStill(c.path) && info.get(c.path).some((s) => s.codec_type === "audio"), a = has ? k : add(["-f", "lavfi", "-t", String(d), "-i", "anullsrc=r=48000:cl=stereo"]); graph.push(`[${a}:a:0]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${d},asetpts=PTS-STARTPTS[a${i}]`); }
  });
  graph.push(`${V.map((_, i) => `[v${i}]${own ? `[a${i}]` : ""}`).join("")}concat=n=${V.length}:v=1:a=${own ? 1 : 0}${own ? "[v][a]" : "[v]"}`);
  if (!own) {   // the soundtrack: its own clips laid on the same time line, silence between, cut where the picture ends
    const A = [...aclips].sort((a, b) => a.s - b.s); A.forEach((c, i) => { const d = r6(c.e - c.s), k = add(["-ss", String(c.in), "-t", String(d), "-i", c.path]); graph.push(`[${k}:a:0]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${d},asetpts=PTS-STARTPTS,adelay=${Math.round(c.s * 1000)}:all=1[s${i}]`); });
    graph.push(`${A.map((_, i) => `[s${i}]`).join("")}amix=inputs=${A.length}:normalize=0:duration=longest,apad,atrim=duration=${total}[a]`);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true }); const tmp = `${out}.${process.pid}.tmp.mp4`;
  await run(["-v", "error", "-y", ...inputs, "-filter_complex", graph.join(";"), "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-crf", "16", "-preset", "fast", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", "-t", String(total), tmp]);
  fs.renameSync(tmp, out);
}

export const renderProjector = {
  name: RENDER,
  identity: ({ clips, aclips, total }) => ({ projector: RENDER, total: r6(total), clips: clean(clips), ...(aclips ? { aclips: clean(aclips) } : {}) }),
  where: ({ clips, aclips }) => Object.fromEntries([...clips, ...(aclips || [])].map((c) => [c.media, c.path])),
  inputsFromBody: (body, resolve) => { const missing = [], give = (c) => { const p = resolve(c.media, body.where?.[c.media]); if (!p || !fs.existsSync(p)) missing.push(c.media); return { ...c, path: p }; }; return { inputs: { clips: body.clips.map(give), aclips: body.aclips ? body.aclips.map(give) : null, total: body.total }, missing }; },
  async build(inputs) {
    const t0 = Date.now(), id = sha(JSON.stringify(this.identity(inputs))), out = path.join(VF.CACHE, "render", `${id}.mp4`), had = fs.existsSync(out);
    if (!had) await render(inputs.clips, inputs.aclips, out);
    const size = fs.statSync(out).size, v = { size, header: Buffer.alloc(0), pieces: [{ file: out, at: 0, off: 0, len: size }] };
    return { v, size, header_sha256: sha(JSON.stringify(this.identity(inputs))), chunks: 1, made: had ? 0 : 1, ms: Date.now() - t0, frames: Math.round(inputs.total * 24) };
  },
};
