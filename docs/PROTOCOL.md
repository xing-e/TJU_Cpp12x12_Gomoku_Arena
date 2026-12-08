# 五子棋算法通信协议

本文描述 Gomoku Arena 内置 C++ 算法与对局服务之间的标准输入/标准输出协议，并区分课程作业评测约束与本项目 `server.js` 的实际行为。HTTP 接口见 [API.md](./API.md)。

## 1. 规则来源与适用范围

- 当前对局是 **12×12 自由五子棋（无禁手）**，不是黑白棋。
- 当前规则以课程 **2026 年五子棋作业 PDF** 为准；本文按本项目实现整理协议细节。
- 上游项目 [sse2017-reversi-fun/about](https://github.com/sse2017-reversi-fun/about/tree/master) 是 **2017 年 16×16 黑白棋（Reversi）** 项目。这里仅将其视为进程协议与评测思路的来源，不能拿它的棋盘尺寸、初始局面、行棋或胜负规则替代当前五子棋规则。
- 本项目内置参考实现为 `examples/DSsBrain.cpp`，使用 C++17，可作为协议和时间管理示例；它不是唯一合法算法。

## 2. 棋盘与行棋规则

### 2.1 坐标

- 棋盘有 12 行、12 列，共 144 个交叉点。
- 所有坐标均写作 `row col`，即 **行在前、列在后**。
- `row` 和 `col` 都是 `0..11` 的整数，不是 `1..12`。
- 棋盘值可用 `0` 表示空位、`1` 表示黑子、`2` 表示白子。

### 2.2 固定初始四子

每局在动态着法开始前已经放置：

| 颜色 | 坐标 `(row, col)` |
|---|---|
| 黑 | `(5,6)`、`(6,5)` |
| 白 | `(5,5)`、`(6,6)` |

中心局面为：

```text
       col 5  col 6
row 5    白      黑
row 6    黑      白
```

固定四子之后由 **黑方先行动态第 1 手**，随后黑白交替。

### 2.3 动态着法

- 对局记录中的 `moves` **只包含固定四子之后实际落下的棋子**，不包含初始四子。
- 因而 `moves[0]` 是黑方动态第 1 手，`moves[1]` 是白方动态第 2 手，以此类推。
- 最多有 `144 - 4 = 140` 条动态着法。
- 不得落在已有初始四子或动态棋子的位置。

### 2.4 胜负与和棋

- 自由五子棋无禁手，黑方没有长连、三三或四四禁手。
- 一方落子后，在横、竖、两条对角线任一方向形成 **连续 5 子或更多** 即获胜，也就是 `>=5`，长连同样获胜。
- 每次落子后立即判胜；终局后不能再有着法。
- 若棋盘 144 个位置全部占满且最后一手未获胜，则为和棋，`winner = 0`。

## 3. 进程模型与传输约定

每个算法玩家由服务启动为一个独立子进程，通过管道通信：

- 服务向算法的 **stdin** 写入命令。
- 算法向 **stdout** 写协议响应；调试信息可按规定使用 `DEBUG`，更推荐写到 **stderr**。
- 每条命令和响应占一行，使用 `\n` 结尾；读取方兼容 CRLF。
- 坐标响应只能包含坐标本身，不能把说明文字、单位或提示语写在同一行。
- `OK` 和坐标响应后必须立即刷新 stdout。C++ 可用 `fflush(stdout)`，或 `std::cout << ... << std::endl` / `std::cout.flush()`。
- 算法应持续读取命令，不要在每次 `TURN` 后退出。
- 算法内部必须自行保存初始四子、对手 `PLACE` 落子以及自己每次 `TURN` 的落子。

正常时序示例（算法执黑）：

```text
服务 -> 算法: START 1
算法 -> 服务: OK
服务 -> 算法: TURN
算法 -> 服务: 4 4
服务 -> 算法: PLACE 4 5
服务 -> 算法: TURN
算法 -> 服务: 3 3
服务 -> 算法: END 1
```

示例中的 `PLACE 4 5` 是白方着法；初始四子不会再通过 `PLACE` 重放。

## 4. 命令与响应

### 4.1 `START 1` / `START 2`

服务启动算法进程后发送：

```text
START 1
```

或：

```text
START 2
```

`1` 表示算法执黑，`2` 表示算法执白；`START 1/2` 是文档中的二选一写法，不是待发送的字面命令。

算法必须：

1. 清空上一局状态并载入固定初始四子。
2. 保存己方颜色，重置己方计时等局内状态。
3. 在 **1 秒内** 向 stdout 返回且只返回：

   ```text
   OK
   ```

本地服务对响应行会去除首尾空白，但要求结果严格等于大写 `OK`。握手超时记为 `START_TIMEOUT`；返回其他内容记为 `PROTOCOL_ERROR`。

### 4.2 `PLACE row col`

服务用该命令通知算法：**对手**在 `(row,col)` 落子。

```text
PLACE 4 5
```

算法应把该点更新为对手颜色，**不得返回 `OK`、坐标或其他协议响应**。普通调试应写 stderr；符合后文规范的 stdout `DEBUG` 行不计作坐标响应。

### 4.3 `TURN`

服务发送：

```text
TURN
```

表示轮到算法落子。算法必须在时限内向 stdout 返回：

```text
row col
```

例如：

```text
4 4
```

要求：

- 恰好两个整数，顺序为行、列，以空白分隔。
- 坐标必须在 `0..11` 且目标点为空。
- 输出后立即 flush。
- 算法还必须把这次自己的落子写入内部棋盘；服务不会再用 `PLACE` 回送这一手。
- 越界或占用已有棋子的位置属于非法落子，格式不符属于协议错误。

本地服务等待 `TURN` 响应时，非 `DEBUG` 的第一行会被当作坐标响应；在没有任何待处理响应时输出非 `DEBUG` 行，会直接触发 `PROTOCOL_ERROR` 并终止进程。

### 4.4 `END field`

对局结束或会话关闭时，服务发送：

```text
END field
```

`field` 是相对当前算法自身的单个整数结果字段，与课程 PDF 一致：

| 值 | 含义 |
|---:|---|
| `0` | 和棋；服务正常关闭/删除未分出胜负的会话时也使用 `0` |
| `1` | 己方获胜 |
| `2` | 对方获胜 |

调用日志或数据库里的绝对胜方时要注意：`game.winner = 1` 表示黑方、`2` 表示白方；发送给各个算法的 `END` 会按该算法执子颜色转换。例如黑方获胜时，黑方收到 `END 1`，白方收到 `END 2`。

算法无需也不应回复 `END`。可在该命令后清理本局状态；若进程还可能复用，应保留读取下一条 `START` 的能力。内置 `DSsBrain.cpp` 收到 `END` 后继续读命令，并依靠下一次 `START` 重置。

本地实现发送 `END` 后会关闭算法 stdin，并等待进程退出；约 300 ms 后仍未退出则强制终止。因此算法不应在 `END` 后执行耗时清理。

## 5. DEBUG 与输出隔离

### 5.1 作业限额

课程作业的 DEBUG 要求是：

- **单行最多 16 KiB**；
- **一局总 DEBUG 输出最多 32 KiB**。

应按字节预算控制输出，并给中文等 UTF-8 多字节字符留出空间。不要在 stdout 输出超长调试行，也不要把调试文本拼到坐标后面。

这两个 DEBUG 限额是 **作业要求**，不能由本地对战台代码推定已被强制执行：本地服务没有实现 16 KiB/32 KiB 的 DEBUG 配额检查。提交前算法必须自行遵守。

### 5.2 本地服务识别方式

本地服务会把 stdout 中以下形式的行识别为调试事件，而不当作协议坐标：

```text
DEBUG 搜索深度=8，候选点=26
```

前缀 `DEBUG` 不区分大小写，后面应为空格或行尾；服务保存到 `events` 时会去掉前缀及其后的一个空格。普通坐标响应仍只能是 `row col`。

**最稳妥的做法是把诊断写 stderr，把 stdout 严格保留给协议。** stderr 不会与坐标解析混杂。本地实现仅在内存中保留每个算法会话最多约 64 KiB 的 stderr 文本，且主要用于进程异常信息；这不是对作业 DEBUG 限额的替代实现。

## 6. 编译、资源与计时

### 6.1 作业评测环境

提交算法应按以下环境编写和测试：

| 项目 | 要求 |
|---|---|
| 操作系统/架构 | Linux x86_64，Docker 评测环境 |
| 语言 | 单文件 C++17 源码 |
| 编译优化 | `g++ -O2 -std=c++17` |
| 单手时间 | 2 秒 |
| 单方总时间 | 90 秒 |
| 内存 | 350 MiB |
| 源码大小 | 1 MiB |

等价编译形式：

```bash
g++ -O2 -std=c++17 main.cpp -o algorithm
```

不要依赖仅本机存在的第三方库、绝对路径、额外数据文件或网络服务。时间管理应留出通信、刷新和调度余量，不要把搜索截止时间恰好设成 2 秒或把 90 秒全部用于搜索。内置算法默认使用墙钟时间，正是为了避免只统计 CPU 时间造成偏差。

### 6.2 本地对战台实际实现

本地 `server.js` 同样使用：

```text
g++ -O2 -std=c++17 <source> -o <executable>
```

并实施以下行为：

- `START` 响应等待上限为 1000 ms。
- 每次 `TURN` 通常最多等待 2000 ms；若该方 90 秒总预算剩余不足 2 秒，则只等待剩余时间。
- 单方 90 秒总耗时按各次 `TURN` 请求的实际经过时间累加，包括创建分支时为同步己方历史着法而执行的 `TURN`。
- 每个算法玩家有独立进程和独立计时；人类玩家的等待时间不计入算法预算。
- 上传源码按 UTF-8 字节数限制为 1 MiB，编译超时为 **180 秒（3 分钟）**。
- 本地代码 **没有实现 350 MiB 内存限制**，也没有实现作业 DEBUG 的 16 KiB/32 KiB 配额。正式提交仍须满足作业要求。
- 本地编译在运行 `server.js` 的主机上完成；若在 Windows 本机运行，它不自动变成 Linux x86_64 Docker 环境。需要验证提交兼容性时，应另在指定 Linux x86_64 Docker 环境编译运行。

算法常见失败会记录到对局的 `error`/`resultReason`，通常判对方获胜，而不是一定映射为 HTTP 请求失败：

| 情况 | 典型错误码或结果 |
|---|---|
| START 超时 | `START_TIMEOUT` |
| 单手超时 | `TURN_TIMEOUT` / `turn_timeout` |
| 总时超时 | `TOTAL_TIMEOUT` / `total_timeout` |
| 非法坐标或占用点 | `ILLEGAL_MOVE` / `illegal_move` |
| 响应格式错误、非预期输出 | `PROTOCOL_ERROR` / `protocol_error` |
| 进程退出、stdin/stdout 异常 | `ENGINE_CLOSED` 等，结果常为 `crash` |

## 7. 最小 C++17 算法骨架

下面是一个**独立、完整、可编译**的最小实现。它不具备有竞争力的搜索能力，只选择第一个空点，但完整展示了初始四子、颜色、对手落子、己方落子、协议输出和 flush。

```cpp
#include <array>
#include <iostream>
#include <sstream>
#include <string>

using Board = std::array<std::array<int, 12>, 12>;

Board initialBoard() {
    Board board{};  // 值初始化为全 0
    board[5][6] = 1;
    board[6][5] = 1;
    board[5][5] = 2;
    board[6][6] = 2;
    return board;
}

bool inside(int row, int col) {
    return row >= 0 && row < 12 && col >= 0 && col < 12;
}

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    Board board = initialBoard();
    int myColor = 0;
    std::string line;

    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;

        std::istringstream input(line);
        std::string command;
        input >> command;

        if (command == "START") {
            int color = 0;
            input >> color;
            if (color != 1 && color != 2) continue;
            myColor = color;
            board = initialBoard();
            std::cout << "OK" << std::endl;  // std::endl 会 flush
        } else if (command == "PLACE") {
            int row = -1, col = -1;
            input >> row >> col;
            if (myColor != 0 && inside(row, col) && board[row][col] == 0) {
                board[row][col] = 3 - myColor;
            }
            // PLACE 无回复。
        } else if (command == "TURN") {
            if (myColor == 0) continue;  // 正常服务不会这样调用
            int row = -1, col = -1;
            for (int r = 0; r < 12 && row < 0; ++r) {
                for (int c = 0; c < 12; ++c) {
                    if (board[r][c] == 0) {
                        row = r;
                        col = c;
                        break;
                    }
                }
            }
            if (row < 0) continue;  // 满盘时服务应已经结束对局

            std::cout << row << ' ' << col << std::endl;
            board[row][col] = myColor;
        } else if (command == "END") {
            int field = 0;
            input >> field;  // 本地服务总会提供；保留字段便于记录结果
            // 不回复。继续读取可支持同一进程收到下一次 START。
        }
    }
    return 0;
}
```

编译：

```bash
g++ -O2 -std=c++17 main.cpp -o algorithm
```

加入搜索后，应替换“第一个空点”的选择逻辑，同时保留协议部分，并在内部维护总时限与单手截止时间。

## 8. 分支回放与 `SYNC_MISMATCH`

从历史第 `cursor` 手创建分支时，本地服务不会直接修改算法内部棋盘，而是启动新进程并逐手同步：

1. 发送 `START color` 并等待 `OK`。
2. 对历史中的对手着法发送 `PLACE row col`。
3. 对历史中该算法自己的着法发送 `TURN`，要求算法重新算出坐标。
4. 将重新算出的 `(row,col)` 与历史坐标逐手比较，全部一致才允许续弈。

限制源于协议本身：`PLACE` 只表达对手落子，没有“强制写入己方历史着法”的命令。因此，更换算法版本、随机搜索、依赖不可复现状态或时间导致选点变化时，都可能出现：

```text
SYNC_MISMATCH
```

本地服务对此返回 HTTP 409，并给出零基 `details.moveIndex`、`details.expected` 和 `details.actual`；新建分支会保存为 `status = "error"`、`resultReason = "sync_mismatch"`，原对局不受影响。此时不能假定内部棋盘已同步，也不能继续该分支；应使用原算法，或从算法能够完整复现的更早前缀创建分支。

若分支中只有人类玩家，则不需要算法进程同步。导入的历史记录也不会自动恢复原算法进程，应通过创建分支续弈。

### 8.1 内置引擎的例外：Rapfi

`builtin-rapfi` 不是单文件 C++ 算法，而是一个独立的 Gomocup 引擎。平台在 `server.js` 的
`RapfiSession` 中做协议翻译，因此它不受“逐手重放”限制：

- `START color` → `INFO rule 0` + `START 12`，等待 `OK`（引擎加载配置可能需要数秒）。
- 对手 `PLACE` 只记录在会话棋谱中，不转发给引擎。
- `TURN` → `INFO timeout_turn <ms>` + `INFO time_left <ms>` + `BOARD` 全盘 + `DONE`，读回 `row,col`。
- `END` → `END` 并结束进程。
- 引擎输出的 `MESSAGE ...` 会被转成 `DEBUG` 事件，不参与响应匹配。
- 初始化已有对局时直接注入棋谱，**不逐手重放**，因此从 Rapfi 对局分支不会出现 `SYNC_MISMATCH`。

实现细节、构建命令与 GPL-3.0 许可见 `builtin/rapfi/README.md`。

## 9. 提交前检查清单

- [ ] 棋盘是 12×12，坐标为 `row col` 且均为 `0..11`。
- [ ] 已载入正确的固定四子，且没有把它们放进动态 `moves`。
- [ ] 黑方动态先手，连续 `>=5` 获胜，无禁手，满盘为和棋。
- [ ] `START 1` 和 `START 2` 都能在 1 秒内完成初始化并输出 `OK`。
- [ ] `PLACE` 只更新对手棋子且不回复。
- [ ] `TURN` 只输出合法空点坐标，输出后 flush，并同步更新己方内部棋盘。
- [ ] stdout 没有多余文字；DEBUG 符合单行 16 KiB、总计 32 KiB，或改写 stderr。
- [ ] 单手 2 秒、单方 90 秒均有安全余量，内存不超过 350 MiB。
- [ ] 单文件源码不超过 1 MiB，能以 C++17、`-O2` 在 Linux x86_64 Docker 中独立编译（内置引擎 Rapfi 由平台桥接，不适用此条）。
- [ ] 需要历史分支时，算法能够复现自己的历史选点；否则已理解 `SYNC_MISMATCH` 限制。
