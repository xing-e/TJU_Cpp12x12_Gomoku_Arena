<div align="center">
  <img src="assets/gomoku-256.png" width="112" alt="五子棋算法对战台图标" />
  <h1>TJU C++ 12×12 五子棋算法对战台</h1>
  <p>面向 C++ 五子棋课程作业的可视化实验平台：真实编译、实时对局、逐手复盘、残局分支。</p>
  <p>
    <img alt="Windows" src="https://img.shields.io/badge/Windows-10%2F11-24594a?style=flat-square" />
    <img alt="Node.js" src="https://img.shields.io/badge/Node.js-22%2B-24594a?style=flat-square" />
    <img alt="C++" src="https://img.shields.io/badge/C%2B%2B-17-c6a96b?style=flat-square" />
    <img alt="Dependencies" src="https://img.shields.io/badge/npm_dependencies-0-c6a96b?style=flat-square" />
  </p>
  <p>
    <a href="https://github.com/xing-e/TJU_Cpp12x12_Gomoku_Arena/releases/latest/download/TJU_Gomoku_Arena_Windows.zip"><strong>下载完整压缩包</strong></a>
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

本项目是 **同济大学（Tongji University，TJU）2026 五子棋程序设计大项目** 的本地算法对战与调试工具。它不替代在线评测，而是把 `stdin/stdout` 大脑程序的每一步变成可观察、可回放、可分支的实验。

项目内置一份可运行的 C++17 算法 **DSsBrain**，同时支持导入任意符合协议的单文件 C++ 算法。服务端在本机调用 `g++` 真实编译并启动独立算法进程，不伪造落子结果。

- **零 npm 依赖**：只需 Node.js 22+ 与支持 C++17 的 `g++`。
- **三种对局模式**：人机对局、双算法对局，以及两名真人共用同一设备轮流落子的本地双人对局。
- **真实算法对局**：人机对局、两个不同算法对局、同一算法自对弈。
- **完整复盘**：逐手棋盘、耗时、累计时间、算法 DEBUG 事件。
- **可读归档**：历史页可按关键词、模式、结果与参与算法叠加筛选；“导出下列对局”生成缩进排版的 JSON，含对局编号、黑白方算法名称与逐手 `BLACK/WHITE r c` 记录，可直接回导。
- **按筛选清理**：“删除下列对局”可批量删除当前列表命中的记录，删除前自动在 `data/backups/` 生成完整备份。
- **算法库管理**：本地导入的算法可删除，内置 DSsBrain 受保护。
- **从任意手分支**：保留原局，替换算法或改为人机，再开一局。
- **本地持久化**：对局自动保存并分配编号（`G0001` 起），可导出可读 JSON、导入日志、删除记录。

> 本仓库是一个独立的五子棋项目，不是上游黑白棋代码的规则分支。

## 快速开始

### 方式一：Windows 一键启动（推荐）

1. 安装 [Node.js 22+](https://nodejs.org/) 与 MinGW-w64 `g++`，确保 `node`、`g++` 均可用。
2. 到 [Releases](https://github.com/xing-e/TJU_Cpp12x12_Gomoku_Arena/releases/latest) 下载 **`TJU_Gomoku_Arena_Windows.zip`**（约 4 MB，含启动器、服务端、网页与内置算法），解压到任意目录。
3. 双击解压目录中的 **`GomokuArena.exe`**。

> **不要只下载 `GomokuArena.exe`。** 它只是一个启动器，需要读取同目录的 `server.js`、`public/`、`examples/` 才能工作；单独移动会提示“未找到 server.js”。源码方式可 `git clone` 整个仓库，等效于压缩包内容。

启动器会：

- 检测 `http://127.0.0.1:4173` 上是否已有本服务；有则直接打开网页。
- 否则隐藏启动 `node server.js`，等待健康检查通过后打开默认浏览器。
- 将服务输出写入 `runtime/server.log`。
- 若缺少 Node.js、`server.js` 或端口异常，显示明确错误。

首次打开算法页时会自动编译 `examples/DSsBrain.cpp`，可能需要数秒。

### 方式二：命令行启动

```bash
git clone https://github.com/xing-e/TJU_Cpp12x12_Gomoku_Arena.git
cd TJU_Cpp12x12_Gomoku_Arena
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
3. 算法方默认使用内置 DSsBrain，也可以导入自己的 `.cpp`。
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

### 导入算法

- 支持 `.cpp`、`.cc`、`.cxx` 单文件，最大 1 MiB。
- 服务端使用 `g++ -O2 -std=c++17` 编译；编译失败会在弹窗中显示完整诊断。
- 编译时限为 **3 分钟（180 秒）**，超时会终止编译器进程树并返回 `COMPILE_TIMEOUT`。
- 导入成功后立即加入算法库，可选择用于任一方。
- 算法库卡片右侧提供删除按钮；内置 DSsBrain 不可删除，正在对局中使用的算法需先结束对局。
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

### 数据位置

| 路径 | 内容 | 是否提交到 Git |
|---|---|---|
| `data/history.json` | 历史对局与下一对局编号 | 否，首次运行自动创建 |
| `data/backups/` | 批量删除前的完整对局备份 | 否，删除时自动创建 |
| `data/algorithms.json` | 算法注册信息 | 否，自动重建 |
| `runtime/algorithms/` | 上传源码与编译产物 | 否 |
| `runtime/server.log` | 启动器服务日志 | 否 |

当前仓库发布状态为**空历史、仅内置 DSsBrain**。删除 `data/` 或 `runtime/` 后重新启动，内置算法会自动恢复。

## 内置算法 DSsBrain

`examples/DSsBrain.cpp` 是单文件 C++17 实现，主要特点：

- 将棋盘拆成 54 条极大线，以三进制编码增量维护棋型分值。
- 迭代加深 + Alpha–Beta + 置换表 + 着法排序 + 强制挡四。
- 单手预算与单方总时限控制，使用墙钟计时。
- 支持固定初始四子、黑白双方及协议复用。

该文件保持原样，不通过网页“导入算法”入口改写。若要修改算法，请复制一份后导入，便于版本对比和历史回溯。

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
| DELETE | `/api/algorithms/:id` | 删除本地导入的算法 |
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

## 项目结构

```text
.
├─ GomokuArena.exe           # Windows 一键启动器（含图标与版本信息）
├─ server.js                 # Node.js 服务：静态资源、对局、编译、持久化
├─ public/                   # 原生 HTML/CSS/JS 界面
├─ examples/DSsBrain.cpp     # 唯一内置算法
├─ assets/                   # SVG/PNG/ICO 图标源与成品
├─ launcher/                 # 启动器 C++ 源码、资源文件、构建与图标脚本
├─ docs/
│  ├─ PROTOCOL.md            # C++ 进程协议
│  ├─ API.md                 # 本地 HTTP API
│  ├─ preview.png            # 界面预览
│  └─ TJU_Gomoku_Assignment_2026.pdf
├─ data/                     # 自动生成，不提交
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

- 作业原文：[五子棋程序设计大项目 2026](docs/TJU_Gomoku_Assignment_2026.pdf)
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
- 人机对局与双算法对局均产生真实算法进程和合法落子。
- 双人对局完成 9 手黑白交替、五连判胜、认输与分支续弈验证。
- 3 分钟编译时限生效，超时会终止编译进程并清理失败目录。
- 历史记录、导出再导入、分支与删除均通过接口和磁盘持久化校验。
- 可读 JSON 往返验证：单局 62 手与原局逐手一致；历史整包 4 局可一次导入；旧版导出与纯文本日志仍可导入。
- 多条件筛选导出通过验证：关键词、模式、结果、算法任意组合下，导出局数与当前列表、`统计.对局数`、`统计.总手数` 完全一致（含 0 命中场景）。
- 批量删除通过验证：仅删除命中记录、原记录不受影响、备份含完整着法、无筛选时返回 `FILTER_REQUIRED`、进行中对局删除后进程关闭且无法再访问。
- 算法删除通过验证：内置保护、进行中对局占用拒绝、结束后删除均符合预期。
- 发布包不包含任何本机历史对局，算法库仅保留 `builtin-dssbrain`。
- Windows 启动器能启动服务、通过健康检查并打开网页。
- 页面无 JavaScript 语法错误。

## 致谢与使用声明

- 课程作业与评测资料归同济大学课程组所有。
- DSsBrain 由项目作者提供并保留在 `examples/DSsBrain.cpp`。
- 上游黑白棋项目及资料归其原作者所有。
- 本项目未附开源许可证；未经允许，请勿将本项目整体作为他人课程作业提交。
- 本项目开发过程中使用了 AI 辅助。若按 2026 作业要求提交 AI 生成代码，请自行保留并提交与 AI 的聊天记录，并遵守课程的学术诚信规定。
