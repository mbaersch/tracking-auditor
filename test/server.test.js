// Der Testseiten-Server darf an ungewoehnlichen Pfaden nicht abstuerzen und nichts ausserhalb ausliefern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { startServer } from '../test-pages/server.mjs';

const status = (port, path) => new Promise((ok, fail) => {
  request({ port, host: '127.0.0.1', path }, (res) => { res.resume(); ok(res.statusCode); }).on('error', fail).end();
});

test('Testseiten-Server: ungueltige und fehlende Pfade ergeben 404', async () => {
  const server = await startServer();
  try {
    const { port } = server.address();
    for (const path of ['//', '//x', '/fehlt.html', '/server.mjs', '/../README.md', '/%']) assert.equal(await status(port, path), 404, path);
    assert.equal(await status(port, '/flow-test.html?x=1'), 200);
  } finally {
    server.close();
  }
});
