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
import os from "node:os";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectsDir = path.join(here, "projects");
const mediaDir = path.join(here, "media");
const manifestFile = path.join(mediaDir, "manifest.json");
const out = path.join(here, "index.html");
const urlBase = "/portfolio/media/";

const VIDEO = /\.(mp4|mov|m4v)$/i;
const ENCODE_VERSION = 5;
const ICON_VERSION = 2; // bump to redo icons only // bump to re-encode everything after changing settings
const SIP_FRAME = path.join(process.env.HOME, "Developer/spottedinprod/sip-frame");
const FRAME_SIZE = 1600; // phone clips render ~1568px tall inside the glass frame
const WEB_FRAME_SIZE = 1960; // web clips render ~1920px wide inside a thin version of it
const TITLES = { sip: "Spotted in Prod", floatydo: "FloatyDo" };

// ---------- helpers ----------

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
    for (const section of sections) {
        const [first, ...rest] = section.split("\n");
        views.set(first.trim().replace(VIDEO, "").toLowerCase(), rest.join("\n").trim());
    }
    // "alts: none" keeps the icon page but skips the alternates page.
    const noAlts = /^alts:[ \t]*none[ \t]*$/im.test(head);
    return { title, cover, icon, iconRows, noAlts, intro, views };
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

async function ensureMedia(source, outRel, kind, warn, size = 0) {
    const stat = fs.statSync(source);
    const version = kind === "icon" ? `icon${ICON_VERSION}` : ENCODE_VERSION;
    const stamp = `${version}:${size}:${path.basename(source)}:${stat.size}:${Math.round(stat.mtimeMs)}`;
    const target = path.join(mediaDir, outRel);
    const known = manifest[outRel];
    const outputs = kind === "video" ? [target, target.replace(/\.mp4$/, ".jpg")] : [target];
    if (known?.stamp === stamp && outputs.every((f) => fs.existsSync(f))) return known;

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
            const framed = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-")), "framed.mp4");
            const out = await run("python3", [path.join(here, "frame.py"), source, framed, String(size)]);
            const body = JSON.parse(out.trim().split("\n").pop());
            const even = (n) => Math.ceil(n / 2) * 2;
            // A few pixels of white margin so antialiased bezel edges are never trimmed.
            const w = Math.min(size, even(body.width + 8)), h = Math.min(size, even(body.height + 8));
            const crop = `crop=${w}:${h}:${(size - w) / 2}:${(size - h) / 2}`;
            await run("ffmpeg", ["-v", "error", "-y", "-i", framed, "-an", "-vf", crop, ...x264, "-crf", landscape ? "25" : "23", target]);
            await posterOf(target, poster);
            fs.rmSync(path.dirname(framed), { recursive: true, force: true });
        }
        const encoded = probe(target);
        info = { stamp, width: encoded.width, height: encoded.height, landscape };
    }
    manifest[outRel] = info;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
    const mb = (fs.statSync(target).size / 1e6).toFixed(1);
    console.log(`[portfolio]   encoded ${outRel} (${mb}MB, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
    return info;
}

// Remove encodes whose source is gone.
function prune(keep) {
    for (const rel of Object.keys(manifest)) {
        if (keep.has(rel)) continue;
        delete manifest[rel];
        for (const f of [rel, rel.replace(/\.mp4$/, ".jpg")]) fs.rmSync(path.join(mediaDir, f), { force: true });
    }
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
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
        clips.push({ key: file.replace(VIDEO, ""), src: url(rel), poster: url(rel.replace(/\.mp4$/, ".jpg")), ...info });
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
        if (!clips.some((c) => c.key.toLowerCase() === key)) warn(`${dir}: "## ${key}" matches no clip`);
    }

    return {
        slug,
        title: notes.title || titleOf(slug),
        cover: notes.cover,
        lead: leadUrl,
        icons: iconUrls,
        iconCols: setCols,
        views: clips.map((clip) => ({ clip, body: notes.views.get(clip.key.toLowerCase()) ?? "" })),
    };
}

// ---------- page ----------

function clipHtml(c) {
    const kind = c.landscape ? "web" : "phone";
    const ar = (c.width / c.height).toFixed(4);
    return `<div class="clip clip--${kind}" data-ar="${ar}"><video data-src="${c.src}" data-poster="${c.poster}" muted loop playsinline preload="none" width="${c.width}" height="${c.height}"></video></div>`;
}

// Title page, icon page, then one page per clip. Info mode shrinks each clip
// up to make room for its description.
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
        if (p.lead) {
            views.push(`<section class="page page--icons" id="${p.slug}-icon" data-project="${p.slug}" aria-label="${esc(p.title)} icon">
    <div class="snap"></div>
    <div class="icons" style="--count:1">
        <img class="icon" data-src="${p.lead}" alt="" width="1" height="1" />
    </div>
</section>`);
        }
        if (p.icons.length) {
            views.push(`<section class="page page--icons" id="${p.slug}-alts" data-project="${p.slug}" aria-label="${esc(p.title)} alternate icons">
    <div class="snap"></div>
    <div class="icons" style="--count:${p.icons.length}"${p.iconCols ? ` data-cols="${p.iconCols}"` : ""}>
        ${p.icons.map((src) => (src ? `<img class="icon" data-src="${src}" alt="" width="1" height="1" />` : `<span class="icon icon--empty"></span>`)).join("\n        ")}
    </div>
</section>`);
        }
        for (const v of p.views) {
            views.push(`<section class="detail" id="${p.slug}-${v.clip.key}" data-project="${p.slug}">
    <div class="snap"></div>
    <div class="sticky">
        ${clipHtml(v.clip)}
        <div class="caption words">${markdown(v.body)}</div>
    </div>
</section>`);
        }
    }
    return views.join("\n");
}

// A clip's display name: "01-sip-home-feed" -> "Home feed".
function clipName(project, key) {
    const name = key.replace(/^\d+[-_ ]*/, "").replace(new RegExp(`^${project.slug}[-_]`), "").replace(/[-_]+/g, " ");
    return name[0].toUpperCase() + name.slice(1);
}

// One popover group: the project row unfolds an Index link plus links to its pages.
// Index and clips are numbered 01-NN across the whole portfolio.
function sectionGroup(p) {
    let n = p.firstClip;
    const index = ++n;
    const pages = p.views.map((v) => [`${p.slug}-${v.clip.key}`, clipName(p, v.clip.key), ++n]);
    const short = esc(p.title.replace(/\s*\(.*\)\s*$/, ""));
    return `                <div class="group" data-project="${p.slug}">
                    <div class="group-row">
                        <span class="name" data-project="${p.slug}">${short}</span>
                        <button class="chevron" type="button" aria-expanded="false" aria-label="Show ${short} pages"><span class="caret" aria-hidden="true"></span></button>
                    </div>
                    <div class="subs"><div>
                        <a href="#${p.slug}" data-page="${p.slug}" tabindex="-1"><span class="num">${String(index).padStart(2, "0")}</span>Index</a>
                        ${pages.map(([id, name, num]) => `<a href="#${id}" data-page="${id}" tabindex="-1"><span class="num">${String(num).padStart(2, "0")}</span>${esc(name)}</a>`).join("\n                        ")}
                    </div></div>
                </div>`;
}

const page = (projects) => `<!doctype html>
<!-- Generated by portfolio/build.mjs from portfolio/projects. Edit those folders, not this file. -->
<html lang="en">
    <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
        <title>Portfolio · Raffi Chilingaryan</title>
        <link rel="icon" type="image/png" href="/assets/favicon.png" />
        <link rel="preload" href="/assets/fonts/GeistSerifVF.woff2" as="font" type="font/woff2" crossorigin />
        <link rel="stylesheet" href="/portfolio/style.css" />
    </head>
    <body>
        <header>
            <a class="back" href="/">raffi.zip</a>
            <button class="count" type="button" popovertarget="sections" aria-label="Sections"></button>
            <nav id="sections" class="sections" popover>
                <div class="group group--empty" data-project="cover">
                    <div class="group-row"><a href="#cover" data-project="cover">Cover</a></div>
                </div>
${projects.map((p, i, all) => sectionGroup({ ...p, firstClip: all.slice(0, i).reduce((n, q) => n + 1 + q.views.length, 0) })).join("\n")}
            </nav>
        </header>
        <main>
${viewsHtml(projects)}
        </main>
        <footer>
            <button class="info-toggle" type="button" aria-pressed="false" aria-keyshortcuts="i" aria-label="Show info"><kbd>i</kbd></button>
            <div class="arrows">
                <button class="arrow" type="button" data-step="-1" aria-label="Previous page" aria-keyshortcuts="ArrowUp"><kbd><span class="caret caret--up"></span></kbd></button>
                <button class="arrow" type="button" data-step="1" aria-label="Next page" aria-keyshortcuts="ArrowDown"><kbd><span class="caret"></span></kbd></button>
            </div>
        </footer>
        <script src="/portfolio/scroll.js"></script>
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
    fs.writeFileSync(out, page(projects));
    const views = projects.reduce((n, p) => n + 1 + (p.lead ? 1 : 0) + (p.icons.length ? 1 : 0) + p.views.length, 1);
    console.log(`[portfolio] ${new Date().toLocaleTimeString()} built ${projects.length} projects, ${views} pages`);
    for (const w of warnings) console.warn(`[portfolio]   ${w}`);
}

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
    console.log("[portfolio] watching portfolio/projects");
}
