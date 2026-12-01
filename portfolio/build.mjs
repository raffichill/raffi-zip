#!/usr/bin/env node
/*
 * Builds /portfolio from the folders in portfolio/projects.
 *
 *   node portfolio/build.mjs          build once
 *   node portfolio/build.mjs --watch  rebuild whenever a project folder changes
 *
 * Each folder is one project, ordered by its number (01-sip, 02-floatydo, ...).
 *
 *   icons/*.png        app icons; the one named after the folder leads, alts follow
 *   01-*.mp4           clips, one view each, in number order
 *   <name>.md          the words: "# Title" for the title page, then a "## clip-name" section per clip.
 *                      An optional "icon: sneaker" line picks a different lead icon.
 *
 * Each project plays as: title page, icon page, then one view per clip.
 *
 * Raw clips stay in projects/ (ignored by git and Vercel). Web encodes, posters
 * and icons are written to portfolio/media and only redone when a source changes.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import http from "node:http";
import os from "node:os";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectsDir = path.join(here, "projects");
const mediaDir = path.join(here, "media");
const manifestFile = path.join(mediaDir, "manifest.json");
const out = path.join(here, "index.html");
const urlBase = "/portfolio/media/";

const VIDEO = /\.(mp4|mov|m4v)$/i;
const ENCODE_VERSION = 6; // bump to re-encode everything after changing settings
const ICON_VERSION = 2; // bump to redo icons only
const SIP_FRAME = path.join(process.env.HOME, "Developer/spottedinprod/sip-frame");
// Clips show at most 960pt tall (scroll.js MAX_CLIP_H). The HD encode covers ~920pt on a
// 2x screen: phones ~1840px tall; web clips at their full ~3020px recording width
// (920pt tall would want ~3190px, more than the recordings have).
const FRAME_SIZE = 1880; // frame canvas for phone clips
const WEB_FRAME_SIZE = 3080; // frame canvas for web clips
// The SD encode, scaled from the same framed render, serves phones and 1x screens.
const SD_HEIGHT = { phone: 1000, web: 900 };
const CRF = { hd: "22", sd: "23" };
// Phones get their own lighter encode, made from the HD one: smaller and 30 fps. Clips
// there are small and never scrubbed, and fewer decoded pixels keep iOS from stalling.
const MOBILE_VERSION = 1;
const MOBILE_HEIGHT = { phone: 960, web: 640 }; // CRF 21 and 24 were indistinguishable on UI text; 22 keeps headroom
const TITLES = { sip: "Spotted in Prod", floatydo: "FloatyDo" };

// ---------- helpers ----------

const EDIT_PORT = 5052; // localhost edit mode posts captions here (watch mode only)
// Unchanged outputs are left alone, so watchers (live-server, node --watch) only fire on real changes.
const writeIfChanged = (file, text) => {
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return;
    fs.writeFileSync(file, text);
};
const esc = (s) =>
    String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const url = (rel) => urlBase + rel.split("/").map(encodeURIComponent).join("/");
const slugOf = (dir) => dir.replace(/^\d+[-_ ]*/, "").toLowerCase();
const titleOf = (slug) => TITLES[slug] ?? slug.replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const groupOf = (file) => file.match(/^(\d+)/)?.[1] ?? null;

function run(cmd, args) {
    return new Promise((resolve, reject) => {
        const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
        let err = "";
        let stdout = "";
        p.stdout.on("data", (d) => (stdout += d));
        p.stderr.on("data", (d) => (err += d));
        p.on("close", (code) => (code === 0 ? resolve(stdout) : reject(new Error(`${cmd} failed: ${err.slice(-400)}`))));
    });
}

// Mean color of an image as [r, g, b].
const meanOf = (file) => [...execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vf", "scale=1:1:flags=area", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])];
const lightnessOf = (file) => {
    const [r, g, b] = meanOf(file);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// Mean hue of an image in degrees, red first.
function hueOf(file) {
    const [r, g, b] = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vf", "scale=1:1:flags=area", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max === min) return 0;
    const d = max - min;
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
}

function probe(file) {
    const json = execFileSync("ffprobe", [
        "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height,r_frame_rate:stream_side_data=rotation",
        "-of", "json", file,
    ]);
    const s = JSON.parse(json).streams[0];
    const [n, d] = s.r_frame_rate.split("/").map(Number);
    const rotated = Math.abs(s.side_data_list?.[0]?.rotation ?? 0) === 90;
    return { width: rotated ? s.height : s.width, height: rotated ? s.width : s.height, fps: n / (d || 1) };
}

// ---------- markdown ----------

function inline(s) {
    const code = [];
    s = esc(s).replace(/`([^`]+)`/g, (_, c) => `\u0000${code.push(c) - 1}\u0000`);
    s = s
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => {
            const ext = /^https?:/.test(href) ? ' target="_blank" rel="noopener"' : "";
            return `<a href="${href}"${ext}>${t}</a>`;
        })
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${code[i]}</code>`);
}

function markdown(text) {
    return text
        .split(/\n\s*\n/)
        .map((chunk) => chunk.trim())
        .filter(Boolean)
        .map((chunk) => {
            const lines = chunk.split("\n").map((l) => l.trim());
            if (lines.every((l) => /^[-*]\s+/.test(l))) {
                return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^[-*]\s+/, ""))}</li>`).join("")}</ul>`;
            }
            return `<p>${lines.map(inline).join("<br />")}</p>`;
        })
        .join("\n");
}

// "# Title", then "## clip-name" sections keyed by clip file name.
function parseNotes(src) {
    src = src.replace(/<!--[\s\S]*?-->/g, "").replace(/%%[\s\S]*?%%/g, "");
    const [head, ...sections] = src.split(/^##[ \t]+/m);
    const title = head.match(/^#[ \t]+(.+)$/m)?.[1].trim();
    const icon = head.match(/^icon:[ \t]*(.+)$/im)?.[1].trim();
    // "cover: Name" overrides the project's name in the cover list.
    const cover = head.match(/^cover:[ \t]*(.+)$/im)?.[1].trim();
    // "icons:" followed by one line per row of icon names ("-" leaves a gap).
    const grid = head.match(/^icons:[ \t]*\n((?:[ \t]*\S.*\n?)+)/im);
    const iconRows = grid?.[1].trim().split("\n").map((row) => row.trim().split(/[\s,]+/));
    const intro = head.replace(/^#[ \t]+.+$/m, "").replace(/^icon:.*$/im, "").replace(grid?.[0] ?? "\u0000", "").replace(/^alts:.*$/im, "").replace(/^cover:.*$/im, "").trim();
    const views = new Map();
    const titles = new Map(); // "## 01-sip-home-feed: Home feed" titles a clip; otherwise it's named from the file
    for (const section of sections) {
        const [first, ...rest] = section.split("\n");
        const [, name, title] = first.trim().match(/^([^:]+?)(?:[ \t]*:[ \t]*(.*))?$/);
        const key = name.replace(VIDEO, "").toLowerCase();
        views.set(key, rest.join("\n").trim());
        if (title?.trim()) titles.set(key, title.trim());
    }
    // "alts: none" keeps the icon page but skips the alternates page.
    const noAlts = /^alts:[ \t]*none[ \t]*$/im.test(head);
    return { title, cover, icon, iconRows, noAlts, intro, views, titles };
}

function scaffoldNotes(title, clips) {
    const lines = [`# ${title}`, ""];
    for (const clip of clips) {
        const name = clip.key.replace(/^\d+[-_ ]*/, "").replace(/[-_]+/g, " ");
        lines.push(`## ${clip.key}`, "", `Placeholder text for the ${name}: a sentence or two on what you designed and built here, and why it matters.`, "");
    }
    return lines.join("\n");
}

// ---------- media ----------

let manifest = {};
try {
    manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
} catch {}

// Posters come from the encode's own first frame, converted with its BT.709 matrix
// (JPEG viewers assume BT.601), so the poster and the playing video match exactly.
const posterOf = (video, poster) => run("ffmpeg", ["-v", "error", "-y", "-i", video, "-frames:v", "1",
    "-vf", "scale=in_color_matrix=bt709:in_range=tv:out_color_matrix=bt601:out_range=pc", "-q:v", "3", poster]);

// In watch mode, clips whose settings changed keep serving their old encode while the
// new one runs in the background, so the page (and caption saves) never wait on ffmpeg.
let deferEncodes = false;
const pending = new Map(); // outRel -> job

async function ensureMedia(source, outRel, kind, warn, size = 0, now = false) {
    const stat = fs.statSync(source);
    const version = kind === "icon" ? `icon${ICON_VERSION}` : ENCODE_VERSION;
    const stamp = `${version}:${size}:${path.basename(source)}:${stat.size}:${Math.round(stat.mtimeMs)}`;
    const target = path.join(mediaDir, outRel);
    const known = manifest[outRel];
    const outputs = kind === "video" ? [target, target.replace(/\.mp4$/, ".jpg")] : [target];
    const sdTarget = target.replace(/\.mp4$/, ".sd.mp4");
    if (known?.stamp === stamp && outputs.every((f) => fs.existsSync(f))) return known;
    if (deferEncodes && !now && kind === "video" && known && outputs.every((f) => fs.existsSync(f))) {
        if (!pending.has(outRel)) pending.set(outRel, () => ensureMedia(source, outRel, kind, warn, size, true));
        return known;
    }

    fs.mkdirSync(path.dirname(target), { recursive: true });
    const started = Date.now();
    let info;
    if (kind === "icon") {
        // Flattened onto white; the page clips every icon to the same rounded square.
        // ffmpeg drops color profiles, so the source's own profile (usually Display P3)
        // is re-embedded; without it browsers read P3 values as sRGB and colors wash out.
        const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-icon-"));
        const flat = path.join(scratch, "flat.png");
        const icc = path.join(scratch, "source.icc");
        await run("ffmpeg", ["-v", "error", "-y", "-i", source, "-filter_complex",
            `color=white:s=${size}x${size}[bg];[0]scale=${size}:${size}:flags=lanczos[fg];[bg][fg]overlay=shortest=1`,
            "-frames:v", "1", flat]);
        const hasProfile = await run("sips", ["--extractProfile", icc, source]).then(() => fs.existsSync(icc), () => false);
        await run("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "90",
            ...(hasProfile ? ["--embedProfile", icc] : []), flat, "--out", target]);
        fs.rmSync(scratch, { recursive: true, force: true });
        info = { stamp };
    } else {
        const src = probe(source);
        const landscape = src.width > src.height;
        const poster = target.replace(/\.mp4$/, ".jpg");
        const x264 = ["-c:v", "libx264", "-preset", "slow", "-pix_fmt", "yuv420p", "-profile:v", "high",
            "-color_primaries", "bt709", "-color_trc", "iec61966-2-1", "-colorspace", "bt709", "-movflags", "+faststart"];
        if (!fs.existsSync(SIP_FRAME)) {
            warn(`sip-frame not found; ${outRel} is unframed`);
            const scale = `scale=${Math.min(src.width, landscape ? 1920 : 720)}:-2:flags=lanczos`;
            const fps = Math.min(60, Math.round(src.fps));
            await run("ffmpeg", ["-v", "error", "-y", "-i", source, "-an", "-vf", `${scale},fps=${fps}`,
                ...x264, "-crf", landscape ? "25" : "24", target]);
            await posterOf(target, poster);
        } else {
            // Every clip goes through Connection's SIP Frame glass bezel, then gets cropped to the device.
            const size = landscape ? WEB_FRAME_SIZE : FRAME_SIZE;
            // Everything renders in scratch and moves into media/ at the end, so the files
            // the page is serving are never half-written.
            const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-"));
            const framed = path.join(scratch, "framed.mp4");
            const hdOut = path.join(scratch, "hd.mp4"), sdOut = path.join(scratch, "sd.mp4");
            const out = await run("python3", [path.join(here, "frame.py"), source, framed, String(size)]);
            const body = JSON.parse(out.trim().split("\n").pop());
            const even = (n) => Math.ceil(n / 2) * 2;
            // A few pixels of white margin so antialiased bezel edges are never trimmed.
            const w = Math.min(size, even(body.width + 8)), h = Math.min(size, even(body.height + 8));
            const crop = `crop=${w}:${h}:${(size - w) / 2}:${(size - h) / 2}`;
            const sdScale = `scale=-2:${SD_HEIGHT[landscape ? "web" : "phone"]}:flags=lanczos`;
            await run("ffmpeg", ["-v", "error", "-y", "-i", framed, "-an", "-vf", crop, ...x264, "-crf", CRF.hd, hdOut]);
            await run("ffmpeg", ["-v", "error", "-y", "-i", framed, "-an", "-vf", `${crop},${sdScale}`, ...x264, "-crf", CRF.sd, sdOut]);
            await posterOf(hdOut, path.join(scratch, "hd.jpg"));
            await posterOf(sdOut, path.join(scratch, "sd.jpg"));
            for (const [from, to] of [["hd.mp4", target], ["sd.mp4", sdTarget], ["hd.jpg", poster], ["sd.jpg", sdTarget.replace(/\.mp4$/, ".jpg")]]) {
                fs.copyFileSync(path.join(scratch, from), `${to}.tmp`);
                fs.renameSync(`${to}.tmp`, to);
            }
            fs.rmSync(scratch, { recursive: true, force: true });
        }
        const encoded = probe(target);
        const sd = fs.existsSync(sdTarget) ? probe(sdTarget) : null;
        info = { stamp, width: encoded.width, height: encoded.height, landscape, ...(sd && { sdHeight: sd.height }) };
    }
    manifest[outRel] = info;
    writeIfChanged(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
    const mb = (fs.statSync(target).size / 1e6).toFixed(1) + (fs.existsSync(sdTarget) && kind === "video" ? ` + ${(fs.statSync(sdTarget).size / 1e6).toFixed(1)}` : "");
    console.log(`[portfolio]   encoded ${outRel} (${mb}MB, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
    return info;
}

// The phone encode, made from the finished HD encode whenever that changes.
async function ensureMobile(rel, info) {
    const key = `${rel}#m`;
    const stamp = `m${MOBILE_VERSION}:${info.stamp}`;
    const hd = path.join(mediaDir, rel);
    const target = hd.replace(/\.mp4$/, ".m.mp4");
    const poster = target.replace(/\.mp4$/, ".jpg");
    if (manifest[key]?.stamp === stamp && fs.existsSync(target) && fs.existsSync(poster)) return true;
    if (deferEncodes) {
        if (!pending.has(key)) pending.set(key, () => ensureMobileNow(hd, target, poster, info, key, stamp));
        return manifest[key] && fs.existsSync(target);
    }
    await ensureMobileNow(hd, target, poster, info, key, stamp);
    return true;
}

async function ensureMobileNow(hd, target, poster, info, key, stamp) {
    const height = MOBILE_HEIGHT[info.landscape ? "web" : "phone"];
    const started = Date.now();
    await run("ffmpeg", ["-v", "error", "-y", "-i", hd, "-an", "-vf", `fps=30,scale=-2:${height}:flags=lanczos`,
        "-c:v", "libx264", "-preset", "slow", "-pix_fmt", "yuv420p", "-profile:v", "high",
        "-color_primaries", "bt709", "-color_trc", "iec61966-2-1", "-colorspace", "bt709", "-movflags", "+faststart",
        "-crf", "25", `${target}.tmp.mp4`]);
    fs.renameSync(`${target}.tmp.mp4`, target);
    await posterOf(target, poster);
    manifest[key] = { stamp };
    writeIfChanged(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
    console.log(`[portfolio]   encoded ${key} (${(fs.statSync(target).size / 1e6).toFixed(1)}MB, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
}

// Remove encodes whose source is gone.
function prune(keep) {
    for (const rel of Object.keys(manifest)) {
        if (keep.has(rel.replace(/#m$/, ""))) continue;
        delete manifest[rel];
        if (rel.endsWith("#m")) continue;
        for (const f of [rel, rel.replace(/\.mp4$/, ".jpg"), rel.replace(/\.mp4$/, ".sd.mp4"), rel.replace(/\.mp4$/, ".sd.jpg"), rel.replace(/\.mp4$/, ".m.mp4"), rel.replace(/\.mp4$/, ".m.jpg")]) fs.rmSync(path.join(mediaDir, f), { force: true });
    }
    writeIfChanged(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
    for (const d of fs.existsSync(mediaDir) ? fs.readdirSync(mediaDir) : []) {
        const p = path.join(mediaDir, d);
        if (fs.statSync(p).isDirectory() && fs.readdirSync(p).length === 0) fs.rmdirSync(p);
    }
}

// ---------- projects ----------

async function loadProject(dir, warn, keep) {
    const root = path.join(projectsDir, dir);
    const slug = slugOf(dir);
    const files = fs.readdirSync(root).filter((f) => !f.startsWith("."));

    const clips = [];
    for (const file of files.filter((f) => VIDEO.test(f)).sort()) {
        if (!groupOf(file)) {
            warn(`${dir}/${file}: start the name with a number to place it`);
            continue;
        }
        const rel = `${dir}/${file.replace(VIDEO, ".mp4")}`;
        keep.add(rel);
        const info = await ensureMedia(path.join(root, file), rel, "video", warn);
        // ?v= changes with every encode, so the CDN can cache media forever.
        const v = `?v=${createHash("sha1").update(info.stamp).digest("hex").slice(0, 8)}`;
        const sd = info.sdHeight ? { srcSd: url(rel.replace(/\.mp4$/, ".sd.mp4")) + v, posterSd: url(rel.replace(/\.mp4$/, ".sd.jpg")) + v } : {};
        if (await ensureMobile(rel, info)) Object.assign(sd, { srcM: url(rel.replace(/\.mp4$/, ".m.mp4")) + v, posterM: url(rel.replace(/\.mp4$/, ".m.jpg")) + v });
        clips.push({ key: file.replace(VIDEO, ""), src: url(rel) + v, poster: url(rel.replace(/\.mp4$/, ".jpg")) + v, ...sd, ...info });
    }

    const notesFile = files.find((f) => f.endsWith(".md"));
    const notesPath = path.join(root, notesFile ?? `${slug}.md`);
    if (!notesFile) {
        fs.writeFileSync(notesPath, scaffoldNotes(titleOf(slug), clips));
        console.log(`[portfolio]   created ${dir}/${slug}.md for the words`);
    }
    const notes = parseNotes(fs.readFileSync(notesPath, "utf8"));
    const iconsDir = path.join(root, "icons");
    const icons = fs.existsSync(iconsDir) ? fs.readdirSync(iconsDir).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort() : [];
    const named = (n) => icons.find((f) => f.toLowerCase().replace(/\.\w+$/, "") === n.toLowerCase().replace(/\.\w+$/, ""));
    if (notes.icon && !named(notes.icon)) warn(`${dir}: icon "${notes.icon}" not found in icons/`);
    const lead = (notes.icon && named(notes.icon)) ?? named(slug) ?? icons[0];
    if (!lead) warn(`${dir}: no icon in icons/`);
    // Alts: every other icon (or the "icons:" grid). Byte-identical copies of the lead
    // stay in the alts under their set name, as with Empty's orange-2.
    let ordered = icons.filter((f) => f !== lead || icons.length === 1);
    // Drop byte-identical copies, keeping a "set-N" name over a plain one.
    const SET = /^(.+)-(\d+)\.\w+$/;
    const byHash = new Map();
    for (const f of ordered) {
        const hash = createHash("sha1").update(fs.readFileSync(path.join(iconsDir, f))).digest("hex");
        const kept = byHash.get(hash);
        if (!kept || (!SET.test(kept) && SET.test(f))) byHash.set(hash, f);
    }
    const unique = new Set(byHash.values());
    ordered = ordered.filter((f) => unique.has(f));
    // Icons all named "color-1", "color-2"... form a grid: a column per set, ordered by hue.
    let setCols = 0;
    const sets = new Map();
    if (ordered.length > 2 && ordered.every((f) => SET.test(f))) {
        for (const f of ordered) {
            const [, name, n] = f.match(SET);
            if (!sets.has(name)) sets.set(name, []);
            sets.get(name)[Number(n) - 1] = f;
        }
    }
    if (notes.iconRows) {
        const cols = Math.max(...notes.iconRows.map((r) => r.length));
        ordered = [];
        for (const row of notes.iconRows) {
            for (let c = 0; c < cols; c++) {
                const name = row[c];
                const file = name && name !== "-" ? named(name) : null;
                if (name && name !== "-" && !file) warn(`${dir}: icon "${name}" not found in icons/`);
                ordered.push(file ?? null);
            }
        }
        setCols = cols;
    } else if (sets.size > 1) {
        // A column per color set, ordered by hue, lightest variant on top.
        const columns = [...sets.values()].map((files) => {
            files = files.filter(Boolean).sort((a, b) => lightnessOf(path.join(iconsDir, b)) - lightnessOf(path.join(iconsDir, a)));
            return { files, hue: hueOf(path.join(iconsDir, files[0])) };
        });
        columns.sort((a, b) => a.hue - b.hue);
        const rows = Math.max(...columns.map((c) => c.files.length));
        ordered = [];
        for (let r = 0; r < rows; r++) for (const c of columns) ordered.push(c.files[r] ?? null);
        setCols = columns.length;
    }
    if (notes.noAlts || (ordered.length === 1 && ordered[0] === lead)) ordered = [];
    const iconUrls = [];
    let leadUrl = null;
    if (lead) {
        const rel = `${dir}/icons/${lead.replace(/\.\w+$/, "")}.jpg`;
        keep.add(rel);
        await ensureMedia(path.join(iconsDir, lead), rel, "icon", warn, 768);
        leadUrl = url(rel);
    }
    // A few icons show large; big alt grids show small.
    const iconSize = ordered.length <= 3 ? 768 : 384;
    for (const file of ordered) {
        if (!file) {
            iconUrls.push(null);
            continue;
        }
        const rel = `${dir}/icons/${file.replace(/\.\w+$/, "")}.jpg`;
        keep.add(rel);
        await ensureMedia(path.join(iconsDir, file), rel, "icon", warn, iconSize);
        iconUrls.push(url(rel));
    }

    for (const key of notes.views.keys()) {
        if (ICON_KEYS.includes(key)) continue;
        if (!clips.some((c) => c.key.toLowerCase() === key)) warn(`${dir}: "## ${key}" matches no clip`);
    }

    return {
        dir,
        slug,
        title: notes.title || titleOf(slug),
        cover: notes.cover,
        intro: notes.intro,
        iconNotes: { icon: notes.views.get("icon") ?? "", alts: notes.views.get("alts") ?? "" },
        lead: leadUrl,
        icons: iconUrls,
        iconCols: setCols,
        titles: notes.titles,
        views: orderClips(clips, notes.views).map((clip) => ({ clip, body: notes.views.get(clip.key.toLowerCase()) ?? "" })),
    };
}

// Clips play in the order of their "## name" sections in the notes (the editor's drag
// sort rewrites that order); clips without a section follow in file-name order.
function orderClips(clips, views) {
    const rank = new Map([...views.keys()].map((k, i) => [k, i]));
    const at = (c) => rank.get(c.key.toLowerCase()) ?? Infinity;
    return clips.map((c, i) => [c, i]).sort(([a, i], [b, j]) => at(a) - at(b) || i - j).map(([c]) => c);
}

// ---------- page ----------

function clipHtml(c) {
    const kind = c.landscape ? "web" : "phone";
    const ar = (c.width / c.height).toFixed(4);
    return `<div class="clip clip--${kind}" data-ar="${ar}"><video data-src="${c.src}" data-poster="${c.poster}"${c.srcSd ? ` data-src-sd="${c.srcSd}" data-poster-sd="${c.posterSd}" data-sd-h="${c.sdHeight}"` : ""}${c.srcM ? ` data-src-m="${c.srcM}" data-poster-m="${c.posterM}"` : ""} muted loop playsinline preload="none" width="${c.width}" height="${c.height}"></video></div>`;
}

// Title page, icon page, then one page per clip. Info mode shrinks each clip
// up to make room for its description.
// "## icon" and "## alts" in the notes caption the icon pages (designer credits).
const ICON_KEYS = ["icon", "alts"];
const iconCaption = (p, key) =>
    `<div class="caption words icon-caption" data-notes="${p.dir}" data-key="${key}" data-md="${esc(p.iconNotes[key])}">${markdown(p.iconNotes[key])}</div>`;

function viewsHtml(projects) {
    // Cover: every project, then Start, in the title-page type.
    const views = [`<section class="page page--cover" id="cover" data-project="cover" aria-label="Projects">
    <div class="snap"></div>
    <nav class="cover">
        <ul>
            ${projects.map((p) => `<li><a href="#${p.slug}">${esc(p.cover || p.title.replace(/\s*\(.*\)\s*$/, ""))}</a></li>`).join("\n            ")}
        </ul>
        <a class="start" href="#${projects[0]?.slug ?? ""}">Start</a>
    </nav>
</section>`];
    for (const p of projects) {
        views.push(`<section class="page page--title" id="${p.slug}" data-project="${p.slug}">
    <div class="snap"></div>
    <h2>${esc(p.title)}</h2>
</section>`);
        // One paragraph on the project, between its title and its icon.
        const intro = p.intro || `Placeholder text for ${p.cover || p.title}: a paragraph on what the project is and what you did on it.`;
        views.push(`<section class="page page--intro" id="${p.slug}-about" data-project="${p.slug}" aria-label="About ${esc(p.title)}">
    <div class="snap"></div>
    <div class="intro words" data-notes="${p.dir}" data-key="intro" data-md="${esc(intro)}">${markdown(intro)}</div>
</section>`);
        if (p.lead) {
            views.push(`<section class="page page--icons" id="${p.slug}-icon" data-project="${p.slug}" aria-label="${esc(p.title)} icon">
    <div class="snap"></div>
    <div class="icon-stack">
        <div class="icons" style="--count:1">
            <img class="icon" data-src="${p.lead}" alt="" width="1" height="1" />
        </div>
        ${iconCaption(p, "icon")}
    </div>
</section>`);
        }
        if (p.icons.length) {
            views.push(`<section class="page page--icons" id="${p.slug}-alts" data-project="${p.slug}" aria-label="${esc(p.title)} alternate icons">
    <div class="snap"></div>
    <div class="icon-stack">
    ${iconCaption(p, "alts")}
    <div class="icons" style="--count:${p.icons.length}"${p.iconCols ? ` data-cols="${p.iconCols}"` : ""}>
        ${p.icons.map((src) => (src ? `<img class="icon" data-src="${src}" alt="" width="1" height="1" />` : `<span class="icon icon--empty"></span>`)).join("\n        ")}
    </div>
    </div>
</section>`);
        }
        for (const v of p.views) {
            views.push(`<section class="detail" id="${p.slug}-${v.clip.key}" data-project="${p.slug}">
    <div class="snap"></div>
    <div class="sticky">
        <div class="slot" data-home="${p.slug}-${v.clip.key}">
            ${clipHtml(v.clip)}
            <div class="caption words" data-notes="${p.dir}" data-key="${v.clip.key}" data-md="${esc(v.body)}">${markdown(v.body)}</div>
        </div>
    </div>
</section>`);
        }
    }
    // Last page: back to the cover, in the cover's type.
    views.push(`<section class="page page--cover page--end" id="end" data-project="end" aria-label="End">
    <div class="snap"></div>
    <nav class="cover"><a class="start" href="#cover">Back to top</a></nav>
</section>`);
    return views.join("\n");
}

// A clip's display name: "01-sip-home-feed" -> "Home feed".
function clipName(project, key) {
    const titled = project.titles?.get(key.toLowerCase());
    if (titled) return titled;
    const name = key.replace(/^\d+[-_ ]*/, "").replace(new RegExp(`^${project.slug}[-_]`), "").replace(/[-_]+/g, " ");
    return name[0].toUpperCase() + name.slice(1);
}

// One popover group: the project row unfolds an Index link plus links to its pages.
// Index is 00 and every other page 01-NN within its project; the counter is the page number.
function sectionGroup(p) {
    // Rows follow the pages: About, the icon pages, then the clips (data-clip numbers
    // them 01-NN for the rail).
    const extras = [[`${p.slug}-about`, "About"], p.lead && [`${p.slug}-icon`, "App icon"], p.icons.length && [`${p.slug}-alts`, "Alt icons"]].filter(Boolean);
    const pages = [...extras, ...p.views.map((v) => [`${p.slug}-${v.clip.key}`, clipName(p, v.clip.key)])]
        .map(([id, name], i) => [id, name, i + 1, i - extras.length + 1]);
    const short = esc(p.title.replace(/\s*\(.*\)\s*$/, ""));
    return `                <div class="group" data-project="${p.slug}">
                    <div class="group-row">
                        <span class="name" data-project="${p.slug}">${short}</span>
                        <button class="chevron" type="button" aria-expanded="false" aria-label="Show ${short} pages"><span class="caret" aria-hidden="true"></span></button>
                    </div>
                    <div class="subs"><div>
                        <a href="#${p.slug}" data-page="${p.slug}" tabindex="-1"><span class="num">00</span>Index</a>
                        ${pages.map(([id, name, num, clip]) => `<a href="#${id}" data-page="${id}"${clip > 0 ? ` data-clip="${String(clip).padStart(2, "0")}"` : ""} tabindex="-1"><span class="num">${String(num).padStart(2, "0")}</span>${esc(name)}</a>`).join("\n                        ")}
                    </div></div>
                </div>`;
}

// Content hash for the page's own CSS and JS, so browsers never run a stale copy.
const assetVersion = (file) => createHash("sha1").update(fs.readFileSync(path.join(here, file))).digest("hex").slice(0, 8);

const page = (projects) => `<!doctype html>
<!-- Generated by portfolio/build.mjs from portfolio/projects. Edit those folders, not this file. -->
<html lang="en">
    <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
        <title>Portfolio · Raffi Chilingaryan</title>
        <meta property="og:type" content="website" />
        <meta property="og:title" content="Portfolio · Raffi Chilingaryan" />
        <meta property="og:url" content="https://www.raffi.zip/portfolio/" />
        <meta property="og:image" content="https://www.raffi.zip/assets/og-r.png" />
        <meta property="og:image:width" content="2400" />
        <meta property="og:image:height" content="1260" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="Portfolio · Raffi Chilingaryan" />
        <meta name="twitter:image" content="https://www.raffi.zip/assets/og-r.png" />
        <meta name="twitter:site" content="@raffichill" />
        <link rel="icon" type="image/png" href="/assets/favicon.png" />
        <link rel="preload" href="/assets/fonts/GeistSerifVF.woff2" as="font" type="font/woff2" crossorigin />
        <link rel="stylesheet" href="/portfolio/style.css?v=${assetVersion("style.css")}" />
    </head>
    <body>
        <header>
            <a class="back" href="/">raffi.zip</a>
            <button class="where" type="button" aria-label="Go to this project's title"></button>
            <button class="count" type="button" popovertarget="sections" aria-label="Sections"></button>
            <nav id="sections" class="sections" popover>
                <div class="sections-list">
                <div class="group group--empty" data-project="cover">
                    <div class="group-row"><a href="#cover" data-project="cover">Cover</a><button class="chevron toggle-all" type="button" aria-label="Expand all"><span class="caret" aria-hidden="true"></span><span class="caret" aria-hidden="true"></span></button></div>
                </div>
${projects.map(sectionGroup).join("\n")}
                </div>
            </nav>
        </header>
        <main>
${viewsHtml(projects)}
        </main>
        <!-- Dock hidden for now (it took too much of the phone screen); remove this comment to bring it back.
        <nav class="dock" aria-label="Projects">
            ${projects.filter((p) => p.lead).map((p) => `<a href="#${p.slug}" data-project="${p.slug}" aria-label="${esc(p.cover || p.title)}"><img src="${p.lead}" alt="" width="1" height="1" loading="lazy" decoding="async" /></a>`).join("\n            ")}
        </nav>
        -->
        <footer>
            <a class="start to-top" href="#cover">Back to top</a>
            <div class="footer-right">
                <button class="info-toggle" type="button" aria-pressed="false" aria-keyshortcuts="i Space" aria-label="Show info" hidden><kbd>i</kbd></button>
                <a class="back" href="/">raffi.zip</a>
            </div>
        </footer>
        <div class="arrows" role="group" aria-label="Pages">
            <button class="arrow" type="button" data-step="-1" aria-label="Previous page" aria-keyshortcuts="ArrowUp"><kbd><span class="caret caret--up"></span></kbd></button>
            <button class="arrow" type="button" data-step="1" aria-label="Next page" aria-keyshortcuts="ArrowDown"><kbd><span class="caret"></span></kbd></button>
        </div>
        <script src="/portfolio/scroll.js?v=${assetVersion("scroll.js")}"></script>
    </body>
</html>
`;

async function build() {
    const warnings = [];
    const warn = (m) => warnings.push(m);
    const keep = new Set();
    const dirs = fs
        .readdirSync(projectsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^\d/.test(d.name))
        .map((d) => d.name)
        .sort();
    const projects = [];
    for (const dir of dirs) projects.push(await loadProject(dir, warn, keep));
    prune(keep);
    writeIfChanged(out, page(projects));
    const views = projects.reduce((n, p) => n + 1 + (p.lead ? 1 : 0) + (p.icons.length ? 1 : 0) + p.views.length, 1);
    console.log(`[portfolio] ${new Date().toLocaleTimeString()} built ${projects.length} projects, ${views} pages`);
    for (const w of warnings) console.warn(`[portfolio]   ${w}`);
}

deferEncodes = process.argv.includes("--watch");
await build();

if (process.argv.includes("--watch")) {
    let timer;
    let running = Promise.resolve();
    fs.watch(projectsDir, { recursive: true }, (_, file) => {
        if (file && file.split(path.sep).some((p) => p.startsWith("."))) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
            running = running.then(build).catch((e) => console.error("[portfolio]", e.message));
        }, 300);
    });
    // The page links style.css and scroll.js by content hash: rebuild when they change.
    for (const file of ["style.css", "scroll.js"]) {
        fs.watch(path.join(here, file), () => {
            clearTimeout(timer);
            timer = setTimeout(() => (running = running.then(build).catch((e) => console.error("[portfolio]", e.message))), 300);
        });
    }
    console.log("[portfolio] watching portfolio/projects, style.css, scroll.js");
    serveEdits();
    // Re-encodes run one at a time after the page is up; one rebuild when they finish.
    let encoding = false;
    const drain = async () => {
        if (encoding || !pending.size) return;
        encoding = true;
        console.log(`[portfolio] re-encoding ${pending.size} clip${pending.size === 1 ? "" : "s"} in the background`);
        while (pending.size) {
            const [rel, job] = pending.entries().next().value;
            try {
                await job();
            } catch (e) {
                console.error(`[portfolio] ${rel}: ${e.message}`);
            }
            pending.delete(rel);
        }
        encoding = false;
        running = running.then(build).catch((e) => console.error("[portfolio]", e.message));
    };
    setInterval(drain, 2000);
}

// ---------- edit mode (localhost only) ----------

// Replace the body under "## key" in a project's notes, or append the section.
function writeCaption(dir, key, text) {
    const root = path.join(projectsDir, dir);
    const file = path.join(root, fs.readdirSync(root).find((f) => f.endsWith(".md")) ?? `${slugOf(dir)}.md`);
    const src = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : `# ${titleOf(slugOf(dir))}\n`;
    const body = text.replace(/\r/g, "").trim();
    if (key === "intro") {
        // The intro is the head's free text, after the title and settings lines.
        const split = src.search(/^##[ \t]+/m);
        const head = split < 0 ? src : src.slice(0, split);
        const rest = split < 0 ? "" : src.slice(split);
        const old = parseNotes(head).intro;
        const kept = old ? head.slice(0, head.lastIndexOf(old)) + head.slice(head.lastIndexOf(old) + old.length) : head;
        fs.writeFileSync(file, `${kept.trimEnd()}\n\n${body ? `${body}\n\n` : ""}${rest}`);
        return;
    }
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const heading = new RegExp(`^##[ \\t]+${escaped}(\\.\\w+)?([ \\t]*:.*)?[ \\t]*$`, "im").exec(src);
    if (!heading) {
        fs.writeFileSync(file, `${src.trimEnd()}\n\n## ${key}\n\n${body}\n`);
        return;
    }
    const start = heading.index + heading[0].length;
    const next = src.slice(start).search(/^##[ \t]+/m);
    const end = next < 0 ? src.length : start + next;
    const tail = next < 0 ? "\n" : "\n\n";
    fs.writeFileSync(file, src.slice(0, start) + `\n\n${body}${body ? tail : ""}` + src.slice(end));
}

// Set (or, when empty, clear) a clip's title on its "## key: Title" heading.
function writeTitle(dir, key, title) {
    const root = path.join(projectsDir, dir);
    const file = path.join(root, fs.readdirSync(root).find((f) => f.endsWith(".md")) ?? `${slugOf(dir)}.md`);
    const src = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : `# ${titleOf(slugOf(dir))}\n`;
    const line = `## ${key}${title ? `: ${title}` : ""}`;
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const heading = new RegExp(`^##[ \\t]+${escaped}(\\.\\w+)?([ \\t]*:.*)?[ \\t]*$`, "im");
    fs.writeFileSync(file, heading.test(src) ? src.replace(heading, () => line) : `${src.trimEnd()}\n\n${line}\n`);
}

// Reorder a project's clip sections to match keys; other sections (icon, alts) keep their slots.
function writeOrder(dir, keys) {
    const root = path.join(projectsDir, dir);
    const file = path.join(root, fs.readdirSync(root).find((f) => f.endsWith(".md")) ?? `${slugOf(dir)}.md`);
    const src = fs.readFileSync(file, "utf8");
    const split = src.search(/^##[ \t]+/m);
    if (split < 0) return;
    const head = src.slice(0, split);
    const sections = src.slice(split).split(/^(?=##[ \t]+)/m);
    const keyOf = (sec) => sec.match(/^##[ \t]+([^:\n]+)/m)[1].trim().replace(VIDEO, "").toLowerCase();
    const wanted = keys.map((k) => k.toLowerCase());
    const moving = sections.filter((sec) => wanted.includes(keyOf(sec)));
    moving.sort((a, b) => wanted.indexOf(keyOf(a)) - wanted.indexOf(keyOf(b)));
    // Clips that have no section yet get an empty one in place, so their position sticks.
    for (const k of keys) if (!moving.some((sec) => keyOf(sec) === k.toLowerCase())) moving.splice(keys.indexOf(k), 0, `## ${k}\n\n`);
    let i = 0;
    const out = sections.map((sec) => (wanted.includes(keyOf(sec)) ? moving[i++] : sec));
    while (i < moving.length) out.push(moving[i++]);
    const body = out.map((sec) => sec.trimEnd() + "\n").join("\n");
    fs.writeFileSync(file, head + body);
}

// POST /captions [{ notes, key, text }]: writes captions into the project notes; the
// watcher then rebuilds index.html and live-server reloads the page.
function serveEdits() {
    const ALLOWED = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
    const SAFE = /^[\w-]+$/;
    http.createServer((req, res) => {
        const origin = req.headers.origin ?? "";
        if (ALLOWED.test(origin)) {
            res.setHeader("Access-Control-Allow-Origin", origin);
            res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        }
        if (req.method === "OPTIONS") return res.end();
        if (req.method !== "POST" || !["/captions", "/order"].includes(req.url) || !ALLOWED.test(origin)) {
            res.statusCode = 404;
            return res.end();
        }
        let data = "";
        req.on("data", (c) => (data += c));
        req.on("end", () => {
            try {
                const edits = JSON.parse(data);
                if (req.url === "/order") {
                    for (const { notes, keys } of edits) {
                        if (!SAFE.test(notes) || !Array.isArray(keys) || !keys.every((k) => SAFE.test(k))) throw new Error(`refusing ${notes}`);
                        if (!fs.statSync(path.join(projectsDir, notes)).isDirectory()) throw new Error(`no project ${notes}`);
                        writeOrder(notes, keys);
                    }
                    console.log(`[portfolio] reordered ${edits.length} project${edits.length === 1 ? "" : "s"}`);
                    return res.end("ok");
                }
                for (const { notes, key, text, title } of edits) {
                    const value = title ?? text;
                    if (!SAFE.test(notes) || !SAFE.test(key) || typeof value !== "string") throw new Error(`refusing ${notes}/${key}`);
                    if (!fs.statSync(path.join(projectsDir, notes)).isDirectory()) throw new Error(`no project ${notes}`);
                    if (title != null) writeTitle(notes, key, title.replace(/[\r\n]+/g, " ").trim());
                    else writeCaption(notes, key, text);
                }
                console.log(`[portfolio] saved ${edits.length} caption${edits.length === 1 ? "" : "s"}`);
                res.end("ok");
            } catch (e) {
                res.statusCode = 400;
                res.end(e.message);
            }
        });
    }).listen(EDIT_PORT, "127.0.0.1", () => console.log(`[portfolio] edit saves on 127.0.0.1:${EDIT_PORT}`));
}
