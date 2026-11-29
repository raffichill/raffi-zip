#!/usr/bin/env python3
"""Render a phone clip inside the SIP Frame glass bezel that Connection uses.

    python3 portfolio/frame.py <source.mp4> <output.mp4> [size]

Landscape (web) clips get the same glass bezel, much thinner, around a
rounded-rectangle "display" with the macOS 27 window corner.

Uses SIP Frame's active style revision (the one Connection bundles) and its
video-sampled glass renderer, sized so the phone nearly fills a square of
`size` px. The output is that square on white; build.mjs crops it to the phone.
Prints the phone's width and height inside the square as JSON.
"""
import json, math, subprocess, sys, tempfile
from pathlib import Path

SIP_FRAME = Path.home() / 'Developer/spottedinprod/sip-frame'
sys.path.insert(0, str(SIP_FRAME / 'scripts'))
from run import probe  # noqa: E402
from styles import revision  # noqa: E402
from device_profiles import select_profile  # noqa: E402

WEB_BEZEL = 0.0052           # bezel as a share of window width (phones use ~0.03)
WINDOW_RADIUS = 20 / 1512    # macOS 27 window corner on a 1512pt-wide recording


def window_profile(aspect, steps=128):
    """A display profile for a continuous-corner rectangle, in SIP Frame's format:
    the top-right quarter, x in [0, 0.5], y in [0, h/2], from (0.5, 0) to (0, h/2)."""
    import math
    half_h, r = 0.5 / aspect, WINDOW_RADIUS * 1.25  # superellipse needs a larger box to match a circular radius visually
    n = 5  # superellipse exponent, close to Apple's continuous corner
    pts = [[0.5, y * (half_h - r) / 8] for y in range(9)]
    cx, cy = 0.5 - r, half_h - r
    for i in range(1, steps):
        t = (math.pi / 2) * i / steps
        x = math.copysign(abs(math.cos(t)) ** (2 / n), 1) * r
        y = math.copysign(abs(math.sin(t)) ** (2 / n), 1) * r
        pts.append([cx + x, cy + y])
    pts += [[(0.5 - r) * (8 - i) / 8, half_h] for i in range(9)]
    return {'id': 'macos-window', 'name': 'macOS window', 'year': 2026, 'screen_aspect': aspect,
            'quarter_outline': pts, 'source_url': 'portfolio/frame.py'}


source, output = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
size = int(sys.argv[3]) if len(sys.argv) > 3 else 1600

config = json.loads((SIP_FRAME / 'config.json').read_text())
config.update(revision()['settings'])
config.update(size=size, export_scale=1, device_height_fraction=0.98, export_crf=14, shadow_opacity=0, export_crop=False)

data = probe(config, source)
video = next(s for s in data['streams'] if s['codec_type'] == 'video')
landscape = video['width'] > video['height']
if landscape:
    profile = window_profile(video['width'] / video['height'])
    config['bezel_width'] = WEB_BEZEL
    config['glass_crown'] = 0
    # Size the window so its full width nearly fills the square.
    b = WEB_BEZEL * (1 - (config.get('glass_overlap') or 0))
    config['device_height_fraction'] = 0.98 * (1 / profile['screen_aspect'] + 2 * b) / (1 + 2 * b)
else:
    profile, _ = select_profile(video)
config['display_profile'] = profile['id']
fps = config['fps']
duration = float(video.get('duration') or data['format']['duration'])
frames = math.ceil(duration * fps - 1e-8)

with tempfile.TemporaryDirectory(prefix='portfolio-frame-') as scratch:
    job = Path(scratch) / 'glass-job.json'
    job.write_text(json.dumps({'config': config, 'profile': profile, 'source': str(source),
                               'output': str(output), 'frames': frames, 'duration': frames / fps,
                               'audio': False, 'progress': str(Path(scratch) / 'progress.json')}))
    output.unlink(missing_ok=True)
    subprocess.run([config['node'], str(SIP_FRAME / 'scripts/export-glass.mjs'), str(job)],
                   check=True, stdout=subprocess.DEVNULL)

# Same geometry export-glass.mjs uses for the visible body.
aspect, bezel = profile['screen_aspect'], config['bezel_width'] * (1 - (config.get('glass_overlap') or 0))
screen_w = size * config['device_height_fraction'] / (1 / aspect + 2 * bezel)
body_w = screen_w * (1 + 2 * bezel)
body_h = screen_w / aspect + 2 * bezel * screen_w
print(json.dumps({'width': body_w, 'height': body_h, 'size': size}))
