# TimeBrush v0.1 实施计划

*Paint with time. Turn 10 seconds of video into one impossible photo — an empty street from a video where the street was never empty. Runs 100% in your browser. No uploads. No generative fill.*

打开页面，先看到一名骑车人经过斑马线。分隔线扫过，整条街空下来。点刚才被车轮挡住的白线，右侧显示另一时刻的原帧，方框圈住同一段白线。切到 Stride Clone，选时间，刷出同一个跑者的四个姿态。用户可以对自己的短视频做同样的操作。

本目录起始为空。以下是待实现的设计与验收目标，所有时延、体积和画质数字都需要实测。开发机已确认 macOS、Node 26.13.0、npm 11.20.0、Python 3.15.2、FFmpeg 9.1，含 libx264 和 libvpx-vp9。

## 1. 架构与边界

选 **Vite + 原生 TypeScript + 一个专用 Web Worker + Canvas 2D**。一个工作台只需少量 DOM 控件，逐像素循环和绘制由缓冲区驱动。生产环境无需框架、服务器、GPU 扩展、跨源隔离或运行时 npm 依赖。开发依赖用 vite、typescript、vitest、@playwright/test、@types/node。生成器复用 Playwright 安装的 Chromium 画布与本机 FFmpeg，避开 Python 原生图像包的版本问题。

产品约定如下。

- “原帧”指浏览器按显示方向解码、按工作尺寸一次性缩放后读回的 sRGB、8 位、不透明 RGBA。视频解码、色彩转换和缩放本身可能改变字节。纯像素承诺从这一步开始。HD 导出在导出尺寸上执行同一约定。无模型、修复、补边或合成新颜色。
- 固定机位或轻微平移最合适。自动对齐只做整数平移。大幅摇摄、旋转、变焦、视差、切镜和曝光突变可能留下重影或警告。用户可以关掉对齐或换片段。
- 所有可下载的照片像素只有一个来源。柔边改变选帧概率。半透明混合仅用于临时显示的洋葱皮、警告和控件。时间图是单独的说明图。
- 本地文件只通过 File 与 blob URL 读取。无上传、日志上报、第三方字体、远程脚本、持久缓存或服务端处理。刷新即清空编辑。首版单片段，不做多轨、账号或项目保存。

### 目录及责任

```text
timebrush/
  PLAN.md
  index.html                         静态工作台骨架、文件输入、首屏 poster
  package.json  package-lock.json  vite.config.ts
  tsconfig.json  tsconfig.{app,worker,node}.json
  playwright.config.ts  .gitignore
  public/demos/
    manifest.json                    文件、尺寸、帧率、采样帧号、推荐操作点、版本
    crowd-street.mp4  crowd-street.webm  crowd-street-poster.jpg
    stride-clone.mp4  stride-clone.webm  stride-clone-poster.jpg
    blocked-corner.mp4  blocked-corner.webm
  scripts/
    demos.mjs                        固定渲染环境、按帧送编码器、生成清单
    art/{street,figures,stride}.mjs   场景、骨架、遮挡真值
    verify-demos.mjs                 ffprobe、逐帧遮挡、采样、文件大小门禁
  src/
    main.ts  style.css               启动、控件、布局
    session.ts                       状态、任务代号、内存所有权与取消
    media/{open,sample,budget}.ts     本地与内置源、串行解码、尺寸规划
    engine/{protocol,worker}.ts       消息类型和计算入口
    engine/{align,consensus,maps}.ts  无 DOM 的纯计算与坐标函数
    edit/{brush,history,export}.ts    笔迹、历史、PNG 导出
    ui/{stage,inspector,timeline,keys}.ts
    debug.ts                         仅测试和录制构建
  tests/
    unit/{budget,align,consensus,brush,export}.test.ts
    e2e/{demo,local,edit,errors,capture}.spec.ts
    fixtures/                        微型手工数组、生成参数
  .artifacts/                        忽略入库，真值、测试报告、录制素材
```

Vite 配置 `base: './'`，静态文件按 `import.meta.env.BASE_URL` 和文档基址定位，Worker 用 `new URL('./engine/worker.ts', import.meta.url)` 及 module 类型打包。页面不依赖根路径和 history 路由。发布物只有 dist，GitHub Pages 项目子路径可直接托管。生产 CSP 限制默认、脚本、样式、Worker、连接为同源，媒体和图片额外允许 blob。用 DOM 属性控制布局，避免依赖内联脚本。测试构建才启用调试入口。

### 从空目录启动

1. 在 timebrush 下执行 `npm init -y`、`npm pkg set type=module`、`npm install -D vite typescript vitest @playwright/test @types/node`、`npx playwright install chromium firefox webkit`。锁定 package-lock，记录浏览器版本。TypeScript 设 strict、noEmit、ES2022、moduleResolution bundler，Worker 与页面分开检查 DOM/WebWorker 类型。
2. 在 package.json 声明下表脚本。先完成对应文件再运行。后续干净检出用 `npm ci`，发布用已验收并入库的 public/demos，浏览器端无需 FFmpeg。

| npm run | 实际命令 |
| --- | --- |
| dev | `vite` |
| demos | `node scripts/demos.mjs && node scripts/verify-demos.mjs` |
| test | `vitest run tests/unit` |
| build | `tsc -b && vite build`，根 tsconfig 引用页面、Worker、Node 三个配置 |
| preview | `vite preview --host 127.0.0.1 --port 4173 --strictPort` |
| e2e | `vite build --mode test && playwright test --grep-invert @capture` |
| capture | `vite build --mode capture && playwright test --project=chromium --grep @capture` |

Vite 在 test 和 capture 模式下都写入 .artifacts/preview，普通 build 只写 dist。Playwright 的 webServer 执行 `npm run preview -- --outDir .artifacts/preview`，禁止复用未知旧服务。生产冒烟单独用 dist。不要发布调试包。

## 2. 先做能证明效果的素材

### 生成、编码与真值

在本机离线运行 `npm run demos`。Node 用 Playwright 打开空白页，在固定 Chromium 版本、DPR 1、sRGB、固定 1920×1080 画布上绘制原创矢量场景。用自绘字形路径做招牌，不依赖系统字体或网络素材。场景参数写在 art 模块，使用固定 xorshift32 种子 0x54425231，随机数仅用于生成一次的静态纹理和人物参数。时钟完全取 `t=k/24`，任一帧可单独重画。纹理随场景平移，禁止逐帧噪点。

1. 预画四周多出 24 px 的背景层。每帧按远近绘制阴影、人物、车轮和前景遮挡，再整体平移裁切。同步绘制单通道前景掩码，含接触阴影、抗锯齿边和反光。另存静态背景、每帧位移、角色框和掩码到 .artifacts/truth。应用不能读取这些真值。
2. 逐帧输出无损 PNG，通过有背压的 stdin 管道喂给两个 FFmpeg 进程，队列只留一帧。输入参数 `-f image2pipe -framerate 24 -vcodec png -i pipe:0 -an`，统一 `-vf scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709`。MP4 用 `-c:v libx264 -preset slow -crf 20 -g 12 -keyint_min 12 -sc_threshold 0 -movflags +faststart -threads 1`。WebM 用 `-c:v libvpx-vp9 -b:v 0 -crf 27 -g 12 -row-mt 0 -threads 1`。只从无损输入编码各版本。固定工具版本、种子与渲染参数，记录生成物 SHA-256，跨平台按解码画面和掩码验收。
3. 用 ffprobe 核对尺寸、帧数、PTS、关键帧间隔和无音轨。以实际编码成品中选定的拥挤帧生成 960×540 JPEG poster，目标 ≤85 KiB。每种街景视频目标 ≤2.5 MiB，跑者 ≤1.8 MiB，警告短片 ≤600 KiB。超预算先减小动态纹理和阴影复杂度，再调 CRF，重跑画质门禁。页面仅请求浏览器支持的一种编码，按需加载其他片段。
4. 清单记载 id、各格式相对路径、fps、frameCount、sampleIndices、posterFrame、推荐检查点、跑者推荐帧号与画笔路径。所有演示均取 `k_i=floor((i+0.5)·frameCount/20)`，i=0…19。清单中的操作点只用来提示和测试，不能向引擎提供答案。禁止把背景真值用作成片、加载占位或回退。

### Busy Street · 10 秒 / 240 帧

画面采用午后暖白石材、氧化绿店面、砖红雨篷和细黑铁艺。上 45% 安排两层拱窗、玻璃反射、百叶、立体字 “CAFFÈ 08” 和帆布条纹。中景是桌椅、花箱、窄路缘和自行车停靠架。下方透视铺砖、排水沟与磨损白色斑马线指向右上消失点。石板接缝、细字和栏杆用于肉眼检查对齐。接触阴影方向一致，人物轮廓有包、围巾、裤脚、鞋底与不同步态。

- 以 960×540 为设计坐标，按两倍绘制。三条路线分别取脚底 y=310、392、478，身高约 73、116、148 px，行进速度 +95、−143、+232 px/s，第三条以骑车人为主。行人横向包围宽约 30–58 px，车宽约 116 px。初始间距 225、310、480 px，起点各偏移 0、91、173 px，允许 ±12 px 确定性扰动。按无限队列从画外进出，禁止画内瞬移。步频和速度匹配，轮辐按路程/半径转动。微调相位使 poster 上至少一辆车挡住斑马线。
- 以工作像素定义相机位移 `j(k)=(round(3sin(2πk/119)+sin(2πk/47)), round(2sin(2πk/83)))`，原片平移 2j。真值平移为 `j(ref)−j(k)`。开关对比选择细字、窗棂和地砖接缝。参考帧取第 10 个零基样本，poster 选清单中车轮压线且人物最多的样本，平分时取较早帧。
- 生成器逐帧断言至少 4 名可见角色且有效前景面积 ≥3%。将掩码映射到参考系，计算所有帧共同有效矩形。每个像素在 20 个样本中至少 12 次无遮挡，至少 3 个时间四分区有干净样本。对掩码扩张 1 px 后复核。若失败，输出最差位置与热图，按固定顺序改变间距、错开路线或缩短阴影并重新生成。未经验证不得宣称全街可恢复。检查点取 poster 中车轮遮挡、成片中可见的高反差白线。

### Stride Clone · 8 秒 / 192 帧

桥面水平构图，远处薄雾楼群、米白桥拱、深灰栏杆、带编号的伸缩缝和斜向长影。固定机位。朱红背心、象牙白鞋、深色短裤的跑者从画外左侧跑向右侧。工作坐标髋部 x=−70+137.5t，落脚 y=413，身高约 176 px。用两段式四肢和落脚约束绘制摆臂、蹬地、腾空、收腿，髋部随步态起伏 4 px，影子紧贴脚底。以约 1.13 个完整步态周期/秒起调，在推荐帧检查四种剪影及左右摆臂区别。

推荐样本 i=3、7、12、16，即帧 33、72、120、158，中心约 x=119、343、618、835。逐帧保存身体和影子范围。要求推荐框互不重叠、离边缘 ≥16 px，四个姿势可辨，推荐笔迹覆盖脚和影子。默认画笔直径 150 px，沿躯干从肩刷到脚，用户也能自由画。底片单独验收无残影，推荐路径绝不能直接粘贴人物。

### Blocked Corner · 2 秒 / 48 帧

从 Coverage 的 “Why warnings?” 入口按需打开。固定街角右下方约 15% 区域始终被近景移动的多色条纹行李箱挡住，让每个内部像素轮换至少 6 个明显不同的颜色，避免任何单色占多数。左侧另放静止路牌作为对照。测试预期是箱子内部被警告，静止路牌保留。解释静止遮挡与真实墙面在时间上可以完全一样，算法无法知道路牌背后有什么。首屏不自动打开警告层。

## 3. 采样、内存与任务生命周期

### 可执行的预算

令原视频显示尺寸为 W×H，P=w·h。桌面最长边 960，面积 ≤518,400，低内存档最长边 640，面积 ≤230,400。粗指针小屏或可用的 deviceMemory ≤4 GiB 时用低档，设备信息缺失时仍执行硬预算。目标时长 2–15 秒，接受有限、可 seek 的 0.5–30 秒视频，文件 ≤250 MiB，解码尺寸 ≤8,294,400 像素且任一边 ≤4096。超过限制给出具体裁短或转码建议。不要先读整份文件。上传入口文案用 “Open local video”。

桌面基准帧数 `N=min(24,max(8,ceil(2·duration)))`，演示固定 20，额外预留 8 个用户时刻。低档同样取样，必要时先降尺寸。总槽上限 S=N+8≤32，Uint8 标签 255 仅作内部无效值。计算 `Pmax=min(面积上限,floor((预算−固定预留)/(4S+40)))`，`r=min(1,最长边上限/max(W,H),sqrt(Pmax/(WH)))`，w、h 各向下取整，保持显示比例，不放大小片。任一边 <64 则拒绝。桌面预算 112 MiB、固定预留 16 MiB，低档 56 MiB、固定预留 12 MiB。

| 项目 | 字节与上限 |
| --- | --- |
| 原始帧栈 | 每帧一个 Uint8ClampedArray(4P)，20 帧 39.55 MiB，24 帧 47.46 MiB，32 帧 63.28 MiB，均按 960×540 |
| 亮度金字塔 | 参考与当前各一套 Uint8，1、1/2、1/4 尺度，约 2.625P 字节，向上按 3P 计。按帧复用，不保存 N 份 |
| 其余每像素预留 | 4P 给 base/effective/confidence/uncovered，5P 给候选标签和颜色、支持度，4P 给编辑成片，4P 给解码读回，16P 给工作尺寸画布或临时图，4P 余量。与亮度合计 40P |
| 固定预留 | 历史最多 8 MiB，缩略图、块匹配表、消息与小面板用剩余额度。低档历史最多 4 MiB |
| 最坏工作集 | 桌面 (128+40)×518400/2²⁰+16≈99.06 MiB，低档同式约 48.92 MiB。按解码、计算和编辑分阶段释放临时区 |

这些是应用主动分配的预算，浏览器解码器、GPU、PNG 编码器和垃圾回收峰值另计。只保留一个解码元素，预览画布内部尺寸不随 DPR 倍增，缩略图最长边 96。禁止创建第二份对齐帧栈。遇到可捕获的内存或画布分配失败，清理本次任务并在低档重试一次，仍失败就明确报错。浏览器被系统终止时无法承诺恢复。

### 媒体读取与时间

1. 拖放和文件选择共用入口，accept 包含 .mp4、.webm、.mov 及对应 MIME。文件扩展名仅作提示。内置源按 canPlayType 优先 H.264 MP4，再试 VP9 WebM，实际加载或解码失败时切换一次。本地 MOV、HEVC、AV1 等取决于运行环境。失败显示格式、浏览器不支持的原因及可用的 H.264 8-bit yuv420p/VP9 转码建议。不得静默换成 demo。无头 Chromium 必测 WebM。
2. 将 muted、playsInline、preload=auto 的 video 挂到 DOM，保持可渲染，暂停采样，无需 autoplay 或播放手势。等待 loadedmetadata，验证尺寸、方向、时长，再等 loadeddata 或 readyState≥2。内置源只用同源相对地址，本地用 URL.createObjectURL。后台标签或无音频不影响主路径。
3. 串行按时间升序 seek。内置第 k 帧取区间内部 `(k+0.5)/24`，记录其实际起始 PTS `k/24`。本地均匀取 `(i+0.5)·duration/N`，排除尾端。设置 currentTime 前注册 seeked、error、abort，禁用 fastSeek。已在目标且可读直接取。等 !seeking 且 readyState≥2 后 drawImage 到复用的 2D sRGB、willReadFrequently 画布，再 getImageData。每步限时 5 秒，首次失败重新加载该源重试一次，错误清理监听器。
4. 已知 CFR demo 用清单 PTS，seeked 后读回，用帧号测试片校验。对于本地片，可用时在 seek 前登记 requestVideoFrameCallback，按当前任务、请求编号和时间范围核对 mediaTime，使用匹配的呈现时间。暂停、后台或无头环境可能不回调，不能把它当成唯一完成条件。seeked 后最多等一次绘制机会或 40 ms，超时撤销回调。用户视频没有可信 PTS 时记录实际 seek 的 currentTime 并标 “Seek time”，不可声称知道 VFR 的精确 PTS。frameTimes 存 Float64 秒，显示时才 round 到毫秒。相同已确认 PTS 只收一次，静态画面不得按相同 RGB 去重。少于 4 个可用样本时提示换片。
5. 每次只允许一帧等待 Worker 确认。发送 `frame(job,id,time,buffer)` 并 transfer 其 ArrayBuffer，发送方视为已分离。Worker 回 ack，采样全部结束后发 solve。渲染进度按实际已取样数与已解算行更新。原始栈是唯一证据来源，检查时无需重新 seek 才能看到正确帧。

### 状态与所有权

`idle → opening → sampling → aligning → solving → ready ↔ fetchingFrame / exporting`，任意阶段可 cancel 或 failed。每次换源、重算或取消递增 job，所有异步完成、视频事件、消息和下载都核对 job。Worker 接收 begin、frame、solve、alignExtra，回 ack、progress、result、error。result 一次转回原帧 buffers、平移表、置信图、遮挡图、baseMap 和有效矩形。主线程在 ready 持有原帧，编辑和检查均为内存读取。重算时转回基础帧，保留旧画布作只读预览，禁用编辑，计算后重新生成成片。

解码器只接受一个在途 seek。采样和 HD 导出独占解码器，补取画笔时刻优先于检查器跟随。检查器直接读缓存，其原生播放头跟随请求只保留最后一个。切换请求时先等当前 seek 结束或中止，校验 job 与请求序号后再读回。主动取消导出仅停止后续读取、丢弃导出临时区并回到 ready。

取消整片或换源时 terminate 正在计算的 Worker，取消回调、移除监听器、pause、清空 src、load、revokeObjectURL，释放数组和画布。已转走的帧随 Worker 销毁，若需恢复则从仍可用的源重取。已有笔迹时换片先确认放弃编辑。切换对齐保持参考原点和笔迹，按新坐标重新投影，超出有效区域部分跳过并显示数量。每次操作只有一个活动任务，旧结果不可覆盖新片。

## 4. Worker 计算规范

### 4.1 坐标、对齐与边界

统一在未裁切参考帧上工作，原点左上，x 向右、y 向下。参考帧 `r=floor(N/2)` 固定。源 i 到参考系的平移为 `s_i=(dx_i,dy_i)`，参考点 p=(x,y) 的原帧位置 `q_i=p−s_i`，偏移 `4·((y−dy_i)·w+x−dx_i)`。若某物在原帧比参考帧偏右 3 px，则 dx=−3。关闭对齐时全部置零。只读整数像素，禁止双线性重采样。对齐额外时刻也相对同一个 r。

1. 用 `Y=(77R+150G+29B+128)>>8` 建亮度图，逐层做 2×2 均值降采样，奇数尾行列复制末值，仅用于估计位移。参考帧划 8×6 格，每格在 1/4 层挑梯度能量最大的 7×7 块，中心距边界至少 8 px。梯度取左右、上下中心差，块内平均 |gx|+|gy| <12 则弃用。小图无法放下足够块时跳过对齐并提示。
2. 每块从 1/4 到 1/2 再到原尺寸搜索。粗层枚举 x、y 各 ±4，细层以前层结果乘 2 为中心各 ±2，最终限制每轴 ≤16 工作像素。候选用参考块中心 c 和源块中心 c−s，越界跳过。代价为 7×7 对应点 `mean(min(48,|gx−gx'|+|gy−gy'|))`。同分依次取离上一层预测近、模长小、dy 小、dx 小者。粗层保留与最佳点相距至少 2 的次优代价，最佳值 >24 或次优与最佳差 <2 的重复纹理块不投票。
3. 每个合格块一票。枚举块位移为假设，取 L∞ 距离 ≤1 的投票集合。先比内点数，再比覆盖象限数、内点总残差及位移模长。以获胜集合分量中位数取整，再在周围 3×3 用内点块代价的截尾均值精修，去掉最高 25%，仍限 ±16。独立匹配到参考帧，避免累积漂移。重新统计内点数 m、合格数 b、覆盖象限数 a、最终内点平均代价 e。定义 `quality=(m/max(1,b))·(a/4)·max(0,1−e/48)`。
4. 要求 m≥8、m/b≥0.50、a≥3、quality≥0.35。参考帧质量为 1。失败帧保留在时间轴，自动解算不使用它，原帧检查仍可用。若通过数 K<max(4,ceil(0.6N))，明确显示 “Alignment unreliable · using original frames”，实际切到 Off 并以全部原帧重算。禁止让坏匹配造成大裁切。用户主动刷低质量帧时显示 “Unaligned frame”，以零位移预览和落笔，记录实际使用的位移。
5. 对通过帧取有效交集 `L=max(0,max dx), R=min(w,min(w+dx)), T=max(0,max dy), B=min(h,min(h+dy))`，右下为开区间。仅显示和导出 [L,R)×[T,B)。画布、笔迹和地图仍以整幅 w×h 索引。额外帧不缩小既有裁切，画笔仅作用于其 q 有效的区域。禁止 clamp 到源边缘、补黑或镜像。切换 On/Off 前后在相同参考点比较。

### 4.2 从时间序列挑出一个真实像素

一次跑 32 行，复用定长工作数组，内循环禁止 sort、对象分配、逐点消息和 N×N 比较。每帧预计算行起点，按行连续读取。令 `C_i(p)=raw_i[q_i]`，`D(u,v)=max(|ΔR|,|ΔG|,|ΔB|)`，初始容差 τ=16，均在 8 位域。以下是确定性的近似众数算法，性能与阈值由第 7 节验收。

1. **找候选**。按时间顺序维护两个真实颜色代表和整数计数。若与有效代表距离 ≤τ，给较近的代表加一，平分取较早者。否则用空槽登记当前颜色、计数置一。两槽已满则两个计数各减一，零计数失效。第二趟验证两个存活代表，另加参考帧颜色作为保底候选。计数只用于提名，不能直接当支持度。
2. **验证并选样**。对每个候选统计 D≤τ 的支持数、距离和、RGB 各通道总和。按支持数最大、距离和最小、离参考时间最近、帧号最小决胜。取胜者支持集合的 RGB 均值 μ 仅作距离中心。再扫一次选 D(C_i,μ)≤τ 中到 μ 的平方欧氏距离最小者 j，平分先取参考时间近者再取较小帧号。若集合为空取获胜代表。用该次扫描同时记录 μ 附近支持数 n、支持样本的时间四分区位图、平均距离 d、距 μ 的最小 L∞ 距离 dmin。n=0 时 d=τ。暂存 j、四舍五入的 μ、dmin，绝不把 μ 写进照片。
3. **保持空间连续**。先写出所有临时标签，再按参考原点固定 8×8 块。高置信像素给其 j 投一票，块内选得票最高的帧，平分规则同上。第二遍对每个像素取原始 3×3 标签众数（至少 4 票）和块冠军（至少 4 票）。优先局部众数，其次块冠军，只有当候选颜色距该点存储的 μ ≤min(τ,dmin+3) 且该点无警告时才改标签，否则用 j。每像素只清空用过的计数槽，不原地反馈前一像素结果。这样能合并同一块石板上的细碎时间标签，同时保护招牌笔画和行人边界。
4. **写图**。令 `sourceFrameMap[p]=最终标签`，复制为 effectiveSourceFrameMap。输出从标签指定的单个原帧偏移拷贝四字节。可用同端 Uint32Array 直接复制，颜色运算仍按 RGBA 字节。边界外保留 255，不参与统计或导出。所有编辑、检查、导出共用一个坐标函数。对 N≤24 的 K 帧，时间复杂度 O(PK)，额外空间 O(P+K)。

### 4.3 警告的含义

每个有效像素计算 `f=n/K`，`b=支持者落入的不同时间四分区数`，按原始片段时长分区，`c=f·min(1,b/3)·max(0,1−d/32)`。写 `confidenceMap=round(255c)`。若 `n<max(3,ceil(0.55K))`、b<2 或 c<0.40 任一成立，写 `uncoveredMask=1`。这是缺少稳定样本的提示，局部灯光变化和水面也会触发。支持不足时仍保留最佳真实像素，检查器列出 n/K 与来源。

界面显示 “Stable evidence 98.2%” 一类实际计算值 `100·(1−sum(mask)/有效面积)`，旁边有 “Uncertain” 像素数和说明 “A stationary obstruction can look like background.” 不把该值称为真实背景恢复率。默认只显示数字，打开 Coverage 后用稀疏琥珀斜线和轮廓标出不确定区，指针附近让出 12 px。百分比始终按未修改底片计算，刷回人物不改变它。任何警告不可被图像插值抹掉。

## 5. 检查、画笔和导出

### 5.1 Inspect

- 舞台使用 contain。以实际图片 DOMRect 消除留白和页面缩放，`x=L+floor((clientX−left)·(R−L)/width)`，y 同理。忽略矩形外和右下开边界。所有工具先拿参考坐标再读取 `p=y·w+x`。Hover 合并成每个 requestAnimationFrame 最后一次事件，单击锁定，Esc 解锁。触屏轻点锁定。
- 查 `i=effectiveSourceFrameMap[p]`、`t=frameTimes[i]`、`q=(x−dx_i,y−dy_i)`。同一次绘制将缓存的完整未对齐原帧放入右栏，显示毫秒时间、帧号、q、来源与底片是否相同，以及 1:1 像素放大窗。以 q 的像素中心 +0.5 放十字和 25×25 原像素方框，边缘裁掉框线但不移动中心。放大窗关闭图像平滑。右栏播放头立即到 t，原生 video 在空闲时跟随最后一次定位，旧 seeked 不得覆盖画布。禁止用 seek 后的视频截图替换已选字节。
- 时间条以相同参考点逆映射所有样本，逐格取 25×25 原图块，按时间排序并框出当前格。越界显示斜纹。以块内与底片 D≤16 的比例显示相似度，≥80% 标 “Matches plate”，其余标 “Different”，避免声称检测到人。点击格子只改变画笔时刻，检查播放头与画笔播放头独立。Hover 不覆盖用户刚选的画笔时间。

### 5.2 Time Brush

1. 时间轴任意拖动时先显示最近已有样本及其真实时码。停下 100 ms 或松手后按目标 t 解码，必要时结合参考帧在 Worker 求一次平移，只转移参考帧临时副本与新帧，不重算底片。等待时禁落笔，最新请求胜出。若是已有 PTS 则复用原槽。新增时刻有 8 个槽，优先回收未被当前选择、笔迹和 redo 引用的槽。全部被引用时提示用户选择已有时刻或清空编辑，不能静默覆盖旧笔迹。基础样本不占这 8 个槽。
2. Ghost 以 40% 透明度显示选中帧经平移后的内容，按 G 开关，落笔时隐藏笔尖内部的鬼影，松手可关闭。照片缓存不变。Paint 选该帧，Erase 恢复该点 baseMap。画笔直径 4–320 工作像素，默认 96，feather 0–100%，默认 20%。圆形游标画出硬核与外圈，随指针捕获连续绘制，触控限制在舞台内。
3. 一笔记录 mode、稳定帧 id、半径 r、柔度 u、固定 seed、参考坐标折线和包围盒。对像素中心到折线的最小距离 d，若 d≥r 则跳过，d≤r(1−u) 或 u=0 则 α=1。其余取 `z=(r−d)/(ru)`，`α=z²(3−2z)`。按每条线段扫扩张 r 的包围盒，单点也画圆。相同像素用同一阈值，多次经过等效于取最大 α，不随事件频率加深。
4. **羽化只选帧**。用固定 8×8 Bayer 阈值表，从 [0] 逐级按四象限 [4B,4B+2 / 4B+3,4B+1] 生成，按 seed 平移表的 x、y 起点。若 `α>(rank+0.5)/64`，则把标签设为选帧或 baseMap，否则保留旧标签。只重绘脏矩形内变化的像素。软边近看可见点阵，100% 放大检查细发丝时可用硬边。例子是把第 72 帧跑鞋刷回桥面，边缘每一点要么来自鞋要么来自原桥面，点哪一点就显示对应的那一帧。不能用 Canvas globalAlpha 混成无法溯源的新颜色。
5. pointerup 提交一笔，pointercancel、Esc、失焦撤销未提交笔迹。历史用 strokes + cursor，新笔截断 redo。Undo/Redo 先在受影响包围盒恢复 baseMap，再按顺序重放与其相交的有效笔迹。轨迹用定点或 Float32 压缩，保留首末点和折角。达到历史预算时停止接收新笔并提示，不能丢掉已承诺的撤销。切对齐时对所有保留帧重新求位移并从底片重放。清空画面作为可撤销操作，另设明确确认的 “Discard history” 释放引用。

### 5.3 比较和 PNG

- Before 为当前固定的对比样本，街景默认 posterFrame，可从时间轴指定。以整数平移映射到相同参考系，After 为编辑成片。独立 DOM 滑块剪裁上层，拖动不触发画笔。比较时暂停 Ghost 和 Coverage，Inspect 只在 After 一侧取证。时间图模式关闭比较与画笔。返回 Photo 恢复选择。
- **工作尺寸 PNG** 直接取有效区域的成片 ImageData。**Source Time Map PNG** 取相同区域与 effectiveSourceFrameMap，按实际 `frameTimes[i]/duration` 在黑褐 #241B18、铜 #9B4F2B、金 #E6A447、象牙 #FFF2D1 之间分段线性映射，四舍五入到字节，alpha=255。界面显示首尾时码与当前标记，PNG 不带文字、框或 UI。地图颜色仅用于读图，精确时码以检查器为准。
- **高分辨率 PNG** 默认在原片允许时提供，最长边 1920、面积 2,073,600，低档最长边 1280、面积 921,600，不放大源文件。设新尺寸 W'、H'，sx=W'/w、sy=H'/h。将有效边界分别向内 ceil/floor，并与所有实际使用帧的 HD 边界相交，位移为 round(sx·dx)、round(sy·dy)。界面明确最终尺寸，平移裁切后可能略小于 1920×1080。每个 HD 点 (X,Y) 取工作标签 `map[floor((Y+0.5)/sy)·w+floor((X+0.5)/sx)]`。映射标签用最近邻，照片颜色从对应的 HD 原帧 (X−dx',Y−dy') 直接复制。时间图也用相同分辨率和标签，禁止把工作照片放大冒充 HD。
- 导出前冻结 job、帧时码、原 seek 目标、地图和裁切，检查涉及的每个槽都能重新读取。一次只解码一个被使用的帧，用原始 seek 目标，已知 PTS 必须匹配，无法验证的用户片显示时间精度限制。按帧扫描目标行，仅写标签相同的位置，统计每点写入一次，出现空洞或解码失败则取消 HD 并提供工作尺寸导出。HD 标签与工作图一致，因重新解码、缩放、位移取整，HD 字节无需等于工作预览。若缩放取整使额外帧边缘失效，进一步收窄共同有效矩形，两个 PNG 取同一范围。
- 导出独立预算按 HD 解码画布、读回、输出数组和编码画布合计 16W'H'，1080p 约 31.64 MiB，低档约 14.06 MiB。保留原栈和编辑快照，复用读回、分阶段释放，导出总应用预算桌面 144 MiB、低档 76 MiB，超预算降到工作尺寸。逐帧可取消，禁止并行导出。用 canvas.toBlob('image/png')，命名 timebrush-photo-WxH.png 和 timebrush-time-WxH.png。等待用户点击可见下载链接以兼容 Safari，释放旧 blob URL。取消、换片和编码错误不触发迟到下载，保留编辑。

## 6. 暗房工作台

### 1440×900 桌面基准

```text
┌ TimeBrush   Busy Street ▾   Stride Clone   Open local video     Local only    Export PNG ▾ ┐ 56
│ Inspect  Brush  Erase    Undo  Redo      Align ✓    Coverage 99.1%    Time map   Compare │ 44
├──────────────────────────────────────────────────────────────┬─────────────────────────────┤
│                                                              │ ORIGINAL SOURCE    ● Locked │
│      BEFORE           │            AFTER                     │ ┌─────────────────────────┐ │
│                       │                                      │ │     video frame     ⊞   │ │
│                       ◉     +                                │ └─────────────────────────┘ │
│                       │                                      │ 00:03.250    #06   412,351 │
│                       │                                      │ [ 1:1 detail ]   16/20    │
│                                                              │ Same spot over time        │
│      Click a pixel to see its source                         │ ▧ ▧ ▧ ▧ ▣ ▧ ▧ ▧ ▧ ▧  →     │
├──────────────────────────────────────────────────────────────┴─────────────────────────────┤
│ Paint frame  00:03.250    Ghost    Size ━━━●━━ 96 px   Feather ━●━━━━ 20%    [ ]          │
│ 00:00  ▥ ▥ ▥ ▥ ▥ ▥ ▥ │ ▥ ▥ ▥ ▥ ▥ ▥ ▥ ▥ ▥ ▥ ▥ ▥ ▥                               00:10  │ 144
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

以上读数仅示意。左右边距 20 px，中缝 16 px，右栏 320 px，左舞台可用宽 1064 px，垂直剩余 656 px，照片等比居中。面板按上下文切换，Inspect 下底栏保留胶片与时间，进入 Brush 再展开尺寸和柔度。小于 1000 px 将检查器放在舞台下方可折叠区域，保留时码和取景框。小于 680 px 工具条可横滑，导出与打开入口始终可达，触控目标至少 44 px。键盘焦点清晰，所有图标有可读名称，状态变化用 aria-live，数值控制可键入。

底色 #101112，面板 #1A1B1C，分隔线 #363636，主字 #F0ECE5，次字 #B4AFA6，焦点与活动标记 #E9AA53。系统无衬线 13–14 px，时码用 ui-monospace、tabular-nums。圆角 4 px、1 px 边线、克制阴影。照片以外保留中性色，无紫蓝渐变、发光或大面积遮罩。警告用图案和文字双标记。尊重 prefers-reduced-motion。

### 首屏三秒

| 相对导航时间目标 | 页面动作 |
| --- | --- |
| 0–350 ms | HTML 直接给出工作台、相对路径 poster 和尺寸，优先下载 JPEG，创建 Worker，同时读清单、选一种编码。首包 JS gzip 目标 ≤65 KiB |
| 350–1750 ms | 保持真实拥挤帧可见，显示 “Sampling 7/20” 等真实进度。同源小视频可先 fetch 单份 Blob 再本地 seek，避免 20 次网络 Range 往返。每帧到达时可开始参考帧准备。允许随时换片 |
| 1750–2550 ms | 对齐与合成，先准备好同裁切的原帧和底片，再替换 poster，消除几何跳动。默认对齐开、Inspect 开、其他叠层关 |
| 2550–3000 ms | 比较线用 400 ms 从全 Before 扫到全 After，保留边缘把手、提示 “Click a pixel to see its source”，右栏预选车轮下白线。减少动态时直接显示成片。用户先操作则取消自动动画 |

以上按冷缓存、25 Mbps 下行、40 ms RTT、前台桌面 Chromium、无 CPU 节流设计。分别记 navigationStart、poster、metadata、sampleDone、alignDone、plateReady、afterPaint、inspectReady。用两次 requestAnimationFrame 确认呈现。三秒指标是可检查的真实成片出现时间，不能用 poster 或进度动画替代。超过目标仍显示真实进度和取消入口。若实测不达标，优先检查视频大小、GOP、seek 和每阶段耗时，必要时用同一源重新验证更小的首屏采样集，不能替换成预制空街。

### 操作契约

| 动作 | 快捷键 | 稳定 data-testid |
| --- | --- | --- |
| 换片、导入或取消 | Cmd/Ctrl+O，Esc | demo-street、demo-stride、demo-blocked、open-video、file-input、drop-zone、cancel-job、status、error |
| 取证和锁定 | I，单击，Esc | stage、photo、inspect、source-frame、source-time、source-reticle、source-zoom、patch-strip、patch-{id} |
| 对齐、置信、时间图 | A、C、T | align、coverage、coverage-value、coverage-overlay、time-map、view-mode |
| 左右比较 | V，聚焦滑块后方向键 | compare、split、before、after |
| 选时刻、画笔及橡皮 | ←/→ 切样本，B、E、G、[、] | timeline、sample-{id}、brush-time、brush、erase、ghost、brush-size、feather |
| 撤销和重做 | Cmd/Ctrl+Z、Cmd/Ctrl+Shift+Z | undo、redo、clear-edits、discard-history |
| 下载 | Cmd/Ctrl+S 打开导出菜单 | export、export-size、export-photo、export-time-map、download、export-progress |

忽略输入框、可编辑区、IME 组合输入和按键重复引发的模式切换。Esc 依次取消当前笔迹、关闭弹层、解除锁定、取消运行中的任务。切模式先处理未提交笔迹，禁止按一次键同时换片和落笔。空格按住临时查看 Before，keyup 或窗口失焦恢复。

测试或录制模式按编译常量暴露只读 `window.__TIMEBRUSH__`。提供 `whenReady(job?)`、`snapshot()`（job、phase、源 id、尺寸、crop、帧时刻与时间类别、位移和质量、选择、锁定、警告占比、历史游标、预算与 timings）、`probe(x,y)`（底片/有效帧号、q、RGBA、源 RGBA、置信、支持数）、`hash(layer)`、`imageToClient(x,y)`。probe 的支持数可在单点按相同规则重算。返回拷贝和标量，禁止暴露可修改帧栈、注入结果或绕过交互。测试以真实控件驱动，等待 phase、job、时码和像素变化，禁止靠固定 sleep 判断完成。生产包检查全局不存在。

## 7. 实施顺序与验收

按下表顺序交付，每一步先用小数据验证，再进入下一步。真值只供测试进程读取。先做街景与可检查的空街，再做跑者，不等 UI 全部完成才检验效果。

| 步骤 | 产出与通过条件 |
| --- | --- |
| 1 | 建立脚本、静态骨架和素材生成器。执行 npm run demos，校验三段视频两种编码、帧号、掩码、体积和姿态。截取接触表人工检查视觉品质 |
| 2 | 打通媒体读取、预算、Worker 转移与取消。用数字帧号片验证三种浏览器的时间和方向。记录无头解码结果与每阶段时延 |
| 3 | 完成平移、选帧、来源图和置信图。通过下列数值测试，保存实际成片、差异图与最差误差位置。若街上有残影，先检查掩码、位移和支持数 |
| 4 | 实现首屏、比较、检查器、时间图和 Coverage。点中斑马线后，从同一原帧读回字节并核对方框。实测首屏预算 |
| 5 | 加入按需选帧、画笔、橡皮、历史和两种导出。用跑者画出四个可分辨的姿势，确认撤销、开关对齐及导出后来源仍一致 |
| 6 | npm run test、npm run e2e、npm run build。验收生产包子路径、真实浏览器和无网络上传。全部通过后执行 npm run capture，保留真实录制素材 |

### Vitest 与素材集成验收

- **预算和协议**。横竖屏、极窄图、4K、超长、NaN 时长、32 槽与低内存档算例。检查尺寸、峰值、所有地图的索引范围、transfer 后旧 buffer 分离和临时区释放。模拟慢 seek、乱序回调、用户换片、取消、导出时取消和槽 ID 回收。
- **平移**。用固定种子的细纹理、粗边、重复窗格及 20–35% 移动遮挡构造 100 对已知位移样本，覆盖 ±1、±4、±8、±16 与反方向。普通纹理有效匹配 ≥95%，已接受结果 L∞ 误差 p95≤1 px，街景样本要求 ≥95% 完全正确且无 >1 px 错配。平墙、单一条纹、切镜要求低质量或明确回退。断言有效矩形每一点逆映射合法，Off 恒为零，On 后招牌区域误差下降。
- **纯像素**。用 RGB 三元组构造逐通道中位数从未出现的反例，加入少数离群帧、平票和空间细线。逐点检查 `out[p]===raw[effective[p]][p−shift[effective[p]]]` 的四个字节，底片、刷入、软边、擦除、undo/redo 和导出均要求零违规。独立测试按源坐标读取，避免与生产函数共享错误。对均匀底色加轻微量化噪声，比较平滑前后四邻域标签不连续率及细线误差，确保标签改善且不损伤细节。
- **真实画质**。从实际 MP4 和 WebM 各解码 20 帧，使用与运行时一致的工作尺寸和色彩流程。把无人物背景按真值参考位移同尺寸渲染，按实际 crop 对齐。RGB MSE 为全部有效通道平方差均值，PSNR=10log₁₀(255²/MSE)，MSE=0 时为 +∞。SSIM 在 Y 上取 11×11、σ=1.5 高斯窗，C1=(0.01·255)²，C2=(0.03·255)²，按标准亮度与协方差公式求各有效窗均值。目标整图 PSNR≥32 dB、SSIM≥0.96，poster 前景区单独 PSNR≥29 dB，掩码内所选帧命中活动前景的比例 <1%。报告招牌、斑马线和脚部阴影局部截图，不能只凭全图均值放行。
- **置信**。稳定背景加 ±4 噪声误报 <1%，街景有效区警告 <3%。Blocked Corner 箱体向内缩 3 px 后召回 ≥90%，外部稳定区误报 <3%。静止路牌保持稳定，测试说明不可识别的情形。检查首尾时间集中、低支持、通过帧过少以及覆盖层开关不改变照片 hash。
- **笔迹与导出**。单点、快速斜线、跨边缘、重叠、同一路径不同事件密度、同 seed 重放、0/100% 柔度、erase、redo 分叉、取消半笔、额外帧槽耗尽。逐步核对地图与成片 hash。用小尺寸带坐标色块的 HD 源验证逆变换、裁切、全覆盖、时间色标端点和颜色来自 HD 帧。检查相同尺寸下两种 PNG 对齐且没有叠层。

### Playwright 与手工检查

1. Chromium、Firefox、WebKit 三个项目均从冷页面启动，收集 pageerror、console.error、失败请求和意外外部请求。要求零未处理异常、零意外请求。准备 favicon。显式覆盖 Chromium headless WebM 路径，另在安装的 Chrome 测 MP4。WebKit 测试不能替代真实 Safari，发布前在 macOS Safari、Chrome、Firefox 手动验证本地选择、拖放、高清下载和时码，记录版本及各自可解码的容器/编码。
2. 街景自动 ready，校验样本数、清晰度、真实画面变化以及前景区与真值的误差。拖动 split 到 0、50、100%，核对左右原帧和成片截图。切 Align 两次确认位移与重算恢复，切 Coverage、Time map 和 Blocked Corner 核对警告区域。从本地视频切回街景时检查无旧回调改图。
3. 在预先从真值确定的车轮检查点点击，断言原帧确实遮挡且选中来源无遮挡，核对毫秒文本、帧号、q、源面板实际像素、reticle 中心误差 ≤1 CSS px、时间条高亮及锁定。额外用含帧号色块的 CFR 测试片核对 seek 没有偏一帧。resize 和 DPR 2 下重复，覆盖边界点。
4. 切至 Stride，真实拖时间轴并用 pointer 连画四笔，每个推荐框的独立前景内部都有对应姿态。逐一检查手绘点来自各自帧。切换擦除、键盘撤销/重做、取消中途笔迹、关闭洋葱皮并核对前后 hash。任意非样本时刻再刷一笔，证明可以补取新帧。
5. 用 file chooser 和 DataTransfer 分别导入本机 MP4、WebM、可支持的 MOV，验证竖屏方向、长宽预算和降采样。坏文件、不支持编码和超限片要得到可恢复错误。选片后监听请求，不允许发送文件、像素、文件名或外部遥测。测试正在采样时换源、导出中换片和连续三次打开不同片段，观察对象 URL 与帧数组释放。
6. 下载 Photo 与 Source Time Map 的工作与 HD PNG，解码核对 MIME、尺寸、像素来源、色标、边界和无 UI。检查取消无残余下载。以 /timebrush/ 子路径托管 dist 做一次生产冒烟，确认 Worker、媒体和静态资源均能加载，调试入口不存在。
7. **性能单独验收**。记录 Mac 型号、内存、系统、浏览器、编码、w×h、N、缓存与网络条件。桌面 Chromium 前台 960×540×20，独立跑 20 次，报告中位数、p95 与最大值。Worker 从原帧齐备到返回地图的对齐加合成 p95 <1.5 s，街景冷启动到 afterPaint 且 inspectReady 的 p95 ≤3 s。主线程检查器更新 p95 ≤33 ms。用浏览器性能记录区分解码、计算、绘制、内存峰值和长任务。其他浏览器分别报告，不把单机结果外推。

### Step 3 · Video-as-Code 实拍清单

以已验收的 capture 构建在 1920×1080、DPR 1、100% 缩放、固定字体和浏览器版本下录制。Playwright 使用真实点击与指针移动，保留原速录屏和操作时间。需要精确剪辑时另存 PNG 关键帧与事件时间表，禁止靠加速片段声称达标。素材落在 .artifacts/capture/，仅使用内置或另行授权的本地片段。

| 文件前缀 | 从真实应用取得的画面 |
| --- | --- |
| 01-street-open | 冷启动完整录屏、带人车的首帧、实际进度、自动扫到空街和可操作时刻 |
| 02-street-proof | 原始 10 秒完整片、等间隔接触表、同裁切 Before / 50% split / After、无叠层高清空街 PNG |
| 03-provenance | 点车轮原位置，原帧切换、毫秒与方框特写、同一点时间条。至少再取一个不同时间来源的点 |
| 04-alignment | 同一招牌与地砖的 Off / On 近景、位移读数和真实切换过程 |
| 05-warning | Blocked Corner 的警告开关、静止路牌对照、置信说明，保留真实百分比 |
| 06-stride | 原跑者、干净桥面、四个时刻的 Ghost 与落笔、逐笔完成图、擦除及撤销重做、点击鞋子取证 |
| 07-export | 最终四连拍照片 PNG、同尺寸时间图 PNG、图例与下载交互、下载结果实际尺寸 |
| 08-local | 从本地拖入可公开素材到成片，画面只包含演示文件名，避免录入个人目录和系统通知 |

每组保存原始视频、关键截图、源素材哈希、构建版本、操作坐标与时刻、真实 timings 和导出尺寸到同名清单。交付前逐张检查光标、锁定方框、时码、裁切和脚下阴影。启动镜头必须来自实际浏览器，不能把生成器的背景真值剪进成片冒充处理结果。
