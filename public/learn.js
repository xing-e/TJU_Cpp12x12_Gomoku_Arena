/* 算法学习页的内容与渲染。数据与渲染都在这里，app.js 只负责切换视图与事件。 */

const LESSONS = [
  {
    id: 'basics',
    group: '基础',
    no: '01',
    title: '棋盘表示与候选点',
    level: '入门',
    minutes: 8,
    tags: ['数据表示', '落子生成'],
    summary: '用一维数组装下 12×12 棋盘，把“哪些点值得算”从 144 个压缩到二三十个，是搜索提速最便宜的一步。',
    sections: [
      { type: 'p', html: '本项目棋盘固定 12×12，坐标从 0 开始，左上角为 <code>(0,0)</code>，与 <code>PLACE X Y</code> 的先行后列一致。不要把坐标和“第几手”混在一起：四颗初始棋子不计入手数，之后黑方先行。' },
      { type: 'h', text: '棋盘与胜负判定' },
      { type: 'p', html: '棋盘只有三个状态，用 <code>int8_t</code> 就够，144 字节能整块复制进搜索栈。胜负判定沿四个方向数连续同色棋子，越界提前截断。' },
      { type: 'code', lang: 'cpp', title: 'board.hpp', code:
`struct Board {
    static constexpr int N = 12;
    int8_t cell[N][N] = {};          // 0 空，1 黑，2 白

    bool inside(int r, int c) const {
        return r >= 0 && r < N && c >= 0 && c < N;
    }
    bool empty(int r, int c) const {
        return inside(r, c) && cell[r][c] == 0;
    }
    void put(int r, int c, int color)  { cell[r][c] = (int8_t)color; }
    void undo(int r, int c)            { cell[r][c] = 0; }

    // 在 (r,c) 落子后是否连成五子
    bool wins(int r, int c, int color) const {
        static const int dr[4] = {0, 1, 1, 1};
        static const int dc[4] = {1, 0, 1, -1};
        for (int d = 0; d < 4; ++d) {
            int count = 1;
            for (int sign = -1; sign <= 1; sign += 2) {
                int rr = r + dr[d] * sign, cc = c + dc[d] * sign;
                while (inside(rr, cc) && cell[rr][cc] == color) {
                    ++count;
                    rr += dr[d] * sign;
                    cc += dc[d] * sign;
                }
            }
            if (count >= 5) return true;
        }
        return false;
    }
};` },
      { type: 'h', text: '候选点：只算棋子附近' },
      { type: 'p', html: '开局 144 个空点全搜一遍是浪费：绝大多数点对局势毫无影响。常用做法是只保留“已有棋子周围 2 格以内”的空点；如果这些点不到 12 个，再放宽到 3 格。' },
      { type: 'code', lang: 'cpp', title: 'movegen.cpp', code:
`// 收集棋子附近 radius 格内的空点，按“离盘心近”排序
std::vector<Point> candidates(const Board& b, int radius = 2) {
    bool mark[Board::N][Board::N] = {};
    for (int r = 0; r < Board::N; ++r)
        for (int c = 0; c < Board::N; ++c)
            if (b.cell[r][c]) {
                for (int dr = -radius; dr <= radius; ++dr)
                    for (int dc = -radius; dc <= radius; ++dc) {
                        int rr = r + dr, cc = c + dc;
                        if (b.empty(rr, cc)) mark[rr][cc] = true;
                    }
            }
    std::vector<Point> moves;
    for (int r = 0; r < Board::N; ++r)
        for (int c = 0; c < Board::N; ++c)
            if (mark[r][c]) moves.push_back({r, c});

    const int mid = Board::N / 2;
    std::sort(moves.begin(), moves.end(), [mid](Point a, Point b) {
        int da = std::abs(a.r - mid) + std::abs(a.c - mid);
        int db = std::abs(b.r - mid) + std::abs(b.c - mid);
        return da < db;
    });
    return moves;
}` },
      { type: 'note', html: '候选点必须在搜索最内层重新生成。想省时间就存成“每层一个数组”，不要用全局变量，否则回退时很容易忘记还原。' },
      { type: 'h', text: '常见坑' },
      { type: 'list', items: [
        '坐标顺序写反：协议是 <code>X Y</code>（先行后列），而 <code>cell[r][c]</code> 也是先行后列，正好一致；如果中间换成 <code>x</code> 表示列，就会全线错位。',
        '忘了初始四子：开局棋盘不是空的，搜索前要先把 (5,5)(5,6)(6,5)(6,6) 读入。',
        '候选点为空的边界：空盘或只剩零星空点时，必须回退到“全部空点”，否则会返回非法落子。'
      ] },
      { type: 'quiz', text: '把 <code>wins()</code> 改成“返回最长连子数”，如何用它在评估函数里区分活四和冲四？' }
    ]
  },
  {
    id: 'eval',
    group: '基础',
    no: '02',
    title: '评估函数与棋型打分',
    level: '入门',
    minutes: 12,
    tags: ['棋型', '启发式'],
    summary: '搜索负责“算得深”，评估负责“看得准”。棋型表设计得好，浅层搜索也能下得像样。',
    sections: [
      { type: 'p', html: '评估函数把局面变成一个数：正数表示己方占优。常见做法是逐条线（12 行、12 列、两条对角方向）扫描，统计五连、活四、冲四、活三、眠三、活二这些棋型，再按表打分。' },
      { type: 'h', text: '一张够用的棋型表' },
      { type: 'table', head: ['棋型', '形态', '分值'], rows: [
        ['五连', '<code>OOOOO</code>', '1000000'],
        ['活四', '<code>_OOOO_</code>', '100000'],
        ['冲四', '<code>XOOOO_</code> / <code>_OOOOX</code>', '12000'],
        ['活三', '<code>_OOO_</code>', '9000'],
        ['眠三', '<code>XOOO_</code>', '1200'],
        ['活二', '<code>_OO_</code>', '600'],
        ['眠二', '<code>XOO_</code>', '100']
      ] },
      { type: 'p', html: '分值不是绝对的：冲四略低于活三就够用，因为冲四只能逼一手，活三却能长出活四。真正要紧的是**同级棋型之间的相对大小**，以及攻防权重。' },
      { type: 'code', lang: 'cpp', title: 'evaluate.cpp', code:
`// 单条线上同色连续段 + 两端是否开放
int scoreRun(int len, bool openLeft, bool openRight) {
    if (len >= 5) return 1000000;
    if (len == 4) return openLeft && openRight ? 100000 : 12000;
    if (len == 3) {
        if (openLeft && openRight) return 9000;
        if (openLeft || openRight) return 1200;
        return 0;
    }
    if (len == 2) return (openLeft && openRight) ? 600 : 100;
    return 0;
}

int evaluateLine(const int8_t* line, int n, int color) {
    int total = 0, i = 0;
    while (i < n) {
        if (line[i] != color) { ++i; continue; }
        int j = i;
        while (j < n && line[j] == color) ++j;
        bool openLeft  = (i > 0)   && line[i - 1] == 0;
        bool openRight = (j < n)   && line[j]     == 0;
        total += scoreRun(j - i, openLeft, openRight);
        i = j;
    }
    return total;
}

int evaluate(const Board& b, int me) {
    int mine = 0, theirs = 0;
    int8_t line[Board::N];
    // 12 行 + 12 列 + 两条对角方向（长度不足 5 的跳过）
    for (int r = 0; r < Board::N; ++r) {
        for (int c = 0; c < Board::N; ++c) line[c] = b.cell[r][c];
        mine += evaluateLine(line, Board::N, me);
        theirs += evaluateLine(line, Board::N, 3 - me);
    }
    for (int c = 0; c < Board::N; ++c) {
        for (int r = 0; r < Board::N; ++r) line[r] = b.cell[r][c];
        mine += evaluateLine(line, Board::N, me);
        theirs += evaluateLine(line, Board::N, 3 - me);
    }
    // 对角与反对角：只需枚举长度 >= 5 的起点
    for (int k = 4; k < Board::N; ++k) {
        int len = 0;
        for (int i = 0; i + k < Board::N; ++i) line[len++] = b.cell[i][i + k];
        mine += evaluateLine(line, len, me);
        theirs += evaluateLine(line, len, 3 - me);
    }
    // …… 另一方向同理，代码略
    return mine - (int)(theirs * 1.1);   // 稍偏防守
}` },
      { type: 'note', html: '防守权重取 1.1 这类小数，是为了在“双方都有活三”时优先堵对手。改成 1.0 会明显变得冒进，改成 1.5 又会只顾防守，建议在排位赛里做对照实验。' },
      { type: 'h', text: '更快：增量评估' },
      { type: 'p', html: '每走一步只影响四条线，可以只重算这四条线的差值，把 <code>O(总格数)</code> 降到 <code>O(4 × 12)</code>。实现上为每条线维护黑白两套分数，落子/撤销时更新对应四条线即可。' },
      { type: 'quiz', text: '为什么活四（100000）要明显高于冲四（12000），而冲四又高于活三（9000）？想想“对方能否一手化解”。' }
    ]
  },
  {
    id: 'alphabeta',
    group: '搜索',
    no: '03',
    title: 'Minimax 与 α-β 剪枝',
    level: '核心',
    minutes: 20,
    tags: ['极大极小', '剪枝', '排序'],
    summary: 'α-β 不改变搜索结果，只是把“明显不用看的子树”提前放弃。剪枝效率几乎完全取决于走法顺序。',
    sections: [
      { type: 'p', html: '假设双方都走最优：我方要最大化评估值，对手要最小化。Minimax 把整棵博弈树算一遍；α-β 在搜索中维护一个区间 <code>[α, β]</code>，一旦发现当前节点不可能影响上层决策，就直接返回。' },
      { type: 'svg', caption: '同一个节点：左支给出下界 3 之后，右支第一个叶子是 2，β 已经 ≤ α，第二个叶子无需再看。' },
      { type: 'h', text: '为什么能剪' },
      { type: 'p', html: '根节点是 MAX，已经从左支拿到 3，所以最终值 ≥ 3。右支是 MIN 节点，它只要发现自己有一步能压到 2（≤ 3），就足以让根节点放弃右支——右支剩余的孩子再大也不会被 MIN 选中。这就是 <code>β ≤ α</code> 时的剪枝。' },
      { type: 'code', lang: 'cpp', title: 'search.cpp', code:
`int alphaBeta(Board& b, int depth, int alpha, int beta, int me, int turn) {
    if (depth == 0) return evaluate(b, me);

    auto moves = candidates(b);
    if (moves.empty()) return 0;                 // 满盘和棋
    orderMoves(b, moves, turn);                  // 关键：好棋先搜

    if (turn == me) {                            // MAX 层
        int best = -INF;
        for (Point p : moves) {
            b.put(p.r, p.c, turn);
            int value = b.wins(p.r, p.c, turn)
                ? WIN_SCORE - depth              // 越快取胜分越高
                : alphaBeta(b, depth - 1, alpha, beta, me, 3 - turn);
            b.undo(p.r, p.c);
            best = std::max(best, value);
            alpha = std::max(alpha, best);
            if (alpha >= beta) break;            // β 剪枝
            if (timeUp()) break;
        }
        return best;
    }
    int best = INF;                              // MIN 层
    for (Point p : moves) {
        b.put(p.r, p.c, turn);
        int value = b.wins(p.r, p.c, turn)
            ? -WIN_SCORE + depth
            : alphaBeta(b, depth - 1, alpha, beta, me, 3 - turn);
        b.undo(p.r, p.c);
        best = std::min(best, value);
        beta = std::min(beta, best);
        if (beta <= alpha) break;                // α 剪枝
        if (timeUp()) break;
    }
    return best;
}` },
      { type: 'note', html: '<code>WIN_SCORE - depth</code> 里的 <code>- depth</code> 很关键：没有它，算法会觉得“三步后赢”和“一步就赢”一样好，从而导致该收的时候不收。' },
      { type: 'h', text: '排序决定生死' },
      { type: 'p', html: 'α-β 的最好情况（每层第一个分支就是最优）能把复杂度从 <code>b^d</code> 降到 <code>b^(d/2)</code>——同样时间能多搜一倍深度。最坏情况退化成完整 Minimax。实用排序手段，从便宜到贵：' },
      { type: 'list', items: [
        '先看“能立刻成五”的点，其次“能挡住对手成五”的点；',
        '按评估函数对每个候选点做一次浅打分，降序排列（俗称 eval-sort）；',
        '把上一层的最优走法提到最前（principal variation）；',
        '置换表里同局面的最佳走法优先。'
      ] },
      { type: 'code', lang: 'cpp', title: 'order.cpp', code:
`void orderMoves(const Board& b, std::vector<Point>& moves, int turn) {
    std::vector<std::pair<int, Point>> scored;
    for (Point p : moves) {
        int score = 0;
        Board copy = b;                       // 12×12，拷贝很便宜
        copy.put(p.r, p.c, turn);
        if (copy.wins(p.r, p.c, turn)) score += 1000000;
        copy.put(p.r, p.c, 3 - turn);         // 对手下这里会怎样
        if (copy.wins(p.r, p.c, 3 - turn)) score += 900000;
        copy.undo(p.r, p.c);
        score += localScore(b, p, turn);      // 邻域棋型小分
        scored.push_back({score, p});
    }
    std::sort(scored.begin(), scored.end(),
              [](auto& a, auto& b2) { return a.first > b2.first; });
    for (size_t i = 0; i < moves.size(); ++i) moves[i] = scored[i].second;
}` },
      { type: 'h', text: '时间控制与迭代加深' },
      { type: 'p', html: '作业限制单步 2 秒。固定深度的搜索在复杂局面容易超时，稳妥做法是从深度 2 开始逐层加深，每层结束后保存最佳走法；一旦本轮超时，就丢弃本轮结果、用上一层的走法。<code>timeUp()</code> 在主循环每展开若干节点检查一次 <code>steady_clock</code>，不要每个节点都取时间。' },
      { type: 'quiz', text: '把根节点两侧的搜索顺序对调，剪枝结果会怎样变化？为什么说 α-β 的“正确性”与顺序无关，但“速度”关系极大？' }
    ]
  },
  {
    id: 'zobrist',
    group: '搜索',
    no: '04',
    title: 'Zobrist 哈希与置换表',
    level: '进阶',
    minutes: 14,
    tags: ['哈希', '缓存'],
    summary: '同一局面在搜索树里会反复出现（换序）。记住算过的结果，能把重复计算直接变成一次查表。',
    sections: [
      { type: 'p', html: 'Zobrist 哈希给每个 (格子, 颜色) 组合预生成一个 64 位随机数，局面的键就是所有已落子的随机数异或值。因为异或可逆，落子时 <code>key ^= z[r][c][color]</code>，撤销时再异或一次即可，不必重算整盘。' },
      { type: 'code', lang: 'cpp', title: 'zobrist.cpp', code:
`uint64_t z[Board::N][Board::N][3];
uint64_t sideKey;                       // 轮到谁走也参与哈希

void initZobrist() {
    std::mt19937_64 rng(20260101);      // 固定种子，方便复现
    for (int r = 0; r < Board::N; ++r)
        for (int c = 0; c < Board::N; ++c)
            for (int k = 1; k <= 2; ++k) z[r][c][k] = rng();
    sideKey = rng();
}

uint64_t boardKey(const Board& b) {
    uint64_t key = 0;
    for (int r = 0; r < Board::N; ++r)
        for (int c = 0; c < Board::N; ++c)
            if (b.cell[r][c]) key ^= z[r][c][b.cell[r][c]];
    return key;
}` },
      { type: 'h', text: '置换表的条目' },
      { type: 'table', head: ['字段', '作用'], rows: [
        ['<code>key</code>', '64 位局面键，用来定位与校验'],
        ['<code>depth</code>', '该结果搜索到的剩余深度'],
        ['<code>value</code>', '评估值'],
        ['<code>flag</code>', 'EXACT / LOWER / UPPER，表示分值性质'],
        ['<code>best</code>', '同局面最佳走法，可用于排序']
      ] },
      { type: 'p', html: '查表时只有当条目的 <code>depth</code> 不小于当前请求深度才可直接采用；否则只能借用 <code>best</code> 做排序。命中 LOWER/UPPER 条目时要按 α-β 的边界修正，不能直接返回。' },
      { type: 'code', lang: 'cpp', title: 'table.cpp', code:
`struct Entry { uint64_t key = 0; int depth = -1, value = 0; int flag = 0; Point best{}; };
std::vector<Entry> table(1 << 20);       // 约 100 万条，2^20

bool probe(uint64_t key, int needDepth, int& value, Point& best, int alpha, int beta) {
    Entry& e = table[key & (table.size() - 1)];
    if (e.key != key) return false;
    best = e.best;                        // 无论如何都可用来排序
    if (e.depth < needDepth) return false;
    if (e.flag == 0)      { value = e.value; return true; }              // EXACT
    if (e.flag == 1 && e.value >= beta)  { value = e.value; return true; } // LOWER
    if (e.flag == 2 && e.value <= alpha) { value = e.value; return true; } // UPPER
    return false;
}` },
      { type: 'note', html: '置换表是按“局面”索引的，与到达该局面的路径无关。因此千万不要把“当前第几手”这类路径相关量塞进评估，否则查表会出错。' },
      { type: 'h', text: '够不够用？' },
      { type: 'p', html: '12×12 棋盘、6～8 层搜索，用 2^20 条直接映射表（不做链表，冲突直接覆盖）就够。更省事的判断标准：开启置换表后同深度耗时下降 30% 以上才值得保留，否则宁可把内存留给别处。' },
      { type: 'quiz', text: '如果两次搜索到达同一局面但剩余深度不同，为什么不能直接复用较浅的那条结果？' }
    ]
  },
  {
    id: 'protocol',
    group: '工程',
    no: '05',
    title: '把算法接进对战台',
    level: '实战',
    minutes: 10,
    tags: ['协议', '标准 IO'],
    summary: '本地评测最常见的失分不是算法弱，而是读错指令、忘了 flush、超时或输出了多余的行。',
    sections: [
      { type: 'p', html: '平台通过标准输入输出驱动你的程序：<code>START</code> 开局，<code>PLACE</code> 告知对手落子，<code>TURN</code> 要求你落子，<code>END</code> 结束。所有输出必须“一行一条、立即刷新”。' },
      { type: 'code', lang: 'cpp', title: 'main.cpp', code:
`int main() {
    std::ios::sync_with_stdio(false);
    Board board;
    int me = 0;

    std::string cmd;
    while (std::getline(std::cin, cmd)) {
        if (cmd.rfind("START", 0) == 0) {
            me = std::stoi(cmd.substr(6));
            // 开局四子已经在棋盘上：黑 (5,6)(6,5)，白 (5,5)(6,6)
            board.cell[5][6] = 1; board.cell[6][5] = 1;
            board.cell[5][5] = 2; board.cell[6][6] = 2;
            std::cout << "OK" << std::endl;          // endl 会 flush
            continue;
        }
        if (cmd.rfind("PLACE", 0) == 0) {
            int r, c;
            std::sscanf(cmd.c_str() + 5, "%d %d", &r, &c);
            board.put(r, c, 3 - me);
            continue;
        }
        if (cmd == "TURN") {
            Point best = think(board, me);            // 带 2 秒预算的搜索
            board.put(best.r, best.c, me);
            std::cout << best.r << " " << best.c << std::endl;
            continue;
        }
        if (cmd.rfind("END", 0) == 0) break;
        // DEBUG、未知指令：直接忽略，不要回话
    }
    return 0;
}` },
      { type: 'note', html: '调试信息请写成 <code>DEBUG 文本</code> 输出到标准输出。平台会把它记成事件、不当作落子；直接往 stdout 打 <code>printf</code> 调试串会被当成非法落子判负。' },
      { type: 'h', text: '最容易踩的五个坑' },
      { type: 'list', items: [
        '用 <code>cin >> r >> c</code> 读 <code>PLACE 4 5</code> 时忘了先吃掉指令词，导致读偏；建议整行读入再解析。',
        '<code>printf</code> 不带 <code>\\n</code> 或不 flush，平台收不到落子，直接超时。',
        '执白时把 <code>PLACE</code> 的颜色算反，棋子越下越乱。',
        '搜索超时不做兜底：必须有“无论如何返回一个合法点”的应急分支。',
        '把棋盘初始四子当作对手的 <code>PLACE</code> 重复叠加，或者漏掉它们。'
      ] },
      { type: 'table', head: ['限制', '数值'], rows: [
        ['START 响应', '1 秒'],
        ['单次 TURN', '2 秒'],
        ['单方累计', '90 秒'],
        ['源码大小', '1 MiB 单文件']
      ] },
      { type: 'quiz', text: '如果搜索中途发现超时，怎样保证仍然合法落子，并且不让这一手明显亏损？' }
    ]
  },
  {
    id: 'tuning',
    group: '工程',
    no: '06',
    title: '用排位赛调算法',
    level: '进阶',
    minutes: 12,
    tags: ['实验方法', '复盘'],
    summary: '“新版好像强一点”不是结论。让两个版本打同样的局数、同样的先后手，再用局分差判断改动值不值得留。',
    sections: [
      { type: 'p', html: '排位赛按“每对偶数局、黑白各半”安排，正好消掉先后手偏差。判断一个改动是否真的有用，可以只放两个参赛者，把每对局数调到 6 或 8，看局分而不是看单局输赢。' },
      { type: 'h', text: '一次可靠的对照实验' },
      { type: 'list', items: [
        '只改一个变量：比如只调评估表里“活三”的分值，别同时改深度和排序。',
        '固定对局数：2 局只是烟雾，6～8 局才有区分度，10 局更稳但更慢。',
        '看净胜局：6:2 说明方向正确；4:4 基本是噪声，别急着下结论。',
        '换对手复核：只赢自己的旧版不算数，至少再和另一个风格不同的算法打一组。'
      ] },
      { type: 'h', text: '复盘时看什么' },
      { type: 'p', html: '在历史页点开输掉的对局，把时间轴拖到崩盘前 3～5 手，重点看三件事：' },
      { type: 'table', head: ['现象', '通常原因', '改法'], rows: [
        ['对手活三没堵', '防守权重过低 / 候选点没进列表', '提高对手分权重，检查候选半径'],
        ['自己冲四后被反杀', '把冲四当成活四用', '下调冲四分值，加入“冲四后对方能否反四”判断'],
        ['同一局面反复长考', '缺少置换表 / 排序太差', '加 Zobrist 表，先按浅评估排序'],
        ['最后几手突然变差', '时间不够，搜索被截断', '迭代加深 + 上一层走法兜底']
      ] },
      { type: 'p', html: '每局的“单手耗时 / 累计耗时”也在复盘面板里：如果某一步耗时陡增，多半是那一层的分支爆炸，说明排序没起作用。' },
      { type: 'note', html: '别用同一批固定开局反复调参到全胜，那只是过拟合。每次改动后换一组对手或换先后手再验证一次。' },
      { type: 'quiz', text: '你的新版 6:2 赢了旧版，但对另一个算法 1:5 惨败。应该先改什么？' }
    ]
  }
];

const LEARN_GROUPS = ['基础', '搜索', '工程'];

function learnEscape(text) {
  return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

/* α-β 剪枝示意：左支给下界 3 后，右支第二个叶子被剪掉 */
const ALPHABETA_SVG = `<svg class="lesson-figure" viewBox="0 0 520 210" role="img" aria-label="α-β 剪枝示意：根节点从左支得到 3，右支第二个叶子因 β 不超过 α 被剪掉">
  <g stroke="#c9cdc4" stroke-width="1.2" fill="none">
    <path d="M92 104 L170 58"/><path d="M92 104 L170 154"/>
    <path d="M214 58 L318 26"/><path d="M214 58 L318 88"/>
    <path d="M214 154 L318 126"/>
  </g>
  <g stroke="#b9a37c" stroke-width="1.2" stroke-dasharray="4 3" fill="none">
    <path d="M214 154 L318 190"/>
  </g>
  <circle cx="68" cy="104" r="24" fill="#eef1e9" stroke="#183e33" stroke-width="1.4"/>
  <circle cx="192" cy="58" r="24" fill="#f7f4ea" stroke="#8b9a8f" stroke-width="1.2"/>
  <circle cx="192" cy="154" r="24" fill="#f7f4ea" stroke="#8b9a8f" stroke-width="1.2"/>
  <g font-family="Georgia, serif" font-size="11" fill="#183e33" text-anchor="middle">
    <text x="68" y="108">MAX</text>
    <text x="192" y="62">MIN</text>
    <text x="192" y="158">MIN</text>
  </g>
  <g font-family="Georgia, serif" font-size="12" text-anchor="middle">
    <circle cx="342" cy="26" r="18" fill="#fbfbf6" stroke="#8b9a8f"/><text x="342" y="31" fill="#183e33">3</text>
    <circle cx="342" cy="88" r="18" fill="#fbfbf6" stroke="#8b9a8f"/><text x="342" y="93" fill="#183e33">5</text>
    <circle cx="342" cy="126" r="18" fill="#fbfbf6" stroke="#8b9a8f"/><text x="342" y="131" fill="#183e33">2</text>
    <circle cx="342" cy="190" r="18" fill="#f3f2ec" stroke="#d3cec2" stroke-dasharray="3 3"/><text x="342" y="195" fill="#a9a49a">9</text>
  </g>
  <g font-family="Georgia, serif" font-size="10" fill="#8a6f3d">
    <text x="392" y="182">β ≤ α，剪枝</text>
    <text x="60" y="150" fill="#6d7a70">根节点 ≥ 3</text>
  </g>
  <g stroke="#b4564b" stroke-width="1.6" opacity="0.85">
    <path d="M310 168 L330 184"/><path d="M330 168 L310 184"/>
  </g>
</svg>`;

function lessonById(id) {
  return LESSONS.find(item => item.id === id) || LESSONS[0];
}

function renderLessonList(activeId, filterText) {
  const keyword = (filterText || '').trim().toLowerCase();
  const matched = LESSONS.filter(item => {
    if (!keyword) return true;
    return [item.title, item.summary, item.tags.join(' '), item.group].join(' ').toLowerCase().includes(keyword);
  });
  if (!matched.length) return '<div class="list-empty">没有匹配的条目。</div>';
  return LEARN_GROUPS.map(group => {
    const items = matched.filter(item => item.group === group);
    if (!items.length) return '';
    return `<div class="learn-group"><p class="learn-group-title">${learnEscape(group)}</p>${items.map(item => `<button type="button" class="learn-chip ${item.id === activeId ? 'active' : ''}" data-lesson-id="${learnEscape(item.id)}">
      <span class="learn-no">${learnEscape(item.no)}</span>
      <span class="learn-chip-main"><strong>${learnEscape(item.title)}</strong><small>${learnEscape(item.minutes)} 分钟 · ${learnEscape(item.level)}</small></span>
    </button>`).join('')}</div>`;
  }).join('');
}

function renderLessonSection(section) {
  if (section.type === 'p') return `<p class="lesson-p">${section.html}</p>`;
  if (section.type === 'h') return `<h3 class="lesson-h">${learnEscape(section.text)}</h3>`;
  if (section.type === 'list') return `<ul class="lesson-list">${section.items.map(item => `<li>${item}</li>`).join('')}</ul>`;
  if (section.type === 'note') return `<div class="lesson-note"><span class="lesson-note-tag">提示</span><p>${section.html}</p></div>`;
  if (section.type === 'quiz') return `<div class="lesson-quiz"><span class="lesson-note-tag">想一想</span><p>${section.text || section.html || ''}</p></div>`;
  if (section.type === 'svg') return `${ALPHABETA_SVG}<p class="lesson-caption">${learnEscape(section.caption || '')}</p>`;
  if (section.type === 'table') {
    return `<div class="lesson-table-wrap"><table class="lesson-table"><thead><tr>${section.head.map(cell => `<th>${cell}</th>`).join('')}</tr></thead><tbody>${section.rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  if (section.type === 'code') {
    return `<div class="code-block">
      <div class="code-head"><span class="code-dots"><i></i><i></i><i></i></span><span class="code-title">${learnEscape(section.title || '')}</span><span class="code-lang">${learnEscape((section.lang || 'cpp').toUpperCase())}</span><button type="button" class="code-copy" data-copy-code>复制</button></div>
      <pre class="code-body"><code>${learnEscape(section.code)}</code></pre>
    </div>`;
  }
  return '';
}

function renderLessonArticle(lessonId) {
  const lesson = lessonById(lessonId);
  const index = LESSONS.findIndex(item => item.id === lesson.id);
  const next = LESSONS[index + 1];
  return `<article class="panel lesson-article">
    <header class="lesson-head">
      <p class="section-kicker">LESSON ${learnEscape(lesson.no)} · ${learnEscape(lesson.group)}</p>
      <h2>${learnEscape(lesson.title)}</h2>
      <p class="lesson-summary">${learnEscape(lesson.summary)}</p>
      <div class="lesson-meta">${lesson.tags.map(tag => `<span>${learnEscape(tag)}</span>`).join('')}<span>${learnEscape(lesson.minutes)} 分钟</span><span>${learnEscape(lesson.level)}</span></div>
    </header>
    <div class="lesson-body">${lesson.sections.map(renderLessonSection).join('')}</div>
    <footer class="lesson-foot">
      <span>下一节${next ? `：${learnEscape(next.title)}` : '：已经到最后一节了'}</span>
      ${next ? `<button type="button" class="button button-outline button-small" data-lesson-id="${learnEscape(next.id)}">继续学习 ${learnEscape(next.no)}</button>` : ''}
    </footer>
  </article>`;
}
