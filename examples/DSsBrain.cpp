// =============================================================
//  五子棋大脑程序 (12x12, 无禁手, 黑先)  —— 单文件 C++17
//  通信协议: START/PLACE/TURN/END, 全部走 stdin/stdout
//
//  算法要点:
//    1. 棋盘被拆成 54 条"极大线"(行/列/两个方向的对角线),
//       每条线用三进制编码, 线的棋型分值查表得到, 落子只影响 4 条线,
//       所以局面评估是 O(1) 增量更新的。
//    2. 迭代加深 + Alpha-Beta + 置换表 + 着法排序 + 强制挡四剪枝。
//    3. 2 秒/步、90 秒/局的时间控制。
// =============================================================
#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <cstdint>
#include <chrono>
#include <ctime>
#include <string>
#include <iostream>
#include <algorithm>

using namespace std;

static const int N = 12;
static const int NCELL = 144;

// ---------------- 棋型分值 ----------------
static const int S_FIVE = 10000000;   // 成五
static const int S_L4   = 5000000;    // 活四
static const int S_F4   = 800000;     // 冲四
static const int S_L3   = 120000;     // 活三
static const int S_S3   = 8000;       // 眠三
static const int S_L2   = 800;        // 活二
static const int S_S2   = 60;         // 眠二

static const int MATE = 500000000;
static const int INF  = 1000000000;
static const int EVAL_CAP = 200000000;

// ---------------- 全局棋盘 ----------------
static int  bd[NCELL];        // 0 空, 1 黑, 2 白
static int  turn = 1;         // 当前该谁走
static int  nearCnt[NCELL];   // 2 格邻域内的棋子数, 用于产生候选点

static uint64_t hashKey = 0;
static uint64_t zob[2][NCELL];

// ---------------- 线结构 ----------------
static const int MAXLINE = 64;
static int nLines = 0;
static int lineLen[MAXLINE];
static int8_t lineIdOf[4][NCELL];
static int8_t linePosOf[4][NCELL];
static int32_t lineCode[MAXLINE];       // 三进制编码
static int32_t lineScore[MAXLINE][3];   // [id][color]
static int32_t totScore[3];
static int32_t pow3[12];

// ---------------- 棋型表 ----------------
struct Pat { const char *p; int w; int len; };
static Pat PATS[] = {
    {"011110", S_L4, 6},                                   // 活四
    {"011112", S_F4, 6}, {"211110", S_F4, 6},              // 冲四
    {"11011",  S_F4, 5}, {"10111",  S_F4, 5}, {"11101", S_F4, 5},
    {"011100", S_L3, 6}, {"001110", S_L3, 6},              // 活三
    {"010110", S_L3, 6}, {"011010", S_L3, 6},
    {"211100", S_S3, 6}, {"001112", S_S3, 6},              // 眠三
    {"211010", S_S3, 6}, {"010112", S_S3, 6},
    {"210110", S_S3, 6}, {"011012", S_S3, 6},
    {"10011",  S_S3, 5}, {"11001",  S_S3, 5}, {"10101", S_S3, 5},
    {"001100", S_L2, 6}, {"011000", S_L2, 6}, {"000110", S_L2, 6},  // 活二
    {"010100", S_L2, 6}, {"001010", S_L2, 6}, {"010010", S_L2, 6},
    {"211000", S_S2, 6}, {"000112", S_S2, 6},              // 眠二
    {"210100", S_S2, 6}, {"001012", S_S2, 6},
    {"10001",  S_S2, 5},
};
static const int NPAT = (int)(sizeof(PATS) / sizeof(PATS[0]));

// ---------------- 线分值缓存 ----------------
struct SCache { uint32_t key; int32_t a, b; };
static const int SC_BITS = 19;
static SCache sc[1u << SC_BITS];

// =============================================================
//  基础工具
// =============================================================
// 正式比赛用墙钟时间(判题以墙钟计时); 本地公平对比测试可用 -DUSE_CPU_CLOCK 改用 CPU 时间
#ifdef USE_CPU_CLOCK
static inline long long nowMs() { return (long long)(clock() * 1000LL / CLOCKS_PER_SEC); }
#else
static inline long long nowMs() {
    using namespace std::chrono;
    return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}
#endif

static inline bool inB(int x, int y) { return x >= 0 && x < N && y >= 0 && y < N; }

// 对某条线算某个颜色的分值
static int scoreLineFor(const int *cs, int L, int c) {
    char s[20];
    s[0] = '2';                                   // 墙等价于对方子(都封堵)
    for (int i = 0; i < L; i++)
        s[i + 1] = (cs[i] == 0) ? '0' : (cs[i] == c ? '1' : '2');
    s[L + 1] = '2';
    s[L + 2] = 0;
    int slen = L + 2;

    for (int i = 0; i + 5 <= slen; i++)
        if (s[i] == '1' && memcmp(s + i, "11111", 5) == 0) return S_FIVE;

    int sc0 = 0;
    for (int k = 0; k < NPAT; k++) {
        const char *p = PATS[k].p;
        int pl = PATS[k].len;
        if (pl > slen) continue;
        int w = PATS[k].w;
        for (int i = 0; i + pl <= slen; i++)
            if (s[i] == p[0] && memcmp(s + i, p, pl) == 0) sc0 += w;
    }
    return sc0;
}

static inline void lookupScore(int len, int32_t code, int32_t &sa, int32_t &sb) {
    uint32_t key = ((uint32_t)len << 20) | (uint32_t)code;
    uint32_t idx = (key * 2654435761u) >> (32 - SC_BITS);
    SCache &e = sc[idx];
    if (e.key == key) { sa = e.a; sb = e.b; return; }
    int32_t tmp[12];
    int32_t cd = code;
    for (int i = 0; i < len; i++) { tmp[i] = cd % 3; cd /= 3; }
    sa = scoreLineFor(tmp, len, 1);
    sb = scoreLineFor(tmp, len, 2);
    e.key = key; e.a = sa; e.b = sb;
}

// =============================================================
//  初始化
// =============================================================
static void buildLines() {
    static const int DX[4] = {0, 1, 1, 1};
    static const int DY[4] = {1, 0, 1, -1};
    memset(lineIdOf, -1, sizeof(lineIdOf));
    nLines = 0;
    int tmp[12];
    for (int d = 0; d < 4; d++) {
        for (int x = 0; x < N; x++) {
            for (int y = 0; y < N; y++) {
                int px = x - DX[d], py = y - DY[d];
                if (inB(px, py)) continue;              // 不是线的起点
                int len = 0, cx = x, cy = y;
                while (inB(cx, cy)) { tmp[len++] = cx * N + cy; cx += DX[d]; cy += DY[d]; }
                if (len < 5) continue;
                int id = nLines++;
                lineLen[id] = len;
                for (int i = 0; i < len; i++) {
                    lineIdOf[d][tmp[i]] = (int8_t)id;
                    linePosOf[d][tmp[i]] = (int8_t)i;
                }
            }
        }
    }
}

static uint64_t splitmix64(uint64_t &x) {
    x += 0x9E3779B97F4A7C15ULL;
    uint64_t z = x;
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}

static void initZob() {
    uint64_t seed = 0x123456789ABCDEFULL;
    for (int c = 0; c < 2; c++)
        for (int p = 0; p < NCELL; p++)
            zob[c][p] = splitmix64(seed);
}

// ---------------- place / unplace ----------------
struct Undo {
    int32_t oldS[4][2];
    int32_t dTot1, dTot2;
    int16_t p;
    int8_t id[4], idx[4], n, c;
};

static inline void place(int x, int y, int c, Undo &u) {
    int p = x * N + y;
    u.p = (int16_t)p; u.c = (int8_t)c; u.n = 0;
    int32_t t1 = 0, t2 = 0;
    for (int d = 0; d < 4; d++) {
        int id = lineIdOf[d][p];
        if (id < 0) continue;
        int idx = linePosOf[d][p];
        lineCode[id] += c * pow3[idx];
        int32_t sa, sb;
        lookupScore(lineLen[id], lineCode[id], sa, sb);
        int k = u.n++;
        u.id[k] = (int8_t)id; u.idx[k] = (int8_t)idx;
        u.oldS[k][0] = lineScore[id][1];
        u.oldS[k][1] = lineScore[id][2];
        t1 += sa - lineScore[id][1];
        t2 += sb - lineScore[id][2];
        lineScore[id][1] = sa;
        lineScore[id][2] = sb;
    }
    u.dTot1 = t1; u.dTot2 = t2;
    totScore[1] += t1; totScore[2] += t2;
    bd[p] = c;
    hashKey ^= zob[c - 1][p];
    int x0 = max(0, x - 2), x1 = min(N - 1, x + 2);
    int y0 = max(0, y - 2), y1 = min(N - 1, y + 2);
    for (int i = x0; i <= x1; i++)
        for (int j = y0; j <= y1; j++) nearCnt[i * N + j]++;
}

static inline void unplace(const Undo &u) {
    int p = u.p, c = u.c;
    bd[p] = 0;
    hashKey ^= zob[c - 1][p];
    for (int k = 0; k < u.n; k++) {
        int id = u.id[k];
        lineCode[id] -= c * pow3[u.idx[k]];
        lineScore[id][1] = u.oldS[k][0];
        lineScore[id][2] = u.oldS[k][1];
    }
    totScore[1] -= u.dTot1;
    totScore[2] -= u.dTot2;
    int x = p / N, y = p % N;
    int x0 = max(0, x - 2), x1 = min(N - 1, x + 2);
    int y0 = max(0, y - 2), y1 = min(N - 1, y + 2);
    for (int i = x0; i <= x1; i++)
        for (int j = y0; j <= y1; j++) nearCnt[i * N + j]--;
}

static void resetBoard() {
    memset(bd, 0, sizeof(bd));
    memset(nearCnt, 0, sizeof(nearCnt));
    memset(lineCode, 0, sizeof(lineCode));
    for (int i = 0; i < nLines; i++) lineScore[i][1] = lineScore[i][2] = 0;
    totScore[1] = totScore[2] = 0;
    hashKey = 0;
    turn = 1;
    // 注: 棋型分缓存 sc 只与"线的三进制编码"有关, 与具体棋局无关, 无需清空
    // 官方固定初始局面(中心 2x2): 白(5,5) 黑(5,6) 黑(6,5) 白(6,6)
    Undo u;
    place(5, 5, 2, u);
    place(5, 6, 1, u);
    place(6, 5, 1, u);
    place(6, 6, 2, u);
    turn = 1;   // 黑先
}

// ---------------- 胜负判断 ----------------
static bool isWin(int x, int y, int c) {
    static const int DX[4] = {0, 1, 1, 1};
    static const int DY[4] = {1, 0, 1, -1};
    for (int d = 0; d < 4; d++) {
        int cnt = 1;
        for (int s = -1; s <= 1; s += 2) {
            int i = x + s * DX[d], j = y + s * DY[d];
            while (inB(i, j) && bd[i * N + j] == c) { cnt++; i += s * DX[d]; j += s * DY[d]; }
        }
        if (cnt >= 5) return true;
    }
    return false;
}

// =============================================================
//  着法排序用的点位启发式
// =============================================================
static inline int runVal(int run, int open) {
    if (run >= 5) return 8000000;
    if (run == 4) return open == 2 ? 1000000 : (open == 1 ? 120000 : 0);
    if (run == 3) return open == 2 ? 60000 : (open == 1 ? 6000 : 200);
    if (run == 2) return open == 2 ? 1200 : (open == 1 ? 250 : 20);
    return open == 2 ? 120 : (open == 1 ? 25 : 1);
}

// 假设 c 落在 (x,y), 返回该点的静态价值与最大连子数
static inline void analyze(int x, int y, int c, int &val, int &maxRun) {
    static const int DX[4] = {0, 1, 1, 1};
    static const int DY[4] = {1, 0, 1, -1};
    val = 0; maxRun = 1;
    for (int d = 0; d < 4; d++) {
        int dx = DX[d], dy = DY[d];
        int n1 = 0, n2 = 0, gap1 = 0, gap2 = 0;

        int i = x - dx, j = y - dy;
        while (inB(i, j) && bd[i * N + j] == c) { n1++; i -= dx; j -= dy; }
        int open1 = (inB(i, j) && bd[i * N + j] == 0) ? 1 : 0;
        if (open1) {
            int a = i - dx, b = j - dy;
            while (inB(a, b) && bd[a * N + b] == c) { gap1++; a -= dx; b -= dy; }
        }

        int k = x + dx, l = y + dy;
        while (inB(k, l) && bd[k * N + l] == c) { n2++; k += dx; l += dy; }
        int open2 = (inB(k, l) && bd[k * N + l] == 0) ? 1 : 0;
        if (open2) {
            int a = k + dx, b = l + dy;
            while (inB(a, b) && bd[a * N + b] == c) { gap2++; a += dx; b += dy; }
        }

        int run = 1 + n1 + n2;
        if (run > maxRun) maxRun = run;
        int v = runVal(run, open1 + open2);
        if (gap1 > 0 && !open2) v += runVal(run + gap1, 1) / 2;
        if (gap2 > 0 && !open1) v += runVal(run + gap2, 1) / 2;
        val += v;
    }
}

// 落子后, 经过该点是否已经形成"下一手即可成五"的四(含断四)
static inline bool createsFour(int x, int y, int c) {
    static const int DX[4] = {0, 1, 1, 1};
    static const int DY[4] = {1, 0, 1, -1};
    for (int d = 0; d < 4; d++) {
        int dx = DX[d], dy = DY[d];
        int cells[9];
        for (int t = -4; t <= 4; t++) {
            int i = x + t * dx, j = y + t * dy;
            cells[t + 4] = inB(i, j) ? bd[i * N + j] : 2;   // 界外视作封堵
        }
        for (int s = 0; s + 4 <= 8; s++) {
            if (s > 4 || s + 4 < 4) continue;               // 窗口必须包含落点
            int own = 0, emp = 0;
            for (int k = s; k <= s + 4; k++) {
                if (cells[k] == c) own++;
                else if (cells[k] == 0) emp++;
            }
            if (own == 4 && emp == 1) return true;
        }
    }
    return false;
}

// =============================================================
//  置换表
// =============================================================
static const int TT_BITS = 20;
static const uint32_t TT_MASK = (1u << TT_BITS) - 1;
enum { TT_EXACT = 0, TT_UPPER = 1, TT_LOWER = 2 };
struct TTEntry { uint64_t key; int32_t val; int16_t depth; uint8_t flag; uint8_t mv; };
static TTEntry tt[1u << TT_BITS];

// 杀棋分数与"距离"相关, 存取置换表时要按 ply 校正
static const int MATE_BOUND = MATE - 1000;

// =============================================================
//  搜索
// =============================================================
struct Cand { int p; int score; int8_t run; };
static const int KMAX = 32;

static long long deadlineMs;
static long long nodeCount;
static bool timeUp;
static int g_budgetMs = 0;      // 仅供本地测试覆盖思考时间, 正式比赛不设置
static int g_maxDepth = 16;     // 仅供本地测试限制搜索深度
static long long g_nodeLimit = 0;// 仅供本地测试: 用节点数代替时间
static int g_lastVal = 0, g_lastDepth = 0;   // 仅供本地测试观察
static int g_defBias = 100;     // 防守权重(百分比), 100 表示双方等权

static inline void insertCand(Cand *out, int &n, int K, int p, int sc, int8_t run) {
    if (n < K) {
        int i = n++;
        while (i > 0 && out[i - 1].score < sc) { out[i] = out[i - 1]; i--; }
        out[i].p = p; out[i].score = sc; out[i].run = run;
    } else if (sc > out[K - 1].score) {
        int i = K - 1;
        while (i > 0 && out[i - 1].score < sc) { out[i] = out[i - 1]; i--; }
        out[i].p = p; out[i].score = sc; out[i].run = run;
    }
}

// 返回着法数; 返回 -1 表示存在一步成五的着法(out[0])
static int genMoves(Cand *out, int depth, int ply, int ttMove) {
    int me = turn, opp = 3 - turn;
    int K = (ply == 0) ? 26 : (depth >= 5 ? 14 : (depth >= 3 ? 10 : 8));

    static int va[NCELL], vb[NCELL];
    static int8_t runSelf[NCELL];
    static int16_t blk[NCELL];
    int nBlk = 0, winP = -1;

    for (int p = 0; p < NCELL; p++) {
        if (bd[p] || nearCnt[p] == 0) { va[p] = -1; continue; }
        int x = p / N, y = p % N;
        int a, ra;
        analyze(x, y, me, a, ra);
        if (ra >= 5) { winP = p; break; }
        int b, rb;
        analyze(x, y, opp, b, rb);
        va[p] = a; vb[p] = b;
        runSelf[p] = (int8_t)(ra > 9 ? 9 : ra);
        if (rb >= 5) blk[nBlk++] = (int16_t)p;
    }
    if (winP >= 0) { out[0].p = winP; out[0].score = 0; out[0].run = 5; return -1; }

    int n = 0;
    for (int p = 0; p < NCELL; p++) {
        if (bd[p] || nearCnt[p] == 0 || va[p] < 0) continue;
        if (nBlk > 0) {
            // 对方有成五威胁时, 只考虑挡点(自己有成五已在上面处理)
            bool isBlk = false;
            for (int i = 0; i < nBlk; i++) if (blk[i] == p) { isBlk = true; break; }
            if (!isBlk) continue;
        }
        int sc = va[p] + vb[p];
        if (runSelf[p] >= 4) sc += 2000000;
        if (p == ttMove) sc += 4000000;
        insertCand(out, n, K, p, sc, runSelf[p]);
    }
    return n;
}

static inline int evaluate() {
    int mine = totScore[turn], theirs = totScore[3 - turn];
    int e = mine - (int)((long long)theirs * g_defBias / 100);
    if (e > EVAL_CAP) e = EVAL_CAP;
    if (e < -EVAL_CAP) e = -EVAL_CAP;
    return e;
}

static int dfs(int depth, int alpha, int beta, int ply) {
    if (((++nodeCount) & 255) == 0) {
        if (g_nodeLimit > 0) { if (nodeCount >= g_nodeLimit) timeUp = true; }
        else if (nowMs() > deadlineMs) timeUp = true;
    }
    if (timeUp) return 0;

    if (depth <= 0) return evaluate();

    uint64_t key = hashKey;
    TTEntry *te = &tt[key & TT_MASK];
    int ttMove = -1;
    if (te->key == key) {
        ttMove = te->mv;
        if (te->depth >= depth) {
            int tv = te->val;
            if (tv >= MATE_BOUND) tv -= ply;
            else if (tv <= -MATE_BOUND) tv += ply;
            if (te->flag == TT_EXACT) return tv;
            if (te->flag == TT_UPPER && tv <= alpha) return tv;
            if (te->flag == TT_LOWER && tv >= beta) return tv;
        }
    }

    Cand list[KMAX];
    int n = genMoves(list, depth, ply, ttMove);
    if (n < 0) return MATE - ply - 1;
    if (n == 0) return 0;

    int me = turn;
    int best = -INF, bestMove = list[0].p, origAlpha = alpha;

    for (int i = 0; i < n; i++) {
        int p = list[i].p;
        int x = p / N, y = p % N;
        Undo u;
        place(x, y, me, u);
        int v;
        if (isWin(x, y, me)) v = MATE - ply - 1;
        else {
            // 冲四/活四是强制手, 延长一层, 使连续冲四的杀棋能被搜到
            int ext = 0;
            if (list[i].run >= 3 && ply < 18 && createsFour(x, y, me)) ext = 1;
            int nd = depth - 1 + ext;
            turn = 3 - me;
            v = -dfs(nd, -beta, -alpha, ply + 1);
            turn = me;
        }
        unplace(u);
        if (timeUp) return 0;

        if (v > best) { best = v; bestMove = p; }
        if (v > alpha) alpha = v;
        if (alpha >= beta) break;
    }

    uint8_t flag = (best <= origAlpha) ? TT_UPPER : (best >= beta ? TT_LOWER : TT_EXACT);
    int storeVal = best;
    if (storeVal >= MATE_BOUND) storeVal += ply;
    else if (storeVal <= -MATE_BOUND) storeVal -= ply;
    if (te->key != key || te->depth <= depth) {
        te->key = key; te->val = storeVal; te->depth = (int16_t)depth;
        te->flag = flag; te->mv = (uint8_t)bestMove;
    }
    return best;
}

// =============================================================
//  根节点搜索
// =============================================================
static long long usedMs = 0;

static void think(int &ox, int &oy) {
    long long t0 = nowMs();
    long long remain = 90000 - usedMs;
    int budget = (int)min(1300LL, max(120LL, remain / 8));
    if (g_budgetMs > 0) budget = g_budgetMs;
    deadlineMs = (g_nodeLimit > 0) ? (t0 + 100000000LL) : (t0 + budget);
    nodeCount = 0;
    timeUp = false;

    Cand list[KMAX];
    int n = genMoves(list, 99, 0, -1);

    if (n < 0) {                       // 一步成五
        ox = list[0].p / N; oy = list[0].p % N;
        usedMs += nowMs() - t0;
        return;
    }
    if (n == 0) {                      // 棋盘满了
        for (int p = 0; p < NCELL; p++) if (!bd[p]) { ox = p / N; oy = p % N; usedMs += nowMs() - t0; return; }
        ox = oy = 0; usedMs += nowMs() - t0; return;
    }

    int bestMove = list[0].p;
    int bestVal = -INF;
    int lastDepth = 0;
    int me = turn;

    for (int d = 2; d <= g_maxDepth; d++) {
        int alpha = -INF, beta = INF;
        for (int i = 0; i < n; i++) if (list[i].p == bestMove) { swap(list[0], list[i]); break; }

        int curBest = -1, curVal = -INF;
        bool aborted = false;

        for (int i = 0; i < n; i++) {
            int p = list[i].p;
            int x = p / N, y = p % N;
            Undo u;
            place(x, y, me, u);
            int v;
            if (isWin(x, y, me)) v = MATE - 1;
            else {
                turn = 3 - me;
                v = -dfs(d - 1, -beta, -alpha, 1);
                turn = me;
            }
            unplace(u);

            if (timeUp) { aborted = true; break; }
            if (v > curVal) { curVal = v; curBest = p; }
            if (v > alpha) alpha = v;
        }

        if (aborted) break;
        if (curBest >= 0) { bestMove = curBest; bestVal = curVal; lastDepth = d; }
        if (bestVal >= MATE - 1000 || bestVal <= -MATE + 1000) break;
        if (nowMs() > deadlineMs) break;
    }

    ox = bestMove / N; oy = bestMove % N;
    g_lastVal = bestVal;
    g_lastDepth = lastDepth;
    usedMs += nowMs() - t0;
}

// =============================================================
//  协议主循环
// =============================================================
int main() {
    pow3[0] = 1;
    for (int i = 1; i < 12; i++) pow3[i] = pow3[i - 1] * 3;
    buildLines();
    initZob();
    memset(tt, 0, sizeof(tt));

    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    string line;
    int myColor = 0;

    while (getline(cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;

        if (line[0] == 'S' && line.compare(0, 5, "START") == 0) {
            int f = 0;
            sscanf(line.c_str(), "START %d", &f);
            myColor = (f == 2 ? 2 : 1);
            usedMs = 0;
            resetBoard();
            printf("OK\n");
            fflush(stdout);
        } else if (line[0] == 'P' && line.compare(0, 5, "PLACE") == 0) {
            int x = -1, y = -1;
            sscanf(line.c_str(), "PLACE %d %d", &x, &y);
            if (inB(x, y) && bd[x * N + y] == 0) {
                Undo u;
                place(x, y, 3 - myColor, u);
                turn = myColor;
            }
        } else if (line[0] == 'T' && line.compare(0, 4, "TURN") == 0) {
            int x = -1, y = -1;
            if (myColor == 0) myColor = 1;
            turn = myColor;                 // 轮到己方, 强制对齐行棋方, 防止任何失步
            think(x, y);
            if (!inB(x, y) || bd[x * N + y] != 0) {
                for (int p = 0; p < NCELL; p++) if (!bd[p]) { x = p / N; y = p % N; break; }
            }
            printf("%d %d\n", x, y);
            fflush(stdout);
            Undo u;
            place(x, y, myColor, u);
            turn = 3 - myColor;
        } else if (line[0] == 'E' && line.compare(0, 3, "END") == 0) {
            // 一局结束. 不主动退出进程: 若平台在同一进程里开下一局, 收到 START 会重置
            continue;
        }
    }
    return 0;
}
