// Copy editor (localhost only; scroll.js loads it on demand). L opens it.
// Clips: every clip's name and description in rows on the left, the active clip
// playing on the right; drag a row's handle to reorder within its project.
// Intros: every project's paragraph in one list.
// Drafts live in sessionStorage; Save posts them to build.mjs --watch, which rewrites
// the project notes. The rebuild reloads the page and the editor reopens as it was.

const API = "http://127.0.0.1:5052";
const store = {
    get: (k, d) => JSON.parse(sessionStorage.getItem(`portfolio-editor-${k}`) ?? "null") ?? d,
    set: (k, v) => sessionStorage.setItem(`portfolio-editor-${k}`, JSON.stringify(v)),
};

// ---------- data, read from the built page ----------

const projects = [...document.querySelectorAll("section.page--title")].map((title) => {
    const slug = title.id;
    const intro = document.querySelector(`#${slug}-about .words[data-key="intro"]`);
    const icon = document.querySelector(`#${slug}-icon img`);
    const clips = [...document.querySelectorAll(`section.detail[data-project="${slug}"]`)].map((section) => {
        const words = section.querySelector(".words[data-key]");
        const video = section.querySelector("video");
        const label = document.querySelector(`#sections .subs a[data-page="${section.id}"]`);
        const name = label ? [...label.childNodes].filter((n) => !n.classList?.contains("num")).map((n) => n.textContent).join("").trim() : words.dataset.key;
        return { key: words.dataset.key, name, md: words.dataset.md, src: video?.dataset.src ?? video?.getAttribute("src"), poster: video?.dataset.poster ?? video?.getAttribute("poster"), wide: section.querySelector(".clip--web") !== null };
    });
    return {
        slug,
        dir: intro?.dataset.notes ?? clips[0]?.dir,
        title: title.querySelector("h2")?.textContent.trim() ?? slug,
        intro: intro?.dataset.md ?? "",
        icon: icon?.dataset.src ?? icon?.getAttribute("src"),
        clips,
    };
});
for (const p of projects) p.dir ??= document.querySelector(`section.detail[data-project="${p.slug}"] .words`)?.dataset.notes;

let texts = store.get("texts", {}); // "dir/key" -> markdown
let orders = store.get("orders", {}); // dir -> [keys]
const state = Object.assign({ open: false, tab: "clips", active: null, scroll: {} }, store.get("state", {}));
const saveState = () => store.set("state", state);

const orderedClips = (p) => {
    const keys = orders[p.dir];
    if (!keys) return p.clips;
    return [...p.clips].sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
};
const draftCount = () => Object.keys(texts).length + Object.keys(orders).length;

// ---------- view ----------

const css = `
.editor { position: fixed; inset: 0; z-index: 50; display: grid; grid-template-rows: auto 1fr; background: #fff; color: var(--ink); font: 15px/1.45 "Geist Serif", Georgia, serif; }
.editor[hidden] { display: none; }
.editor-bar { display: flex; align-items: center; gap: 4px; padding: 16px 24px; border-bottom: 1px solid rgb(0 0 0 / 6%); }
.editor-tab, .editor-action { margin: 0; padding: 6px 12px; border: 0; border-radius: 10px; corner-shape: superellipse(1.25); background: none; color: var(--muted); font: inherit; cursor: pointer; }
.editor-tab[aria-selected="true"] { color: var(--ink); background: rgb(0 0 0 / 5%); }
.editor-spacer { flex: 1; }
.editor-action:disabled { cursor: default; }
.editor-action:not(:disabled) { color: var(--ink); }
@media (hover: hover) { .editor-tab:hover, .editor-action:not(:disabled):hover { color: var(--ink); } }
.editor-body { display: grid; grid-template-columns: minmax(380px, 46%) 1fr; min-height: 0; }
.editor-list { overflow-y: auto; padding: 8px 12px 40vh; border-right: 1px solid rgb(0 0 0 / 6%); overscroll-behavior: contain; }
.editor-project { margin: 20px 0 6px; padding: 0 12px; color: var(--muted); font-size: 13px; letter-spacing: 0.02em; }
.editor-group { position: relative; }
.editor-row { position: relative; display: grid; grid-template-columns: 20px 24px 1fr; gap: 0 8px; padding: 10px 12px 10px 4px; border-radius: 12px; corner-shape: superellipse(1.25); background: #fff; cursor: default; }
@media (hover: hover) { .editor-row:hover { background: rgb(0 0 0 / 2.5%); } }
.editor-row.is-active { background: rgb(0 0 0 / 5%); }
.editor-row.is-lifted { z-index: 2; background: #fff; box-shadow: 0 0 0 1px rgb(0 0 0 / 6%), 0 10px 30px rgb(0 0 0 / 12%); transition: none !important; }
.editor-row.is-shifting { transition: transform 220ms cubic-bezier(0.32, 0.72, 0, 1); }
.editor-handle { grid-row: 1 / 3; align-self: start; height: 24px; margin-top: -1px; border: 0; padding: 0; background: none; color: rgb(0 0 0 / 25%); cursor: grab; touch-action: none; font: 13px/24px system-ui; letter-spacing: -2px; }
.editor-handle:active { cursor: grabbing; }
.editor-num { color: var(--muted); font-size: 13px; line-height: 22px; font-variant-numeric: tabular-nums; }
.editor-name { color: var(--muted); font-size: 13px; line-height: 22px; }
.editor-title { min-width: 0; margin: 0; padding: 0; border: 0; outline: 0; background: none; color: var(--muted); font: inherit; font-size: 13px; line-height: 22px; }
.editor-title:focus { color: var(--ink); }
.editor-text { grid-column: 3; width: 100%; margin: 2px 0 0; padding: 0; border: 0; outline: 0; resize: none; overflow: hidden; background: none; color: inherit; font: inherit; field-sizing: content; }
.editor-row--intro { grid-template-columns: 1fr; padding-left: 12px; }
.editor-row--intro .editor-text { grid-column: 1; }
.editor-row.is-draft .editor-num::after { content: "•"; margin-left: 3px; }
.editor-preview { display: grid; place-items: center; align-content: center; gap: 16px; min-width: 0; min-height: 0; padding: 32px; }
.editor-preview video, .editor-preview img { display: block; max-width: 100%; max-height: calc(100vh - 220px); object-fit: contain; }
.editor-preview .is-phone { max-height: calc(100vh - 160px); }
.editor-preview img { width: min(240px, 40%); border-radius: 30%; corner-shape: superellipse(1.25); }
.editor-caption { max-width: 560px; text-align: center; }
`;
document.head.append(Object.assign(document.createElement("style"), { textContent: css }));

const root = Object.assign(document.createElement("div"), { className: "editor", hidden: true });
root.innerHTML = `
    <div class="editor-bar" role="tablist">
        <button class="editor-tab" role="tab" data-tab="clips" type="button">Clips</button>
        <button class="editor-tab" role="tab" data-tab="intros" type="button">Intros</button>
        <span class="editor-spacer"></span>
        <button class="editor-action editor-save" type="button"></button>
        <button class="editor-action editor-close" type="button" aria-label="Close editor">Close</button>
    </div>
    <div class="editor-body">
        <div class="editor-list"></div>
        <div class="editor-preview"></div>
    </div>`;
document.body.append(root);
const list = root.querySelector(".editor-list");
const preview = root.querySelector(".editor-preview");
const saveButton = root.querySelector(".editor-save");

function refreshSave() {
    const n = draftCount();
    saveButton.disabled = n === 0;
    saveButton.textContent = n ? `Save ${n}` : "Saved";
}

const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, ...(text != null && { textContent: text }) });

function textArea(id, md) {
    const t = el("textarea", "editor-text");
    t.value = texts[id] ?? md;
    t.rows = 1;
    t.spellcheck = true;
    t.dataset.id = id;
    t.addEventListener("input", () => {
        const value = t.value.replace(/\r/g, "");
        if (value.trim() === md.trim()) delete texts[id];
        else texts[id] = value;
        store.set("texts", texts);
        const row = t.closest(".editor-row");
        row.classList.toggle("is-draft", (row.dataset.id in texts || `${row.dataset.id}#title` in texts));
        refreshSave();
    });
    return t;
}

// A clip's title (the dropdown and preview name). Empty falls back to the file name.
function titleInput(id, c) {
    const t = el("input", "editor-title");
    const draft = `${id}#title`;
    t.value = texts[draft] ?? c.name;
    t.spellcheck = true;
    t.setAttribute("aria-label", `Title for ${c.name}`);
    t.addEventListener("input", () => {
        if (t.value.trim() === c.name) delete texts[draft];
        else texts[draft] = t.value.trim();
        store.set("texts", texts);
        const row = t.closest(".editor-row");
        row.classList.toggle("is-draft", (row.dataset.id in texts || `${row.dataset.id}#title` in texts));
        const caption = preview.querySelector(".editor-caption");
        if (state.active === id && caption) caption.textContent = t.value;
        refreshSave();
    });
    t.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            e.preventDefault();
            t.closest(".editor-row").querySelector("textarea")?.focus();
        }
    });
    return t;
}

function render() {
    for (const b of root.querySelectorAll(".editor-tab")) b.setAttribute("aria-selected", String(b.dataset.tab === state.tab));
    list.replaceChildren();
    if (state.tab === "clips") {
        for (const p of projects) {
            let n = 0;
            if (!p.clips.length) continue;
            list.append(el("div", "editor-project", p.title));
            const group = el("div", "editor-group");
            group.dataset.dir = p.dir;
            for (const c of orderedClips(p)) {
                const id = `${p.dir}/${c.key}`;
                const row = el("div", "editor-row");
                row.dataset.id = id;
                row.dataset.key = c.key;
                const handle = el("button", "editor-handle", "⋮⋮");
                handle.type = "button";
                handle.setAttribute("aria-label", `Drag to reorder ${c.name}`);
                row.append(handle, el("span", "editor-num", String(++n).padStart(2, "0")), titleInput(id, c), textArea(id, c.md));
                row.classList.toggle("is-draft", id in texts || `${id}#title` in texts);
                row.classList.toggle("is-active", state.active === id);
                group.append(row);
            }
            list.append(group);
        }
    } else {
        for (const p of projects) {
            if (!p.dir) continue;
            const id = `${p.dir}/intro`;
            const row = el("div", "editor-row editor-row--intro");
            row.dataset.id = id;
            row.append(el("span", "editor-name", p.title), textArea(id, p.intro));
            row.classList.toggle("is-draft", id in texts);
            row.classList.toggle("is-active", state.active === id);
            list.append(row);
        }
    }
    list.scrollTop = state.scroll[state.tab] ?? 0;
    // Something is always showing: the first row until another is picked.
    const rows = [...list.querySelectorAll(".editor-row")];
    if (!rows.some((r) => r.dataset.id === state.active) && rows[0]) {
        state.active = rows[0].dataset.id;
        rows[0].classList.add("is-active");
        saveState();
    }
    showPreview();
    refreshSave();
}

function activate(id) {
    if (state.active === id) return;
    state.active = id;
    saveState();
    for (const r of list.querySelectorAll(".editor-row")) r.classList.toggle("is-active", r.dataset.id === id);
    showPreview();
}

function showPreview() {
    const [dir, key] = (state.active ?? "").split("/");
    const p = projects.find((q) => q.dir === dir);
    preview.replaceChildren();
    if (!p) return;
    if (key === "intro") {
        if (p.icon) preview.append(Object.assign(el("img", ""), { src: p.icon, alt: "" }));
        preview.append(el("div", "editor-caption", p.title));
        return;
    }
    const c = p.clips.find((q) => q.key === key);
    if (!c) return;
    const v = Object.assign(el("video", c.wide ? "" : "is-phone"), { src: c.src, poster: c.poster, muted: true, loop: true, playsInline: true, autoplay: true });
    preview.append(v, el("div", "editor-caption", texts[`${p.dir}/${c.key}#title`] ?? c.name));
    v.play().catch(() => {});
}

// ---------- drag to reorder (within a project) ----------

list.addEventListener("pointerdown", (e) => {
    const handle = e.target.closest(".editor-handle");
    if (!handle || e.button !== 0) return;
    e.preventDefault();
    const row = handle.closest(".editor-row");
    const group = row.parentElement;
    const rows = [...group.children];
    const from = rows.indexOf(row);
    const rects = rows.map((r) => r.getBoundingClientRect());
    const startY = e.clientY;
    let to = from;
    handle.setPointerCapture(e.pointerId);
    row.classList.add("is-lifted");
    for (const r of rows) if (r !== row) r.classList.add("is-shifting");
    activate(row.dataset.id);

    const move = (ev) => {
        // The lifted row stays inside its project's group.
        const top = rects[0].top - rects[from].top, bottom = rects.at(-1).bottom - rects[from].bottom;
        const dy = Math.max(top, Math.min(bottom, ev.clientY - startY));
        row.style.transform = `translateY(${dy}px)`;
        // The slot is the number of other rows whose middle the lifted row's middle has passed.
        const center = rects[from].top + rects[from].height / 2 + dy;
        to = rects.filter((r, i) => i !== from && r.top + r.height / 2 < center).length;
        const h = rects[from].height + (rects[1] ? rects[1].top - rects[0].bottom : 0);
        rows.forEach((r, i) => {
            if (r === row) return;
            const shift = from < to && i > from && i <= to ? -h : from > to && i < from && i >= to ? h : 0;
            r.style.transform = shift ? `translateY(${shift}px)` : "";
        });
    };
    const end = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        // Settle the lifted row into its slot, then commit the DOM order.
        const target = to > from ? rects[to].bottom - rects[from].bottom : rects[to].top - rects[from].top;
        row.classList.remove("is-lifted");
        row.classList.add("is-shifting");
        row.style.transform = `translateY(${target}px)`;
        setTimeout(() => {
            for (const r of rows) {
                r.classList.remove("is-shifting");
                r.style.transform = "";
            }
            if (to !== from) {
                rows.splice(to, 0, ...rows.splice(from, 1));
                group.append(...rows);
                const p = projects.find((q) => q.dir === group.dataset.dir);
                const keys = rows.map((r) => r.dataset.key);
                if (keys.join() === p.clips.map((c) => c.key).join()) delete orders[p.dir];
                else orders[p.dir] = keys;
                store.set("orders", orders);
                renumber();
                refreshSave();
            }
        }, 220);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
});

function renumber() {
    for (const group of list.querySelectorAll(".editor-group")) {
        let n = 0;
        for (const num of group.querySelectorAll(".editor-num")) num.textContent = String(++n).padStart(2, "0");
    }
}

// ---------- events ----------

list.addEventListener("focusin", (e) => {
    const row = e.target.closest(".editor-row");
    if (row) activate(row.dataset.id);
});
list.addEventListener("click", (e) => {
    const row = e.target.closest(".editor-row");
    if (!row || e.target.closest(".editor-handle")) return;
    activate(row.dataset.id);
    if (!e.target.closest("textarea, input")) row.querySelector("textarea")?.focus();
});
list.addEventListener("scroll", () => {
    state.scroll[state.tab] = list.scrollTop;
    saveState();
}, { passive: true });
for (const b of root.querySelectorAll(".editor-tab")) b.addEventListener("click", () => {
    state.tab = b.dataset.tab;
    saveState();
    render();
});
root.querySelector(".editor-close").addEventListener("click", () => toggle(false));
saveButton.addEventListener("click", save);

// The page's own keys (arrows, space, e) and wheel paging stay out of the editor.
root.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        save();
    } else if (e.key === "Escape") {
        if (e.target.matches("textarea, input")) e.target.blur();
        else toggle(false);
    }
});
root.addEventListener("wheel", (e) => e.stopPropagation());

addEventListener("keydown", (e) => {
    if ((e.key === "l" || e.key === "L") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.isContentEditable && !e.target.matches?.("input, textarea")) toggle();
});

function toggle(open = root.hidden) {
    root.hidden = !open;
    state.open = open;
    saveState();
    document.documentElement.style.overflow = open ? "hidden" : "";
    if (open) render();
    else preview.replaceChildren();
}

async function save() {
    const captionEdits = Object.entries(texts).map(([id, text]) => {
        const [notes, rest] = id.split("/");
        const [key, field] = rest.split("#");
        return field === "title" ? { notes, key, title: text } : { notes, key, text };
    });
    const orderEdits = Object.entries(orders).map(([notes, keys]) => ({ notes, keys }));
    if (!captionEdits.length && !orderEdits.length) return;
    saveButton.disabled = true;
    saveButton.textContent = "Saving…";
    try {
        for (const [path, body] of [["/captions", captionEdits], ["/order", orderEdits]]) {
            if (!body.length) continue;
            const res = await fetch(API + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
            if (!res.ok) throw new Error(await res.text());
        }
        texts = {};
        orders = {};
        store.set("texts", texts);
        store.set("orders", orders);
        saveButton.textContent = "Saved";
        // The rebuild makes live-server reload; this catches the case where it doesn't.
        setTimeout(() => location.reload(), 4000);
    } catch (error) {
        saveButton.disabled = false;
        saveButton.textContent = "Retry save";
        console.error("[portfolio] editor save failed (is build.mjs --watch running?)", error);
    }
}

export { toggle };
if (state.open) toggle(true);
