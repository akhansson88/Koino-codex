const { createRequire } = require('node:module');

const expoCli = require.resolve('expo/bin/cli');
const requireFromExpo = createRequire(expoCli);
const { version } = requireFromExpo('@expo/cli/package.json');
if (version !== '54.0.27') {
  throw new Error('Review the Simulator Metro loopback binding for Expo CLI ' + version + '.');
}

// Expo CLI 54 advertises loopback with --localhost but omits the host when it
// starts Metro. Pass the host through Metro's existing option in this process.
// This keeps the regular Expo manifest, debugger and Fast Refresh server.
const metroPath = requireFromExpo.resolve('@expo/cli/build/src/start/server/metro/runServer-fork.js');
const { runServer: expoRunServer } = require(metroPath);
if (typeof expoRunServer !== 'function') throw new Error('The Expo Metro server entry point has changed.');
require.cache[metroPath].exports = {
  runServer(bundler, config, options, context) {
    return expoRunServer(bundler, config, { ...options, host: '127.0.0.1' }, context);
  },
};

process.argv[1] = expoCli;
require(expoCli);
