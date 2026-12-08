# Gomoku Arena 本地 HTTP API

本文依据 `server.js` 和 `public/app.js` 描述当前实现。除特别说明外，请求与响应均使用 JSON，字符编码为 UTF-8。

> **安全警告：仅限本机使用。** 服务固定绑定 `127.0.0.1`，没有登录、鉴权、HTTPS、上传隔离或算法沙箱。上传的 C++ 源码会在本机调用 `g++` 编译，并在对局中作为当前操作系统用户的子进程直接执行。不可信源码可以读写该用户有权限访问的资源。**不要把服务直接暴露到公网或不可信网络，也不要上传/运行不可信代码。**

## 1. 启动、地址与通用约定

在项目根目录启动：

```bash
node server.js
```

默认地址：

```text
http://127.0.0.1:4173
```

主机名在代码中固定为 `127.0.0.1`，不能通过环境变量改为 `0.0.0.0`。端口可用 `PORT` 修改：

```bash
PORT=4180 node server.js
```

Windows PowerShell：

```powershell
$env:PORT = "4180"
node server.js
```

以下 curl 示例先设置：

```bash
BASE='http://127.0.0.1:4173'
```

若修改端口，请同步修改 `BASE`。

### 1.1 请求体

- 有 JSON 请求体时建议发送 `Content-Type: application/json`。
- 空请求体按 `{}` 处理；但 `/turn` 和 `DELETE` 本就不读取请求体。
- JSON 请求体最大 **2 MiB**（代码错误文字写作 `2 MB`），超过返回 HTTP 413。
- JSON 语法错误返回 HTTP 400。
- JSON 成功响应带 `Cache-Control: no-store`。

### 1.2 成功与错误结构

多数成功响应为：

```json
{
  "game": { "id": "..." }
}
```

或对应资源对象。创建算法和创建/导入/分支对局返回 HTTP **201**；其余成功的 API 操作返回 **200**。没有 204 响应。

统一错误的基本结构：

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "可读错误信息"
  }
}
```

部分错误会在 `error` 的同级增加字段：

```json
{
  "error": { "code": "COMPILE_FAILED", "message": "..." },
  "compileLog": "g++ 输出"
}
```

分支同步不一致还会增加 `game` 和 `details`。非预期的 HTTP 500 错误使用通用消息“服务器内部错误”，详细异常只写服务端控制台。

常见状态码：

| 状态码 | 含义 |
|---:|---|
| 200 | 查询、落子、算法回合、认输、删除或导出成功 |
| 201 | 算法上传、对局创建、日志导入或分支创建成功 |
| 400 | 请求 JSON、字段、源码、坐标、日志或编译失败等输入错误 |
| 403 | 静态资源路径越界 |
| 404 | API、算法、对局或静态资源不存在 |
| 405 | 静态资源使用了 GET/HEAD 以外的方法 |
| 409 | 对局状态不允许操作、回合类型错误、无活动进程或分支同步不一致 |
| 413 | JSON 请求体超过 2 MiB |
| 500 | 编译器不可用、内置算法准备失败或服务器内部错误 |

注意：未匹配的 `/api/...` 路径或方法最终返回 **404 `API_NOT_FOUND`**，不是自动返回 405。

## 2. 路由总表

| 方法 | 路径 | 成功状态 | 用途 |
|---|---|---:|---|
| GET | `/api/health` | 200 | 服务、Node.js 与编译器状态 |
| GET | `/api/algorithms` | 200 | 算法列表，并确保内置算法可用 |
| POST | `/api/algorithms` | 201 | 上传并编译 C++ 源码 |
| GET | `/api/algorithms/:id/source` | 200 | 下载算法源码副本（内置取 `examples/`） |
| DELETE | `/api/algorithms/:id` | 200 | 删除本地导入的算法及其源码、编译产物 |
| GET | `/api/history` | 200 | 全部历史对局，按更新时间倒序 |
| GET | `/api/history/export` | 200 | 下载历史对局集合，支持关键词/模式/结果/算法组合筛选 |
| POST | `/api/history/delete` | 200 | 删除当前筛选命中的历史对局，删除前自动备份 |
| POST | `/api/games` | 201 | 创建对局 |
| POST | `/api/games/import` | 201 | 导入可读 JSON、旧版 JSON 或坐标文本（可多局） |
| GET | `/api/games/:id` | 200 | 获取单个对局完整内存记录 |
| DELETE | `/api/games/:id` | 200 | 删除单个对局及历史记录 |
| GET | `/api/games/:id/export` | 200 | 下载对局 JSON |
| POST | `/api/games/:id/human` | 200 | 当前人类玩家落子 |
| POST | `/api/games/:id/turn` | 200 | 驱动当前算法玩家落一手 |
| POST | `/api/games/:id/branch` | 201 | 从动态着法前缀创建分支 |
| POST | `/api/games/:id/resign` | 200 | 指定一方认输 |
| GET | `/api/tournaments` | 200 | 排位赛列表（含进度、领先者） |
| POST | `/api/tournaments` | 201 | 创建排位赛并自动开赛 |
| GET | `/api/tournaments/:id` | 200 | 赛事详情：积分榜、对阵、逐局结果 |
| POST | `/api/tournaments/:id/participants` | 201 | 中途追加参赛算法 |
| POST | `/api/tournaments/:id/matches/:mid/retry` | 200 | 重试异常中断的对阵 |
| POST | `/api/tournaments/:id/pause` | 200 | 暂停赛事 |
| POST | `/api/tournaments/:id/resume` | 200 | 继续赛事 |
| DELETE | `/api/tournaments/:id` | 200 | 删除赛事（对局记录保留在历史） |

另有静态资源路由：`GET`/`HEAD` 所有非 `/api/` 路径，从 `public/` 提供文件；`/` 映射到 `public/index.html`，目录会尝试其 `index.html`。静态服务拒绝目录逃逸和符号链接跳出 `public/`。本文重点为 JSON API。

## 3. 公共数据结构

### 3.1 `Algorithm`

```json
{
  "id": "builtin-dssbrain",
  "name": "DSsBrain",
  "filename": "DSsBrain.cpp",
  "size": 22000,
  "hash": "64 位十六进制 SHA-256",
  "builtIn": true,
  "createdAt": "2026-01-01T00:00:00.000Z"
}
```

| 字段 | 类型 | 含义 |
|---|---|---|
| `id` | string | 内置 ID 或上传时生成的 `algo-<UUID>` |
| `name` | string | 展示名称 |
| `filename` | string | 清理后的源码文件名 |
| `size` | number | UTF-8 源码字节数 |
| `hash` | string | 源码 SHA-256 |
| `builtIn` | boolean | 是否来自 `examples/` |
| `createdAt` | string | ISO 8601 时间 |

当前内置算法为 `builtin-dssbrain`，源文件为 `examples/DSsBrain.cpp`。没有删除算法的 API。

### 3.2 `Player`

人类玩家：

```json
{ "type": "human", "name": "人类玩家" }
```

算法玩家：

```json
{
  "type": "algorithm",
  "algorithmId": "builtin-dssbrain",
  "name": "DSsBrain"
}
```

创建和分支请求中：

- `type` 必填，只能是 `human` 或 `algorithm`。
- 算法玩家必须提供非空字符串 `algorithmId`。
- `name` 可选，最长保留 100 个字符；默认使用算法名，或“人类黑方”/“人类白方”。

`mode = "human"` 表示人机对局，`mode = "ai"` 表示算法对局，`mode = "local"` 表示两名真人共用同一设备轮流落子的本地双人对局。服务端只验证 `mode` 枚举，**不会强制双方类型必须与 mode 一致**；调用方应正确配置 `black` 和 `white`。

### 3.3 `Game`

对局查询和多数操作返回原始内存结构：

```json
{
  "id": "UUID",
  "title": "对局标题",
  "mode": "ai",
  "status": "playing",
  "winner": 0,
  "resultReason": null,
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z",
  "parentId": null,
  "branchFrom": null,
  "black": { "type": "algorithm", "algorithmId": "builtin-dssbrain", "name": "DSsBrain" },
  "white": { "type": "algorithm", "algorithmId": "builtin-dssbrain", "name": "DSsBrain" },
  "initial": [
    { "row": 5, "col": 6, "color": 1 },
    { "row": 6, "col": 5, "color": 1 },
    { "row": 5, "col": 5, "color": 2 },
    { "row": 6, "col": 6, "color": 2 }
  ],
  "moves": [],
  "events": [],
  "stats": {
    "black": {
      "moves": 0,
      "totalMs": 0,
      "maxElapsedMs": 0,
      "algorithmTotalMs": 0,
      "maxAlgorithmElapsedMs": 0
    },
    "white": {
      "moves": 0,
      "totalMs": 0,
      "maxElapsedMs": 0,
      "algorithmTotalMs": 0,
      "maxAlgorithmElapsedMs": 0
    },
    "totalMs": 0,
    "maxElapsedMs": 0
  },
  "error": null,
  "turnStartedAt": "2026-01-01T00:00:00.000Z"
}
```

字段说明：

| 字段 | 类型/取值 | 含义 |
|---|---|---|
| `id` | string UUID | 对局 ID |
| `title` | string | 标题，创建时最多保留 160 字符 |
| `mode` | `human` / `ai` / `local` | 对局模式：人机、算法对局、本地双人 |
| `status` | `playing` / `finished` / `error` | 进行中、正常结束、异常中断 |
| `winner` | `0` / `1` / `2` | 未分胜负或和棋为 0，黑为 1，白为 2 |
| `resultReason` | string / null | 结果原因 |
| `createdAt`, `updatedAt` | ISO string | 创建、最近更新时间 |
| `parentId` | string / null | 分支父局 ID |
| `branchFrom` | integer / null | 从父局多少条动态着法之后分支 |
| `black`, `white` | `Player` | 双方配置 |
| `initial` | `Stone[4]` | 固定四子，不属于 `moves` |
| `moves` | `Move[]` | 动态着法，最多 140 条 |
| `events` | object[] | 创建、落子、DEBUG、异常等异构事件 |
| `stats` | object | 双方及全局计时统计 |
| `error` | object / null | 异常详情 |
| `turnStartedAt` | ISO string | 当前回合开始时间，用于计算人类单手耗时 |

`Move`：

| 字段 | 类型/取值 | 含义 |
|---|---|---|
| `row`, `col` | integer `0..11` | 行、列坐标 |
| `color` | `1` / `2` | 黑/白，按数组下标严格交替 |
| `source` | `human` / `algorithm` / `import` | 着法来源；未知导入来源归为 `import` |
| `elapsedMs` | number | 单手耗时，保存为非负整数毫秒 |
| `totalMs` | number | 该方截至本手的累计耗时 |
| `at` | ISO string | 着法时间；有效导入时间可保留 |

`stats.black` 和 `stats.white`：

- `moves`：该方动态着法数。
- `totalMs`：所有动态着法 `elapsedMs` 之和，包括人类和导入着法。
- `maxElapsedMs`：该方最大单手耗时。
- `algorithmTotalMs`：算法会话实际累计的 `TURN` 耗时，含分支同步。
- `maxAlgorithmElapsedMs`：算法会话最大单次 `TURN` 耗时。
- 顶层 `stats.totalMs` 为黑白 `totalMs` 之和，`stats.maxElapsedMs` 为双方最大单手耗时。

常见 `resultReason` 包括 `five_in_a_row`、`draw`、`resign`、`turn_timeout`、`total_timeout`、`illegal_move`、`protocol_error`、`crash`、`sync_mismatch`、`server_restarted` 和导入默认的 `imported`。导入接口也允许保留其他字符串。

`events` 没有单一固定字段集。常见 `type`：

- `created`、`branched`、`imported`
- `move`：同时展开 `Move` 字段
- `algorithmReady`：含 `color`、`algorithmId`、`syncElapsedMs`
- `algorithmDebug`：含 `color`、`message`
- `finished`、`error`：可含 `winner`、`reason`、`error`
- 各事件通常含 `at`，分支事件含 `parentId`、`branchFrom`，导入事件含 `filename`

### 3.4 动态着法校验

创建时的高级 `moves`、分支前缀和导入日志都经过同一核心校验：

- 必须是数组，最多 140 项，每项必须是对象。
- `row`、`col` 必须是 `0..11` 的整数且位置为空；初始四子不能再出现在 `moves` 中。
- 第 `i` 项（零基）的期望颜色为 `i % 2 + 1`，即黑先、白后。
- `color` 可省略；可写 `1`、`2`、字符串 `"1"`、`"2"`、不区分大小写的 `black`/`white`，以及 `黑`/`白`。显式颜色不符合交替顺序会报 `COLOR_ORDER`。
- 一旦出现五连或满盘和棋，后面不得再有着法。
- 可附带 `source`、`elapsedMs`、`at`；`totalMs` 由服务重新累计，不信任导入值。

## 4. 健康检查

### `GET /api/health`

无请求体。

响应 200：

```json
{
  "ok": true,
  "service": "gomoku-arena",
  "compiler": "g++ (GCC) ...",
  "node": "v22.0.0"
}
```

- `service` 是固定服务标识，启动器也用它确认端口上的服务确实属于本项目。
- `compiler` 是 `g++ --version` 的首行；无法启动、非零退出或 3 秒内未结束时为 `null`。
- `node` 为 `process.version`。

```bash
curl "$BASE/api/health"
```

## 5. 算法接口

### 5.1 `GET /api/algorithms`

返回算法数组，并在响应前确保内置算法已登记：`DSsBrain` 首次调用会触发编译，`Rapfi 250615` 为预编译引擎、只校验文件是否存在。内置源码或二进制变化时会重新登记。

内置算法共两个：

| id | 名称 | 形态 |
|---|---|---|
| `builtin-dssbrain` | DSsBrain | 单文件 C++ 源码，`g++ -O2 -std=c++17` 编译 |
| `builtin-rapfi` | Rapfi 250615 | 预编译引擎（`builtin/rapfi/pbrain-rapfi.exe`），由服务端桥接 Gomocup 协议 |

响应 200：

```json
{
  "algorithms": [
    {
      "id": "builtin-dssbrain",
      "name": "DSsBrain",
      "filename": "DSsBrain.cpp",
      "sourceFilename": "DSsBrain.cpp",
      "engine": false,
      "size": 22000,
      "hash": "...",
      "builtIn": true,
      "createdAt": "..."
    },
    {
      "id": "builtin-rapfi",
      "name": "Rapfi 250615",
      "filename": "pbrain-rapfi.exe",
      "sourceFilename": "rapfi-250615-src.zip",
      "engine": true,
      "size": 4848551,
      "hash": "...",
      "builtIn": true,
      "createdAt": "..."
    }
  ]
}
```

| 字段 | 说明 |
|---|---|
| `filename` | 实际运行/保存的文件名；内置引擎是 `pbrain-rapfi.exe` |
| `sourceFilename` | 源码下载得到的文件名；内置引擎是 GPL 源码包 `rapfi-250615-src.zip` |
| `engine` | `true` 表示内置引擎（非单文件编译产物），删除与源码行为都不同 |

数组按内部插入顺序返回，不承诺按名称排序。

```bash
curl "$BASE/api/algorithms"
```

### 5.2 `POST /api/algorithms`

上传单文件 C++ 源码并立即编译。

请求字段：

| 字段 | 必填 | 规则 |
|---|---|---|
| `source` | 是 | 非空、非纯空白的 C++ 源码字符串；UTF-8 最多 **1 MiB**（1,048,576 字节） |
| `name` | 是 | trim 后非空，最多保留 100 字符 |
| `filename` | 否 | 默认 `algorithm.cpp`；仅保留 basename，非法字符替换为 `_`，无 `.cpp`/`.cc`/`.cxx` 扩展名时补 `.cpp`，最后最多保留 120 字符 |

服务端使用：

```text
g++ -O2 -std=c++17 <source> -o <algorithm-executable>
```

编译超时为 **180 秒（3 分钟）**，适合模板较重或优化等级较高的单文件算法；超时返回 `400 COMPILE_TIMEOUT` 并终止编译进程树。如需调整，可在启动前设置环境变量 `COMPILE_TIMEOUT_MS`（毫秒，最小 `1000`），默认 `180000`。上传成功返回 201：

```json
{
  "algorithm": {
    "id": "algo-UUID",
    "name": "my-engine",
    "filename": "my-engine.cpp",
    "size": 1234,
    "hash": "...",
    "builtIn": false,
    "createdAt": "..."
  },
  "compileLog": "Compilation successful."
}
```

常见错误：

| HTTP | `error.code` | 附加字段 |
|---:|---|---|
| 400 | `INVALID_SOURCE`、`SOURCE_TOO_LARGE`、`INVALID_NAME` | 无 |
| 400 | `COMPILE_FAILED`、`COMPILE_TIMEOUT` | `compileLog` |
| 500 | `COMPILER_UNAVAILABLE` | `compileLog` |
| 500 | `BUILTIN_TOO_LARGE` | 无，发生在准备内置算法时 |

建议将请求体保存为 JSON 后上传，避免 shell 对源码换行和引号的转义问题：

```bash
curl -X POST "$BASE/api/algorithms" \
  -H 'Content-Type: application/json' \
  --data-binary @algorithm-upload.json
```

`algorithm-upload.json` 示例：

```json
{
  "name": "demo",
  "filename": "demo.cpp",
  "source": "#include <iostream>\nint main() { std::cout << \"OK\\n\"; }\n"
}
```

上面仅演示 JSON 字段结构，不是可完成对局的算法；实际算法必须实现 `START`/`PLACE`/`TURN`/`END` 协议。源码上传成功不代表算法合法，运行失败会在对局中体现。

### 5.3 `DELETE /api/algorithms/:id`

删除一个**本地导入**的算法：移除注册信息、源码副本与编译产物。成功返回：

```json
{ "ok": true, "id": "algo-UUID" }
```

```bash
curl -X DELETE "$BASE/api/algorithms/$ALGORITHM_ID"
```

限制：

- 内置 `builtin-dssbrain` 由 `examples/DSsBrain.cpp` 提供，删除返回 `403 BUILTIN_PROTECTED`。
- 若有 `status = "playing"` 的对局正在使用该算法，返回 `409 ALGORITHM_IN_USE`；需先结束、认输或删除对应对局。
- 已结束对局的历史记录不依赖算法文件，删除后仍可复盘、导出；继续分支时需重新选择有效算法。
- 算法不存在返回 `404 ALGORITHM_NOT_FOUND`。

## 6. 创建与查询对局

### 6.1 `POST /api/games`

常规请求：

```json
{
  "title": "DSsBrain 自对弈",
  "mode": "ai",
  "black": { "type": "algorithm", "algorithmId": "builtin-dssbrain" },
  "white": { "type": "algorithm", "algorithmId": "builtin-dssbrain" }
}
```

字段：

| 字段 | 必填 | 说明 |
|---|---|---|
| `mode` | 是 | `human`（人机）、`ai`（算法对局）或 `local`（本地双人） |
| `black`, `white` | 是 | `Player` 对象 |
| `title` | 否 | 默认“五子棋对局 YYYY-MM-DD”，最多 160 字符 |
| `moves` | 否，高级用途 | 动态着法数组，默认 `[]`；按第 3.4 节校验 |
| `parentId`, `branchFrom` | 否，高级用途 | 服务端会读取；正常分支应改用 `/branch`，不要手工伪造谱系 |

服务会为每个算法玩家启动进程，执行 `START`，并用 `moves` 做历史同步。成功返回 201 `{ "game": Game }`。

即使 HTTP 为 201，也要检查 `game.status`：算法握手、初始化或运行失败通常被记录为 `status = "error"` 并正常返回对局，而不是转成 HTTP 错误。`SYNC_MISMATCH` 是例外，会返回 HTTP 409。

典型输入/状态错误包括：

- 400：`INVALID_BODY`、`INVALID_MODE`、`INVALID_PLAYER`、`ALGORITHM_REQUIRED`、动态着法校验错误。
- 404：`ALGORITHM_NOT_FOUND`。
- 409：`SYNC_MISMATCH`（带 `game`、`details`）。
- 500：编译器或内置算法准备错误。

```bash
curl -X POST "$BASE/api/games" \
  -H 'Content-Type: application/json' \
  --data-binary '{
    "title":"人机测试",
    "mode":"human",
    "black":{"type":"human","name":"本机玩家"},
    "white":{"type":"algorithm","algorithmId":"builtin-dssbrain"}
  }'
```

### 6.2 `GET /api/games/:id`

响应 200 `{ "game": Game }`，对局不存在为 404 `GAME_NOT_FOUND`。

```bash
curl "$BASE/api/games/$GAME_ID"
```

其中 `GAME_ID` 是创建响应中的 `game.id`。

### 6.3 `GET /api/history`

无请求体。响应 200：

```json
{ "games": ["完整 Game 对象，非摘要"] }
```

数组按 `updatedAt` 倒序排列，包含进行中、结束、错误和导入的对局，不做分页。

```bash
curl "$BASE/api/history"
```

### 6.4 `GET /api/history/export`

一次性下载历史对局集合，用于归档或离线分析。所有参数可组合，语义与历史页筛选完全一致；省略全部参数时导出全部历史。

| 参数 | 必填 | 含义 |
|---|---|---|
| `q` | 否 | 关键词，匹配对局标题、ID、黑方名称、白方名称，不区分大小写 |
| `mode` | 否 | 对局模式：`human` / `ai` / `local`；省略或非法值表示全部模式 |
| `result` | 否 | 结果：`1` 黑胜 / `2` 白胜 / `0` 和棋或未完；省略或非法值表示全部结果 |
| `algorithm` | 否 | 算法参与者键：`id:<algorithmId>` 或 `name:<算法名>`；省略表示不限制算法 |

```bash
# 导出某算法参与的全部对局
curl -OJ "$BASE/api/history/export?algorithm=id:builtin-dssbrain"

# 导出“算法对局 + 白方胜 + 关键词 a11”筛选下列出的对局
curl -OJ "$BASE/api/history/export?q=a11&mode=ai&result=2"
```

响应带 `Content-Disposition: attachment`，文件名为 `gomoku-history-<局数>games-<时间戳>.json`，内容使用 **2 空格缩进**的可读 JSON。单局导出 `GET /api/games/:id/export` 使用完全相同的结构，仅包含一局，文件名为 `gomoku-<对局编号>-<标题>-<时间戳>.json`。

结构（`记录` 中每行即一份可直接阅读的着法）：

```json
{
  "格式": "五子棋算法对战台 · 可读对局记录",
  "版本": 1,
  "导出时间": "2026-12-06T00:10:00.000Z",
  "筛选": {
    "关键词": null,
    "模式": "算法对局",
    "结果": "白方胜",
    "算法": "id:algo-xxxx"
  },
  "统计": {
    "对局数": 1,
    "总手数": 62,
    "黑方胜": 0,
    "白方胜": 1,
    "和棋": 0,
    "未完": 0
  },
  "对局": [
    {
      "对局编号": "G0001",
      "标题": "gomoku-v4 vs a11",
      "模式": "算法对局",
      "对局ID": "cdfbce3d-...",
      "黑方": { "类型": "算法", "名称": "gomoku-v4", "算法ID": "algo-eb37..." },
      "白方": { "类型": "算法", "名称": "a11", "算法ID": "algo-ed0b..." },
      "结果": "白方胜",
      "结束原因": "five_in_a_row",
      "手数": 62,
      "初始局面": ["BLACK 5 6", "BLACK 6 5", "WHITE 5 5", "WHITE 6 6"],
      "记录": ["1. BLACK 4 4", "2. WHITE 4 5", "3. BLACK 3 5"],
      "创建时间": "2026-12-05T15:27:00.000Z",
      "更新时间": "2026-12-05T15:37:00.000Z",
      "每手耗时毫秒": [0, 1410, 980]
    }
  ]
}
```

- `每手耗时毫秒` 仅在存在算法耗时时出现，与 `记录` 一一对应；人工/导入着法为 `0`。
- `筛选` 会如实回显生效条件，未使用的字段为 `null`。
- `对局` 数组可直接作为导入日志回灌，着法、黑白方名称、算法 ID、结果与编号都会保留；编号已存在时会自动分配新的编号。
- 旧版导出（`schema: "gomoku-arena-history-v1"`，含 `games` 数组）仍可导入，但新导出一律使用上述可读格式。

### 6.5 `POST /api/history/delete`

按与 6.4 完全相同的筛选语义批量删除历史对局，对应历史页的“删除下列对局”。

请求体：

```json
{
  "q": "a11",
  "mode": "ai",
  "result": "2",
  "algorithm": "id:algo-xxxx",
  "confirmAll": false
}
```

| 字段 | 必填 | 含义 |
|---|---|---|
| `q` | 否 | 关键词，匹配标题、ID、黑方名称、白方名称，不区分大小写 |
| `mode` | 否 | `human` / `ai` / `local`；`all` 或省略表示全部模式 |
| `result` | 否 | `1` 黑胜 / `2` 白胜 / `0` 和棋或未完；`all` 或省略表示全部结果 |
| `algorithm` | 否 | 算法参与者键：`id:<id>` 或 `name:<算法名>`；`all` 或省略表示不限制 |
| `confirmAll` | 否 | 仅在完全没有筛选条件时必须为 `true`，用于确认删除全部历史 |

```bash
# 删除“算法对局 + 白方胜 + 关键词 a11”命中的对局
curl -X POST "$BASE/api/history/delete" \
  -H 'Content-Type: application/json' \
  -d '{"q":"a11","mode":"ai","result":"2"}'

# 删除全部历史（必须显式确认）
curl -X POST "$BASE/api/history/delete" \
  -H 'Content-Type: application/json' \
  -d '{"confirmAll":true}'
```

响应：

```json
{
  "ok": true,
  "deleted": 2,
  "ids": ["对局 ID"],
  "backup": "history-deleted-20261205230000-2games-ab12cd.json",
  "filter": { "algorithm": null, "mode": "ai", "result": "2", "query": "a11" },
  "remaining": 1
}
```

删除行为：

- 删除前会把本次命中的**完整对局数据**写入 `data/backups/`，文件为 `history-deleted-<时间戳>-<局数>games-<随机后缀>.json`，可直接作为导入日志恢复。
- 命中 0 局时返回 `deleted: 0`，不生成备份，不修改数据。
- 完全没有筛选条件且未传 `confirmAll: true` 时返回 `400 FILTER_REQUIRED`，避免误删全部历史。
- 对局若仍在进行，会先向算法发送 `END` 并关闭进程，再移除记录；对应算法不会被删除，历史中的其他对局不受影响。
- 删除只作用于命中记录，未命中的分支对局仍保留，但其 `parentId` 指向的原局可能已不存在。
- 单局删除仍使用 `DELETE /api/games/:id`。

## 7. 落子、算法回合与认输

### 7.1 `POST /api/games/:id/human`

请求体：

```json
{ "row": 4, "col": 4 }
```

- 仅当 `status = "playing"`、初始化已结束且当前回合玩家类型为 `human` 时可用。
- 当前颜色由 `moves.length % 2 + 1` 决定，请求不能自行指定颜色。
- `mode = "local"` 时双方都是人类，黑白双方都调用同一个接口，服务端按手数自动切换。
- 坐标必须是整数、在 `0..11` 且为空点。
- 落子后自动判胜/和棋，并向对手算法发送 `PLACE`；本地双人没有算法进程，不会发送 `PLACE`。

响应 200 `{ "game": Game }`。

```bash
curl -X POST "$BASE/api/games/$GAME_ID/human" \
  -H 'Content-Type: application/json' \
  --data-binary '{"row":4,"col":4}'
```

常见错误：400 `INVALID_BODY`、`INVALID_COORDINATE`、`OCCUPIED`；409 `GAME_NOT_PLAYING`、`GAME_INITIALIZING`、`NOT_HUMAN_TURN`；404 `GAME_NOT_FOUND`。

对手算法在接收 `PLACE` 或随后异常退出时，HTTP 仍可能返回 200，但 `game.status` 会变为 `error`，失败方和原因写入 `game.error`/`resultReason`。

### 7.2 `POST /api/games/:id/turn`

驱动当前算法玩家执行一次 `TURN` 并落一手。服务端不读取请求体，前端发送空 JSON `{}`，curl 可直接 POST 空体。

```bash
curl -X POST "$BASE/api/games/$GAME_ID/turn"
```

响应 200 `{ "game": Game }`。算法超时、协议错误、崩溃或非法落子通常也返回 200，通过对局状态表达：

- `status` 变为 `error`；
- `winner` 通常设为对方；
- `error` 含 `code`、`message`、`color`、`at`；
- `resultReason` 可为 `turn_timeout`、`total_timeout`、`illegal_move`、`protocol_error` 或 `crash`。

请求层面的常见错误：409 `GAME_NOT_PLAYING`、`GAME_INITIALIZING`、`NOT_ALGORITHM_TURN`、`NO_ACTIVE_PROCESS`；404 `GAME_NOT_FOUND`。

前端的“连续对局”只是反复调用本接口，不是服务端后台自动循环；调用方关闭页面或停止请求后，对局不会自行持续走子。

### 7.3 `POST /api/games/:id/resign`

请求：

```json
{ "color": 1 }
```

`color` 接受 `1`、`2`、`"1"`、`"2"`、`black`、`white`、`黑`、`白`。仅要求对局处于进行中；服务端不会额外要求该颜色必须是人类玩家。认输方对方获胜，`resultReason = "resign"`，`error.code = "RESIGNED"`。

响应 200 `{ "game": Game }`。

```bash
curl -X POST "$BASE/api/games/$GAME_ID/resign" \
  -H 'Content-Type: application/json' \
  --data-binary '{"color":1}'
```

无效颜色为 400 `INVALID_COLOR`；已结束对局为 409 `GAME_NOT_PLAYING`。

## 8. 分支与 `cursor`

### `POST /api/games/:id/branch`

请求：

```json
{
  "cursor": 10,
  "title": "第 10 手后的实验",
  "mode": "ai",
  "black": { "type": "algorithm", "algorithmId": "builtin-dssbrain" },
  "white": { "type": "algorithm", "algorithmId": "builtin-dssbrain" }
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `cursor` | 是 | 整数，范围 `0..原局 moves.length` |
| `mode` | 是 | `human`（人机）、`ai`（算法对局）或 `local`（本地双人） |
| `black`, `white` | 是 | 新分支双方 `Player`，可与父局不同 |
| `title` | 否 | 默认 `<父局标题> - 分支 <cursor>` |

`cursor` 是 **保留的动态着法条数，不是数组下标，也不包含固定四子**：

- `cursor = 0`：只保留初始四子，由黑方开始动态第 1 手。
- `cursor = 1`：保留 `moves[0]`，即黑方第 1 手。
- `cursor = n`：保留 `moves.slice(0, n)`，第 `n` 条动态着法对应 `moves[n - 1]`。
- `cursor = 原局 moves.length`：复制当前完整动态局面后继续。
- 分支后的当前颜色由保留着法数的奇偶决定。

成功返回 201 `{ "game": Game }`。新局具有新 `id`，`parentId = 原局 id`，`branchFrom = cursor`；**父局保留且不变**。

对算法玩家，新进程会通过 `PLACE` 重放对手历史，通过 `TURN` 重算自己的历史，并逐点核对。若第 `index`（零基）手不同，返回 409：

```json
{
  "error": {
    "code": "SYNC_MISMATCH",
    "message": "同步第 1 手不一致：..."
  },
  "game": {
    "id": "新分支 ID",
    "status": "error",
    "resultReason": "sync_mismatch"
  },
  "details": {
    "moveIndex": 0,
    "expected": { "row": 4, "col": 4 },
    "actual": { "row": 7, "col": 3 }
  }
}
```

`details.moveIndex` 是零基下标，错误消息中的“第 N 手”是一基编号。错误响应中的 `game` 是完整新分支对象，这里仅示意关键字段。同步失败的新分支也会持久化，父局不变。

`cursor` 非整数或越界为 400 `INVALID_CURSOR`；玩家配置错误与创建对局相同。历史记录重启后没有原算法进程，以及导入记录需要续弈时，都应使用本接口创建新分支。

```bash
curl -X POST "$BASE/api/games/$GAME_ID/branch" \
  -H 'Content-Type: application/json' \
  --data-binary '{
    "cursor":10,
    "mode":"human",
    "black":{"type":"human","name":"本机玩家"},
    "white":{"type":"algorithm","algorithmId":"builtin-dssbrain"}
  }'
```

## 9. 日志导入

### `POST /api/games/import`

请求体外层固定为对象：

| 字段 | 必填 | 说明 |
|---|---|---|
| `log` | 是 | JSON 对象、JSON 数组、JSON 文本字符串或坐标文本字符串 |
| `filename` | 否 | 仅用于标题和 `imported` 事件；不会从磁盘读取此文件 |

响应 201 `{ "game": Game, "games": [Game] }`。单局导入时 `games` 只有一个元素；导入本工具导出的历史文件时会一次创建多局，前端自动打开第一局并把其余写入历史。导入只建立复盘记录，**不会启动或恢复算法进程**。前端也禁止直接在导入记录上实时落子；续弈应创建分支。

### 9.1 JSON 导入结构

`log` 可以直接是：

1. 本工具新导出的可读 JSON（含 `对局` 数组，或单个含 `对局编号`/`记录` 的对象）；
2. 旧版历史导出（`schema: "gomoku-arena-history-v1"`，含 `games` 数组）；
3. 旧版单局导出或含 `moves` 的对象；
4. `Move` 数组，等价于 `{ "moves": [...] }`；
5. 含 `game` 对象的外层对象；
6. 上述内容的 JSON 字符串，或以 JSON 数组字符串表示的着法列表。

#### 可读格式（推荐，也是当前导出的格式）

```json
{
  "格式": "五子棋算法对战台 · 可读对局记录",
  "版本": 1,
  "对局": [
    {
      "对局编号": "G0001",
      "标题": "gomoku-v4 vs a11",
      "模式": "算法对局",
      "黑方": { "类型": "算法", "名称": "gomoku-v4", "算法ID": "algo-eb37..." },
      "白方": { "类型": "算法", "名称": "a11", "算法ID": "algo-ed0b..." },
      "结果": "白方胜",
      "结束原因": "five_in_a_row",
      "记录": ["1. BLACK 4 4", "2. WHITE 4 5", "3. BLACK 3 5"],
      "每手耗时毫秒": [0, 1410, 980]
    }
  ]
}
```

可识别键：

| 键 | 含义 |
|---|---|
| `对局` | 对局数组；单局文件也使用只含一局的数组 |
| `对局编号` | 如 `G0001`；编号未被占用时保留，否则自动分配新编号 |
| `标题` | 对局标题，缺省时回退到文件名 |
| `模式` | `算法对局` / `人机对局` / `双人对局`，也接受 `ai` / `human` / `local` |
| `黑方`、`白方` | `{ 类型, 名称, 算法ID }`；`类型` 为“算法”或“人类” |
| `结果` | `黑方胜` / `白方胜` / `和棋` / `进行中` / `已中断` |
| `结束原因` | 原样保留为 `resultReason` |
| `记录` | 着法字符串数组，支持 `1. BLACK 4 4`、`BLACK 4 4`、`PLACE 4 5`、`4 4` |
| `初始局面` | 仅用于阅读，导入时会按规则重新生成，不参与 moves |
| `每手耗时毫秒` | 与 `记录` 对齐的耗时数组，用于恢复算法耗时；可省略 |
| `父对局ID`、`分支手数` | 可选，保留分支关系 |

#### 旧版字段（仍兼容）

```json
{
  "title": "导入示例",
  "mode": "human",
  "status": "finished",
  "winner": 0,
  "resultReason": "imported",
  "parentId": null,
  "branchFrom": null,
  "players": {
    "black": { "type": "human", "name": "黑方" },
    "white": { "type": "algorithm", "algorithmId": "builtin-dssbrain", "name": "白方" }
  },
  "black": { "type": "human", "name": "黑方" },
  "white": { "type": "algorithm", "algorithmId": "builtin-dssbrain", "name": "白方" },
  "moves": [
    { "row": 4, "col": 4, "color": 1, "source": "import", "elapsedMs": 0 },
    { "row": 4, "col": 5, "color": 2, "source": "import", "elapsedMs": 0 }
  ],
  "events": [],
  "error": null
}
```

规则与默认值：

- `moves`（或可读格式的 `记录`）必须存在且通过第 3.4 节校验。
- 顶层 `black`/`white` 优先于 `players.black`/`players.white`；可读格式的 `黑方`/`白方` 优先。
- 导入玩家缺省为 `human`，名称为“导入黑方”/“导入白方”；算法玩家的 `algorithmId` 可缺失并转为空字符串，但之后创建分支时应选择有效算法。
- `mode` 仅接受 `human`/`ai`/`local`，否则默认 `human`；可读格式的中文模式名会转换。
- `title` 缺省时使用 `filename` 的 basename（去掉最后一个扩展名），再缺省为“导入对局 YYYY-MM-DD”。
- `status` 可为 `playing`/`finished`/`error`；缺省为 **`finished`**，即使导入着法本身尚未终局。
- `winner` 仅接受数字 `0`/`1`/`2`；缺省使用动态着法推导结果，可读格式会从 `结果` 推导。
- `resultReason` 缺省使用推导原因；若无推导原因且状态为 `finished`，使用 `imported`。
- `error` 仅在为对象时保留；`events` 仅保留其中对象项，然后追加 `imported` 事件。
- 导出文件里的 `对局ID`、创建时间、更新时间、`initial`、`stats` 不会原样恢复：新导入生成新 ID 和创建时间，固定四子重新生成，统计由着法重新计算；可读格式的 `每手耗时毫秒` 会恢复到对应着法。
- `parentId` 仅字符串时保留，`branchFrom` 仅整数时保留。

外层请求示例：

```bash
curl -X POST "$BASE/api/games/import" \
  -H 'Content-Type: application/json' \
  --data-binary '{
    "filename":"sample.json",
    "log":{
      "title":"JSON 导入示例",
      "moves":[
        {"row":4,"col":4},
        {"row":4,"col":5}
      ]
    }
  }'
```

### 9.2 坐标文本格式

文本先移除 UTF-8 BOM，再逐行处理。每行会去掉 `//`、`#`、`;` 后的注释，并 trim。以下行忽略：

- 空行；
- `DEBUG ...`；
- `START ...`、`OK`、`END ...`。

坐标分隔可用空白，也可使用英文/中文逗号或冒号（`,`、`，`、`:`、`：`）。支持三种着法行：

```text
BLACK 4 4
WHITE 4 5
黑 3 3
白 3 4
```

```text
PLACE 4 5
TURN 4 4
```

```text
4 4
4 5
```

- `BLACK`/`WHITE`/`黑`/`白` 行显式指定颜色，必须符合交替顺序。
- 行首的手数编号会自动忽略，例如 `1. BLACK 4 4`、`12、WHITE 4 5` 与不带编号等价，便于直接粘贴导出的 `记录`。
- `PLACE row col`、`TURN row col` 和裸 `row col` 不携带颜色，按数组顺序自动黑白交替。
- 这些行在导入时都只是历史着法；`PLACE`/`TURN` 的协议方向差异不影响导入顺序。
- 不要把初始四子写入日志的 `moves`。
- 任一行无法识别会报 400 `INVALID_LOG_LINE`，并给出一基行号。

文本外层请求示例（JSON 字符串中的 `\n` 表示换行）：

```bash
curl -X POST "$BASE/api/games/import" \
  -H 'Content-Type: application/json' \
  --data-binary '{
    "filename":"match.log",
    "log":"START 1\nOK\n4 4\nPLACE 4 5\nDEBUG replay\nEND 0"
  }'
```

### 9.3 导入错误

常见错误包括：

- 400 `LOG_REQUIRED`：外层缺少 `log`。
- 400 `INVALID_LOG`：`log` 类型不受支持。
- 400 `EMPTY_LOG`：空白字符串。
- 400 `INVALID_IMPORT_JSON`：以 `{` 或 `[` 开头但不是有效 JSON。
- 400 `MOVES_REQUIRED`：解析结果没有 `moves` 数组或可读 `记录`。
- 400 `INVALID_IMPORT_ITEM`：多局导入中有对局缺少记录，整批取消。
- 400 `INVALID_LOG_LINE`：文本行无法识别。
- 400 动态着法校验错误：`INVALID_MOVES`、`TOO_MANY_MOVES`、`INVALID_MOVE`、`INVALID_COORDINATE`、`OCCUPIED`、`COLOR_ORDER`、`MOVES_AFTER_END`。

## 10. 导出

### `GET /api/games/:id/export`

响应 200，`Content-Type: application/json; charset=utf-8`，带 `Content-Disposition: attachment`，内容为 **2 空格缩进的可读 JSON**。文件名格式为 `gomoku-<对局编号>-<清理后标题>-<时间戳>.json`，中文标题会被替换为下划线，为空时仅保留编号。

结构与 `GET /api/history/export` 完全相同（见 6.4），只是 `对局` 数组固定只包含一局：

```json
{
  "格式": "五子棋算法对战台 · 可读对局记录",
  "版本": 1,
  "导出时间": "2026-12-06T00:10:00.000Z",
  "统计": { "对局数": 1, "总手数": 62, "黑方胜": 0, "白方胜": 1, "和棋": 0, "未完": 0 },
  "对局": [
    {
      "对局编号": "G0001",
      "标题": "gomoku-v4 vs a11",
      "模式": "算法对局",
      "黑方": { "类型": "算法", "名称": "gomoku-v4", "算法ID": "algo-eb37..." },
      "白方": { "类型": "算法", "名称": "a11", "算法ID": "algo-ed0b..." },
      "结果": "白方胜",
      "手数": 62,
      "初始局面": ["BLACK 5 6", "BLACK 6 5", "WHITE 5 5", "WHITE 6 6"],
      "记录": ["1. BLACK 4 4", "2. WHITE 4 5"],
      "每手耗时毫秒": [0, 1410]
    }
  ]
}
```

```bash
curl -OJ "$BASE/api/games/$GAME_ID/export"
```

导出的文件可以直接作为 `/api/games/import` 的 `log` 重新导入。应把整个导出对象放在外层 `log` 字段中（或把 JSON 文本作为 `log` 字符串），不能把裸导出对象当作整个请求体。导入会创建新对局 ID；若文件中的 `对局编号` 已被占用，会自动分配新编号。

## 11. 删除对局

### `DELETE /api/games/:id`

无请求体。服务先关闭该对局的算法会话，再从内存和历史文件删除。

响应 200：

```json
{ "ok": true, "id": "被删除的对局 ID" }
```

```bash
curl -X DELETE "$BASE/api/games/$GAME_ID"
```

- 对局不存在返回 404 `GAME_NOT_FOUND`。
- 删除不可撤销。
- 只删除指定记录，不级联删除其父局或以它为父局的分支，也不删除算法。

## 12. 源码下载与排位赛

### 12.1 `GET /api/algorithms/:id/source`

下载该算法的源码副本：

- `DSsBrain` 取 `examples/DSsBrain.cpp`；
- 导入算法取 `runtime/algorithms/<id>/<filename>`；
- `Rapfi 250615` 取 `builtin/rapfi/rapfi-250615-src.zip`（GPL-3.0 对应源码）。

- 成功：200；单文件源码为 `Content-Type: text/plain; charset=utf-8`，源码包为 `application/zip`；`Content-Disposition: attachment`，`filename*` 为 `<算法名>-<源码文件名>`。
- 404 `ALGORITHM_NOT_FOUND`：算法不存在。

```bash
curl -OJ "$BASE/api/algorithms/builtin-dssbrain/source"
curl -OJ "$BASE/api/algorithms/algo-xxxxxxxx/source"
```

### 12.2 `GET /api/tournaments`

按 `updatedAt` 倒序返回摘要（不含对阵明细）：

```json
{
  "tournaments": [
    {
      "id": "tour-9d8e04c6-6827-47f2-a788-ed0664365510",
      "name": "6 月算法联赛",
      "status": "running",
      "participantCount": 6,
      "gamesPerPair": 2,
      "leader": { "name": "Gomoku Beta", "points": 3 },
      "progress": { "matches": 15, "done": 1 },
      "createdAt": "2026-12-07T14:19:12.771Z",
      "updatedAt": "2026-12-07T14:25:40.115Z"
    }
  ]
}
```

`leader` 仅在该赛事已有完成的对阵时给出，否则为 `null`。

### 12.3 `POST /api/tournaments`

创建并立即开赛。

| 字段 | 类型 | 说明 |
|---|---|---|
| `name` | string | 赛事名称，必填，最长 120 字符 |
| `gamesPerPair` | int | 每对算法对局数，取 `2/4/6/8/10`，缺省 2；奇数局按 A、B、A… 交替先手，因此偶数局天然黑白各半 |
| `algorithmIds` | string[] | 至少 2 个算法 ID，重复项自动去重，按数组顺序决定对阵顺序 |
| `parallelism` | int | 同时进行的场数，`1..4`，缺省 1；越大越快但更吃 CPU |

- 201：`{ "tournament": <Tournament> }`，此时 `status = "running"`，后台按 `parallelism` 并发开赛。
- 400 `INVALID_NAME`、`INVALID_BODY`、`NOT_ENOUGH_ALGORITHMS`；`parallelism` 超出范围会被夹到 `1..4`
- 404 `ALGORITHM_NOT_FOUND`
- 409 `DUPLICATE_PARTICIPANT_NAME`：同一赛事内出现同名算法，需先重命名

```bash
curl -X POST "$BASE/api/tournaments" -H "Content-Type: application/json" \
  -d '{"name":"6 月算法联赛","gamesPerPair":2,"parallelism":2,"algorithmIds":["builtin-dssbrain","algo-xxxxxxxx"]}'
```

### 12.4 `GET /api/tournaments/:id`

返回 `{ "tournament": ... }`：

| 字段 | 说明 |
|---|---|
| `status` | `running` / `paused` / `finished` |
| `gamesPerPair` | 每对算法局数 |
| `parallelism` | 同时进行场数（1–4） |
| `timing` | `{ parallelism, totalGames, doneGames, remainingGames, averageGameMs, etaMs }`：预计剩余时间依据已完成对局的实测平均耗时 |
| `participants[]` | `{ id, name, algorithmId, addedAt }`；`id` 是参赛者 ID（`p-...`），不是算法 ID |
| `standings[]` | 积分榜，见下 |
| `progress` | `{ matches, done, pending, running, error }` |
| `currentMatch` | 正在进行的对阵摘要 `{ id, a, b, games, progress, winsA, winsB }` 或 `null` |
| `currentMatches[]` | 所有正在进行的对阵，结构与 `currentMatch` 相同 |
| `matches[]` | `{ id, a, b, aName, bName, status, result, winsA, winsB, progress, games[], gameResults[], error, startedAt, finishedAt }` |

`standings[]` 每行：`rank`、`id`、`name`、`algorithmId`、`wins`、`draws`、`losses`、`played`、`points`、`gameWins`、`gameLosses`、`lastGameId`（该算法最近一局的 `game.id`，可直接 `/api/games/:id` 复盘）。

计分与排序：**胜 3 分、平 1 分、负 0 分**；依次比较 `points` → `wins` → `gameWins - gameLosses` → 名称（`zh-Hans-CN`）。三项完全并列时共享同一 `rank`。

`matches[].gameResults[]` 每项：`{ id, winner, aIsBlack, winnerIsA, moves, durationMs, reason, status }`，`durationMs` 为该局从建局到结束的实测耗时。`winner` 为 1/2/0（黑/白/和），`winnerIsA` 表示 A 方是否获胜。

### 12.5 `POST /api/tournaments/:id/participants`

中途追加参赛算法，请求体 `{ "algorithmId": "algo-..." }`。

- 201：`{ "tournament": ... }`。新算法会与所有既有算法补齐一轮对阵；若赛事已 `finished`，会重新变为 `running` 并继续开赛。
- 400 `ALGORITHM_REQUIRED`
- 404 `ALGORITHM_NOT_FOUND`、`TOURNAMENT_NOT_FOUND`
- 409 `ALREADY_PARTICIPANT`、`DUPLICATE_PARTICIPANT_NAME`

```bash
curl -X POST "$BASE/api/tournaments/$ID/participants" -H "Content-Type: application/json" \
  -d '{"algorithmId":"algo-xxxxxxxx"}'
```

### 12.5.1 `DELETE /api/tournaments/:id/participants/:pid`

把某个算法移出赛事。`:pid` 是参赛者 ID（`p-...`，来自 `participants[].id` 或 `standings[].id`），不是 `algorithmId`。

- 200：

```json
{
  "ok": true,
  "tournament": { "...": "更新后的赛事" },
  "removed": { "participant": { "id": "p-...", "name": "...", "algorithmId": "..." }, "matches": 2, "games": 4 }
}
```

- 语义：移除该参赛者、删除它参与的全部对阵（含已完成的），积分榜按剩余对阵重算。**对局本身不删除**，仍留在 `/api/history` 且带 `game.tournament` 标记，可继续复盘或导出。算法库中的算法不受影响。
- 只剩一个算法时拒绝：409 `LAST_PARTICIPANT`（应直接删除赛事）。
- 404 `PARTICIPANT_NOT_FOUND`、`TOURNAMENT_NOT_FOUND`。

```bash
curl -X DELETE "$BASE/api/tournaments/$ID/participants/p-xxxxxxxx"
```

### 12.6 `POST /api/tournaments/:id/pause` 与 `/resume`

- `pause`：`status` 改为 `paused`。**当前正在下的那一局会走完**，之后该对阵回到 `pending`，已完成的局次保留在 `match.progress` 中。
- `resume`：`status` 改为 `running`，从该对未完成的局次继续，不会重下已完成的局。
- 均为 200：`{ "tournament": ... }`。

### 12.6.1 `POST /api/tournaments/:id/matches/:mid/retry`

重试异常中断的对阵。`:mid` 是 `matches[].id`。

- 200：

```json
{
  "tournament": { "...": "更新后的赛事" },
  "discarded": { "games": 1, "winsA": 1, "winsB": 0 }
}
```

- 语义：把该场重置为 `pending`，清空 `progress`、`games`、`gameResults`、`winsA/winsB`、`error`，整场重新开赛；积分榜按剩余对阵重算。已下完的对局本身仍保留在历史里。若赛事为 `paused`，重试后仍是待赛状态，点「继续」开始；若赛事已 `finished`，会回到 `running` 并立即开赛。
- 409 `MATCH_NOT_RETRYABLE`：只有 `status = "error"` 的场次可以重试。
- 404 `MATCH_NOT_FOUND`、`TOURNAMENT_NOT_FOUND`。

```bash
curl -X POST "$BASE/api/tournaments/$ID/matches/$MID/retry"
```

### 12.6.2 `POST /api/tournaments/:id/parallelism`

调整同时进行的场数，可在赛事进行中调用。

```json
{ "parallelism": 3 }
```

- 200：`{ "tournament": <Tournament> }`。
- 调高：立即补开新场次，直到达到新数量。
- 调低：**不打断正在下的对局**，它们打完当前场次后按新数量继续。
- 400 `INVALID_PARALLELISM`：不是 `1..4` 的整数。
- 404 `TOURNAMENT_NOT_FOUND`。

```bash
curl -X POST "$BASE/api/tournaments/$ID/parallelism" -H "Content-Type: application/json" -d '{"parallelism":2}'
```

### 12.7 `DELETE /api/tournaments/:id`

删除赛事本身。200：`{ "ok": true, "id": "..." }`。已经下完的对局仍保留在 `/api/history`，并带有 `game.tournament = { id, name, matchId, round }` 标记，可继续复盘、导出或删除。

### 12.8 持久化与重启

- 赛事写入 `data/tournaments.json`（原子写入，与历史、算法库同级的独立文件）。
- 服务重启后：`running` 赛事降级为 `paused`；重启瞬间仍在进行的那一组对阵会重置为 `pending`，其已完成的局次与积分榜成绩保留，需手动 `POST /api/tournaments/:id/resume` 才会继续（重启后没有活动算法子进程，无法自动续弈）。

## 13. 历史与算法持久化

服务使用本地 JSON 文件和运行目录，不使用数据库。

| 路径 | 内容 |
|---|---|
| `data/history.json` | 全部 `Game`，外层为 `{ "schema": "gomoku-arena-history-v1", "nextGameNo": 4, "games": [...] }` |
| `data/backups/` | 批量删除前的完整对局备份，可直接作为导入日志恢复 |
| `data/algorithms.json` | 算法元数据，外层为 `{ "schema": "gomoku-arena-algorithms-v1", "algorithms": [...] }` |
| `runtime/algorithms/<algorithm-id>/` | 上传源码及编译出的 `algorithm`（Windows 为 `algorithm.exe`） |
| `examples/DSsBrain.cpp` | 内置算法源码，不复制为上传源码 |

行为要点：

- 启动时创建所需目录，读取算法元数据和历史；加载器也兼容历史文件直接保存数组的旧形式。
- 写入采用进程内串行队列，并通过“临时文件 + rename”原子替换目标 JSON。
- 创建、更新、结束、导入、分支和删除等操作会触发历史持久化。
- **服务重启不会恢复算法子进程。** 启动时仍为 `playing` 的历史对局会改为 `status = "error"`、`resultReason = "server_restarted"`，并写入 `SERVER_RESTARTED` 错误；可通过 `/branch` 新建进程续弈。
- 导出只生成 HTTP 下载响应，不另行写入导出文件。
- 算法可执行文件缺失时会按已保存源码重编译；内置算法还会根据源码 SHA-256/大小变化更新元数据并重编译。
- 内存限制、进程隔离和权限隔离不是该持久化机制的一部分，仍须遵守本机安全边界。

## 14. 静态资源与附加错误

所有非 `/api/` 路径进入静态文件服务：

- 仅支持 GET/HEAD；其他方法为 405 `METHOD_NOT_ALLOWED`。
- URL 解码失败或含 NUL 为 400 `INVALID_PATH`。
- 路径跳出 `public/` 为 403 `FORBIDDEN_PATH`。
- 文件不存在为 404 `STATIC_NOT_FOUND`。
- 成功响应带 `Cache-Control: no-cache` 和 `X-Content-Type-Options: nosniff`；HEAD 不返回文件正文。

```bash
curl -I "$BASE/"
curl "$BASE/app.js"
```

## 15. 错误码速查

### HTTP 请求/输入错误

`INVALID_JSON`、`JSON_TOO_LARGE`、`INVALID_BODY`、`INVALID_MODE`、`INVALID_PLAYER`、`ALGORITHM_REQUIRED`、`ALGORITHM_NOT_FOUND`、`TOURNAMENT_NOT_FOUND`、`NOT_ENOUGH_ALGORITHMS`、`INVALID_PARALLELISM`、`ALREADY_PARTICIPANT`、`DUPLICATE_PARTICIPANT_NAME`、`PARTICIPANT_NOT_FOUND`、`LAST_PARTICIPANT`、`MATCH_NOT_FOUND`、`MATCH_NOT_RETRYABLE`、`GAME_NOT_FOUND`、`GAME_NOT_PLAYING`、`GAME_INITIALIZING`、`NOT_HUMAN_TURN`、`NOT_ALGORITHM_TURN`、`NO_ACTIVE_PROCESS`、`INVALID_COLOR`、`INVALID_COORDINATE`、`OCCUPIED`、`INVALID_CURSOR`、`SYNC_MISMATCH`、`API_NOT_FOUND`。

### 源码/编译错误

`INVALID_SOURCE`、`SOURCE_TOO_LARGE`、`INVALID_NAME`、`COMPILE_FAILED`、`COMPILE_TIMEOUT`、`COMPILER_UNAVAILABLE`、`BUILTIN_TOO_LARGE`。

### 导入/动态着法错误

`LOG_REQUIRED`、`INVALID_LOG`、`EMPTY_LOG`、`INVALID_IMPORT_JSON`、`MOVES_REQUIRED`、`INVALID_LOG_LINE`、`INVALID_MOVES`、`TOO_MANY_MOVES`、`INVALID_MOVE`、`MOVES_AFTER_END`、`COLOR_ORDER`，以及坐标相关错误。

### 对局内算法错误（通常位于 `game.error.code`）

`START_TIMEOUT`、`TURN_TIMEOUT`、`TOTAL_TIMEOUT`、`ILLEGAL_MOVE`、`PROTOCOL_ERROR`、`ENGINE_CLOSED`、`ENGINE_ERROR`、`SERVER_RESTARTED`、`RESIGNED`、`SYNC_MISMATCH`。

算法错误不要只根据 HTTP 状态判断：创建或 `/turn` 请求可以是 200/201，但返回的 `game.status` 已经是 `error`。
