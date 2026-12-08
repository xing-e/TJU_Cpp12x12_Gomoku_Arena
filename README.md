<div align="center">
  <img src="assets/gomoku-256.png" width="112" alt="五子棋算法对战台图标" />
  <h1>Tongji C++ 12×12 五子棋算法对战台</h1>
  <p>面向 C++ 五子棋课程作业的可视化实验平台：真实编译、实时对局、算法排位赛、逐手复盘、残局分支。</p>
  <p>
    <img alt="Version" src="https://img.shields.io/badge/version-1.4.1-24594a?style=flat-square" />
    <img alt="Windows" src="https://img.shields.io/badge/Windows-10%2F11-24594a?style=flat-square" />
    <img alt="Node.js" src="https://img.shields.io/badge/Node.js-22%2B-24594a?style=flat-square" />
    <img alt="C++" src="https://img.shields.io/badge/C%2B%2B-17-c6a96b?style=flat-square" />
    <img alt="Dependencies" src="https://img.shields.io/badge/npm_dependencies-0-c6a96b?style=flat-square" />
  </p>
  <p>
    <a href="https://github.com/xing-e/Tongji_Cpp12x12_Gomoku_Arena/releases/latest/download/Tongji_Gomoku_Arena_Windows.zip"><strong>下载完整压缩包</strong></a>
    ·
    <a href="#快速开始">快速开始</a>
    ·
    <a href="docs/PROTOCOL.md">通信协议</a>
    ·
    <a href="docs/API.md">HTTP API</a>
  </p>
</div>

![五子棋算法对战台界面](docs/preview.png)

## 项目简介

本项目是 **同济大学（Tongji University）2026 五子棋程序设计大项目** 的本地算法对战与调试工具。它不替代在线评测，而是把 `stdin/stdout` 大脑程序的每一步变成可观察、可回放、可分支的实验。

项目内置两份可直接使用的算法：课程参考实现 **DSsBrain**（单文件 C++17），以及 GPL-3.0 开源引擎 **Rapfi 250615**（12×12 经典估值）。同时支持导入任意符合协议的单文件 C++ 算法。服务端在本机调用 `g++` 真实编译并启动独立算法进程，不伪造落子结果。

除了单局对战，它还能把多个算法放进同一场**循环赛排位**：两两对阵、黑白各半、胜 3 平 1 负 0，用来回答“新版到底强了多少”这个问题。

- **零 npm 依赖**：只需 Node.js 22+ 与支持 C++17 的 `g++`。
- **三种对局模式**：人机对局、双算法对局，以及两名真人共用同一设备轮流落子的本地双人对局。
- **真实算法对局**：人机对局、两个不同算法对局、同一算法自对弈。
- **算法排位赛**：把多个算法放进同一场循环赛，两两对阵、每对局数黑白各半，按胜 3 分 / 平 1 分 / 负 0 分实时排名；支持 **1–4 场同时进行**（可随时调整）并给出预计剩余时间；赛事进行中也能追加算法（可直接在排位赛界面现场上传）。
- **完整复盘**：逐手棋盘、耗时、累计时间、算法 DEBUG 事件。
- **可读归档**：历史页可按关键词、模式、结果与参与算法叠加筛选；“导出下列对局”生成缩进排版的 JSON，含对局编号、黑白方算法名称与逐手 `BLACK/WHITE r c` 记录，可直接回导。
- **按筛选清理**：“删除下列对局”可批量删除当前列表命中的记录，删除前自动在 `data/backups/` 生成完整备份。
- **算法学习页**：六节 C++ 教学，从棋盘表示、评估函数、α-β 剪枝、Zobrist 置换表，到接入本平台的协议细节；代码可一键复制。
- **算法库管理**：导入时可为算法命名；每个算法都能一键下载源码副本；本地导入的算法可删除，两个内置算法（DSsBrain、Rapfi）受保护。
- **从任意手分支**：保留原局，替换算法或改为人机，再开一局。
- **本地持久化**：对局自动保存并分配编号（`G0001` 起），可导出可读 JSON、导入日志、删除记录。

> 本仓库是一个独立的五子棋项目，不是上游黑白棋代码的规则分支。

## 快速开始

### 方式一：Windows 一键启动（推荐）

1. 安装 [Node.js 22+](https://nodejs.org/) 与 MinGW-w64 `g++`，确保 `node`、`g++` 均可用。
2. 到 [Releases](https://github.com/xing-e/Tongji_Cpp12x12_Gomoku_Arena/releases/latest) 下载 **`Tongji_Gomoku_Arena_Windows.zip`**（约 9 MB，含启动器、服务端、网页与两个内置算法），解压到任意目录。
3. 双击解压目录中的 **`GomokuArena.exe`**。

> **不要只下载 `GomokuArena.exe`。** 它只是一个启动器，需要读取同目录的 `server.js`、`public/`、`examples/`、`builtin/` 才能工作；单独移动会提示“未找到 server.js”。源码方式可 `git clone` 整个仓库，等效于压缩包内容。

启动器会：

- 先检查 `4173` 起 11 个端口上有没有**同一份项目**在运行（健康检查会返回项目路径）：有则直接打开网页。
- 若 `4173` 被**别的程序或旧的解压副本**占着，自动顺延到 `4174`～`4184` 的空闲端口启动，并打开正确的那个地址，不会再把旧界面当成新版。
- 否则隐藏启动 `node server.js`，等待健康检查通过后打开默认浏览器；服务输出写入 `runtime/server.log`。
- 缺少 Node.js、`server.js`，或端口全被占用时，给出明确错误提示。

> 如果你之前解压过旧版本（例如 `Downloads\TJU_Gomoku_Arena_Windows`），那个目录里的服务可能还占着 `4173`。此时新版会自动开到 `4174`，浏览器地址栏会显示真实端口。想彻底清理：任务管理器（以管理员身份打开）结束占用 4173 的 `node.exe`，之后新版就会回到 `4173`。

首次打开算法页时会自动编译 `examples/DSsBrain.cpp`，可能需要数秒；`Rapfi 250615` 是预编译引擎，无需编译即可使用。

### 首次运行：SmartScreen 提示

`GomokuArena.exe` **没有代码签名证书**，所以 Windows 从网上下载的 zip 解压后，双击时通常会出现蓝色的“Windows 已保护你的电脑 / SmartScreen”。这不是病毒，而是“文件带着网络来源标记且发布者未知”。

三种处理方式，任选其一：

1. **继续运行**：点“更多信息”→“仍要运行”。只需一次，之后不再提示。
2. **解除文件锁定**：右键 `GomokuArena.exe` → 属性 → 底部勾选“解除锁定”→“确定”；或在 PowerShell 执行 `Unblock-File .\GomokuArena.exe`，来源标记被清除后不再触发。
3. **完全绕开 exe**：双击同目录的 **`启动对战台.bat`**（会自动挑选空闲端口），或在命令行执行 `npm start`。启动器只是方便打开浏览器，功能与脚本完全等价。

> 想在分发层面彻底消除该提示，只能购买代码签名证书（OV/EV）并对 exe 签名，这一步无法用技术手段免费替代。`launcher/build.sh` 已预留签名步骤：设置 `SIGN_CERT`（.pfx 路径）与 `SIGN_PASSWORD` 后重新构建，会自动调用 `signtool` 签名并校验。

### 方式二：命令行启动

```bash
git clone https://github.com/xing-e/Tongji_Cpp12x12_Gomoku_Arena.git
cd Tongji_Cpp12x12_Gomoku_Arena
npm start
```

然后访问 <http://127.0.0.1:4173>。

项目没有第三方 npm 依赖，**不需要执行 `npm install`**。也可直接运行：

```bash
node server.js
# 自定义端口
PORT=4180 node server.js
```

### 运行要求

| 用途 | 要求 |
|---|---|
| 网页与本地对战 | Windows 10/11 x64；Node.js 22 或更高；Chrome、Edge 等现代浏览器 |
| 编译导入的算法 | MinGW-w64 `g++`，支持 `-std=c++17` |
| 提交在线评测 | 以课程 PDF 为准：Linux x86_64 / Docker、C++17、`-O2` |

GitHub Pages 无法运行本项目，因为对局服务需要本机 Node.js、编译器和子进程能力。

## 使用说明

### 人机对局

1. 在“对局工作台”选择“人机对局”。
2. 选择执黑或执白。
3. 算法方默认使用内置 DSsBrain，也可以换成 Rapfi 或导入自己的 `.cpp`。
4. 点击棋盘落子；算法应手后会显示坐标、单手耗时和累计耗时。

### 双人对局

1. 切换到“双人对局”，无需导入算法。
2. 黑方先行，两位玩家在同一棋盘上轮流点击落子。
3. 每手都会记录落子方、坐标与用时；终局自动判胜并保存到历史。
4. 支持“当前行棋方认输”，也支持从任意一手创建双人残局继续。

### 算法对局

1. 切换到“算法对局”。
2. 为黑方和白方分别选择算法；只有一份算法时可直接自对弈。
3. 点击“开始算法对局”，再使用“连续对局”让双方自动走完；也可逐手推进。
4. 支持交换黑白，便于检查先手偏差。

### 算法排位赛

1. 在“排位赛”页点击右上角 **新建排位赛**，填写赛事名称、每对算法对局数（2/4/6/8/10，黑白各半）与**同时进行场数**（1–4），勾选参赛算法。
2. 创建后立即开赛：后台按设定的并行场数两两对阵，每局都是真实的 C++ 进程对弈，可随时离开页面。
3. **并行场数**可在赛事页面用 `− / +` 随时调整：调高会立刻补开新场次；调低不会打断正在下的对局，等它们打完当前场次后按新数量继续。并行越高越吃 CPU，单场速度可能略降。
4. 进度条右侧会显示**预计剩余时间**与“已完成 x/y 局 · 平均每局 …”，估算依据本赛事已完成对局的实测耗时，刚开赛时显示“计算中”。
5. 积分规则与作业一致：**胜 3 分、平 1 分、负 0 分**；积分相同依次比较胜场、局分净胜、名称。
6. 赛事进行中可随时在右侧“加入并生成对阵”追加算法，新算法会与所有既有算法补赛；也可直接“上传新算法加入”，编译成功后自动入赛并加入算法库。
7. 支持暂停 / 继续：暂停在当前这一局结束后生效，恢复时从该对尚未打完的局次继续。
8. **点算法名**：积分榜和对阵明细里的算法名都可点击，点一下只显示该算法在本赛事的全部对局，再点“显示全部”回到完整列表。
9. **管理算法**：右上“管理算法”可把某个算法移出赛事；移出后它在本赛事的全部对阵从积分榜撤销，对局本身仍留在历史与复盘里，算法库不受影响。
10. **重试异常对阵**：某场因算法进程意外退出等原因标为“异常中断”时，该行右侧会出现“重试”按钮；确认后撤销这场已下的成绩、整场重新开赛，积分榜同步回退。
11. 对阵明细里每一局都是可点击的复盘入口，标签直接写明由哪一方获胜（如 `第 1 局 左方胜 黑`、`第 2 局 右方胜 白`、`第 3 局 和棋`），左右方对应本行左边/右边的算法；积分榜“最近一局”也可直接复盘。
12. 每局都会带上赛事标记写入历史，可在历史页按算法筛选后批量导出或删除。

### 导入算法

- 支持 `.cpp`、`.cc`、`.cxx` 单文件，最大 1 MiB。
- 服务端使用 `g++ -O2 -std=c++17` 编译；编译失败会在弹窗中显示完整诊断。
- 编译时限为 **3 分钟（180 秒）**，超时会终止编译器进程树并返回 `COMPILE_TIMEOUT`。
- 导入前会弹出命名窗口，名称用于算法库、对局记录、排位赛积分榜与导出文件；原始文件名会保留，卡片右侧的下载按钮可取回源码副本（`GET /api/algorithms/:id/source`）。
- 同一场排位赛内不允许出现两个同名算法，重名时请先在上传阶段命名区分。
- 算法库卡片右侧提供删除按钮；两个内置算法不可删除，正在对局中使用的算法需先结束对局。
- 算法必须实现 `START / PLACE / TURN / END` 协议，详见 [通信协议](docs/PROTOCOL.md)。

### 残局、日志与复盘

- “导入残局 / 日志”支持本工具导出的可读 JSON（单局或整个历史文件，可一次导入多局）、旧版导出 JSON、坐标文本与 `BLACK/WHITE`、`PLACE/TURN` 日志。
- 导出的 `记录` 可直接粘贴到导入框；行首的 `1.` 手数编号会自动忽略。
- 导入后可用时间轴、上一步/下一步、自动播放逐手查看。
- 对局记录保留单手与累计耗时，右侧“事件”页显示算法 DEBUG 与异常。
- 历史页可对任意记录点击“复盘”或“残局”。
- 历史筛选支持关键词、模式、结果与**参与算法**四个维度，条件可任意叠加；右上“导出下列对局”按钮会按当前列表原样导出（按钮上显示命中局数），不再局限于某个算法或全部历史。
- 导出文件为 2 空格缩进的 JSON：每条对局包含 `对局编号`、`标题`、`黑方`/`白方`（类型、名称、算法 ID）、`结果`、`记录` 等字段，`记录` 形如 `1. BLACK 4 4`，便于直接阅读与回导。
- 旁边的“删除下列对局”按钮按同一筛选批量删除，删除前二次确认并自动写入 `data/backups/` 完整备份；没有任何筛选条件时需额外确认才会清空全部历史。

### 从任意手创建分支

1. 在时间轴定位到想保留的第 N 手。
2. 点击“从当前这一手创建分支”。
3. 重新选择人机 / 算法 / 双人模式、执子颜色或算法版本。
4. 新分支拥有独立 ID 与父子关系，父局完整保留。

分支会在新算法进程中重放历史。由于协议没有“强制写入己方历史着法”的命令，算法必须能重现自己过去的选点；不一致会返回 `SYNC_MISMATCH`，不会在不一致的棋盘上继续。

### 算法学习

导航最右侧的 **算法学习** 是一组可直接照着写代码的短课，面向“知道规则但没写过博弈搜索”的场景：

| 节 | 内容 | 关键产物 |
|---|---|---|
| 01 | 棋盘表示与候选点 | `int8_t cell[12][12]`、胜负判定、半径 2 候选点 |
| 02 | 评估函数与棋型打分 | 五连/活四/冲四/活三打分表，逐线扫描 + 攻防权重 |
| 03 | Minimax 与 α-β 剪枝 | `alphaBeta()`、`orderMoves()`、剪枝示意图、迭代加深 |
| 04 | Zobrist 哈希与置换表 | 增量哈希、EXACT/LOWER/UPPER 条目、查表规则 |
| 05 | 把算法接进对战台 | `START / PLACE / TURN / END` 主循环、flush 与超时兜底 |
| 06 | 用排位赛调算法 | 对照实验设计、复盘定位崩盘手、常见调参误区 |

- 每节都有可直接复制的 C++ 片段（右上角“复制”），以及“想一想”小节帮助自查理解。
- 顶部搜索框可按关键词过滤课程（如 `剪枝`、`评估`、`协议`）。
- 支持深链：`#learn&lesson=alphabeta` 可直接打开某一节。

### 数据位置

| 路径 | 内容 | 是否提交到 Git |
|---|---|---|
| `data/history.json` | 历史对局与下一对局编号 | 否，首次运行自动创建 |
| `data/backups/` | 批量删除前的完整对局备份 | 否，删除时自动创建 |
| `data/algorithms.json` | 算法注册信息 | 否，自动重建 |
| `runtime/algorithms/` | 上传源码与编译产物 | 否 |
| `runtime/server.log` | 启动器服务日志 | 否 |

当前仓库发布状态为**空历史、仅两个内置算法（DSsBrain、Rapfi 250615）**。删除 `data/` 或 `runtime/` 后重新启动，内置算法会自动恢复。

## 内置算法 DSsBrain

`examples/DSsBrain.cpp` 是单文件 C++17 实现，主要特点：

- 将棋盘拆成 54 条极大线，以三进制编码增量维护棋型分值。
- 迭代加深 + Alpha–Beta + 置换表 + 着法排序 + 强制挡四。
- 单手预算与单方总时限控制，使用墙钟计时。
- 支持固定初始四子、黑白双方及协议复用。

该文件保持原样，不通过网页“导入算法”入口改写。若要修改算法，请复制一份后导入，便于版本对比和历史回溯。

## 内置算法 Rapfi 250615

除 DSsBrain 外，平台还内置了开源五子棋引擎 **Rapfi 250615**，开箱即可用于人机、算法对局与排位赛。

- 位置：`builtin/rapfi/`，含 `pbrain-rapfi.exe`（MinGW-w64 构建的 SSE 版本）、12×12 配置、经典估值参数、GPL-3.0 源码包与许可全文。
- 算法库中标记为 **「内置引擎」**，不可删除；源码按钮下载的是完整上游源码包（181 个文件），不是单文件 `.cpp`。
- 平台通过桥接层把课程协议翻译成 Rapfi 的 Gomocup 协议：`START <方>` → `INFO rule 0` + `START 12`，`TURN` → `BOARD` 全盘 + `DONE`，`END` → 结束进程。引擎输出的 `MESSAGE ...` 会转成复盘中可见的 `DEBUG` 事件。
- 每手思考时间默认 **1400 ms**（可用环境变量 `RAPFI_TURN_MS` 调整，上限 1700 ms），并随 `INFO time_left` 递减，保证单方总耗时不超过课程的 90 秒限制。
- 因为引擎接受整盘局面，从历史对局分支时会直接注入棋谱、不逐手重放，避免搜索时间抖动导致的 `SYNC_MISMATCH`。
- 许可与来源：上游 <https://github.com/dhbloo/rapfi>，提交 `1be1551`，**GPL-3.0**；详见 [builtin/rapfi/README.md](builtin/rapfi/README.md)。

## C++ 通信协议摘要

完整说明、最小可编译骨架与失败处理见 **[docs/PROTOCOL.md](docs/PROTOCOL.md)**。

| 指令 | 方向 | 响应 | 时限 |
|---|---|---|---|
| `START 1` / `START 2` | 服务 → 算法 | `OK` | 1 秒 |
| `PLACE row col` | 服务 → 算法 | 无 | — |
| `TURN` | 服务 → 算法 | `row col` | 2 秒 |
| `END field` | 服务 → 算法 | 无 | — |

- 棋盘 12×12，坐标从 0 开始，`row col` 行在前。
- 初始四子：黑 `(5,6)`、`(6,5)`，白 `(5,5)`、`(6,6)`。
- 黑方先行动态第 1 手，连续 5 子或以上获胜，满盘和棋。
- 算法必须在输出 `OK` 或坐标后刷新 stdout。
- `END field` 对每个算法是相对的：`1` 己方胜、`2` 对方胜、`0` 和棋。
- 调试建议写 stderr；stdout 的 `DEBUG` 行会被单独收集，但不能替代坐标响应。
- 课程限制：单手 2 秒、单方总计 90 秒、内存 350 MiB、源码 1 MiB。

## HTTP API 摘要

完整字段、状态码与 `curl` 示例见 **[docs/API.md](docs/API.md)**。服务只监听 `127.0.0.1`。

| 方法 | 路径 | 功能 |
|---|---|---|
| GET | `/api/health` | 服务、Node 与编译器状态 |
| GET | `/api/algorithms` | 算法列表，确保内置算法已编译 |
| POST | `/api/algorithms` | 上传并编译 C++ |
| GET | `/api/algorithms/:id/source` | 下载该算法的源码副本 |
| DELETE | `/api/algorithms/:id` | 删除本地导入的算法 |
| GET | `/api/tournaments` | 排位赛列表（含进度与领先者） |
| POST | `/api/tournaments` | 创建排位赛并自动开赛 |
| GET | `/api/tournaments/:id` | 赛事详情：积分榜、对阵、逐局结果 |
| POST | `/api/tournaments/:id/participants` | 赛事中途追加参赛算法 |
| DELETE | `/api/tournaments/:id/participants/:pid` | 把某算法移出赛事（撤销其全部对阵） |
| POST | `/api/tournaments/:id/pause` \| `/resume` | 暂停 / 继续 |
| DELETE | `/api/tournaments/:id` | 删除赛事（已下完的对局仍保留在历史） |
| GET | `/api/history` | 全部历史对局 |
| GET | `/api/history/export` | 按筛选导出可读 JSON，含编号、双方与逐手记录 |
| POST | `/api/history/delete` | 按相同筛选批量删除对局，删除前自动备份 |
| POST | `/api/games` | 创建人机 / 算法 / 双人对局 |
| POST | `/api/games/import` | 导入可读/旧版 JSON 或文本日志，支持多局 |
| GET | `/api/games/:id/export` | 导出单局可读 JSON（与历史导出同结构） |
| GET | `/api/games/:id` | 获取对局 |
| POST | `/api/games/:id/human` | 人类落子 |
| POST | `/api/games/:id/turn` | 当前算法走一手 |
| POST | `/api/games/:id/branch` | 从 `moves` 前缀创建分支 |
| POST | `/api/games/:id/resign` | 认输 |
| DELETE | `/api/games/:id` | 删除历史记录 |

创建算法对局示例：

```bash
curl -X POST "http://127.0.0.1:4173/api/games" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "DSsBrain 自对弈",
    "mode": "ai",
    "black": {"type":"algorithm","algorithmId":"builtin-dssbrain"},
    "white": {"type":"algorithm","algorithmId":"builtin-dssbrain"}
  }'
```

创建本地双人对局示例：

```bash
curl -X POST "http://127.0.0.1:4173/api/games" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "本地双人对局",
    "mode": "local",
    "black": {"type":"human","name":"黑方玩家"},
    "white": {"type":"human","name":"白方玩家"}
  }'
```

之后双方都通过 `POST /api/games/:id/human` 落子，服务端按 `moves.length` 自动切换黑白。

创建排位赛示例：

```bash
curl -X POST "http://127.0.0.1:4173/api/tournaments" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "6 月算法联赛",
    "gamesPerPair": 2,
    "algorithmIds": ["builtin-dssbrain", "algo-xxxxxxxx"]
  }'
```

赛事在后台自动逐局进行，`GET /api/tournaments/:id` 可查看 `standings`（积分榜）与 `matches[].gameResults`（逐局胜负），`POST /api/tournaments/:id/participants` 可在进行中追加算法。

## 项目结构

```text
.
├─ GomokuArena.exe           # Windows 一键启动器（含图标与版本信息）
├─ 启动对战台.bat             # 免 exe 的启动方式（双击即等同 npm start）
├─ server.js                 # Node.js 服务：静态资源、对局、编译、持久化
├─ public/                   # 原生 HTML/CSS/JS 界面（app.js + learn.js 课程内容）
├─ examples/DSsBrain.cpp     # 内置算法：课程参考实现（单文件源码）
├─ builtin/rapfi/            # 内置算法：Rapfi 250615 引擎、配置、GPL 源码包
├─ assets/                   # SVG/PNG/ICO 图标源与成品
├─ launcher/                 # 启动器 C++ 源码、资源文件、构建与图标脚本
├─ docs/
│  ├─ PROTOCOL.md            # C++ 进程协议
│  ├─ API.md                 # 本地 HTTP API
│  ├─ preview.png            # 界面预览
│  ├─ Tongji_Gomoku_Assignment_2026.pdf
├─ data/                     # 自动生成，不提交（history / algorithms / tournaments）
├─ runtime/                  # 自动生成，不提交
├─ package.json
└─ README.md
```

## 重新构建启动器

需要 MinGW-w64、GNU windres 与 Python + Pillow（只有重绘图标时需要 Python）。

```bash
# 重新生成 1024px PNG、256px PNG 与多尺寸 ICO
python launcher/generate_icon.py

# 编译资源并生成 GomokuArena.exe
bash launcher/build.sh
```

构建脚本使用：

```text
g++ -O2 -std=c++17 -municode -mwindows -static -static-libgcc -static-libstdc++
```

启动器查找 Node.js 的顺序为：`GOMOKU_NODE` 环境变量 → 项目根目录 `node.exe` → `PATH` 中的 `node.exe`。支持通过 `PORT` 环境变量修改端口。

## 课程作业、上游项目与环境

### 2026 五子棋作业

- 作业原文：[五子棋程序设计大项目 2026](docs/Tongji_Gomoku_Assignment_2026.pdf)
- 当前规则：**12×12 自由五子棋、黑先、无禁手、连续 5 子或以上获胜**。
- 评测环境以 PDF 为准：Linux x86_64 / Docker、C11 或 C++17、`-O2`、单文件不超过 1 MiB。
- 评分、提交频率、积分和 AI 使用披露要求均以课程最新通知为准。

### 关联的课程项目

[sse2017-reversi-fun/about](https://github.com/sse2017-reversi-fun/about/tree/master) 是课程体系中公开的 **2017 年 16×16 黑白棋（Reversi）AI** 项目，其中包含通用的：

- 大脑程序 stdin/stdout 进程协议；
- `START / PLACE / TURN / END` 消息设计；
- 在线评测、编译环境与提交思路。

需要特别说明：上游项目**不是五子棋，也不使用 12×12 棋盘或当前初始四子**。本项目仅继承其协议结构与工程思路，所有五子棋规则以 2026 作业 PDF 为准。

相关上游文件：

- [ProjectDescription.md](https://github.com/sse2017-reversi-fun/about/blob/master/ProjectDescription.md)
- [JudgeEnvironment.md](https://github.com/sse2017-reversi-fun/about/blob/master/JudgeEnvironment.md)

## 安全边界

- 服务固定绑定 `127.0.0.1`，没有账号、鉴权或 HTTPS。
- 上传的 C++ 会在本机编译，并作为当前用户权限的子进程执行。
- **只导入可信源码**；不要在服务运行期间打开来源不明的项目。
- 本项目未实现算法沙箱、350 MiB 内存硬限制或公网部署加固，不应直接暴露到公网。
- 正式提交前，仍需在课程指定的 Linux x86_64 / Docker 环境中验证算法兼容性与资源限制。

## 开发与验证

```bash
npm run check   # 检查服务端与前端 JavaScript 语法
npm start       # 启动本地服务
```

发布前已验证：

- DSsBrain 使用 `g++ -O2 -std=c++17` 编译成功。
- Rapfi 内置引擎通过验证：算法库显示「内置引擎」、执黑/执白各跑完整对局、分支续弈可从注入的局面继续、源码按钮下载 GPL 源码包（181 个文件）。
- 人机对局与双算法对局均产生真实算法进程和合法落子。
- 双人对局完成 9 手黑白交替、五连判胜、认输与分支续弈验证。
- 3 分钟编译时限生效，超时会终止编译进程并清理失败目录。
- 历史记录、导出再导入、分支与删除均通过接口和磁盘持久化校验。
- 可读 JSON 往返验证：单局 62 手与原局逐手一致；历史整包 4 局可一次导入；旧版导出与纯文本日志仍可导入。
- 多条件筛选导出通过验证：关键词、模式、结果、算法任意组合下，导出局数与当前列表、`统计.对局数`、`统计.总手数` 完全一致（含 0 命中场景）。
- 批量删除通过验证：仅删除命中记录、原记录不受影响、备份含完整着法、无筛选时返回 `FILTER_REQUIRED`、进行中对局删除后进程关闭且无法再访问。
- 算法删除通过验证：内置保护、进行中对局占用拒绝、结束后删除均符合预期。
- 排位赛通过验证：6 个真实算法、15 组对阵全部由后台自动开赛；某组两局各自白胜时判为平局、双方各得 1 分，2:0 时胜方得 3 分；积分榜排序与并列名次正确。
- 排位赛中途追加算法、暂停（当前局结束后生效、保留已下局次）、继续、删除赛事均按预期工作，已下完的对局带 `tournament` 标记保留在历史中。
- 移出参赛算法通过验证：撤销该算法的全部对阵并重算积分榜，对局仍在历史中；重复移出返回 `PARTICIPANT_NOT_FOUND`，只剩一个算法时返回 `LAST_PARTICIPANT`。
- 并行排位赛通过验证：1→3 场立即补开、3→1 场不打断当前对局、`parallelism` 越界返回 `INVALID_PARALLELISM`；多场同时运行时对局与积分榜互不串扰，`timing.etaMs` 随完成局数更新。
- 重试异常对阵通过验证：异常场次回到待赛并撤销其成绩，积分榜同步重算；对非异常场次调用返回 `409 MATCH_NOT_RETRYABLE`。
- 算法学习页通过验证：六节切换、关键词过滤、代码复制与 `#learn&lesson=...` 深链均正常，α-β 示意图在 1440px 与 760px 下都不溢出。
- 积分榜与对阵明细的算法名可点击筛选，只显示该算法在本赛事的对局，可一键恢复全部。
- 算法命名与源码下载通过验证：导入时命名、重名拒绝、`GET /api/algorithms/:id/source` 可取回与上传一致的源码。
- 发布包不包含任何本机历史对局，算法库仅保留 `builtin-dssbrain` 与 `builtin-rapfi`。
- Windows 启动器能启动服务、通过健康检查并打开网页；当 4173 被旧副本占用时自动改开其它空闲端口，不会打开旧界面。
- 浏览器标签页图标（`public/favicon.svg`、`favicon.ico`、`apple-touch-icon.png`）与启动器图标同一套品牌标识，`/favicon.*` 均返回 200 与正确 MIME。
- 页面无 JavaScript 语法错误。

## 致谢与使用声明

- 课程作业与评测资料归同济大学课程组所有。
- DSsBrain 由项目作者提供并保留在 `examples/DSsBrain.cpp`。
- Rapfi 250615 版权归其作者所有，按 **GPL-3.0** 分发；完整源码与许可见 `builtin/rapfi/`（`rapfi-250615-src.zip`、`COPYING.txt`）。
- 上游黑白棋项目及资料归其原作者所有。
- 本项目未附开源许可证；未经允许，请勿将本项目整体作为他人课程作业提交。
- 本项目开发过程中使用了 AI 辅助。若按 2026 作业要求提交 AI 生成代码，请自行保留并提交与 AI 的聊天记录，并遵守课程的学术诚信规定。
