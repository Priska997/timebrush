# TimeBrush

**Busy Street** 这段 10 秒的合成街景里，每一帧都有人。TimeBrush 从 240 帧里取出 20 帧，把不同时刻露出来的路面拼成一张空街照片。点一下斑马线，就能看到这块白漆来自哪一帧。

![人群走过斑马线，画面切到空街，右侧标出了路面像素的来源](demo/launch.gif)

[演示短片](demo/launch.mp4)由[程序绘制的场景](scripts/art/)和应用画面剪辑而成。片中的 888 毫秒是录制那次从开始处理到合成完成的用时，不含最后的屏幕绘制。

[English](README.md) · [下载发布包](https://github.com/Priska997/timebrush/releases)

## 在本机试用

下载并解压 `timebrush-v0.1.0-web.zip`。如果电脑上装了 Python 3，在解压后的 `timebrush` 目录运行以下命令。

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

用桌面浏览器打开 [本地页面](http://127.0.0.1:8000/)，会自动加载 Busy Street。也可以直接打开自己的视频。TimeBrush 用本地 blob URL 读取文件，在浏览器里处理，不会上传视频。

1. 按住 **空格** 看原来的人群，松开后用 **Inspect** 点一下斑马线。右侧会在对齐前的画面里框出来源位置，下方能对照同一位置在 20 帧里的变化。按 **Esc** 解除锁定。
2. 切到 **Stride Clone**，按 **B**，在时间轴上选一个时刻，把跑者刷到桥面上。换个时刻再刷一遍，就能把两个姿势留在同一张照片里。打开 **Ghost** 可以预览落笔位置。
3. 从 **Export** 导出 PNG 照片，或选 **Source Time Map**，用颜色查看各处像素来自哪个时刻。片源和内存允许时，HD 导出会按更高分辨率重新解码。对齐后，成片会裁去各帧边缘无法重叠的部分。

## 像素怎么选

车轮压住白线时，旁边的地砖可能正好露出来。等车轮滚过去，白线也露了出来。TimeBrush 可以从这两个时刻分别取出地砖和白线。

浏览器先解码并缩放视频帧。Web Worker 估算画面的平移量，对齐后再找出每个位置反复出现的一组相近颜色。它选出最接近这组均值的样本，把这个样本的像素写进照片，并记下来源帧。即使在画笔柔边上，8×8 的 Bayer 点阵也只决定每个像素取自哪一帧。

检查面板优先显示帧的时间戳。标为 **Seek time** 时，浏览器只提供了播放定位时间。来源时间图另用颜色表示时间。

算法借鉴了时间堆栈技术和 Agarwala 等人在 SIGGRAPH 2004 发表的 *Interactive Digital Photomontage*。[设计文档](PLAN.md) 记录了算法细节和最初的验收目标。

## 怎样选片

尽量固定机位，给行人留出走过画面的时间。一直站着不动的人可能留在成片里。**Coverage** 会标出各帧差异较大的区域。点 **Why warnings?** 可以对比移动的遮挡物和静止的路牌。

对齐只能补偿小幅平移。旋转、变焦、明显视差、切镜和光照变化都可能留下接缝。本地视频时长为 0.5 至 30 秒，文件不超过 250 MiB。编码支持取决于浏览器和操作系统，建议先试 H.264 MP4 或 VP9 WebM。

## 从源码运行

使用 Node.js 22 系列的 22.12 及以上版本，或 Node.js 24 及以上版本，并安装 npm。

```sh
git clone https://github.com/Priska997/timebrush.git
cd timebrush
npm ci
npm run dev
```

打开 Vite 输出的地址。`npm run build` 会检查类型并构建静态目录 `dist/`，可用 `npm run preview` 在本机预览。

### 测试

安装带有 `ffprobe`、`libx264` 和 `libvpx-vp9` 的 FFmpeg。首次测试前要在 `.artifacts/truth/` 生成参考图、遮罩和定位测试片段。这一步也会重写 `public/demos/`，想保留仓库里的原始编码时，请在临时副本里运行。

```sh
npx playwright install chromium --only-shell
npm run demos
npm test
npm run e2e
```

## 开源协议

[MIT](LICENSE) © 2026 Yaqi Yu
