// Preloaded by isolated Node test processes. No HTTP request leaves the process.
const name = 'magic-perler-canvas-mcp';
const repo = 'sunlightcold/' + name;
const version = '9.2.0';
const mode = process.env.CANVAS_TEST_RELEASE;
globalThis.fetch = async (url, options) => {
  if (mode === 'fail') return new Response('private failure', { status: 503 });
  if (options.body || options.credentials !== 'omit' || options.redirect !== 'error') throw Error();
  if (url === 'https://api.github.com/repos/' + repo + '/releases?per_page=30') {
    return Response.json(mode === 'empty' ? [] : [{
      tag_name: 'v' + version, draft: false, prerelease: false, body: 'private release text',
      assets: [{ name: name + '-' + version + '.zip', state: 'uploaded' }],
    }]);
  }
  if (url !== 'https://raw.githubusercontent.com/' + repo + '/v' + version + '/install.json') throw Error();
  return Response.json({
    name, version, tag: 'v' + version, serverName: 'perler_canvas', transport: 'stdio',
    asset: name + '-' + version + '.mjs', sha256: 'a'.repeat(64),
    canvasCompatibility: {
      minimumHelperVersion: mode === 'required' ? version : '0.1.0-preview.2', supportedProtocols: ['canvas.v1'],
    },
  });
};
