// Generate only the HTML shell and its icons. No script, CSS or media is bundled.
// Classic deferred scripts keep the same package usable from file:// and HTTP.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
function build(dist = true) {
  const icons = 'node_modules/@tabler/icons';
  const html = read('src/app.html')
    .replace(/<i data-icon="([^"]+)"><\/i>/g, (_, icon) =>
      read(icons + '/icons/outline/' + icon + '.svg')
        .replace(
          /<svg[^>]+>/,
          '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">',
        )
        .trim(),
    )
    .replace('<head>', '<head>\n<!-- Tabler Icons\n' + read(icons + '/LICENSE').trim() + '\n-->');
  const assets = Array.from(html.matchAll(/(?:href|src)="(src\/[\w./-]+)"/g), (m) => m[1]);
  for (const asset of assets) {
    const file = path.join(root, asset);
    if (!fs.existsSync(file)) throw Error('Missing asset ' + asset);
    if (dist) {
      const out = path.join(root, 'dist', asset);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.copyFileSync(file, out);
    }
  }
  fs.writeFileSync(path.join(root, 'index.html'), html);
  if (dist) fs.writeFileSync(path.join(root, 'dist/index.html'), html);
  console.log(
    'Snow Writer · HTML shell ' + Buffer.byteLength(html) + ' bytes · ' + assets.length + ' separate assets',
  );
}
module.exports = build;
if (require.main === module) build();
