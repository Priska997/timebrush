# TimeBrush

**Paint with time.** Turn 10 seconds of video into one impossible photo — an empty street from a video where the street was never empty.

Runs 100% in your browser. No uploads. No generative fill. Every pixel in the output comes verbatim from a real frame of your video, and you can click any pixel to prove it.

![TimeBrush launch demo](demo/launch.gif)

> Full 1080p launch video: [demo/launch.mp4](demo/launch.mp4)

---

## Why this exists

Most "remove people from photos" tools today run a diffusion or inpainting model that hallucinates bricks, signs, and faces behind the crowd. That looks fine from across the room until you zoom into a shop sign and read gibberish.

If you recorded a 10-second clip instead of a single photo, the real street is usually already in your footage — just split across different timestamps. One paving tile was unobstructed at `t = 1.8s`; the crosswalk stripe next to it cleared at `t = 5.3s`. **TimeBrush** aligns those frames, selects a single real source frame for every pixel, and keeps a full receipt (`sourceFrameMap`) so nothing is ever invented.

## What you can do in 3 seconds

Open the app — there is nothing to install and nothing to upload. Two built-in clips load directly in your browser so you can test every feature immediately:

1. **Empty Street from a Crowded Video (`Busy Street`)**
   - Every single frame of the 10-second clip has 9+ pedestrians and cyclists crossing the street. None of the 240 frames are empty.
   - TimeBrush estimates handheld camera drift, aligns the sampled frames, and builds an unobstructed street in under a second.
2. **Click Any Pixel for Its Receipt (`Inspect` · Zero Generative Fill Proof)**
   - Click or hover anywhere on the clean photo — for example, the crosswalk stripe that was hidden under a bicycle wheel in the opening frame.
   - The **Original Source** panel jumps to the exact millisecond (`00:05.250`), boxes the exact 25×25 pixel patch in the raw unaligned frame, shows a 1:1 nearest-neighbor loupe, and displays that exact spot across all 20 sampled moments so you can see the wheel roll past and clear.
3. **Time Brush (`Stride Clone` · Multi-Exposure & Best Expressions)**
   - Scrub the filmstrip to any moment (including arbitrary non-sampled timestamps decoded on demand), toggle the **Ghost** onion-skin overlay, and brush directly onto the photo.
   - Paint the same runner at `1.4s`, `3.0s`, `5.0s`, and `6.6s` into one frame — or brush back a friend's best expression from a single second without touching the rest of the shot.
   - Even soft brush edges never alpha-blend fake colors: feathering uses an 8×8 Bayer ordered dither over frame labels, so every pixel on a feathered edge still traces back to one real frame.
4. **Honest Coverage Warnings (`Coverage` · `Why warnings?`)**
   - If part of the frame stays blocked by moving clutter across the entire clip, TimeBrush does not smear or hallucinate a patch. It flags uncertain regions with an amber hatch overlay and reports the exact `Stable evidence` percentage.
5. **Working & HD PNG Export + Source Time Map**
   - Export the clean composite photo or its false-color **Source Time Map** (showing which timestamp contributed every pixel) at working resolution or full HD (re-decoded from original frames on the fly, never upscaled).

## How it works

Everything runs locally in a dedicated Web Worker using plain TypeScript, TypedArrays, and Canvas 2D — **zero runtime npm dependencies**, **~24 KiB gzipped JS** (+ ~14 KiB Worker), and zero server calls.

```text
Local / Built-in Video (<video> serial seek, safe downsampling budget)
        │  20–24 sRGB RGBA frames (zero-copy ArrayBuffer transfer)
        ▼
┌──────────────────────────────────────────────────────────────────────┐
│ Web Worker                                                           │
│  1. Handheld Alignment (optional, toggleable On/Off)                 │
│     3-level luma gradient pyramid · 8×6 grid 7×7 blocks              │
│     Coarse-to-fine search (±16 px) · L∞ RANSAC consensus             │
│     3×3 trimmed-mean refinement · automatic unreliable-clip fallback │
│                                                                      │
│  2. Pure-Pixel Temporal Consensus (never outputs channel medians)    │
│     2-slot Boyer-Moore candidate nomination (L∞ tolerance τ = 16)    │
│     Support verification -> support mean μ (distance center only)    │
│     Medoid real-frame selection: argmin ||C_i - μ||²                 │
│     8×8 block + 3×3 neighborhood label smoothing (color-guarded)     │
│                                                                      │
│  3. Honest Evidence & Coverage Mask                                  │
│     Confidence from support ratio, temporal quartile spread,         │
│     and mean color residual -> flags persistent moving occlusions    │
└──────────────────────────────────────────────────────────────────────┘
        │  baseSourceFrameMap · effectiveSourceFrameMap · photoRgba
        ▼
Darkroom Workbench (Canvas 2D)
  · Inspect: lookup effectiveSourceFrameMap[p] -> (qx, qy) = p - shift[i]
  · Time Brush: stroke stack + 8×8 Bayer dithered label selection
  · Undo / Redo · Before/After split · Source Time Map · HD PNG export
```

### Measured benchmarks (Apple Silicon macOS · Chromium · 960×540 × 20 frames)

- **Busy Street cold open to painted empty street**: `~830 ms`
- **Worker handheld alignment (20 frames, 20/20 exact 0-px shift recovery)**: `~56 ms`
- **Worker pure-pixel consensus + spatial smoothing**: `~390 ms`
- **Busy Street reconstruction vs. clean background ground truth**:
  - H.264 MP4: `34.55 dB PSNR`, `0.9865 SSIM`, `37.80 dB` in occluded poster regions, `0.055%` crowd leak
  - VP9 WebM: `34.60 dB PSNR`, `0.9868 SSIM`, `37.82 dB` in occluded poster regions, `0.089%` crowd leak
- **Blocked Corner persistent-occlusion detector**: `99.97%` recall inside blocked area, `0.000%` false positives on static background & stationary street sign.

## Honest limitations & prior art

TimeBrush is a computational photography workbench, not magic. Know where it breaks:

- **Stationary obstructions cannot be distinguished from background.** If someone stands in the exact same spot for all 10 seconds, every frame agrees on their jacket — there is no pixel evidence of what is behind them. The `Blocked Corner` example demonstrates this explicitly with a stationary street sign alongside a moving obstruction.
- **Integer translation alignment only.** Works well on a tripod, leaned against a railing, or mild handheld drift (up to ±16 working pixels). Heavy panning, rotation, zoom, strong parallax, exposure flicker, or scene cuts will reduce quality or automatically fall back to unaligned frames.
- **Changing global lighting / fast clouds / water ripples** can trigger coverage warnings or mild block seams, since pixels genuinely change color over time.
- **Bayer-dithered feathering** keeps the strict "every pixel has one real source frame" invariant even along soft brush edges. At 100% zoom you can see the micro-dither transition; drop Feather to `0%` for hard edges.
- **Codec support depends on your browser.** Local `.mp4` (H.264 8-bit `yuv420p`) and `.webm` (VP9) work broadly; HEVC `.mov` support depends on OS/browser decoders.

### Prior art

This project builds on classic computational photography ideas rather than generative AI:

- **Agarwala et al. (SIGGRAPH 2004)**, *Interactive Digital Photomontage* — the foundational paper on painting regions from different source photographs into a single composite.
- **Temporal median / mode image stacking** — used for decades in astrophotography, architectural photography, and Photoshop's `Mean` / `Median` Smart Object stack modes. TimeBrush brings crowd-robust alignment, exact per-pixel provenance inspection, honest uncovered-region warnings, and interactive multi-moment brushing into a zero-install browser workbench.

## Run locally

Requires Node.js 20+ (and FFmpeg only if you want to regenerate the built-in demo videos).

```bash
git clone https://github.com/Priska997/timebrush.git
cd timebrush
npm ci
npm run dev
```

Open `http://localhost:5173`.

### Useful scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start Vite dev server |
| `npm run build` | Type-check (`app`, `worker`, `node`) and build production `dist/` |
| `npm run preview` | Preview built `dist/` locally on `127.0.0.1:4173` |
| `npm test` | Run Vitest unit suite + real MP4/WebM PSNR/SSIM & Blocked Corner gates |
| `npm run e2e` | Build test bundle and run Playwright browser E2E suite |
| `npm run demos` | Regenerate built-in demo videos (`public/demos/*`) and verify coverage/size gates |

## Deploy to GitHub Pages

`vite.config.ts` ships with `base: './'` and strictly relative asset/Worker URLs, so `dist/` works unmodified at any subpath (such as `https://<user>.github.io/timebrush/`).

```bash
npm run build
# Upload or deploy the ./dist directory to GitHub Pages
```

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `I` / `B` / `E` | Switch between **Inspect**, **Brush**, and **Erase** |
| `Space` (hold) | Peek at raw **Before** frame |
| `V` | Toggle **Before / After** split slider |
| `A` / `C` / `T` | Toggle **Align**, **Coverage** overlay, or **Source Time Map** |
| `G` | Toggle Time Brush **Ghost** onion-skin |
| `[` / `]` | Decrease / increase brush size |
| `←` / `→` | Step through sampled frames |
| `Cmd/Ctrl + Z` / `Shift + Z` | Undo / Redo |
| `Cmd/Ctrl + O` / `Cmd/Ctrl + S` | Open local video / Open export menu |
| `Esc` | Cancel stroke → close menu → unlock inspect → cancel job |

## Privacy

TimeBrush sets a strict Content Security Policy restricting scripts, styles, workers, and connections to `'self'` and local `blob:` URLs. Local videos are read strictly through the browser's `File` API and `URL.createObjectURL` — zero bytes ever leave your machine.

## License

[MIT](LICENSE) © 2026 Yaqi Yu
