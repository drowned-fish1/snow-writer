// Serve only public, local project assets. Rebuild the icon shell on edits.
const http = require('node:http'),
  fs = require('node:fs'),
  path = require('node:path');
const build = require('./build.cjs');
const root = path.resolve(__dirname, '..');
const port = Number(process.env.PORT || 5173);
build(false);
fs.watch(path.join(root, 'src/app.html'), () => {
  try {
    build(false);
  } catch (e) {
    console.error(e.message);
  }
});
http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost').pathname;
    const file = url === '/' ? '/index.html' : url;
    if (file !== '/index.html' && !/^\/src\/(ui|physics|render|writing)\/[\w-]+\.(js|css)$/.test(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)];
    fs.readFile(path.join(root, file), (err, bytes) => {
      if (err) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(bytes);
    });
  })
  .listen(port, '127.0.0.1', () => console.log('雪地写字 · http://127.0.0.1:' + port));
