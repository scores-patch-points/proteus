// pages.mjs: documents as clips. A placement names a file and a range in it: pages of a PDF (track P1), rows of a sheet (S1: csv, xlsx), paragraphs of writing (D1: md, txt, docx).
// `in`/`out` count from 0, `out` not included, null for the end. A file is known by the hash of its bytes. Bold, italic, links and pictures carry into the Word document.
// Typed gaps: of a spreadsheet the first sheet's values are taken, not formulas or formats; of a Word file headings, lists, bold, italic, links and pictures, not tables, notes or other layout.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import crypto from "node:crypto"; import zlib from "node:zlib"; import { execFileSync } from "node:child_process";
import { zip } from "./docx.mjs";
export const PDF = "pdfpages@v1", SHEET = "sheetrows@v1", WORDS = "words@v1";
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
export const contentId = (file) => `sha_${sha(fs.readFileSync(file)).slice(0, 32)}`;
const ext = (f) => f.slice(f.lastIndexOf(".") + 1).toLowerCase();
const range = (c, n) => [Math.min(c.in || 0, n), c.out == null ? n : Math.min(c.out, n)];
const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const plain = (s) => s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");

/** the files of a zip: name -> () => bytes */
export function unzip(buf) {
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--; if (e < 0) throw new Error("not a zip file");
  const out = new Map(); let p = buf.readUInt32LE(e + 16);
  for (let i = 0; i < buf.readUInt16LE(e + 10); i++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), skip = buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32), at = buf.readUInt32LE(p + 42), name = buf.toString("utf8", p + 46, p + 46 + nl);
    out.set(name, () => { const from = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28), body = buf.subarray(from, from + size); return method === 0 ? body : zlib.inflateRawSync(body, { maxOutputLength: 1 << 28 }); });
    p += 46 + nl + skip;
  }
  return out;
}
/** the elements of XML as they come: { name, attrs, end: "open" | "close" | "empty" } and { text } */
export function* xml(s) {
  for (let i = 0; i < s.length;) {
    const lt = s.indexOf("<", i); if (lt < 0) return; if (lt > i) yield { text: plain(s.slice(i, lt)) };
    const gt = s.indexOf(">", lt); let body = s.slice(lt + 1, gt); i = gt + 1; if (body[0] === "?" || body[0] === "!") continue;
    const end = body[0] === "/" ? "close" : body.endsWith("/") ? "empty" : "open"; if (end === "close") body = body.slice(1); if (end === "empty") body = body.slice(0, -1);
    let sp = 0; while (sp < body.length && body[sp] > " ") sp++;
    const attrs = {}; for (let p = sp; p < body.length;) { const eq = body.indexOf('="', p); if (eq < 0) break; const q = body.indexOf('"', eq + 2); attrs[body.slice(p, eq).trim()] = plain(body.slice(eq + 2, q)); p = q + 1; }
    yield { name: body.slice(0, sp), attrs, end };
  }
}

// ---- PDF
function pdf(clips) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pdf-")), "o.pdf"), args = ["merge", "-o", out];
  try {
    for (const c of clips) { const info = execFileSync("mutool", ["info", c.path], { encoding: "utf8", maxBuffer: 1 << 26 }), at = info.indexOf("Pages: "), n = parseInt(info.slice(at + 7), 10), [a, b] = range(c, n); if (b <= a) throw new Error(`${path.basename(c.path)} has ${n} pages: there is nothing from ${a} to ${b}`); args.push(c.path, `${a + 1}-${b}`); }
    execFileSync("mutool", args, { stdio: "pipe" }); return fs.readFileSync(out);
  } finally { fs.rmSync(path.dirname(out), { recursive: true, force: true }); }
}

// ---- sheets
export function csvRows(s) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) { const ch = s[i]; if (q) { if (ch !== '"') cell += ch; else if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else if (ch === '"') q = true; else if (ch === ",") { row.push(cell); cell = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += ch; }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const column = (ref) => { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + c - 64; } return n - 1; };
export function xlsxRows(buf) {
  const z = unzip(buf), strings = [];
  if (z.has("xl/sharedStrings.xml")) { let si = null, t = false; for (const x of xml(String(z.get("xl/sharedStrings.xml")()))) { if (x.name === "si") { if (x.end === "open") si = ""; else if (x.end === "close") strings.push(si); else strings.push(""); } else if (x.name === "t") t = x.end === "open"; else if (x.text !== undefined && t) si += x.text; } }
  const sheet = [...z.keys()].filter((n) => n.startsWith("xl/worksheets/") && n.endsWith(".xml")).sort()[0]; if (!sheet) throw new Error("no sheet in it");
  const rows = []; let row = null, cell = null, v = false;
  for (const x of xml(String(z.get(sheet)()))) {
    if (x.name === "row") { if (x.end !== "close") { const at = x.attrs.r ? Number(x.attrs.r) - 1 : rows.length; while (rows.length < at) rows.push([]); row = []; rows.push(row); } }
    else if (x.name === "c") { if (x.end === "open") cell = { col: x.attrs.r ? column(x.attrs.r) : row.length, t: x.attrs.t, v: "" }; else if (x.end === "close" && cell) { while (row.length < cell.col) row.push(""); row.push(cell.t === "s" ? strings[Number(cell.v)] ?? "" : cell.t === "b" ? (cell.v === "1" ? "TRUE" : "FALSE") : cell.t === "n" || !cell.t ? (cell.v === "" ? "" : Number(cell.v)) : cell.v); cell = null; } }
    else if (x.name === "v" || x.name === "t") v = x.end === "open";
    else if (x.text !== undefined && v && cell) cell.v += x.text;
  }
  return rows;
}
const letters = (i) => (i >= 26 ? letters(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
export function writeXlsx(rows) {
  const data = rows.map((r, i) => `<row r="${i + 1}">${r.map((v, k) => (v === "" || v === undefined ? "" : typeof v === "number" && Number.isFinite(v) ? `<c r="${letters(k)}${i + 1}"><v>${v}</v></c>` : `<c r="${letters(k)}${i + 1}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`)).join("")}</row>`).join("");
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", B = (s) => Buffer.from(head + s);
  return zip([["[Content_Types].xml", B('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')],
    ["_rels/.rels", B(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`)],
    ["xl/workbook.xml", B(`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`)],
    ["xl/_rels/workbook.xml.rels", B(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`)],
    ["xl/worksheets/sheet1.xml", B(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${data}</sheetData></worksheet>`)]]);
}
function sheets(clips) {
  const out = []; for (const c of clips) { const rows = ext(c.path) === "xlsx" ? xlsxRows(fs.readFileSync(c.path)) : csvRows(fs.readFileSync(c.path, "utf8")), [a, b] = range(c, rows.length); out.push(...rows.slice(a, b)); }
  if (!out.length) throw new Error("there are no rows in these ranges");
  if (clips.some((c) => ext(c.path) === "xlsx")) return writeXlsx(out);
  const q = (v) => { const s = String(v); return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replaceAll('"', '""')}"` : s; };
  return Buffer.from(out.map((r) => r.map(q).join(",")).join("\n") + "\n");
}

// ---- writing: paragraphs of runs { t, b, i, href } or a picture { bytes, ext }
/** Markdown's **bold**, *italic*, [words](address) read from one line */
export function inline(s) {
  const out = []; let b = false, i = false, t = "";
  const push = (extra = {}) => { if (t) out.push({ t, b, i, ...extra }); t = ""; };
  for (let k = 0; k < s.length; k++) {
    if (s.startsWith("**", k)) { push(); b = !b; k++; continue; }
    if (s[k] === "*" && (i || s.indexOf("*", k + 1) > k + 1)) { push(); i = !i; continue; }
    if (s[k] === "[") { const m = s.indexOf("](", k), end = m < 0 ? -1 : s.indexOf(")", m + 2); if (end > 0) { push(); t = s.slice(k + 1, m); push({ href: s.slice(m + 2, end) }); k = end; continue; } }
    t += s[k];
  }
  push(); return out;
}
function markdown(file) {
  const out = [];
  for (const raw of fs.readFileSync(file, "utf8").split("\n")) {
    const l = raw.trim(); let style = "Normal", text = l;
    if (l.startsWith("### ")) { style = "Heading2"; text = l.slice(4); } else if (l.startsWith("## ")) { style = "Heading2"; text = l.slice(3); } else if (l.startsWith("# ")) { style = "Heading1"; text = l.slice(2); } else if (l.startsWith("- ") || l.startsWith("* ")) { style = "ListParagraph"; text = l.slice(2); }
    const m = l.startsWith("![") && l.endsWith(")") ? l.indexOf("](") : -1;
    if (m > 0) { const at = path.resolve(path.dirname(file), l.slice(m + 2, -1)); if (at.startsWith(path.dirname(path.resolve(file)) + path.sep) && fs.existsSync(at) && ["png", "jpg", "jpeg", "gif"].includes(ext(at))) { out.push({ style, image: { bytes: fs.readFileSync(at), ext: ext(at) === "jpg" ? "jpeg" : ext(at) } }); continue; } }
    out.push({ style, runs: l ? inline(text) : [] });   // an empty line keeps its number, so `from` and `to` are the file's lines
  }
  if (out.length && !out.at(-1).runs?.length && !out.at(-1).image) out.pop();
  return out;
}
function word(file) {
  const z = unzip(fs.readFileSync(file)), rels = new Map(); if (z.has("word/_rels/document.xml.rels")) for (const x of xml(String(z.get("word/_rels/document.xml.rels")()))) if (x.name === "Relationship") rels.set(x.attrs.Id, x.attrs.Target);
  const out = []; let p = null, r = null, inT = false, href = null, props = false;
  for (const x of xml(String(z.get("word/document.xml")()))) {
    if (x.name === "w:p") { if (x.end === "open") p = { style: "Normal", runs: [] }; else { out.push(x.end === "empty" ? { style: "Normal", runs: [] } : p); p = null; } }
    else if (!p) continue;
    else if (x.name === "w:pStyle") p.style = x.attrs["w:val"] === "Heading1" ? "Heading1" : x.attrs["w:val"]?.startsWith("Heading") ? "Heading2" : x.attrs["w:val"] === "ListParagraph" ? "ListParagraph" : p.style;
    else if (x.name === "w:numPr") p.style = "ListParagraph";
    else if (x.name === "w:pPr") props = x.end === "open";
    else if (x.name === "w:hyperlink") href = x.end === "open" ? rels.get(x.attrs["r:id"]) || null : null;
    else if (x.name === "w:r") r = x.end === "open" ? { t: "", b: false, i: false } : (r?.t && p.runs.push({ ...r, ...(href ? { href } : {}) }), null);
    else if (x.name === "w:b" && r && !props) r.b = x.attrs["w:val"] !== "0" && x.attrs["w:val"] !== "false";
    else if (x.name === "w:i" && r && !props) r.i = x.attrs["w:val"] !== "0" && x.attrs["w:val"] !== "false";
    else if (x.name === "w:t") inT = x.end === "open";
    else if (x.name === "w:tab" && r) r.t += "\t";
    else if (x.name === "a:blip") { const to = rels.get(x.attrs["r:embed"]), at = to && `word/${to}`; if (at && z.has(at)) p.image = { bytes: Buffer.from(z.get(at)()), ext: ext(at) === "jpg" ? "jpeg" : ext(at) }; }
    else if (x.text !== undefined && inT && r) r.t += x.text;
  }
  return out;
}
/** a picture's width and height in dots, from its first bytes */
function dots(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.length > 10 && b.toString("latin1", 0, 3) === "GIF") return [b.readUInt16LE(6), b.readUInt16LE(8)];
  for (let p = 2; p + 9 < b.length && b[p] === 0xff;) { const m = b[p + 1]; if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(p + 7), b.readUInt16BE(p + 5)]; p += 2 + b.readUInt16BE(p + 2); }
  return [600, 400];
}
export function writeWords(paras) {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", rels = [], media = [], B = (s) => Buffer.from(head + s);
  const rel = (type, target, external) => { const id = `rId${rels.length + 2}`; rels.push(`<Relationship Id="${id}" Type="${R}/${type}" Target="${esc(target)}"${external ? ' TargetMode="External"' : ""}/>`); return id; };
  const run = (r) => `<w:r><w:rPr>${r.b ? "<w:b/>" : ""}${r.i ? "<w:i/>" : ""}${r.href ? '<w:color w:val="0563C1"/><w:u w:val="single"/>' : ""}</w:rPr><w:t xml:space="preserve">${esc(r.t)}</w:t></w:r>`;
  const body = paras.map((p) => {
    let inner = (p.runs || []).map((r) => (r.href ? `<w:hyperlink r:id="${rel("hyperlink", r.href, true)}">${run(r)}</w:hyperlink>` : run(r))).join("");
    if (p.image) { const n = media.length + 1, name = `media/image${n}.${p.image.ext}`, id = rel("image", name); media.push([`word/${name}`, p.image.bytes, p.image.ext]); const [w, h] = dots(p.image.bytes), s = Math.min(1, 624 / w), cx = Math.round(w * s * 9525), cy = Math.round(h * s * 9525);
      inner += `<w:r><w:drawing><wp:inline><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`; }
    return `<w:p><w:pPr><w:pStyle w:val="${p.style}"/></w:pPr>${inner}</w:p>`;
  }).join("");
  const doc = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`;
  const style = (id, name, size, more = "") => `<w:style w:type="paragraph" w:styleId="${id}"${id === "Normal" ? ' w:default="1"' : ""}><w:name w:val="${name}"/>${more}<w:rPr>${size ? `<w:b/><w:sz w:val="${size}"/>` : '<w:sz w:val="22"/>'}</w:rPr></w:style>`;
  const types = [...new Set(media.map((m) => m[2]))].map((e) => `<Default Extension="${e}" ContentType="image/${e}"/>`).join("");
  return zip([["[Content_Types].xml", B(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`)],
    ["_rels/.rels", B(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`)],
    ["word/document.xml", B(doc)], ["word/styles.xml", B(`<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${style("Normal", "Normal")}${style("Heading1", "heading 1", 36)}${style("Heading2", "heading 2", 28)}${style("ListParagraph", "List Paragraph", 0, '<w:pPr><w:ind w:left="720"/></w:pPr>')}</w:styles>`)],
    ["word/_rels/document.xml.rels", B(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/>${rels.join("")}</Relationships>`)], ...media.map(([n, b]) => [n, b])]);
}
function words(clips) {
  const out = []; for (const c of clips) { const all = ext(c.path) === "docx" ? word(c.path) : markdown(c.path), [a, b] = range(c, all.length); out.push(...all.slice(a, b)); }
  if (!out.some((p) => p.image || p.runs.length)) throw new Error("there is no writing in these ranges");
  return writeWords(out);
}

const BUILD = { [PDF]: [pdf, () => "pdf"], [SHEET]: [sheets, (c) => (c.some((x) => ext(x.path || x.file) === "xlsx") ? "xlsx" : "csv")], [WORDS]: [words, () => "docx"] };
export const projectorOfTrack = (track) => (track === "P1" ? PDF : track === "S1" ? SHEET : track === "D1" ? WORDS : null);
export function pagesProjector(name) {
  const [make, kind] = BUILD[name];
  return {
    name, identity: ({ clips }) => ({ projector: name, clips: clips.map((c) => ({ media: c.media, in: c.in || 0, out: c.out ?? null, ext: ext(c.path) })) }),
    where: ({ clips }) => Object.fromEntries(clips.map((c) => [c.media, c.path])),
    inputsFromBody: (body, resolve) => { const missing = [], clips = body.clips.map((c) => { const p = resolve(c.media, body.where?.[c.media]); if (!p || !fs.existsSync(p) || contentId(p) !== c.media) missing.push(c.media); return { ...c, path: p }; }); return { inputs: { clips }, missing }; },
    async build({ clips }) { const t0 = Date.now(), bytes = make(clips), h = sha(bytes); return { v: { bytes, ext: kind(clips) }, size: bytes.length, header_sha256: h, file_sha256: name === PDF ? undefined : h, chunks: clips.length, made: 0, ms: Date.now() - t0, frames: 0 }; },
  };
}
