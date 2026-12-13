# TimeBrush Launch Copy Drafts

Ready-to-post drafts for Show HN, X, Reddit, V2EX, and Xiaohongshu. Replace `<LIVE_DEMO_URL>` and `<REPO_URL>` once you flip the repo public and enable GitHub Pages.

---

## 1. Show HN

**Title:**
`Show HN: I made an empty street from a video where the street was never empty`

**URL:** `<LIVE_DEMO_URL>` (or GitHub repo URL)

**First comment:**

> Hi HN — I built **TimeBrush**, a client-side browser tool for turning a short video clip (2–15s) into a single composite photograph without using generative fill or uploading any video.
>
> Live demo: `<LIVE_DEMO_URL>`
> Source (MIT): `<REPO_URL>`
>
> **Why I built it:**
> Most crowd-removal tools today run inpainting/diffusion models that invent pixels behind moving people. That works until you zoom in on text, brickwork, or faces and see AI hallucinations. If you shoot a 10-second clip instead of a single still, the real unobstructed scene is usually already in your footage—just spread across different timestamps.
>
> **Two ideas I wanted to get right:**
> 1. **Every pixel has a receipt.** Instead of blending frames or taking a per-channel median (which can synthesize RGB triplets that never existed in any frame), TimeBrush aligns sampled frames in a Web Worker, picks one real source frame per pixel via temporal consensus + medoid selection, and stores a `sourceFrameMap`. Clicking any pixel on the resulting empty street jumps the side inspector to the exact millisecond and draws a 25×25 box around the patch in the raw unaligned source frame, alongside a 20-frame temporal strip of that exact spot.
> 2. **Time Brush without fake alpha-blended edges.** You can scrub to any second and paint subjects back in—for example, putting 4 moments of the same runner into one photo or restoring a friend's best expression. Even feathered brush edges use deterministic 8×8 Bayer ordered dithering over source frame labels so every pixel in the exported PNG still belongs to one real video frame.
>
> **Under the hood:**
> - Plain TypeScript + Vite + dedicated Web Worker + Canvas 2D, zero runtime npm dependencies (~23 KiB gzipped main bundle, ~14 KiB worker).
> - 3-level luma gradient pyramid block-matching with L∞ RANSAC consensus for handheld translation drift (±16 px), with automatic fallback when a clip pans too hard.
> - Honest coverage warnings: if a region is occluded by moving clutter across the whole clip, it hatches the area as uncertain rather than hallucinating a patch.
> - On Apple Silicon Chromium, the built-in 10s crowded street demo finishes alignment (~56 ms) + consensus (~390 ms) and paints the clean street in under a second (~830 ms cold).
>
> **Honest limitations:**
> - It cannot erase someone standing completely still for the whole clip—every frame agrees on them, so there's no background evidence behind them (the built-in "Why warnings?" demo shows a stationary street sign next to moving occlusion to illustrate this).
> - Alignment handles integer translation drift, not heavy panning, rotation, zoom, or big lighting swings.
> - Standing on the shoulders of Agarwala et al.'s SIGGRAPH 2004 *Interactive Digital Photomontage* and classic temporal stacking.
>
> The app opens straight onto a built-in crowded street clip so you can try clicking pixels and brushing the 4-pose runner without digging up a video file—or drop your own MP4/WebM/MOV locally (zero network requests). Curious to hear what breaks when you throw real handheld clips at it.

---

## 2. X (Twitter) Thread

**Tweet 1 (attach `demo/launch.mp4`):**
> I built a browser tool that turns 10 seconds of crowded video into an empty street — where not a single frame of the video was ever empty.
>
> No uploads. No AI inpainting. Every pixel comes verbatim from a real frame, and you can click anywhere to see its timestamp receipt.
>
> Try it in 3 seconds (built-in demo, zero install): `<LIVE_DEMO_URL>`

**Tweet 2 (attach `03-provenance-1-crosswalk-wheel.png` or zoomed inspector shot):**
> Most "remove people" tools hallucinate bricks and shop signs.
>
> In TimeBrush, click any spot on the clean photo—like the crosswalk stripe hidden under a bike wheel—and the inspector jumps straight to the millisecond it cleared (`00:05.250`) and shows all 20 frames of that exact patch.
>
> Zero generative fill.

**Tweet 3 (attach `06-stride-4clones-inspect-ui.png` + `07-stride-4clones-timemap-hd.png`):**
> Then flip to Time Brush: scrub to any second and paint moments back onto the clean plate.
>
> Same runner at 1.4s, 3.0s, 5.0s, and 6.6s in one shot—plus the Source Time Map showing which timestamp every single pixel came from. Even soft brush edges pick real pixels (8×8 Bayer dither) instead of blending fake colors.

**Tweet 4:**
> Technical notes for nerds:
> - Plain TypeScript + Web Worker + Canvas 2D
> - Zero runtime dependencies (~23 kB gzipped)
> - Crowd-robust 3-level gradient pyramid alignment (~56 ms) + pure-pixel temporal consensus (~390 ms)
> - Honest coverage warnings when an area stays occluded
> - Strict CSP, 0 bytes uploaded
>
> MIT licensed: `<REPO_URL>`

---

## 3. Reddit (`r/SideProject` / `r/webdev` / `r/photography`)

**Title:**
`I built TimeBrush: turn a 10s crowded video into an empty street in your browser — no AI generative fill, click any pixel to see its exact source frame`

**Body:**
> Demo (loads a built-in street clip immediately, zero install): `<LIVE_DEMO_URL>`
> GitHub (MIT): `<REPO_URL>`
>
> Every time I try to remove tourists from travel photos with AI inpainting, it invents weird signage or melted paving stones. If you take a 10-second clip instead of a single photo, the real street is usually visible piece by piece across different seconds.
>
> **TimeBrush** runs 100% locally in a Web Worker (zero uploads, ~23 kB gzipped, no runtime dependencies):
> - **Pure-pixel crowd removal:** aligns mild handheld drift and picks one real frame per pixel instead of blending or generating anything.
> - **Pixel provenance proof:** click any tile or sign on the clean photo to jump the source preview to the exact millisecond where that pixel was unobstructed, plus a 20-frame strip of that spot over time.
> - **Time Brush:** scrub to any timestamp and paint back a friend's best expression—or paint 4 moments of the same person into a single multi-exposure photo.
> - **Honest warnings:** flags persistently occluded regions instead of faking a patch.
>
> Limitations: works best for static/mild handheld clips (translation alignment only, ±16 px); cannot remove people who never move during the clip.
>
> Would love feedback on real travel videos or edge cases that break the alignment!

---

## 4. V2EX（分享创造）

**标题：**
`开源了一个纯前端小工具 TimeBrush：把 10 秒人群视频变成空无一人的街道，不用 AI 脑补，点任意像素可回溯原视频毫秒帧`

**正文：**
> 在线体验（内置演示视频，打开 3 秒直接玩，不用上传）：`<LIVE_DEMO_URL>`
> 源码（MIT）：`<REPO_URL>`
>
> 平时旅游拍照人太多，用 AI 去路人经常把招牌和地砖糊成奇怪的纹理。其实只要多录 10 秒视频，街上每块砖在不同秒数里基本都露出过，只是没有哪一帧是同时空的。
>
> 所以写了 **TimeBrush**，100% 在浏览器 Web Worker 本地跑，零后端零上传，零运行时依赖（主包 gzip 约 23 KiB）：
>
> 1. **纯像素去路人 + 手持防抖对齐**：不走生成模型，也不用会混出假颜色的通道中位数，而是为每个像素挑出一个最稳定的**真实原帧**，内置的 10 秒拥挤街景从打开到扫出空街实测不到 1 秒（对齐 ~56ms + 合成 ~390ms）。
> 2. **点击像素自证来源**：在空街成片上点任意位置（比如原本被自行车压住的斑马线），右侧原帧面板立刻跳到那一毫秒并框出当年的真实画面，下面还能看到同一个位置在 20 帧里从被挡住到露出来的全过程。
> 3. **时间画笔（Time Brush）**：拖动时间轴到任意秒数，打开洋葱皮预览直接往画面上涂——可以把同一个跑者的 4 个瞬间刷进同一张照片（影分身），也可以只刷回合照里朋友笑得最好那一秒。柔边羽化用的 8×8 Bayer 点阵选帧，边缘每个像素依然严格来自单一真实帧。
> 4. **诚实标注遮挡盲区**：如果某处整段视频都被移动物体挡住，会用斜线警告标出不确定区，而不是硬糊一块。
>
> 已知边界也直接说清楚：只做轻微手持平移对齐，不支持大幅摇镜/变焦；整段视频一动不动的路人无法与墙面区分。欢迎拿自己的短视频本地拖进去试试，看看哪些真实场景会翻车。

---

## 5. 小红书（图文 / 视频发布草稿）

**标题：**
`不用 AI 瞎补！我把 10 秒人山人海的视频，1 秒刷成空无一人的街道`

**正文：**
> 每次旅游打卡想把背景路人 P 掉，用 AI 消除不是把店招文字糊成外星文，就是把栏杆地砖补变形。
>
> 其实只要现场多录 10 秒视频就行！我写了个免费的纯浏览器开源小工具 **TimeBrush**，完全不走 AI 生图，也不用上传原片，全在自己电脑浏览器里本地算：
>
> 1️⃣ **0 帧空场 → 1 秒变空街**
> 哪怕整段视频里每一帧都挤满路人和自行车，只要每块地面在不同秒数里露出来过，它就能把真实像素拼成一张完整空街。
>
> 2️⃣ **点哪块地砖都能查“出生证明”**
> 在空街上随便点一下原本被车轮挡住的斑马线，右边立刻跳到第 `5.250 秒` 的原视频帧并框出来——100% 真实像素，拒绝 AI 脑补。
>
> 3️⃣ **时间画笔玩影分身 / 救废片**
> 拖时间轴选任意一秒直接拿画笔涂：
> - 把同一个人在第 1 秒、第 3 秒、第 5 秒、第 7 秒的跑步动作同时刷进一张照片，瞬间拍出杂志感多重曝光大片；
> - 拍合照有人眨眼？只把 TA 睁眼笑得最好那一秒刷回来就行。
>
> 💻 电脑浏览器打开就能直接玩（内置了街景和跑者两个示例视频，也可以直接把自己的 MP4/MOV 拖进去，全程离线不上传，保护隐私）。
>
> 开源代码已放 GitHub（MIT 协议），欢迎来玩～
>
> #计算摄影 #摄影后期 #去路人 #多重曝光 #开源项目 #前端开发 #修图黑科技
