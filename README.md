# TimeBrush

Every frame of the 10-second **Busy Street** demo has a crowd. TimeBrush samples 20 of the 240 frames and pieces together an empty street. Click a pixel to see which frame it came from.

![A crowded crosswalk clears, then the inspector shows the source of a pixel on the road](demo/launch.gif)

This [edited walkthrough](demo/launch.mp4) uses [synthetic scenes](scripts/art/). The 888 ms shown is the time to compute the composite in one recording. It excludes painting the result on screen.

[简体中文](README.zh-CN.md) · [Releases](https://github.com/Priska997/timebrush/releases)

## Try it locally

Download `timebrush-v0.1.0-web.zip` from Releases, unzip it and run this in the extracted `timebrush` folder with Python 3 installed.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [127.0.0.1:8000](http://127.0.0.1:8000/) in a desktop browser. The app loads Busy Street automatically. It reads your own clips through local blob URLs and processes them in your browser without uploading them.

1. Hold **Space** to see the crowd. Release it and click a crosswalk stripe in **Inspect**. The panel marks the source pixel on the unaligned frame and shows the same patch across all 20 samples. Press **Esc** to unlock it.
2. Open **Stride Clone**. Press **B**, pick a moment on the filmstrip and brush the runner onto the bridge. Repeat at another moment to put both poses in one photo. **Ghost** previews the selected frame.
3. In **Export**, save the photo as a PNG or choose **Source Time Map** to see when each pixel was captured. HD export decodes the selected frames again at a higher resolution when the input and memory budget allow. Alignment crops the edges to the shared area.

## How it works

A wheel covers a stripe in one frame. A few frames later the wheel moves and the stripe reappears. TimeBrush can use the clear stripe from one moment and the pavement next to it from another.

The browser decodes and scales the frames. A Web Worker estimates small translations, then looks for colors that recur at each aligned position. It picks the sample closest to the winning group's mean and records its frame index. The photo gets the pixel from that decoded sample. Even at a soft brush edge, an 8×8 Bayer pattern chooses which frame supplies each pixel.

The inspector shows the frame timestamp when available. **Seek time** means the browser only reported the playback position. The time map uses false colors to visualize those times.

The approach draws on temporal image stacking and Agarwala et al., *Interactive Digital Photomontage* (SIGGRAPH 2004). See the [design notes in Chinese](PLAN.md) for the algorithms and original test targets.

## Choosing a clip

Use a steady shot and give people time to walk through it. A person who stands still throughout the clip can remain in the photo. **Coverage** marks regions where samples disagree. Open **Why warnings?** to see how the moving obstruction and the stationary sign differ.

Alignment handles small translations. Rotation, zoom, parallax, cuts and lighting changes can leave seams. Local clips must be 0.5–30 seconds and at most 250 MiB. Codec support depends on your browser and OS. Try H.264 MP4 or VP9 WebM.

## Build from source

Use npm with Node.js 22.12 or newer in the 22.x series, or Node.js 24 or later.

```sh
git clone https://github.com/Priska997/timebrush.git
cd timebrush
npm ci
npm run dev
```

Open the URL printed by Vite. For a production build, run `npm run build` and serve `dist/` over HTTP. Use `npm run preview` to try that build locally. Asset and worker URLs are relative, so you can also serve the build under a subpath.

### Tests

Install FFmpeg with `ffprobe`, `libx264` and `libvpx-vp9`. On a fresh checkout, generate the reference images, masks and frame-seek clip in `.artifacts/truth/` before running the suites. This also rewrites `public/demos/`, so use a disposable checkout if you want to keep the bundled encodings.

```sh
npx playwright install chromium --only-shell
npm run demos
npm test
npm run e2e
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
| `Cmd/Ctrl + Z` / `Cmd/Ctrl + Shift + Z` | Undo / Redo |
| `Cmd/Ctrl + O` / `Cmd/Ctrl + S` | Open local video / Open export menu |
| `Esc` | Cancel stroke → close menu → unlock inspect → cancel job |

## License

[MIT](LICENSE) © 2026 Yaqi Yu
