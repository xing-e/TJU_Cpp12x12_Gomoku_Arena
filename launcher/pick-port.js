// 供 启动对战台.bat 使用：输出 4173 起第一个可用的本地端口；全被占用时输出 0。
const net = require('net');

function canBind(port) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

(async () => {
  const start = Number(process.env.PORT || 4173) || 4173;
  for (let port = start; port <= Math.min(start + 11, 65535); port += 1) {
    if (await canBind(port)) {
      process.stdout.write(String(port));
      return;
    }
  }
  process.stdout.write('0');
})();
