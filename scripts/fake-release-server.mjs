// CI only: serves a folder as https://github.com/DAWUNJUNG/lance-version/releases, so that installed
// hosts can run their unmodified updater. The runner's hosts file and trust store point here.
//   node scripts/fake-release-server.mjs <dir> <cert.pem> <key.pem>
import { createServer } from 'node:https';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, cert, key] = process.argv.slice(2);
createServer({ cert: readFileSync(cert), key: readFileSync(key) }, async (req, res) => {
  const known = /^\/DAWUNJUNG\/lance-version\/releases\/(latest\/download|download\/v[\d.]+)\/[^/]+$/.test(req.url);
  // <dir>/v1.2.3/<file> for one release, <dir>/<file> otherwise
  const [tag, file] = req.url.split('/').slice(-2);
  const body = known && await readFile(join(dir, tag, file)).catch(() => readFile(join(dir, file))).catch(() => null);
  console.log(req.method, req.url, body ? 200 : 404);
  res.writeHead(body ? 200 : 404, { 'content-length': body ? body.length : 0 }).end(body || undefined);
}).listen(443, '127.0.0.1');
