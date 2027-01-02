# 本地素材库、音乐播放器与谱面模拟器

本分支扩展了上游的 React 阅读器。所有输入、索引和音频都在本机。
请只处理自己有权使用的游戏文件。无需向 GitHub 上传 APK、缓存、曲绘或曲目。

## Windows 一键安装

需要联网准备环境或资源时，脚本会询问本次是否允许使用代理。选 **1** 会按站点比较直连和已配置 HTTP 代理的小请求响应时间，选 **2** 仅直连。只读取 Windows 手动代理及代理环境变量，不改系统设置，不安装代理，不切换代理软件内的节点。没有可用代理时使用直连。响应快不保证大文件吞吐量更高，也不会改变浏览器下载 GitHub ZIP 的速度。

可通过环境变量 CYTUS2_PROXIES 补充受信任的 HTTP 代理地址（用分号分隔，格式为 http://主机:端口，不含账号密码）。不支持仅 SOCKS、PAC 或认证代理。无人值守时可显式设置 CYTUS2_PROXY_MODE 为 auto 或 direct。

导出时按逻辑处理器数和可用内存自动调节并发，最多 8 路。内存紧张时减少新任务，最低单路。在命令提示符中运行 `set CYTUS2_EXPORT_WORKERS=2` 后从同一窗口运行 `Start.cmd` 可限制为最多两路，设为 1 可串行排查。该设置不改变编码质量。

启动器优先检查项目环境、PATH 和 Windows Python 启动器。已有可用环境时跳过安装。缺少运行环境时，输入 **1** 自动补齐，或输入 **2** 查看官网地址并退出，自行安装后重新启动。无人值守可设置环境变量 `CYTUS2_ENV_MODE=auto`，设置为 `manual` 则缺环境时只显示说明。

手动安装请按提示补齐 [Python 3.12+ x64](https://www.python.org/downloads/windows/)、[Node.js 22.12+](https://nodejs.org/en/download)、[pnpm 12.15.0](https://pnpm.io/installation)、[FFmpeg 和 ffprobe](https://ffmpeg.org/download.html)，并加入 PATH。缺少 Python 库时，在项目根目录运行：

```bat
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r tools\requirements-win.txt
```

此选项仅控制运行环境。前端依赖、解包工具及游戏资源仍按原流程准备。

1. 用 Windows 10/11 x64 [下载本分支 ZIP](https://github.com/SOU0GH/cytus2/archive/refs/heads/feat/local-library-player.zip)，右键选择「全部解压」。建议放在 `D:\Cytus2` 这样的短路径，预留 20 GB 空间。不要在压缩包内直接运行。
2. 阅读下方[免责声明](#免责声明)，确认有权使用资源后双击 **Start.cmd**。首次运行会联网准备工具、检查文件、建立剧情和媒体库、生成曲目与谱面索引，最后编译网页。首次解包耗时较长，请看窗口进度，避免同时开两个启动窗口。
3. 浏览器自动打开后即可阅读剧情。从侧栏进入「音乐」，选择曲目，点击「谱面」选择难度，再点击播放。默认地址为 `http://127.0.0.1:5190/timeline`。若端口已占用，请以窗口显示的地址为准。
4. 关闭命令窗口即可停止服务。下次仍双击 **Start.cmd**，文件和构建结果齐全时会直接启动。成功启动一次后可以移走原始 APK 和扩展曲包下载 ZIP。请保留项目内的资源目录、缓存和音频存储文件（如 .flac.zip、.wav.zip）。普通启动不再检查源包。如需重新校验、导入新曲包或修复素材，请运行 Setup.cmd，这可能重新下载源包。新建索引时图片直接读取原文件，仅视频需要生成预览封面。

### 音频与磁盘占用

- 新安装默认保留游戏内的原始音频数据。网页播放、拖动和下载时，本机按需生成 FLAC 曲目或 WAV 音效，没有再次进行有损编码。首次打开未缓存的文件可能稍慢。最近播放的音频保存在 `build/library/playback/`，按最近使用顺序回收，目标上限 256 MiB。
- 素材库显示实际存储占用。复制路径指向本机的 `.flac.zip` 或 `.wav.zip`，其中包含原始音频和解码参数。需要常规音频文件时直接点网页的下载按钮。请保留 Python 环境和 FFmpeg。
- **旧版升级**　关闭旧服务，更新源码后运行一次 `Setup.cmd`。默认 5.3.1 安装会逐个验证旧音频，只有能逐字节还原的文件才会转换。转换期间额外预留 3 GB 左右存储空间，后续仍双击 `Start.cmd`。
- 网页构建成功后自动比对并移除 `cytus2_work/ab`、`media_bundles`、`uidata` 中与 APK 内容完全相同的副本。APK、扩展曲包、网页媒体和索引继续保留。若需要直接运行下方手动导出命令，先用 `Setup.cmd --keep-staging` 重新准备并保留中间文件。

### 资源检查与下载

脚本优先使用下列本地文件。两个资源相互独立，已经匹配的资源会跳过下载。

```text
cytus2/
├── Start.cmd
├── Setup.cmd
├── Cytus II_5.3.1.apk         ← 整包可以改名
├── Cytus2_AssetBundles.zip    ← 已有完整的下列目录就不需要 ZIP
└── AssetBundles/
    └── songdata_*.ab          ← 支持直接存放文件或使用 Unity 缓存目录
```

| 本地状态 | 启动时的处理 |
|---|---|
| 缺少 APK 或内容不符 | 从 [5play 下载页](https://5play.org/en/download/174811-cytus-2-5.3.1-mod-t-5play.html) 获取 5.3.1 修改版 APK，约 3.82 GB。其他文件名的旧版 APK 留在原处。 |
| 曲包缺失、损坏或版本不符 | 先从本地 ZIP 补齐。没有可用 ZIP 时下载 [OneDrive 扩展曲包](https://1drv.ms/u/c/8d9f242cc5ad1470/IQABbuV0Sev4TYcai5a0_Ql0AXEy3JeNWKvGgablMd28ans)，约 744 MB，只替换未通过校验的曲包。 |
| 完整且版本匹配 | 复用本地资源。第一次检查会读取文件计算 SHA-256，后续按文件大小、修改时间和文件标识复用校验记录。 |

5play 提供第三方修改版 APK。每次下载或续传前，脚本会核对页面公布的 SHA-256，按页面倒计时等待，再使用临时下载地址。文件下载完成后会重新计算 SHA-256，与项目预设值比对。校验值一致仅表示文件与指定版本匹配。

APK 和 321 个曲包按内容匹配。曲包 ZIP 只提取清单中的文件。脚本读取 APK 中的资源，不安装安卓应用。遇到同名旧文件，会在新文件校验通过后将旧文件移至 `.local\oneclick\backups\`。切换已安装的数据版本时，原导出目录也会移入备份，请预留额外空间。

### 本地模式与故障排查

在解压目录地址栏输入 `cmd` 并回车，即可在该目录执行下列命令。

- **只使用自己的游戏文件**　把整包或同一版本的全套拆分 APK 放到根目录，曲包可选。首次和以后都运行 `Start.cmd --local`，跳过 5play 和 OneDrive。工具和依赖首次安装仍可能联网。与自动下载模式切换时建议使用另一份源码目录。
- **网络中断或限流**　重新双击 `Start.cmd`。下载进度保存在 `.local\oneclick\*.part`，服务器支持续传时会接着下载。若提示 401、403、404 或持续限流，可通过上表链接手动下载，把文件按上图放好再试。无法访问分享时请联系维护者。
- **只校验和补齐资源**　运行 `Setup.cmd --check`。此命令会下载缺失或不匹配的资源，完成后退出。
- **源码更新或索引异常**　关闭服务后双击 `Setup.cmd`，重新执行安装与构建，结束后自动打开网页。`Setup.cmd --setup-only` 完成后不打开网页。
- **检查失败**　查看窗口提示和 `.local\oneclick\setup.log`。首次安装会准备 uv、Python、UnityPy、Pillow、Node.js、pnpm、FFmpeg 与 Il2CppDumper。依赖和缓存位于 `.local\oneclick\`、`web\node_modules\`，输出位于 `cytus2_work\`、`viewer\public\media\`、`build\`。

### 下载与解包进度

启动时会优先复用有效的本地环境。uv 下载失败会尝试清华和阿里云镜像，Python 依赖和前端依赖也支持自动换源。支持分段的较大工具包默认使用 4 路下载，失败后回退到单路。工具包通过固定哈希校验后才会安装。

安装窗口显示当前步骤。APK 提取按字节计算进度，同时列出文件数。贴图、曲目和索引等按处理数量计算，每个阶段单独计数。子进程超过 3 秒没有报告进度时会显示已用时间，详细输出见 `.local\oneclick\setup.log`。

APK 和扩展曲包 ZIP 会先请求一个 4 MiB 分段。支持分段时默认从 8 路开始，按实测吞吐量尝试 16 和 32 路。提速不足 5% 时退回上一档。不支持分段、分段异常或限流时回退单路。保留 .local/oneclick 中的 .part 文件即可继续下载。若服务器完全忽略 Range 请求，则只能从头下载。最终仍校验资源完整性。

如需手动换源，可在启动前设置以下环境变量。使用受信任的 HTTPS 镜像。

| 变量 | 用途 |
| --- | --- |
| `CYTUS2_THREADS` | 工具包并发 1 至 8 路。显式设置时也作为资源下载的默认上限 |
| `CYTUS2_DOWNLOAD_THREADS` | 单独设置 APK 和扩展包 ZIP 的并发上限（1 至 32），设为 1 仅单路 |
| `CYTUS2_UV_MIRROR` | uv 下载镜像根地址，如 `https://pypi.tuna.tsinghua.edu.cn` |
| `CYTUS2_PYPI` | Python 包索引，如 `https://pypi.tuna.tsinghua.edu.cn/simple` |
| `UV_PYTHON_INSTALL_MIRROR` | uv 支持的 Python 运行时镜像 |
| `CYTUS2_NPM` | 前端依赖源，如 `https://registry.npmmirror.com` |
| `CYTUS2_GITHUB_PROXY` | GitHub 工具压缩包的备用下载前缀，需支持在前缀后追加完整 URL |

## 免责声明

本项目是独立维护的非官方工具，供个人在本机阅读剧情、查阅谱面和管理有权使用的素材。项目与 Rayark 等权利方无隶属或代言关系。游戏名称、商标、程序、音乐、谱面、美术及剧情等内容的权利归各自权利人。仓库的源码许可不授予游戏内容的使用或再分发权。

默认启动流程可能连接 5play 及其文件服务器、维护者提供的 OneDrive 分享和第三方工具下载站点。请仅在已获得相应授权时下载和使用资源，勿擅自转载、公开托管或用于商业用途。分享链接可能失效、限流或调整访问权限。运行前请备份重要文件，尤其是自行修改过的素材与导出目录。

若权利人对链接或内容有异议，请联系[仓库维护者](https://github.com/SOU0GH)，提供相关页面、内容说明和可核实的权属信息，便于维护者核查处理。请勿在公开反馈中附上个人证件、账号凭据或游戏资源文件。

## 手动安装

以下命令供开发者和其他平台参考。已运行 Windows 一键安装的用户可跳过本节。

### 准备输入

在仓库根目录执行命令。需要 Python 3.12、uv、Node.js、pnpm，以及 PATH 中的 FFmpeg。
下例使用 Bash 或 PowerShell 均可执行的单行命令。将示例路径换成自己的本地文件路径。

```bash
uv sync
uv run python tools/local_library.py --apk "/path/to/game.apk"
```

`--apk` 只把 `assets/assetpack/*.ab` 放到 `cytus2_work/ab/`。如有多个分包，可在同一条命令中重复传入 `--apk`。
已有该目录时可跳过。完整剧情建库还需要 `cytus2_work/media_bundles/` 中的资源包及拼接后的 `sharedassets0.assets`，以及由 Il2CppDumper 生成的 `cytus2_work/il2cppdumper/dump.cs`。Windows 脚本自动准备这些输入。已有 `build/spa/` 和 `build/db/song.jsonl` 时也可跳过下方的数据库构建。

```bash
cd cytus2_work
uv run --project .. python dump_all.py
cd ..
uv run python -m cytus2db build --out build/ --input cytus2_work
```

## 导入音乐

可选地将自己设备上的额外曲包放在仓库根目录的 `AssetBundles/`。支持两种布局。

```text
AssetBundles/songdata_<编号>.ab
AssetBundles/songdata_<编号>.ab/<缓存名>.ab
```

```bash
uv run --with pillow python tools/local_library.py --import-songs
uv run python tools/chart_library.py
```

- 读取 `cytus2_work/ab/`、`cytus2_work/media_bundles/` 和 `AssetBundles/`。同名曲包按上述顺序取最后一个来源。同一个缓存目录中选修改时间最新的包。
- 将 AudioClip 解码到 `viewer/public/media/audio/tracks/`，以 FLAC 保存。不会提升原音频音质。仅含谱面或文本的包不会产生音轨。同一首歌的不同音轨可能分别出现。
- 从本机数据库补全曲名和作者。优先使用上游的 `viewer/public/media/manifest.json`，也支持环境变量 `CYTUS2_MEDIA_DIR` 指定的绝对路径。没有封面也可以播放。
- 已存在的同名输出会复用。更换游戏版本时建议使用新的检出目录，以免混用旧的音轨、解包文件和数据库。预留足够磁盘空间，完整处理可能占用数十 GB。

### 按曲包播放

网站启动后，在侧栏打开「音乐播放器」，点 **AssetBundles** 可以只播放额外曲包。点「播放队列」查看当前顺序。切换到剧情页后，点底部的曲名可以回到播放器。

![按 AssetBundles 筛选音乐并开始播放](screenshots/music-player.jpg)

## 谱面模拟器

使用一键安装时，第六步会自动从曲包读取谱面并匹配本地音轨。升级旧版时可保留原有 APK、曲包和导出目录，更新源码后重跑 `Setup.cmd`。手动更新素材索引后，也要重新运行 `uv run python tools/chart_library.py`，确保音轨和图集编号匹配，再重启网页服务。

- 从侧栏的「谱面模拟器」、音乐列表中的「谱面」或难度详情页进入。只有能匹配到谱面的录音才有入口。可以搜索歌名、作者或编号，点击难度进行切换。
- 预览帧会标明所在时间。点击画面或播放按钮开始，拖动时间轴可以跳转。柱高表示音符密度。播放器右侧可以切换全屏，播放时静置约两秒隐藏控件，移动鼠标可恢复。焦点在画面时，空格切换播放和暂停，左右方向键跳转五秒。
- 同一录音切换难度时延续播放进度，换录音从零开始。音频是计时基准，BPM 显示谱面当前位置的原始速度。预显按实际秒数设置，调整它不会改变命中时刻。音画偏移为正时，画面提前。
- 「画面」中的外观和音画偏移在本机浏览器内全局生效。音乐倍速、预显和调试选项按谱面分别记忆。「重置本谱面」只重置当前谱面的独立设置，「重置全部」会同时清除全局及其他谱面设置。
- 「调试」可查看下一音符的数据、音符编号、扫描页及时间轴上的页界线，支持按类型显隐和下载本地谱面 JSON。筛选只改变显示，自动演奏计数仍包含所有音符。
- 「谱面演出」默认开启。它按音频进度执行本地谱面的停线、位置偏移、界面显隐、淡入淡出和文字指令。「跳转演出片段」可直达紫色标记处。「调试」可以逐个时刻查看指令、参数及界面状态。
- 音符演出读取本机动画的关键帧、原始锚点与循环设置。长按的按键、背光和火焰按各自周期播放，命中后切换至结束片段。若索引缺少动画数据，可重跑 `Setup.cmd` 补齐。
- 在选曲窗口打开「特殊谱面」筛选，带 ✦ 的难度包含特殊位置或演出指令。开启「减弱闪烁」可降低快速显隐和命中特效的对比度。
- 普通长按使用分段轨道。跨页长按使用贯穿扫线区域的轨道，按键固定在触发位置。接触点随扫线移动，外环显示持续进度。长按在尾点时计入已完成音符。
- 画面按游戏内自动演奏的样式绘制界面：左上暂停键，顶部中央连击数与点阵双翼、COMBO 标签，右上七位分数，左下曲名，右下难度标签，上下边界刻度虚线与底部进度条。分数按当前位置累计 90 万分判定分与 10 万分连击分（自动演奏全部按完美计）。
- 音符完成时连击数跳动、分数对应数位放大回落。连击数与分数使用本机素材库的 Electrolize 字体，中日文曲名回退到 Noto Sans CJK，缺少字体时使用系统字体。曲绘、音频和可用的图集来自本地索引，音频频谱由网页呈现。

可直接跳到两首测试曲的演出。自动演奏使用当前浏览器记住的倍速。

- 《Body Talk》CRASH 约 0:54，彩色箭头与持续拖链。[打开](http://127.0.0.1:5190/simulator?song=paff001_000&diff=Crash&at=54.06)
- 《Who Am I?》GLITCH 约 1:46，提示文字变化及界面显隐。[打开](http://127.0.0.1:5190/simulator?song=paff001_016&diff=Glitch&at=106.667)

《KANATA》HARD 可以对照两类长按的画面。[普通长按](http://127.0.0.1:5190/simulator?song=paff001_003&diff=Hard&at=46.85) · [跨页长按](http://127.0.0.1:5190/simulator?song=paff001_003&diff=Hard&at=139.85)

普通点击在预显区间内从淡圈逐步亮起。扫线接触时触发粒子，判定文字随后出现，在粒子减弱后淡出。[《KANATA》HARD 单点片段](http://127.0.0.1:5190/simulator?song=paff001_003&diff=Hard&at=10.30)

《KANATA》HARD 约 1:13 和 1:24 可以查看跨页轨道、长按光效与扫线之间的斜纹，以及进度环的亮色端点。[跨页长按](http://127.0.0.1:5190/simulator?song=paff001_003&diff=Hard&at=73.30) · [普通长按](http://127.0.0.1:5190/simulator?song=paff001_003&diff=Hard&at=84.05)

谱面索引和每张谱面位于 `build/library/charts/`，属于本地构建产物。未导入的曲包、缺失的录音和未匹配的谱面会列在索引的 `missing` 字段中。

界面演出对齐用到的原始数据由 `uv run python tools/simulator_data.py` 导出到 `build/library/ui/`（网页从 `/library-data/ui/<name>.json` 读取）：`animations.json` 收录对象归档里的全部 AnimationClip，精灵序列写成 `[时间, 精灵名, 素材编号]`，透明度、缩放、位置等浮点曲线写成关键帧；`scene.json` 是玩法场景（`level5` 等）的 HUD 层级，含锚点、尺寸、文本、精灵引用和 `BoudaryLine` 等材质的平铺参数；`constants.json` 是从 `dump.cs` 摘出的 Combo、ComboFX、BoundaryLinesView、ScoreView 等类的常量。

## 补充素材（可选）

已有分类目录时可直接执行本节最后的索引命令。需要从本地 APK 导出其他素材时，先完成上面的输入准备，再执行下列命令。多个资源分包可重复传入 `--apk`。

```bash
uv run --with pillow python tools/library_assets.py --apk "/path/to/game.apk"
uv run --with pillow python tools/local_library.py
uv run python tools/chart_library.py
```

第一个脚本将 Unity 数据文件暂存到 `cytus2_work/uidata/`，并从本地数据及已准备的包中提取曲绘、贴图、视频、音效、动图、文本、安卓资源、原始数据、字体、模型、图集切片和对象归档。它会重建本地的 `13 Unity 对象数据/objects.zip`。无法解析的对象会输出警告。导出结果依游戏版本、输入和可解码对象而定，与上游剧情媒体导出相互独立。

第二个脚本按 [目录映射](../tools/library_layout.json) 扫描素材并生成 `build/library/index.json` 和缩略图。索引中的编号和分类名是逻辑路径，供谱面、音效和贴图引用。

| 目录 | 内容 |
| --- | --- |
| `viewer/public/media/audio/tracks/`、`audio/sound/effects/` | 曲目和打击音效 |
| `viewer/public/media/song-covers/original/`、`videos/supplemental/` | 原尺寸曲绘和补充影片 |
| `viewer/public/media/graphics/`、`fonts/` | 贴图、图集切片、动图和字体 |
| `cytus2_work/resources/` | 文本配置、安卓资源、原始文件、模型、Unity 对象、清单及说明 |

仅有旧目录的安装仍可读取原布局。可选的 `cytus2_work/resources/文件清单.csv` 为 UTF-8，首行是表头，依次包含相对路径、字节、来源文件、类型、原名。缺少清单也能索引。已有清单保留原有顺序，实际文件大小从磁盘读取。请勿在这些分类中存放私密文件。

## 打开网站

```bash
cd web
pnpm install --frozen-lockfile
pnpm dev
```

- [音乐播放器](http://127.0.0.1:5190/music) 可搜索曲名、作者或编号，按曲包筛选，查看 AssetBundles、收藏和播放队列。收藏保存在当前浏览器的本地存储。刷新页面后播放队列会清空。
- [素材库](http://127.0.0.1:5190/library) 支持搜索、筛选和预览。大型文本仅预览开头。未支持的格式可以下载后查看。
- 更新素材后重建索引，重启开发服务器并刷新页面。预览构建可用 `pnpm build` 后执行 `pnpm preview --port 5190`。需要 Vite 插件提供本地文件接口，单独托管 dist 不会提供媒体。请保持默认的本机访问范围。

### 查找曲绘

在「素材库」打开「曲绘大图」并搜索角色编号，例如 `neko001`。如果没有这类素材，请先确认本地分类目录中已有文件，再重新生成索引并重启服务。

![按角色编号筛选本地曲绘](screenshots/library-search.jpg)

## 检查

```bash
uv run --with pytest python -m pytest -q tests/test_local_library.py tests/test_chart_library.py tests/test_windows_setup.py
cd web
pnpm check:i18n
pnpm check:charts
pnpm build
```

以上测试可使用合成数据。在已完成导入的机器上，从 `web/` 执行 `node scripts/check-charts.mjs --local`，还可以检查每个难度的录音、音符时间、扫线位置以及尾音是否超出录音。提交前检查 `git diff --cached --name-only`，不要强制添加被忽略的本地文件。
