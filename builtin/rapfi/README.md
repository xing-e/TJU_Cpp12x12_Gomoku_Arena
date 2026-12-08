# Rapfi 250615 · 内置引擎

本目录是「五子棋算法对战台」内置的第二个算法 **Rapfi 250615**。它不是单文件 C++ 源码，而是一个
独立引擎进程：平台通过 `builtin` 桥接层把课程协议（`START / PLACE / TURN / END`）翻译成 Rapfi 的
Gomocup 协议（`START 12 / BOARD / DONE`），引擎本身不需要做任何改动。

## 来源与许可

| 项 | 值 |
|---|---|
| 上游 | <https://github.com/dhbloo/rapfi>（原仓库 <https://github.com/dotb1ue/rapfi>） |
| 版本 | 250615 |
| 提交 | `1be1551ced57e38d53ed58f6d74bf6f8b4bdc230` |
| 许可 | **GPL-3.0**，全文见 `COPYING.txt` |
| 完整源码 | `rapfi-250615-src.zip`（181 个文件，与上游提交一致，未做修改） |

Rapfi 采用 GPL-3.0。本项目以同一许可分发其可执行文件，并在同目录提供完整对应源码与构建说明；
如需重新构建，解压 `rapfi-250615-src.zip` 后按下方命令操作即可。

## 12×12 适配

- 棋盘 12×12、自由规则、初始四子 `(5,6)(6,5)` 黑、`(5,5)(6,6)` 白，与课程作业一致。
- `config.toml` 基于发布版配置微调：单线程、关闭数据库、`coord_conversion_mode = "none"`，
  12×12 下没有匹配的 Mix9 网络，因此使用**经典估值**（`model210901.bin` 为随包的估值参数）。
- 每手思考时间由平台传入（默认 **1400 ms**），并随 `INFO time_left` 递减，整局控制在 90 秒以内。
- 引擎按 `BOARD` 全量局面走子，因此桥接层每手都会重发整盘，避免增量同步的不一致。

## 构建

本目录的 `pbrain-rapfi.exe` 由 MinGW-w64 GCC 16.2.0 以 **SSE（不含 AVX2/AVX512/BMI2/VNNI）**
构建，可在任意 x86-64 Windows 上运行，不依赖 MinGW 运行库：

```powershell
cmake -S .\rapfi-250615\Rapfi -B .\build -G "MinGW Makefiles" -DCMAKE_BUILD_TYPE=Release `
      -DUSE_SSE=ON -DUSE_AVX2=OFF -DUSE_AVX512=OFF -DUSE_VNNI=OFF -DUSE_BMI2=OFF -DNO_COMMAND_MODULES=ON
cmake --build .\build --parallel
```

> 上游 README 提到同工具链的 AVX2 版本在搜索中会崩溃，因此这里固定使用 SSE 构建。

## 协议桥接

平台侧（`server.js` 的 `RapfiSession`）负责：

1. 启动 `pbrain-rapfi.exe`，工作目录为本目录；
2. `START <color>` → `INFO rule 0` + `START 12`，等待 `OK`；
3. 对手 `PLACE` 只记录在本地棋谱中，不发给引擎；
4. `TURN` → `INFO timeout_turn` / `INFO time_left` / `BOARD` + 全部棋子 + `DONE`，读回 `row,col`；
5. `END` → 发送 `END` 后结束进程。

Rapfi 输出的 `MESSAGE ...` 行会被转成复盘中可见的 `DEBUG` 事件，不参与协议判定。

## 目录内容

| 文件 | 说明 |
|---|---|
| `pbrain-rapfi.exe` | SSE 构建的引擎（约 4.6 MiB） |
| `config.toml` | 12×12 运行配置 |
| `model210901.bin` | 经典估值参数 |
| `rapfi-250615-src.zip` | 完整上游源码（GPL-3.0 对应源码） |
| `COPYING.txt` | GPL-3.0 许可全文 |
