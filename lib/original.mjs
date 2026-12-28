// original.mjs: the camera's own samples under a new index: no decoding, no encoding, the quality of the source exactly. Possible when every clip is encoded alike (same codec setup, picture and sound)
// and every cut begins on a whole frame (always so where each frame stands alone). When it is not, `why` says which, and the edit is rendered instead (render.mjs).
import fs from "node:fs"; import crypto from "node:crypto";
export const ORIGINAL = "original@v1";
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex"), r6 = (x) => Math.round(+x * 1e6) / 1e6;
const read = (file, a, b) => { const fd = fs.openSync(file, "r"); try { const out = Buffer.alloc(b - a); return out.subarray(0, fs.readSync(fd, out, 0, b - a, a)); } finally { fs.closeSync(fd); } };
const boxes = (b, from = 0, to = b.length) => { const out = []; for (let p = from; p + 8 <= to;) { let n = b.readUInt32BE(p), h = 8; if (n === 1) { n = Number(b.readBigUInt64BE(p + 8)); h = 16; } else if (n === 0) n = to - p; if (n < h || p + n > to) break; out.push({ t: b.toString("latin1", p + 4, p + 8), p, h, end: p + n }); p += n; } return out; };
const inside = (b, box) => (box ? boxes(b, box.p + box.h, box.end) : []), child = (b, box, t) => inside(b, box).find((x) => x.t === t), raw = (b, box) => b.subarray(box.p, box.end);

export function movieOf(file) {
  const size = fs.statSync(file).size; let p = 0, moov = null;
  while (p + 8 <= size && !moov) { const h = read(file, p, Math.min(size, p + 16)); let n = h.readUInt32BE(0); if (n === 1) n = Number(h.readBigUInt64BE(8)); else if (n === 0) n = size - p; if (n < 8) break; if (h.toString("latin1", 4, 8) === "moov") moov = read(file, p, p + n); p += n; }
  if (!moov) throw new Error("not an mp4 or mov");
  const tracks = [];
  for (const trak of inside(moov, boxes(moov)[0]).filter((x) => x.t === "trak")) {
    const mdia = child(moov, trak, "mdia"), hdlr = child(moov, mdia, "hdlr"), kind = moov.toString("latin1", hdlr.p + hdlr.h + 8, hdlr.p + hdlr.h + 12); if (kind !== "vide" && kind !== "soun") continue;
    const mdhd = child(moov, mdia, "mdhd"), v1 = moov[mdhd.p + mdhd.h] === 1, scale = moov.readUInt32BE(mdhd.p + mdhd.h + (v1 ? 20 : 12)), language = moov.readUInt16BE(mdhd.p + mdhd.h + (v1 ? 32 : 20));
    const minf = child(moov, mdia, "minf"), stbl = child(moov, minf, "stbl"), get = (t) => { const x = child(moov, stbl, t); return x ? x.p + x.h : null; }, u = (at) => moov.readUInt32BE(at);
    const stsz = get("stsz"), stco = get("stco"), co64 = get("co64"), stsc = get("stsc"), stts = get("stts"), ctts = get("ctts"), stss = get("stss"), at = stco ?? co64; if (stsz === null || stsc === null || stts === null || at === null) throw new Error("its index is of a sort that is not read here");
    const count = u(stsz + 8), fixed = u(stsz + 4), chunks = []; for (let i = 0; i < u(at + 4); i++) chunks.push(stco !== null ? u(at + 8 + 4 * i) : Number(moov.readBigUInt64BE(at + 8 + 8 * i)));
    const S = new Array(count);
    for (let e = 0, s = 0; e < u(stsc + 4); e++) { const first = u(stsc + 8 + 12 * e) - 1, per = u(stsc + 12 + 12 * e), next = e + 1 < u(stsc + 4) ? u(stsc + 20 + 12 * e) - 1 : chunks.length; for (let c = first; c < next; c++) { let off = chunks[c]; for (let k = 0; k < per && s < count; k++, s++) { const n = fixed || u(stsz + 12 + 4 * s); S[s] = { off, n, key: stss === null, c: 0 }; off += n; } } }
    for (let e = 0, s = 0, t = 0; e < u(stts + 4); e++) for (let k = 0; k < u(stts + 8 + 8 * e) && s < count; k++, s++) { const d = u(stts + 12 + 8 * e); S[s].t = t; S[s].d = d; t += d; }
    if (ctts !== null) for (let e = 0, s = 0; e < u(ctts + 4); e++) for (let k = 0; k < u(ctts + 8 + 8 * e) && s < count; k++, s++) S[s].c = moov.readInt32BE(ctts + 12 + 8 * e);
    if (stss !== null) for (let e = 0; e < u(stss + 4); e++) S[u(stss + 8 + 4 * e) - 1].key = true;
    const elst = child(moov, child(moov, trak, "edts"), "elst"); let skip = 0; if (elst) { const e = elst.p + elst.h, one = moov[e] === 1; for (let i = 0; i < u(e + 4); i++) { const m = one ? Number(moov.readBigInt64BE(e + 16 + 20 * i)) : moov.readInt32BE(e + 12 + 12 * i); if (m >= 0) { skip = m; break; } } }
    tracks.push({ kind, scale, language, skip, samples: S, stsd: raw(moov, child(moov, stbl, "stsd")), tkhd: raw(moov, child(moov, trak, "tkhd")), hdlr: raw(moov, hdlr), heads: inside(moov, minf).filter((x) => x.t !== "stbl").map((x) => raw(moov, x)) });
  }
  if (!tracks.some((t) => t.kind === "vide")) throw new Error("no picture");
  return { tracks: ["vide", "soun"].map((k) => tracks.find((t) => t.kind === k)).filter(Boolean) };
}
const box = (t, ...parts) => { const body = Buffer.concat(parts), h = Buffer.alloc(8); h.writeUInt32BE(8 + body.length, 0); h.write(t, 4, "latin1"); return Buffer.concat([h, body]); };
const u32 = (...n) => { const b = Buffer.alloc(4 * n.length); n.forEach((x, i) => b.writeUInt32BE(x >>> 0, 4 * i)); return b; };
const table = (t, version, rows) => box(t, u32(version << 24, rows.length), u32(...rows.flat()));
const runs = (l) => { const out = []; for (const x of l) if (out.length && out.at(-1)[1] === x) out.at(-1)[0]++; else out.push([1, x]); return out; };

/** the codec setup alone: the bit rates a file also writes beside it differ between two identical encodes, and a player does not need them alike */
export function setup(stsd) {
  const b = Buffer.from(stsd), rate = b.indexOf("btrt"); if (rate > 0) b.fill(0, rate + 4, rate + 16);
  const es = b.indexOf("esds"); if (es > 0) {
    let p = es + 8; const head = () => { const tag = b[p++]; let c; do c = b[p++]; while (c & 0x80); return tag; };
    if (head() === 3) { const flags = b[p + 2]; p += 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x40 ? 1 + b[p + 3] : 0) + (flags & 0x20 ? 2 : 0); if (head() === 4) b.fill(0, p + 2, p + 13); }
  }
  return b;
}

/** -> { size, header, pieces, ... } as vfold's readRange reads, or { why } */
export function original(clips) {
  let movies; try { const seen = new Map(); movies = clips.map((c) => seen.get(c.path) || seen.set(c.path, movieOf(c.path)).get(c.path)); } catch (e) { return { why: e.message }; }
  const first = movies[0];
  if (movies.some((m) => m.tracks.length !== first.tracks.length || m.tracks.some((t, i) => t.kind !== first.tracks[i].kind || !setup(t.stsd).equals(setup(first.tracks[i].stsd))))) return { why: "the clips are not encoded alike" };
  const made = first.tracks.map(() => 0), picks = [];
  for (let ci = 0; ci < clips.length; ci++) {
    const c = clips[ci], m = movies[ci], lead = m.tracks[0], S = lead.samples, t0 = S[0].t + S[0].c, when = (x) => (x.t + x.c - t0) / lead.scale, from = +c.in, to = from + (c.e - c.s), frame = S[0].d / lead.scale;
    const a = S.findIndex((x) => Math.abs(when(x) - from) < frame / 2); if (a < 0) return { why: `${from} seconds is not in the clip` }; if (!S[a].key) return { why: "a cut falls between whole frames" };
    let b = a; for (let i = a; i < S.length; i++) { if (when(S[i]) < to - frame / 2) b = i + 1; else if (S[i].t / lead.scale > to + 2) break; }
    const got = S.slice(a, b); made[0] += got.reduce((n, x) => n + x.d, 0) / lead.scale; const out = [got];
    for (let k = 1; k < m.tracks.length; k++) { const T = m.tracks[k], l = []; let i = T.samples.findIndex((x) => (x.t + x.d / 2) / T.scale >= when(S[a])); for (; i >= 0 && i < T.samples.length && made[k] + T.samples[i].d / T.scale / 2 < made[0]; i++) { l.push(T.samples[i]); made[k] += T.samples[i].d / T.scale; } out.push(l); }
    picks.push(out);
  }
  const out = first.tracks.map((t) => ({ t, samples: [], chunks: [] })), spans = []; let at = 0;
  picks.forEach((p, ci) => {
    const file = clips[ci].path, next = p.map(() => 0), upto = p.map((l, k) => { let s = 0; return l.map((x) => (s += x.d / movies[ci].tracks[k].scale)); });
    for (let second = 1; next.some((n, k) => n < p[k].length); second++) for (let k = 0; k < p.length; k++) {
      let n = 0; const begin = at, scale = movies[ci].tracks[k].scale; while (next[k] < p[k].length && (upto[k][next[k]] <= second + 1e-9 || (n === 0 && upto[k][next[k]] - p[k][next[k]].d / scale < second - 1e-9))) { const x = p[k][next[k]++], r = scale / out[k].t.scale, last = spans.at(-1); if (last && last.file === file && last.off + last.len === x.off) last.len += x.n; else spans.push({ file, off: x.off, len: x.n, rel: at }); out[k].samples.push({ n: x.n, d: Math.round(x.d / r), c: Math.round(x.c / r), key: x.key }); at += x.n; n++; }
      if (n) out[k].chunks.push({ at: begin, n });
    }
  });
  const MS = 1000, header = (base) => {
    const traks = out.map(({ t, samples, chunks }, k) => {
      const length = samples.reduce((n, x) => n + x.d, 0), skip = k === 0 ? samples[0].c : +clips[0].in === 0 ? t.skip : 0, shown = Math.round(((length - (k === 0 ? 0 : skip)) / t.scale) * MS), tkhd = Buffer.from(t.tkhd), v1 = tkhd[8] === 1;
      tkhd.writeUInt32BE(k + 1, v1 ? 28 : 20); if (v1) tkhd.writeBigUInt64BE(BigInt(shown), 36); else tkhd.writeUInt32BE(shown, 28);
      const mdhd = box("mdhd", u32(0, 0, 0, t.scale, length), Buffer.from([t.language >> 8, t.language & 255, 0, 0])), offsets = Buffer.alloc(8 * chunks.length); chunks.forEach((c, i) => offsets.writeBigUInt64BE(BigInt(base + c.at), 8 * i));
      const per = []; chunks.forEach((c, i) => { if (!per.length || per.at(-1)[1] !== c.n) per.push([i + 1, c.n, 1]); });
      const stbl = [t.stsd, table("stts", 0, runs(samples.map((x) => x.d))), table("stsc", 0, per), box("stsz", u32(0, 0, samples.length), u32(...samples.map((x) => x.n))), box("co64", u32(0, chunks.length), offsets)];
      if (samples.some((x) => x.c)) stbl.push(table("ctts", samples.some((x) => x.c < 0) ? 1 : 0, runs(samples.map((x) => x.c))));
      if (samples.some((x) => !x.key)) { const keys = samples.flatMap((x, i) => (x.key ? [i + 1] : [])); stbl.push(box("stss", u32(0, keys.length), u32(...keys))); }
      return box("trak", tkhd, ...(skip > 0 ? [box("edts", box("elst", u32(0, 1, shown, skip, 0x00010000)))] : []), box("mdia", mdhd, t.hdlr, box("minf", ...t.heads, box("stbl", ...stbl))));
    });
    const length = Math.round(Math.max(...out.map((o) => o.samples.reduce((n, x) => n + x.d, 0) / o.t.scale)) * MS);
    const mvhd = box("mvhd", u32(0, 0, 0, MS, length, 0x00010000), Buffer.from([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), u32(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000, 0, 0, 0, 0, 0, 0, out.length + 1));
    return Buffer.concat([box("ftyp", Buffer.from("isom"), u32(512), Buffer.from("isomiso2mp41")), box("moov", mvhd, ...traks)]);
  };
  const base = header(0).length + 16, mdat = Buffer.alloc(16); mdat.writeUInt32BE(1, 0); mdat.write("mdat", 4, "latin1"); mdat.writeBigUInt64BE(BigInt(16 + at), 8);
  const head = Buffer.concat([header(base), mdat]);
  return { size: head.length + at, header: head, pieces: spans.map((s) => ({ file: s.file, at: head.length + s.rel, off: s.off, len: s.len })) };
}

export const originalProjector = {
  name: ORIGINAL,
  identity: ({ clips, total }) => ({ projector: ORIGINAL, total: r6(total), clips: clips.map((c) => ({ s: r6(c.s), e: r6(c.e), in: r6(c.in), media: c.media })).sort((a, b) => a.s - b.s) }),
  where: ({ clips }) => Object.fromEntries(clips.map((c) => [c.media, c.path])),
  inputsFromBody: (body, resolve) => { const missing = [], clips = body.clips.map((c) => { const path = resolve(c.media, body.where?.[c.media]); if (!path || !fs.existsSync(path)) missing.push(c.media); return { ...c, path }; }); return { inputs: { clips, total: body.total }, missing }; },
  async build({ clips, total }) { const t0 = Date.now(), v = original([...clips].sort((a, b) => a.s - b.s)); if (v.why) throw new Error(v.why); return { v, size: v.size, header_sha256: sha(v.header), chunks: 0, made: 0, ms: Date.now() - t0, frames: Math.round(total * 24) }; },
};
