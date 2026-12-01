# /portfolio

raffi.zip/portfolio scrolls vertically and snaps one page at a time: each project has a title page, an icon page, then one page per clip. ↓ → step forward and ↑ ← step back. **Info** in the bottom left (or the I key, Space, or clicking a clip) shrinks every clip up to show its description below. The counter in the bottom right (`3/7`) opens a list of projects.

## Editing

Everything lives in `portfolio/projects/`, one folder per project, ordered by the folder's number:

```
projects/01-sip/
  icons/*.png              app icons; the one named after the folder (or `icon:` in the .md) leads, alts follow
  01-sip-home-feed.mp4     clips, one view each, in file-name order
  02-sip-mobile-search.mp4
  sip.md                   the words
```

`sip.md` starts with `# SIP (Spotted in Prod)`, which is the title page text (the footer drops the part in parentheses). Then comes one `## clip-name` section per clip. Text below a heading sits to the left of that clip. Plain paragraphs, `**bold**`, `*italic*`, `[links](https://...)` and `- lists` work. Text inside `<!-- -->` stays private. When a project has no .md yet, the build creates one with a heading for every clip.

To add a clip, drop the raw recording into the folder with a number prefix, then add a matching `## name` section.

Clips play in the order of their `## name` sections; clips without a section follow in file-name order.

On localhost, **L** (or the `l` key in the footer) opens the copy editor: every clip's name and description in rows on the left with the active clip playing on the right, and an Intros tab with every project paragraph. Drag a row's handle to reorder clips within a project. Save (Cmd+S) writes the notes through `build.mjs --watch`; the editor reopens where you left it after the reload. `editor.js` never ships to the live site.

## Running

```sh
node --watch-path=portfolio/build.mjs portfolio/build.mjs --watch &
npx live-server --port=3000 --no-browser --ignore=portfolio/projects,portfolio/media/manifest.json
```

`npm run dev` does the same on port 5050, with the /cv save helper.

## What the build does

- **Landscape clips** (web recordings) are scaled to 1920 wide at up to 60 fps, H.264 CRF 25. They go through the same SIP Frame glass bezel as portrait clips, made thinner (`WEB_BEZEL` in `frame.py`), around a window with the macOS 27 corner. They're cropped with a few pixels of white margin and aren't clipped in CSS.
- **Portrait clips** go through the SIP Frame glass bezel that the Connection app uses (`frame.py`, which calls `~/Developer/spottedinprod/sip-frame`'s active style revision and glass renderer). They're rendered with the phone 1568px tall, cropped to the phone, and encoded at CRF 23. On the page they're clipped with sip-web's phone radius (14.5% of width, continuous corners).
- Icons are flattened onto white as JPEGs: 768px when a project has three or fewer, 384px for bigger alt sets. On the page they use sip-web's app icon radius (30%, continuous corners). One row of icons fills 1/3 of the viewport height, and two or more rows can fill up to 1/2 (`layoutIcons` in `deck.js` picks the column count).
- Outputs go to `portfolio/media/`, and `media/manifest.json` keeps track of them, so a clip is only re-encoded when its source changes. Bump `ENCODE_VERSION` in `build.mjs` after changing encode settings.

Raw clips and icons stay out of git and off Vercel. `index.html` and `media/` are committed, because Vercel serves the repo as static files. Never hand-edit `index.html`.

## Shipping

Pushing `main` to GitHub (raffichill/raffi-zip) deploys to Vercel. Only push when Raffi says so. Run `node portfolio/build.mjs` before committing.
