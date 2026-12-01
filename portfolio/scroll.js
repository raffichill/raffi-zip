// Vertical scroll with snap points: title, icons, then one page per clip.
// ↓ → Space step forward, ↑ ← step back, I toggles info.
const root = document.documentElement;
const sections = [...document.querySelectorAll("main > section")];
const details = [...document.querySelectorAll(".detail")];
const popover = document.getElementById("sections");
const links = [...popover.querySelectorAll(".group-row [data-project]")];
const pageLinks = [...popover.querySelectorAll(".subs a")];
const dockLinks = [...document.querySelectorAll(".dock a")];
const count = document.querySelector(".count");
const infoToggle = document.querySelector(".info-toggle");
const toTop = document.querySelector(".to-top");
const where = document.querySelector(".where");
// Desktop names the page in view in the top left: "Runbuds", "Runbuds / About",
// "Runbuds / Clusters"; Cover and End on their own.
function nameWhere(section) {
    if (!section) return;
    const project = section.dataset.project;
    where.dataset.project = project;
    if (project === "cover" || project === "end") return void (where.textContent = project === "end" ? "End" : "Cover");
    // The project's short name, as the cover lists it (SIP, not Spotted in Prod).
    const title = document.querySelector(`#cover li a[href="#${project}"]`)?.textContent.trim() || document.querySelector(`#${project} h2`)?.textContent || "";
    const link = section.classList.contains("page--title") ? null : document.querySelector(`#sections .subs a[data-page="${section.id}"]`);
    const page = link ? [...link.childNodes].filter((n) => !n.classList?.contains("num")).map((n) => n.textContent).join("").trim() : "";
    where.textContent = page ? `${title} / ${page}` : title;
}
// It glides back to its project's title page (the cover from the cover or end).
where.addEventListener("click", () => {
    const snaps = liveSnaps();
    const p = where.dataset.project;
    const target = snaps.indexOf(document.querySelector(p === "end" ? "#cover" : `#${p}`)?.querySelector(".snap"));
    if (target < 0) return;
    const tops = snapTops();
    step(target - (spring.target === null ? nearest(tops) : spring.index));
});
// Under a shrunk clip: the scrubber's SCRUB_H area, centered between the clip and the
// caption's first line. CAPTION_GAP runs from the area to the caption box; the gap above
// adds the caption's own leading, so the bar sits optically midway.
const SCRUB_H = 24, CAPTION_GAP = 44;
const captionLeading = (size) => size * 0.4; // (1.4 line height - 1) / 2 + the ascender's headroom
// Caption type scales with its clip so the text keeps the same proportion at any window
// size: a one-line caption spans ~70% of a web clip. ~20px under a full 920px clip.
const CAPTION_SCALE = 0.0222;
const MAX_CLIP_H = 960; // clips (devices and web) never grow past this; build.mjs encodes HD for ~920 at 2x
const ICON_CAP_SCALE = 0.67; // mobile: icon pages' height caps, scaled down by a third
const MOBILE_LEAD_ICON_SCALE = 0.8; // mobile: the main app icon, a further 20% smaller
const MOBILE_W = 768; // matches style.css's mobile breakpoint
const MOBILE_PHONE_SHARE = 0.64; // mobile: phone clips span at most this share of the stage width
const WEB_AR = 1930 / 1112; // a framed 3024x1724 browser recording
const CAPTION_INSET = 24; // caption padding inside a wide clip's width

const px = (name) => parseFloat(getComputedStyle(root).getPropertyValue(name)) || 0;

// ---------- geometry ----------

// Phones size everything from the large viewport height (Safari's toolbar collapsed),
// which holds still while the toolbar collapses and expands mid-scroll, so icons,
// clips and type never resize as you scroll. Rotation still changes it.
const lvhProbe = Object.assign(document.createElement("div"), { ariaHidden: "true" });
lvhProbe.style.cssText = "position:absolute;top:0;left:0;width:0;height:100lvh;visibility:hidden;pointer-events:none";
document.body.append(lvhProbe);
const viewHeight = () => (root.clientWidth >= MOBILE_W ? innerHeight : lvhProbe.offsetHeight || innerHeight);

function stage() {
    const vw = root.clientWidth, vh = viewHeight();
    const bar = px("--bar"), side = px("--side");
    return { top: bar, left: side, width: vw - 2 * side, height: vh - 2 * bar, vw };
}

// Resolve both endpoints for every clip: full size, and shrunk above its caption.
function layoutDetails() {
    const st = stage();
    // The web clips' height is the page's unit: display type scales with it (style.css).
    root.style.setProperty("--clip-h", `${Math.min(st.height, MAX_CLIP_H, st.width / WEB_AR)}px`);
    for (const d of details) {
        if (st.vw < MOBILE_W) {
            layoutMobile(d.querySelector(".slot"), st);
            continue;
        }
        const slot = d.querySelector(".slot");
        const clip = slot.querySelector(".clip");
        const caption = slot.querySelector(".caption");
        const ar = Number(clip.dataset.ar);
        // Landscape clips all share the web clips' height; narrower ones (full-screen
        // macOS recordings) just come out narrower.
        const fitAr = ar > 1 ? Math.max(ar, WEB_AR) : ar;
        const h0 = Math.min(st.height, MAX_CLIP_H, st.width / fitAr), w0 = h0 * ar;
        const cy0 = st.top + st.height / 2;
        // Wide clips: the caption spans the shrunk clip, less a little padding.
        // Phone clips: up to half the viewport.
        const landscape = ar > 1;
        const captionSize = Math.max(14, h0 * CAPTION_SCALE);
        slot.style.setProperty("--caption-size", `${captionSize.toFixed(2)}px`);
        const scrubGap = CAPTION_GAP + captionLeading(captionSize);
        const GAP = scrubGap + SCRUB_H + CAPTION_GAP; // a shrunk clip's bottom to its caption
        const fit = (w) => {
            slot.style.setProperty("--caption-w", `${Math.min(w, st.width)}px`);
            return caption.offsetHeight;
        };
        let th = fit(landscape ? w0 - 2 * CAPTION_INSET : st.vw / 2);
        if (landscape) th = fit((h0 - GAP - th) * ar - 2 * CAPTION_INSET); // settle on the shrunk width
        // Info keeps the clip's top line and shrinks it, so clip + gap + caption fill
        // exactly the box the full clip occupied, centered in the viewport as before.
        const top0 = cy0 - h0 / 2;
        const h1 = Math.max(0, h0 - GAP - th);
        const cy1 = top0 + h1 / 2;
        const capTop = top0 + h1 + GAP;
        const set = (k, v) => slot.style.setProperty(k, v);
        set("--w", `${w0}px`);
        set("--h", `${h0}px`);
        set("--x", `${(st.vw - w0) / 2}px`);
        set("--y", `${cy0 - h0 / 2}px`);
        set("--s", h1 / h0);
        set("--dy", `${cy1 - cy0}px`);
        set("--caption-top", `${capTop}px`);
        set("--scrub-top", `${top0 + h1 + scrubGap}px`);
    }
}

// ---------- mobile ----------

// Mobile is one continuous column (style.css): clips flow at a fixed size with their
// captions always shown beneath. Only the clip sizes come from here.
function layoutMobile(slot, st) {
    const clip = slot.querySelector(".clip");
    const ar = Number(clip.dataset.ar);
    // Every landscape clip (web and macOS) fills the stage width, so they all match.
    const phoneCap = ar < 1 ? (st.width * MOBILE_PHONE_SHARE) / ar : Infinity;
    const h0 = Math.min(st.height, MAX_CLIP_H, st.width / ar, phoneCap);
    slot.style.setProperty("--w", `${h0 * ar}px`);
    slot.style.setProperty("--h", `${h0}px`);
}

// Icons: one row fills 1/3 of the viewport height; two or more rows may fill 1/2.
function layoutIcons() {
    const st = stage();
    const gapRatio = px("--icon-gap-ratio");
    for (const grid of document.querySelectorAll(".icons")) {
        const n = Number(grid.style.getPropertyValue("--count"));
        const fixed = Number(grid.dataset.cols) || 0;
        let best = { size: 0, cols: fixed || 1 };
        for (let cols = fixed || 1; cols <= (fixed || n); cols++) {
            const rows = Math.ceil(n / cols);
            const span = (k) => k + gapRatio * (k - 1);
            const byWidth = st.width / span(cols);
            // One row may fill 1/3 of the viewport height, a grid 1/2; on mobile two thirds of that.
            const mobileScale = st.vw < MOBILE_W ? ICON_CAP_SCALE * (n === 1 ? MOBILE_LEAD_ICON_SCALE : 1) : 1;
            const cap = (rows === 1 ? viewHeight() / 3 : viewHeight() / 2) * mobileScale;
            const byHeight = Math.min(cap, st.height) / span(rows);
            const size = Math.min(byWidth, byHeight);
            if (size > best.size + 0.5) best = { size, cols };
        }
        grid.style.setProperty("--cols", best.cols);
        grid.style.setProperty("--icon", `${Math.floor(best.size)}px`);
    }
}

// ---------- scroll state ----------

const liveSnaps = () => [...document.querySelectorAll(".snap")].filter((s) => s.offsetParent);
const snapTops = () => liveSnaps().map((s) => s.getBoundingClientRect().top + scrollY);

// Each clip has an HD and an SD encode. Pick SD when it already covers the clip's
// drawn size in device pixels (phones, 1x screens, small windows).
function useSd(video) {
    const sdH = Number(video.dataset.sdH);
    if (!sdH) return false;
    const drawn = parseFloat(video.closest(".slot")?.style.getPropertyValue("--h")) || innerHeight;
    return drawn * devicePixelRatio <= sdH * 1.1;
}

// Posters and icons load within 1.5 screens; video only for the page in view and its
// neighbors, so jumping across the portfolio doesn't pull every clip in between.
function primePosters(section) {
    for (const el of section.querySelectorAll("img[data-src]")) {
        el.src = el.dataset.src;
        el.removeAttribute("data-src");
    }
    for (const v of section.querySelectorAll("video[data-poster]")) {
        if (root.clientWidth < MOBILE_W) {
            // Phones: the poster is an image under the video, and the video stays out
            // of the page (no layer) until it's near the screen.
            const img = Object.assign(document.createElement("img"), { className: "clip-poster", alt: "", decoding: "async" });
            img.src = v.dataset.posterM || v.dataset.posterSd || v.dataset.poster;
            v.before(img);
            v.hidden = !v.getAttribute("src");
        } else v.poster = useSd(v) ? v.dataset.posterSd : v.dataset.poster;
        v.removeAttribute("data-poster");
    }
}

function primeVideo(section) {
    for (const v of section.querySelectorAll("video[data-src]")) {
        if (v.getAttribute("src")) continue;
        v.src = root.clientWidth < MOBILE_W && v.dataset.srcM ? v.dataset.srcM : useSd(v) ? v.dataset.srcSd : v.dataset.src;
        v.preload = "auto";
        // On phones it joins the page once it has a frame, so it never shows blank.
        if (v.hidden) v.addEventListener("loadeddata", () => {
            v.hidden = !v.getAttribute("src");
            update(); // play it if it's already in view
        }, { once: true });
    }
}

// Phones start with every video out of the page; posters stand in until one is near.
if (root.clientWidth < MOBILE_W) for (const v of document.querySelectorAll(".detail video")) v.hidden = true;

// Phones scroll freely through every clip; iOS falls behind when dozens of videos stay
// loaded (clips stall and show no frame as they scroll in). Clips well out of range
// let go of their video and show their poster (frame one) until they come back.
function releaseVideo(section) {
    for (const v of section.querySelectorAll("video[src]")) {
        v.pause();
        v.removeAttribute("src");
        v.load();
        v.hidden = true;
    }
}

// A clip starts from the top 100ms after its page lands, and stops when the page
// starts to leave. Once it's fully off screen it rewinds, ready for the next visit.
const PLAY_DELAY = 100;
let landed = null;
let playTimer = 0;
function updatePlayback(vh) {
    // Mobile scrolls freely: a clip plays while most of it is on screen.
    if (root.clientWidth < MOBILE_W) {
        for (const v of document.querySelectorAll(".detail video")) {
            const r = v.getBoundingClientRect();
            const shown = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0)) / (r.height || 1);
            if (shown > 0.6) v.src && v.paused && v.play().catch(() => {});
            else if (!v.paused) v.pause();
            if (shown === 0 && v.currentTime > 0 && v.readyState > 0) v.currentTime = 0;
        }
        return;
    }
    let settled = null;
    for (const d of details) {
        const top = d.getBoundingClientRect().top;
        const videos = d.querySelectorAll("video");
        if (Math.abs(top) < 1 && spring.target === null) settled = d;
        else videos.forEach((v) => v.paused || v.pause());
        const offscreen = top >= vh || top + d.offsetHeight <= 0;
        if (offscreen) videos.forEach((v) => v.currentTime > 0 && v.readyState > 0 && (v.currentTime = 0));
    }
    if (settled === landed) return;
    landed = settled;
    clearTimeout(playTimer);
    if (!settled) return;
    playTimer = setTimeout(() => {
        if (landed !== settled) return;
        settled.querySelectorAll("video").forEach((v) => v.src && v.play().catch(() => {}));
    }, PLAY_DELAY);
}

let current = null;
function update() {
    const vh = innerHeight;
    updatePlayback(vh);
    // Load anything within 1.5 screens.
    for (const s of sections) {
        const r = s.getBoundingClientRect();
        if (r.top < vh * 6 && r.bottom > -vh * 4) primePosters(s);
        if (root.clientWidth < MOBILE_W) {
            // Phones: posters load far ahead; live videos only just ahead of the screen
            // (the poster covers a clip until its video has a frame).
            if (r.top < vh * 1.5 && r.bottom > -vh * 0.5) primeVideo(s);
            else if (r.top > vh * 2.5 || r.bottom < -vh * 1.5) releaseVideo(s);
        } else if (r.top < vh * 2 && r.bottom > -vh) primeVideo(s);
    }
    // The section under the middle of the screen owns the footer.
    const mid = sections.find((s) => {
        const r = s.getBoundingClientRect();
        return r.top <= vh / 2 && r.bottom > vh / 2;
    });
    if (!mid) return;
    const project = mid.dataset.project;
    const tops = snapTops();
    const index = nearest(tops);
    count.textContent = `${index + 1}/${tops.length}`; // position across the whole portfolio
    const pageId = liveSnaps()[index]?.closest("section")?.id;
    pageLinks.forEach((a) => a.toggleAttribute("aria-current", a.dataset.page === pageId));
    railItems.forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
    hoverRail(railHover);
    nameWhere(liveSnaps()[index]?.closest("section"));
    toTop.setAttribute("aria-hidden", String(index === 0));
    toTop.tabIndex = index === 0 ? -1 : 0;
    if (project !== current) {
        current = project;
        links.forEach((a) => a.toggleAttribute("aria-current", a.dataset.project === project));
        dockLinks.forEach((a) => a.toggleAttribute("aria-current", a.dataset.project === project));
    }
}

const nearest = (tops) => tops.reduce((best, t, i) => (Math.abs(t - scrollY) < Math.abs(tops[best] - scrollY) ? i : best), 0);

let frame = 0;
const schedule = () => frame || (frame = requestAnimationFrame(() => ((frame = 0), update())));
addEventListener("scroll", schedule, { passive: true });

// Keep the address bar on the project in view.
let settle = 0;
addEventListener("scroll", () => {
    clearTimeout(settle);
    settle = setTimeout(() => current && location.hash.slice(1) !== current && history.replaceState(null, "", "#" + current), 200);
}, { passive: true });

// ---------- keys ----------

// Key steps run on a spring the page owns. Each press moves one page from the
// current target (not from wherever the scroll happens to be), and a press
// mid-flight retargets from the current position and velocity.
const spring = { target: null, index: 0, pos: 0, velocity: 0, frame: 0, last: 0, k: 340 };
const KEY_STIFFNESS = 340; // higher is faster
// Swipes use sip-web's focus-view spring (use-focus-snap.ts): softer start, gentler landing.
const SWIPE_STIFFNESS = 300;

function animate(now) {
    const dt = Math.min(0.032, (now - spring.last) / 1000 || 0.016);
    spring.last = now;
    // Track position here: the browser rounds scrollY, which would stall the last pixels.
    const x = spring.pos;
    // Critically damped: no overshoot.
    const force = spring.k * (spring.target - x) - 2 * Math.sqrt(spring.k) * spring.velocity;
    spring.velocity += force * dt;
    let next = x + spring.velocity * dt;
    if (Math.abs(spring.target - next) < 0.5 && Math.abs(spring.velocity) < 20) {
        next = spring.target;
        spring.velocity = 0;
    }
    spring.pos = next;
    scrollTo(0, next);
    if (next === spring.target) {
        spring.frame = 0;
        spring.target = null;
        root.style.scrollSnapType = "";
        update(); // the page has landed
        return;
    }
    spring.frame = requestAnimationFrame(animate);
}

function step(dir, stiffness = KEY_STIFFNESS) {
    const tops = snapTops();
    if (spring.target === null) spring.index = nearest(tops);
    const next = Math.max(0, Math.min(tops.length - 1, spring.index + dir));
    if (next === spring.index && spring.target !== null) return false;
    spring.index = next;
    spring.k = stiffness;
    spring.target = tops[spring.index];
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        spring.target = null;
        return scrollTo(0, tops[spring.index]);
    }
    root.style.scrollSnapType = "none"; // snapping would fight the spring
    if (!spring.frame) {
        spring.pos = scrollY;
        spring.last = performance.now();
        spring.frame = requestAnimationFrame(animate);
    }
    return true;
}

// ---------- wheel and trackpad ----------
// Ported from sip-web (surfaces/common/clip-gallery/snap-wheel-gesture.ts): one page
// per swipe, momentum tails ignored, extra swipes queued until the move lands.
/** Falls in a row that read as momentum rather than a wobbling finger. */
const MOMENTUM_FALLS = 4;
/** A fling's speed, in pixels a packet; a slow push wobbling never reaches it. */
const MOMENTUM_PEAK = 50;


/**
 * One step per push, with renewed intent interrupting a decaying momentum tail.
 * `strict` never reads Chrome's coalesced momentum (a late, larger packet after
 * a long frame) or a momentum plateau as a new push: a finger landing on a
 * live stream is read as a collapse and regrowth instead.
 */
function createSnapWheelGesture({ pixelTicks = false, strict = false } = {}) {
  let direction = 0;
  let distance = 0;
  let lastAbs = 0;
  let lastTime = 0;
  let falls = 0;
  let rises = 0;
  let reverseDistance = 0;
  let peak = 0;
  let trough = -1;
  // Consecutive falls: momentum after the finger lifts decays smoothly,
  // while a finger still pushing wobbles and never falls for long.
  let declining = 0;
  return (delta, event) => {
    const abs = Math.abs(delta);
    if (!abs) return 0;
    const sign = delta > 0 ? 1 : -1;
    const gap = event.timeStamp - lastTime;
    // Recognize repeated coarse notch packets alongside a trackpad's ramp
    // and decay. Line/page wheels identify their own ticks. Strictly, equal
    // packets after any decay are a momentum plateau, not notches.
    const tick = event.deltaMode !== 0 ||
      (pixelTicks && abs >= 40 && abs === lastAbs &&
        (strict ? gap >= 24 && falls === 0 : gap >= 8 && gap <= 180));
    if (direction !== 0 && sign !== direction) reverseDistance += delta;
    else reverseDistance = 0;
    const reversed = Math.abs(reverseDistance) >= 18;
    // Small opposite tail packets are trackpad bounce, not a new swipe.
    if (!tick && direction !== 0 && sign !== direction && !reversed && gap <= 180) return 0;
    if (abs < lastAbs) { falls++; rises = 0; declining++; }
    else if (abs > lastAbs) declining = 0;
    else if (abs >= lastAbs * 1.2 && abs - lastAbs >= 2) rises++;
    else rises = 0;
    // A finger landing on a moving trackpad stream shows as a collapse to a
    // fraction of the gesture's peak, then regrowth; a decaying tail never
    // regrows, and a stalled frame's coalesced packet is a rise, not a dip.
    if (direction !== 0) {
      if (abs > peak) peak = abs;
      // Strictly, a finger lands on a stream only after a fling that has
      // decayed without a rise for four packets; a slow push's wobble does
      // neither. Once a dip counts, a lower one updates it.
      if (peak >= (strict ? MOMENTUM_PEAK : 30) && abs <= Math.max(8, peak * 0.5) &&
        (trough >= 0 ? abs < trough : !strict || declining >= MOMENTUM_FALLS)) trough = abs;
    }
    // Regrowth is read at the trackpad's own cadence: after a longer gap a
    // large packet is the stall's coalesced tail, judged by the gap rule.
    const regrown = direction !== 0 && trough >= 0 && gap <= 24 && abs >= 12 && abs >= trough * 2.5;
    // Strict: a gesture ends only after a long silence, a pause followed by
    // a packet no coalesced tail could be (a stalled frame sums the momentum
    // packets it missed into one far larger than the last, while a finger
    // cutting the tail restarts from a small ramp), or a collapse and
    // regrowth inside the stream.
    const fresh = tick || reversed || (strict
      ? gap > 600 || (gap > 180 && abs <= Math.max(16, lastAbs * 2)) || regrown
      : gap > 180 || (direction !== 0 && falls >= 2 && ((rises >= 2 && abs >= 9) || (abs >= 24 && abs >= lastAbs * 2))));
    lastTime = event.timeStamp;
    lastAbs = abs;
    if (fresh) { direction = 0; distance = 0; falls = 0; rises = 0; reverseDistance = 0; peak = 0; trough = -1; declining = 0; }
    if (direction !== 0) return 0;
    distance += delta;
    if (!tick && !reversed && Math.abs(distance) < 18) return 0;
    direction = sign;
    distance = 0;
    falls = 0; rises = 0;
    peak = abs; trough = -1; declining = 0;
    return sign;
  };
}

/** How near its destination a move is, in stops, before a held swipe follows it. */
const SNAP_LANDED_STOPS = 0.02;
/** No one swipes faster than this; quicker same-direction fires (a notch spin) are one. */
const SWIPE_SPACING_MS = 80;

/**
 * Wheel and trackpad input for every snap UI: one stop per swipe, read with
 * the strict detector. A reversal retargets at once and drops anything held.
 * Further swipes in the same direction while a move is in flight are counted
 * and applied one at a time, each as the move before comes within
 * `SNAP_LANDED_STOPS` of its stop: rapid swiping never swallows one, and a
 * long swipe never skips one. Fires closer than `SWIPE_SPACING_MS` (a fast
 * notch spin) count once.
 */
function createSnapWheelStepper({ step, landed }) {
  const gesture = createSnapWheelGesture({ pixelTicks: true, strict: true });
  let last = { direction: 0, time: -Infinity };
  let pending = 0;
  let held = 0;
  let lastFire = -Infinity;
  let timer = 0;
  const travelling = (now) => !landed() || now - last.time < 250;
  const clear = () => {
    pending = 0;
    held = 0;
    window.clearTimeout(timer);
    timer = 0;
  };
  const flush = () => {
    timer = 0;
    if (!pending) return;
    if (travelling(performance.now())) { timer = window.setTimeout(flush, 40); return; }
    const direction = pending;
    if (--held <= 0) { pending = 0; held = 0; }
    if (step(direction)) last = { direction, time: performance.now() };
    else { pending = 0; held = 0; }
    if (pending) timer = window.setTimeout(flush, 40);
  };
  /** Reads one packet; returns the direction it stepped or held, or 0. */
  const wheel = (delta, event) => {
    const direction = gesture(delta, event);
    if (!direction) return 0;
    if (direction === last.direction && travelling(event.timeStamp)) {
      pending = direction;
      if (event.timeStamp - lastFire >= SWIPE_SPACING_MS) held++;
      held = Math.max(held, 1);
      lastFire = event.timeStamp;
      if (!timer) timer = window.setTimeout(flush, 40);
      return direction;
    }
    clear();
    lastFire = event.timeStamp;
    if (step(direction)) last = { direction, time: event.timeStamp };
    return direction;
  };
  return { wheel, clear };
}

const stepper = createSnapWheelStepper({
    step: (dir) => step(dir, SWIPE_STIFFNESS),
    landed: () => spring.target === null || Math.abs(spring.pos - spring.target) <= SNAP_LANDED_STOPS * innerHeight,
});
addEventListener(
    "wheel",
    (e) => {
        if (e.ctrlKey || e.target.closest?.("#sections, .editor")) return;
        e.preventDefault();
        stepper.wheel(Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY, e);
    },
    { passive: false },
);

// A touch takes over from a key or swipe animation.
const cancelSpring = () => {
    if (!spring.frame) return;
    cancelAnimationFrame(spring.frame);
    Object.assign(spring, { frame: 0, target: null, velocity: 0 });
    root.style.scrollSnapType = "";
};
addEventListener("touchstart", () => (stepper.clear(), cancelSpring(), restoreMain()), { passive: true });

addEventListener("keydown", (e) => {
    if (e.target.isContentEditable) return; // typing in a caption
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const dir = { ArrowDown: 1, ArrowRight: 1, PageDown: 1, ArrowUp: -1, ArrowLeft: -1, PageUp: -1 }[e.key];
    // Space, like i (and clicking a clip), shows and hides the details.
    if (!dir && e.key !== "i" && e.key !== "I" && e.key !== " ") return;
    e.preventDefault();
    if (e.repeat) return; // one page per press; holding a key does nothing more
    if (dir) step(dir);
    else toggleInfo();
});

// ---------- page rail ----------
// Desktop: a tick per page down the left edge, after SIP's home screen history
// scrubber, shown while the pointer is in the left fifth of the window. Ticks near the
// pointer grow (21, 14.25, 9.4, then 6.4px) and the hovered one names its page with its
// project's icon; the current page's tick is in ink. Clicking glides there.

const RAIL_WIDTHS = [21, 14.25, 9.4]; // 30% shorter at the pointer, easing to 20% at rest
const pageName = (section) => {
    if (section.id === "cover") return "Cover";
    if (section.id === "end") return "End";
    if (section.classList.contains("page--title")) return section.querySelector("h2")?.textContent.trim() ?? "";
    const label = document.querySelector(`#sections .subs a[data-page="${section.id}"]`);
    if (label) return [...label.childNodes].filter((n) => !n.classList?.contains("num")).map((n) => n.textContent).join("").trim();
    return section.getAttribute("aria-label") ?? "";
};
// The rail's labels are short: the project's name on its title page, then About, Icon,
// Alt icons, and each clip's number (01-NN) within its project.
const railName = (section) => {
    if (section.classList.contains("page--title")) return document.querySelector(`#cover li a[href="#${section.id}"]`)?.textContent.trim() || pageName(section);
    if (section.classList.contains("page--intro")) return "About";
    if (section.id.endsWith("-alts")) return "Alt icons";
    if (section.classList.contains("page--icons")) return "Icon";
    const clip = document.querySelector(`#sections .subs a[data-page="${section.id}"]`)?.dataset.clip;
    return clip ?? pageName(section);
};
const rail = Object.assign(document.createElement("nav"), { className: "rail" });
rail.setAttribute("aria-label", "Pages");
document.body.append(rail);
let railItems = [];
function buildRail() {
    const snaps = root.clientWidth < MOBILE_W ? [] : liveSnaps();
    if (railItems.length === snaps.length) return;
    rail.replaceChildren();
    railItems = snaps.map((snap, i) => {
        const b = Object.assign(document.createElement("button"), { type: "button", className: "rail-item" });
        const name = pageName(snap.closest("section"));
        b.setAttribute("aria-label", name);
        b.innerHTML = '<span class="rail-tick" aria-hidden="true"></span><span class="rail-label" aria-hidden="true"></span>';
        // Each name leads with its project's icon.
        const icon = document.querySelector(`#${snap.closest("section").dataset.project}-icon img`);
        const src = icon?.dataset.src ?? icon?.getAttribute("src");
        if (src) b.lastChild.append(Object.assign(document.createElement("img"), { src, alt: "", loading: "lazy", decoding: "async" }));
        b.lastChild.append(railName(snap.closest("section")));
        b.addEventListener("click", () => {
            const tops = snapTops();
            step(i - (spring.target === null ? nearest(tops) : spring.index));
        });
        // Keyboard focus only: a click also focuses, and the window refocusing that
        // button later must not bring its hover back.
        b.addEventListener("focus", () => b.matches(":focus-visible") && hoverRail(i));
        return b;
    });
    rail.append(...railItems);
    rail.style.setProperty("--rail-count", railItems.length);
    sizeRail();
}
// The hit area reaches 20px past the longest label, remeasured once the fonts load.
function sizeRail() {
    const right = Math.max(0, ...railItems.map(({ lastChild: l }) => l.offsetLeft + l.offsetWidth));
    if (right) rail.style.setProperty("--rail-w", `${Math.ceil(right + 20)}px`);
}
document.fonts.ready.then(sizeRail);
// Ticks darken toward a focus: the hovered tick while hovering, else the current page.
// Five ticks either side ease from the 18% rest gray up to black at the focus.
const RAIL_INKS = Array.from({ length: 6 }, (_, d) => 0.18 + 0.82 * (1 - d / 6));
let railHover = null;
function hoverRail(at) {
    railHover = at;
    const current = railItems.findIndex((b) => b.getAttribute("aria-pressed") === "true");
    const focus = at ?? current;
    railItems.forEach((b, i) => {
        const d = at === null ? Infinity : Math.abs(i - at);
        b.style.setProperty("--tick-w", `${RAIL_WIDTHS[d] ?? 6.4}px`);
        b.style.setProperty("--tick-a", RAIL_INKS[Math.abs(i - focus)] ?? 0.18);
        b.classList.toggle("is-hovered", d === 0);
    });
}
// One source of truth: every mouse move decides from the pointer's position whether the
// rail shows (left fifth of the window or its hit area, whichever reaches further) and
// which tick it's over, so no missed enter/leave event can leave a tick stuck.
const showRail = (on) => {
    rail.classList.toggle("rail--shown", on);
    if (!on) hoverRail(null);
};
function trackRail(x, y) {
    const on = x >= 0 && x < Math.max(innerWidth / 5, rail.offsetWidth);
    showRail(on);
    if (!on) return;
    const r = rail.getBoundingClientRect();
    const inside = x < r.right && y >= r.top && y < r.bottom && railItems.length;
    hoverRail(inside ? Math.min(railItems.length - 1, Math.floor(((y - r.top) / r.height) * railItems.length)) : null);
}
addEventListener("pointermove", (e) => e.pointerType === "mouse" && trackRail(e.clientX, e.clientY));
// Leaving the window (even off its left edge, where the rail starts) hides it.
document.addEventListener("mouseout", (e) => e.relatedTarget || showRail(false));
addEventListener("blur", () => showRail(false));
rail.addEventListener("focusout", (e) => rail.contains(e.relatedTarget) || hoverRail(null));

// ---------- scrubber ----------
// Info mode puts a thin scrubber between each shrunk clip and its caption. Clips
// never pause: pressing the scrubber holds the clip on the frame under the pointer,
// and letting go plays on from there.

for (const slot of document.querySelectorAll(".detail .slot")) {
    const video = slot.querySelector("video");
    if (!video) continue;
    const scrub = Object.assign(document.createElement("div"), { className: "scrub" });
    scrub.innerHTML = '<div class="scrub-track"><div class="scrub-fill"></div></div>';
    slot.querySelector(".clip").after(scrub);
    const fill = scrub.querySelector(".scrub-fill");
    // One seek in flight at a time; the latest pointer position waits for it. Queuing a
    // seek per pointer move backs the decoder up and the frame lags far behind.
    let wanted = null;
    const flush = () => {
        if (wanted === null || video.seeking || !video.duration) return;
        const t = wanted;
        wanted = null;
        if (video.fastSeek && !scrub.classList.contains("is-scrubbing")) video.fastSeek(t * video.duration);
        else video.currentTime = t * video.duration;
    };
    video.addEventListener("seeked", flush);
    const seek = (e) => {
        const r = scrub.getBoundingClientRect();
        const t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        fill.style.scale = `${t} 1`;
        wanted = t;
        flush();
    };
    scrub.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || !video.src) return;
        e.preventDefault();
        scrub.setPointerCapture(e.pointerId);
        scrub.classList.add("is-scrubbing");
        video.pause();
        seek(e);
    });
    scrub.addEventListener("pointermove", (e) => scrub.classList.contains("is-scrubbing") && seek(e));
    const release = () => {
        if (!scrub.classList.contains("is-scrubbing")) return;
        scrub.classList.remove("is-scrubbing");
        video.play().catch(() => {});
    };
    scrub.addEventListener("pointerup", release);
    scrub.addEventListener("pointercancel", release);
    // Progress follows the clip while it plays.
    const tick = () => {
        if (!scrub.classList.contains("is-scrubbing") && video.duration) fill.style.scale = `${video.currentTime / video.duration} 1`;
        if (!video.paused) requestAnimationFrame(tick);
    };
    video.addEventListener("play", () => requestAnimationFrame(tick));
    video.addEventListener("seeked", tick);
}

// Clicking the page's background (not a clip, its scrubber or caption, or a control)
// closes the detail view, back to the full clips.
addEventListener("click", (e) => {
    if (root.clientWidth < MOBILE_W || !document.body.classList.contains("info") || document.body.classList.contains("editing")) return;
    if (e.target.closest(".clip, .icon, .scrub, .caption, .words, a, button, header, footer, .arrows, .sections, .editor, .rail")) return;
    toggleInfo();
});

// Clicking a clip or an app icon opens the detail view (info mode), which names it;
// clicking again closes it.
for (const clip of document.querySelectorAll(".detail .clip, .page--icons .icon")) clip.addEventListener("click", () => {
    if (root.clientWidth >= MOBILE_W) toggleInfo();
});

// ---------- info and sections ----------

function toggleInfo() {
    if (document.body.classList.contains("editing")) return; // edit mode keeps the captions up
    const on = document.body.classList.toggle("info");
    infoToggle.setAttribute("aria-label", on ? "Hide info" : "Show info");
    infoToggle.setAttribute("aria-pressed", String(on));
}
infoToggle.addEventListener("click", toggleInfo);

document.querySelectorAll(".arrow").forEach((b) => b.addEventListener("click", () => step(Number(b.dataset.step))));

// Mobile has no pages: glide the spring to any scroll position.
// Long glides would race past whole projects at hundreds of px a frame, which reads
// as strobing. Past LONG_GLIDE screens, the page fades out, jumps to LANDING_RUN of a
// screen short of the target, and glides that last stretch as it fades back in.
const LONG_GLIDE = 1.5;
const LANDING_RUN = 0.6;
const FADE_OUT = 120, FADE_IN = 260; // ms
const main = document.querySelector("main");
let fadeToken = 0;
function fadeMain(opacity, ms) {
    main.style.transition = `opacity ${ms}ms cubic-bezier(0.32, 0.72, 0, 1)`;
    main.style.opacity = opacity;
}
const restoreMain = () => (fadeToken++, fadeMain("", FADE_IN));

function startSpring() {
    if (spring.frame) return;
    spring.pos = scrollY;
    spring.velocity = 0;
    spring.last = performance.now();
    spring.frame = requestAnimationFrame(animate);
}

function glide(y) {
    dockGesture = false; // the scroll that follows is ours, not the reader's
    const max = root.scrollHeight - innerHeight;
    const target = Math.max(0, Math.min(max, Math.round(y)));
    spring.target = target;
    spring.k = KEY_STIFFNESS;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        scrollTo(0, target);
        spring.target = null;
        return;
    }
    const dist = target - scrollY;
    if (Math.abs(dist) <= innerHeight * LONG_GLIDE) return startSpring();
    // Long: stop where we are, fade, jump close, then glide in.
    cancelAnimationFrame(spring.frame);
    spring.frame = 0;
    const token = ++fadeToken;
    fadeMain(0, FADE_OUT);
    setTimeout(() => {
        if (token !== fadeToken) return; // the reader took over
        scrollTo(0, target - Math.sign(dist) * innerHeight * LANDING_RUN);
        dockGesture = false;
        spring.target = target;
        startSpring();
        fadeMain("", FADE_IN);
    }, FADE_OUT);
}

// On phones a project's title lands a little above a quarter of the way down the screen.
const MOBILE_TITLE_AT = 0.25;
const MOBILE_TITLE_NUDGE = 92; // px back up from that quarter mark
// Never lower than the title gap, so the previous project's last caption sits
// just above the top edge instead of peeking in.
const mobileTitleTop = () => {
    const gap = parseFloat(getComputedStyle(root).getPropertyValue("--gap-title")) || Infinity;
    return Math.min(viewHeight() * MOBILE_TITLE_AT - MOBILE_TITLE_NUDGE, gap - 1);
};
function glideToProject(section) {
    const title = section?.querySelector("h2");
    if (!title) return false;
    glide(scrollY + title.getBoundingClientRect().top - mobileTitleTop());
    return true;
}
// Any section lands its first content (a title, else its clip) at the same spot.
function glideToSection(section) {
    const lead = section?.querySelector("h2, .clip, .icons, .words");
    if (!lead) return false;
    glide(scrollY + lead.getBoundingClientRect().top - mobileTitleTop());
    return true;
}
const isMobile = () => root.clientWidth < MOBILE_W;

// The dock: one tap glides to a project; the project in view is marked.
// A tap brings the dock back to full size.
const dock = document.querySelector(".dock");
for (const a of dockLinks) a.addEventListener("click", (e) => {
    dock.classList.remove("dock--compact");
    if (glideToProject(document.querySelector(a.hash))) e.preventDefault();
});
// The dock tucks to 85% while the reader scrolls down and returns on the way up.
// Only a finger or wheel counts: our own glides (dock, cover links, Back to top)
// and hash anchoring leave it alone, as do small jitters and the top of the page.
const DOCK_SCROLL_SLOP = 6; // px of travel before a direction counts
let dockY = scrollY;
let dockGesture = false;
for (const type of ["touchstart", "wheel"]) addEventListener(type, () => (dockGesture = true), { passive: true });
addEventListener("scroll", () => {
    if (!dock || !isMobile()) return;
    if (scrollY <= 0) dock.classList.remove("dock--compact");
    if (spring.frame || !dockGesture) return void (dockY = scrollY);
    const dy = scrollY - dockY;
    if (Math.abs(dy) < DOCK_SCROLL_SLOP) return;
    dock.classList.toggle("dock--compact", dy > 0 && scrollY > 0);
    dockY = scrollY;
}, { passive: true });

// The cover's project names land the same way on phones.
for (const a of document.querySelectorAll(".page--cover:not(.page--end) li a")) a.addEventListener("click", (e) => {
    if (isMobile() && glideToProject(document.querySelector(a.hash))) e.preventDefault();
});

// Start and Back to top slide on the key spring instead of jumping.
for (const link of document.querySelectorAll(".cover .start, .to-top")) link.addEventListener("click", (e) => {
    if (isMobile()) {
        const section = document.querySelector(e.currentTarget.hash);
        if (section?.classList.contains("page--title") ? glideToProject(section) : (glide(0), true)) e.preventDefault();
        return;
    }
    const snaps = liveSnaps();
    const target = snaps.indexOf(document.querySelector(e.currentTarget.hash)?.querySelector(".snap"));
    if (target < 0) return;
    e.preventDefault();
    const tops = snapTops();
    step(target - (spring.target === null ? nearest(tops) : spring.index));
});

// On phones every dropdown link glides: pages land their title or clip at the shared
// section start, Cover returns to the top.
for (const a of popover.querySelectorAll('a[href="#cover"], .subs a')) a.addEventListener("click", (e) => {
    if (!isMobile()) return;
    const section = document.querySelector(a.hash);
    if (section?.id === "cover" ? (glide(0), true) : glideToSection(section)) e.preventDefault();
});

// On phones, picking a page closes the list (it covers the page it just went to).
// Expanding a project keeps it open; desktop keeps it open while you jump around.
for (const a of popover.querySelectorAll("a")) a.addEventListener("click", () => {
    if (isMobile()) popover.hidePopover();
});

// Align the dropdown's right edge with the counter (5px past it, as before).
// Closing the list folds every group back up.
popover.addEventListener("toggle", (e) => {
    if (e.newState !== "closed") return;
    for (const group of popover.querySelectorAll(".group.is-open")) setGroup(group, false);
});

popover.addEventListener("beforetoggle", (e) => {
    if (e.newState !== "open") return;
    const right = root.clientWidth - count.getBoundingClientRect().right - 5;
    popover.style.setProperty("--popover-right", `${right}px`);
});

// The list stays open while you jump around; click outside or press Esc to close it.
const projectGroups = [...popover.querySelectorAll(".group:not(.group--empty)")];
const toggleAll = popover.querySelector(".toggle-all");
function setGroup(group, open) {
    group.classList.toggle("is-open", open);
    group.querySelector(".chevron").setAttribute("aria-expanded", String(open));
    group.querySelectorAll(".subs a").forEach((a) => (a.tabIndex = open ? 0 : -1));
    // Collapse all once any group is open; Expand all only when every group is shut.
    const all = projectGroups.some((g) => g.classList.contains("is-open"));
    toggleAll.classList.toggle("is-all-open", all);
    toggleAll.setAttribute("aria-label", all ? "Collapse all" : "Expand all");
}
for (const group of projectGroups) {
    // The whole row toggles; each group's Index link goes to the project's title page.
    group.querySelector(".group-row").addEventListener("click", () => setGroup(group, !group.classList.contains("is-open")));
}
toggleAll.addEventListener("click", () => {
    const open = !toggleAll.classList.contains("is-all-open");
    for (const group of projectGroups) setGroup(group, open);
});

// ---------- edit mode (localhost only) ----------
// E (or the pencil key) keeps the captions up and makes them editable as the notes'
// markdown. Drafts live in sessionStorage so a live-server reload never loses them;
// Save (Cmd+S or Cmd+Return) posts them to build.mjs --watch, which writes the project notes.

const EDIT_URL = "http://127.0.0.1:5052/captions";
const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const captions = [...document.querySelectorAll(".words[data-key]")]; // clip captions and project intros
const store = {
    get: (k, d) => JSON.parse(sessionStorage.getItem(`portfolio-${k}`) ?? "null") ?? d,
    set: (k, v) => sessionStorage.setItem(`portfolio-${k}`, JSON.stringify(v)),
};
const idOf = (c) => `${c.dataset.notes}/${c.dataset.key}`;
let drafts = store.get("drafts", {});
let editToggle, saveButton;

function setEditing(on) {
    document.body.classList.toggle("editing", on);
    if (on && !document.body.classList.contains("info")) {
        document.body.classList.add("info");
        infoToggle.setAttribute("aria-pressed", "true");
    }
    infoToggle.disabled = on;
    editToggle.setAttribute("aria-pressed", String(on));
    for (const c of captions) {
        if (on) {
            c.textContent = drafts[idOf(c)] ?? c.dataset.md;
            c.contentEditable = "plaintext-only";
            c.spellcheck = true;
        } else {
            c.removeAttribute("contenteditable");
            if (!(idOf(c) in drafts)) c.innerHTML = c.dataset.rendered;
        }
    }
    store.set("editing", on);
    layoutDetails();
    refreshSave();
}

function refreshSave() {
    const n = Object.keys(drafts).length;
    saveButton.hidden = !document.body.classList.contains("editing");
    saveButton.disabled = n === 0;
    saveButton.textContent = n ? `Save ${n}` : "Saved";
}

async function save() {
    const edits = Object.entries(drafts).map(([id, text]) => {
        const [notes, key] = id.split("/");
        return { notes, key, text };
    });
    if (!edits.length) return;
    saveButton.disabled = true;
    saveButton.textContent = "Saving…";
    try {
        const res = await fetch(EDIT_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(edits) });
        if (!res.ok) throw new Error(await res.text());
        drafts = {};
        store.set("drafts", drafts);
        // The rebuild makes live-server reload; this catches the case where it doesn't.
        store.set("page", liveSnaps()[nearest(snapTops())]?.closest("section")?.id);
        saveButton.textContent = "Saved";
        setTimeout(() => location.reload(), 4000);
    } catch (error) {
        saveButton.disabled = false;
        saveButton.textContent = "Retry save";
        console.error("[portfolio] save failed (is build.mjs --watch running?)", error);
    }
}

if (local && captions.length) {
    for (const c of captions) c.dataset.rendered = c.innerHTML;
    const footerLeft = document.createElement("div");
    footerLeft.className = "footer-keys";
    infoToggle.replaceWith(footerLeft);
    editToggle = Object.assign(document.createElement("button"), { type: "button", className: "info-toggle edit-toggle" });
    editToggle.setAttribute("aria-label", "Edit captions");
    editToggle.setAttribute("aria-keyshortcuts", "e");
    editToggle.innerHTML = "<kbd>e</kbd>";
    saveButton = Object.assign(document.createElement("button"), { type: "button", className: "save-button", hidden: true });
    // L opens the copy editor (editor.js): every caption and intro in one list.
    const editorToggle = Object.assign(document.createElement("button"), { type: "button", className: "info-toggle edit-toggle" });
    editorToggle.setAttribute("aria-label", "Open copy editor");
    editorToggle.setAttribute("aria-keyshortcuts", "l");
    editorToggle.innerHTML = "<kbd>l</kbd>";
    import("/portfolio/editor.js").then((editor) => editorToggle.addEventListener("click", () => editor.toggle()));
    // The localhost keys line up left of raffi.zip in the bottom right.
    footerLeft.append(saveButton, editorToggle, editToggle, infoToggle);
    editToggle.addEventListener("click", () => setEditing(!document.body.classList.contains("editing")));
    saveButton.addEventListener("click", save);

    for (const c of captions) {
        c.addEventListener("input", () => {
            const text = c.innerText.replace(/\n{3,}/g, "\n\n").trim();
            if (text === c.dataset.md.trim()) delete drafts[idOf(c)];
            else drafts[idOf(c)] = text;
            store.set("drafts", drafts);
            refreshSave();
            layoutDetails();
        });
        c.addEventListener("keydown", (e) => {
            if (e.key === "Escape") c.blur();
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.preventDefault(); // saves instead of a line break
        });
    }
    addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && (e.key === "s" || e.key === "Enter") && document.body.classList.contains("editing")) {
            e.preventDefault();
            save();
        } else if ((e.key === "e" || e.key === "E") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.isContentEditable) {
            setEditing(!document.body.classList.contains("editing"));
        }
    });
    addEventListener("beforeunload", () => store.set("page", liveSnaps()[nearest(snapTops())]?.closest("section")?.id));
}

// ---------- start ----------

function layout() {
    buildRail();
    layoutIcons();
    layoutDetails();
    update();
}
addEventListener("resize", layout);
document.fonts.ready.then(layout);
layout();
if (local && store.get("editing", false) && editToggle) {
    setEditing(true);
    const page = document.getElementById(store.get("page", ""));
    if (page) scrollTo(0, page.offsetTop);
} else if (location.hash) {
    // Re-anchor as fonts and media settle the layout above, until the reader takes over.
    const target = document.getElementById(location.hash.slice(1));
    let pinned = true;
    const anchor = () => {
        if (!pinned || !target) return;
        const title = isMobile() && target.querySelector("h2");
        if (title) scrollTo(0, scrollY + title.getBoundingClientRect().top - mobileTitleTop());
        else target.scrollIntoView();
    };
    for (const type of ["touchstart", "wheel", "keydown", "pointerdown"]) addEventListener(type, () => (pinned = false), { once: true, passive: true });
    anchor();
    document.fonts.ready.then(() => requestAnimationFrame(anchor));
    addEventListener("load", () => requestAnimationFrame(anchor));
    setTimeout(() => (pinned = false), 4000);
}
