<p align="center">
  <img src="docs/pulse-archive.svg" width="104" alt="Pulse Archive">
</p>
<h1 align="center">Pulse Archive</h1>
<p align="center">Cytus II 非官方本地档案馆</p>
<p align="center">从一首歌打开谱面，跟着判定线看每个落点。切回剧情时间线，音乐继续播放。</p>
<p align="center">
  <a href="https://github.com/SOU0GH/cytus2/releases/latest"><strong>下载 Windows 版</strong></a> ·
  <a href="docs/local-library.md">安装与故障排查</a> ·
  <a href="https://github.com/SOU0GH/cytus2/releases">更新日志</a>
</p>

![Keep the torch 的 CHAOS 谱面，右侧可调整音符显示，底部可拖动进度](docs/screenshots/simulator.jpg)

## 三步启动

适用于 **Windows 10 / 11 x64**，建议预留 **20 GB** 空间。

1. 在[最新发布页](https://github.com/SOU0GH/cytus2/releases/latest)下载文件名以 `Windows-x64.zip` 结尾的启动包，完整解压到可写目录。
2. 打开 `Cytus2` 文件夹，把已有的 5.3.1 整包 APK 和 `Cytus2_AssetBundles.zip` 放在 `Start.cmd` 旁。已有解压好的曲包也可以直接放入 `AssetBundles` 文件夹。
3. 双击 **`Start.cmd`**，按提示准备环境。首次解包需要一些时间，浏览器打开后请保留命令窗口。关闭窗口即可停止服务。

启动包不含游戏资源。缺少资源时脚本会尝试联网下载，默认不校验游戏文件哈希。请仅使用可信且有权使用的资源，详见[免责声明](docs/local-library.md#免责声明)。

## 从哪里开始

| 听歌与看谱 | 阅读剧情 |
| --- | --- |
| ![音乐播放器和曲目列表](docs/screenshots/music-player.jpg) | ![剧情时间线和等级筛选](docs/screenshots/timeline.png) |
| 搜索曲名或作者，点曲目右侧的 **谱面**，选择难度。拖动波形定位片段，调整速度反复观看。 | 从 **时间线** 按等级或角色筛选 iM 帖子和 OS 日志，也可以按 **Ctrl + K** 搜索。 |
| **浏览素材** | **查找曲绘** |
| ![素材库分类](docs/screenshots/library.jpg) | ![在曲绘大图中搜索 neko001](docs/screenshots/library-search.jpg) |
| 打开 **素材库**，按分类预览图片、音频和视频，选中文件即可下载原件。 | 进入 **曲绘大图**，输入 `neko001` 等角色编号，再用方向键切换图片。 |

<details>
<summary>查看更多界面</summary>

| 角色档案 | iM 帖子 |
| --- | --- |
| ![PAFF 角色档案](docs/screenshots/character.png) | ![新曲发表](docs/screenshots/im.png) |
| **OS 聊天** | **剧情分支** |
| ![OS 聊天记录](docs/screenshots/os-chat.png) | ![分支路线](docs/screenshots/branch.png) |
| **跨页播放** | **选曲背景** |
| ![阅读时使用底部播放栏](docs/screenshots/music-timeline.jpg) | ![选曲背景影片](docs/screenshots/songselect.png) |

</details>

## 更新与迁移

关闭服务后，将新版 `Cytus2` 文件夹内的内容合并到原目录，再运行 `Start.cmd`。保留原有素材和缓存，通常无需重新解包。

首次成功启动后，可以移走根目录的 APK 和扩展曲包 ZIP。**请保留项目内部的 `.flac.zip` 和 `.wav.zip`**，播放器仍需读取它们。

---

基于 [kouhe3/cytus2](https://github.com/kouhe3/cytus2) 开发。Cytus II 及相关游戏素材的权利归各自权利人所有。
