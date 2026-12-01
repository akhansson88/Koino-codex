const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { IOSConfig } = require('@expo/config-plugins');
const {
  developmentIosId, developmentRuntimeVersion, developmentScheme,
  requireStagingFirebaseConfig, validateDevelopmentConfig,
} = require('../../state/store/firebase-development-config.cjs');
const { verifyGeneratedIos, verifyBuiltIos } = require('./verify-development-ios.cjs');

const xcrun = '/usr/bin/xcrun';
const iosMetroPort = 8082;
const loopbackHost = '127.0.0.1';

function isInside(directory, filename) {
  const relative = path.relative(directory, filename);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function resolveTemporaryDirectoryAlias(artifact, scratch) {
  const scratchName = path.basename(scratch);
  const temporaryDirectory = path.dirname(scratch);
  // Xcode can report /var when Node uses /private/var. Resolve only the
  // prefix above the scratch directory so the verified output suffix stays exact.
  for (let directory = path.dirname(artifact); directory !== path.parse(directory).root; directory = path.dirname(directory)) {
    if (path.basename(directory) !== scratchName) continue;
    try {
      if (fs.realpathSync(path.dirname(directory)) === temporaryDirectory) {
        return path.join(scratch, path.relative(directory, artifact));
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    }
  }
  return artifact;
}

function nativeProject(root) {
  verifyGeneratedIos(root);
  const ios = path.join(root, 'ios');
  const projects = IOSConfig.Paths.getAllXcodeProjectPaths(root).filter(project => path.dirname(project) === ios);
  const schemes = IOSConfig.Paths.findSchemeNames(root);
  if (projects.length !== 1 || schemes.length !== 1) {
    throw new Error('Expected one generated iOS Xcode project and one shared scheme. Use a clean Dev checkout.');
  }
  const workspace = projects[0].replace(/\.xcodeproj$/, '.xcworkspace');
  if (workspace === projects[0] || !fs.existsSync(workspace) || !fs.statSync(workspace).isDirectory()) {
    throw new Error('The Dev Xcode workspace is missing. Run CocoaPods setup for the generated Dev project.');
  }
  for (const name of ['.xcode.env', '.xcode.env.local']) {
    const file = path.join(ios, name);
    if (fs.existsSync(file) && /^[^#\r\n]*\bAPP_VARIANT\b/m.test(fs.readFileSync(file, 'utf8'))) {
      throw new Error('Remove the APP_VARIANT setting from ios/' + name + '. The launcher supplies the Dev variant.');
    }
  }
  return { workspace, scheme: schemes[0] };
}

function verifyPhone(udid, scratch, options) {
  const output = path.join(scratch, 'devices.json');
  execFileSync(xcrun, ['devicectl', 'list', 'devices', '--json-output', output, '--timeout', '5'], options);
  const devices = JSON.parse(fs.readFileSync(output, 'utf8')).result?.devices;
  const matches = Array.isArray(devices)
    ? devices.filter(device => device.hardwareProperties?.udid?.toUpperCase() === udid.toUpperCase())
    : [];
  const [phone] = matches;
  const hardware = phone?.hardwareProperties;
  const connection = phone?.connectionProperties;
  const properties = phone?.deviceProperties;
  if (matches.length !== 1 || hardware.platform !== 'iOS' || !/^iPhone\d+,\d+$/.test(hardware.productType ?? '') ||
      (hardware.reality && hardware.reality !== 'physical') || connection?.transportType === 'sameMachine' ||
      connection?.pairingState !== 'paired' || connection.tunnelState === 'unavailable' ||
      !(parseInt(properties?.osVersionNumber, 10) >= 17) || properties?.developerModeStatus === 'disabled') {
    throw new Error('Select a paired physical iPhone running iOS 17 or later, with Developer Mode enabled.');
  }
  return hardware.udid;
}

function verifySimulator(udid, options) {
  const { devices } = JSON.parse(execFileSync(xcrun, ['simctl', 'list', 'devices', 'booted', '-j'], options));
  const matches = Object.entries(devices ?? {}).flatMap(([runtime, entries]) => {
    const version = /^com\.apple\.CoreSimulator\.SimRuntime\.iOS-(\d+)(?:-\d+)+$/.exec(runtime);
    if (!version || Number(version[1]) < 17 || !Array.isArray(entries)) return [];
    return entries.filter(device => device.udid?.toUpperCase() === udid.toUpperCase());
  });
  const [simulator] = matches;
  if (matches.length !== 1 || simulator.state !== 'Booted' || simulator.isAvailable !== true ||
      !simulator.deviceTypeIdentifier?.startsWith('com.apple.CoreSimulator.SimDeviceType.iPhone-')) {
    throw new Error('Select a booted, available iPhone Simulator running iOS 17 or later.');
  }
  return simulator.udid;
}

function verifyInstalledSimulatorApp(udid, options) {
  const artifact = execFileSync(xcrun, ['simctl', 'get_app_container', udid, developmentIosId, 'app'], options).trim();
  if (!path.isAbsolute(artifact)) throw new Error('CoreSimulator did not report the installed KOINO Dev app path.');
  verifyBuiltIos(artifact, 'iphonesimulator');
}

function appFromBuildSettings(output, derivedData, platform) {
  const rows = JSON.parse(output);
  const apps = Array.isArray(rows) ? rows.filter(row => row.buildSettings?.WRAPPER_EXTENSION === 'app') : [];
  const settings = apps[0]?.buildSettings;
  if (apps.length !== 1 || settings.PRODUCT_BUNDLE_IDENTIFIER !== developmentIosId ||
      settings.CONFIGURATION !== 'Debug' || settings.PLATFORM_NAME !== platform ||
      (platform === 'iphonesimulator' && (settings.CODE_SIGNING_ALLOWED !== 'YES' || settings.CODE_SIGN_IDENTITY !== '-')) ||
      settings.APP_VARIANT !== 'development') {
    throw new Error('Effective Xcode settings must identify one KOINO Dev Debug app for ' + platform + '.');
  }
  const { TARGET_BUILD_DIR: directory, FULL_PRODUCT_NAME: name } = settings;
  if (typeof directory !== 'string' || !path.isAbsolute(directory) ||
      typeof name !== 'string' || path.basename(name) !== name || path.extname(name) !== '.app') {
    throw new Error('Xcode did not report a valid .app output path.');
  }
  const artifact = resolveTemporaryDirectoryAlias(path.join(directory, name), path.dirname(derivedData));
  if (!isInside(derivedData, artifact) || fs.existsSync(artifact)) {
    throw new Error('Xcode must build a new .app inside the isolated DerivedData directory.');
  }
  return artifact;
}

function run(args, options) {
  const result = spawnSync(xcrun, args, { ...options, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(args[0] + ' failed (' + (result.status ?? result.signal) + ').');
}

function availablePort(host) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, host, () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

function metroListenerPids(port, requireLoopback) {
  const fields = requireLoopback ? '-Fpn' : '-t';
  const listener = spawnSync('/usr/sbin/lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', fields], { encoding: 'utf8' });
  if (listener.error) throw listener.error;
  if (listener.status === 1 && !listener.stdout.trim() && !listener.stderr.trim()) return new Set();
  if (listener.status !== 0 || !listener.stdout.trim()) {
    throw new Error('Could not verify the Metro listener on port ' + port + '.');
  }
  const values = listener.stdout.trim().split(/\s+/);
  if (!requireLoopback) return new Set(values);
  const sockets = values.filter(value => value.startsWith('f'));
  const addresses = values.filter(value => value.startsWith('n'));
  if (!addresses.length || addresses.length !== sockets.length ||
      addresses.some(address => address !== 'n' + loopbackHost + ':' + port)) {
    throw new Error('Simulator Metro must listen exclusively on ' + loopbackHost + ':' + port + '.');
  }
  return new Set(values.filter(value => /^p\d+$/.test(value)).map(value => value.slice(1)));
}

function ownsMetroPort(child, port, simulator) {
  const pids = metroListenerPids(port, simulator);
  if (!pids.size) return false;
  if (pids.size !== 1 || !pids.has(String(child.pid))) {
    throw new Error('Metro port is held by an unverified process.');
  }
  return true;
}

async function verifyMetro(child, port, host, simulator, root, hasStopped) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (hasStopped()) throw new Error('Dev Metro stopped before verification.');
    if (ownsMetroPort(child, port, simulator)) {
      const response = await fetch('http://127.0.0.1:' + port + '/?platform=ios', {
        headers: { accept: 'application/json', 'expo-platform': 'ios' },
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) throw new Error('Dev Metro manifest request failed (HTTP ' + response.status + ').');
      const manifest = await response.json();
      const launchAsset = new URL(manifest?.launchAsset?.url ?? '', 'http://127.0.0.1');
      if (!validateDevelopmentConfig(manifest?.extra?.expoClient, developmentIosId) ||
          manifest.runtimeVersion !== developmentRuntimeVersion ||
          manifest.extra?.expoGo?.developer?.projectRoot !== root ||
          manifest.extra?.expoGo?.packagerOpts?.dev !== true ||
          launchAsset.origin !== 'http://' + host + ':' + port || launchAsset.username || launchAsset.password ||
          launchAsset.searchParams.get('platform') !== 'ios' || launchAsset.searchParams.get('dev') !== 'true' ||
          hasStopped() || !ownsMetroPort(child, port, simulator)) {
        throw new Error('Metro did not serve the expected KOINO Dev iOS manifest.');
      }
      return;
    }
    await delay(500);
  }
  throw new Error('Timed out waiting for the new KOINO Dev Metro process.');
}

function lanMetroHost() {
  const interfaces = os.networkInterfaces();
  const lan = [interfaces.en0 ?? [], ...Object.values(interfaces)].flat()
    .find(address => address.family === 'IPv4' && !address.internal && !address.address.startsWith('169.254.'));
  if (!lan) throw new Error('Connect the Mac and iPhone to a reachable local IPv4 network.');
  return lan.address;
}

async function startMetro(root, options, port, simulator, onReady) {
  const host = simulator ? loopbackHost : lanMetroHost();
  const url = 'http://' + host + ':' + port;
  const env = {
    ...options.env, EXPO_OFFLINE: '1', EXPO_NO_DOTENV: '1',
    EXPO_PACKAGER_PROXY_URL: '', REACT_NATIVE_PACKAGER_HOSTNAME: host,
  };
  // Expo disables Metro watching and Fast Refresh when CI is set.
  delete env.CI;
  const entry = simulator ? path.join(__dirname, 'start-ios-simulator-metro.cjs') : require.resolve('expo/bin/cli');
  const child = spawn(process.execPath, [
    entry, 'start', '--dev-client', simulator ? '--localhost' : '--lan',
    '--scheme', developmentScheme, '--port', String(port),
  ], { ...options, env, stdio: 'inherit' });
  let result;
  const completed = new Promise(resolve => {
    child.once('error', error => { result = { error }; resolve(); });
    child.once('exit', (code, signal) => { result = { code, signal }; resolve(); });
  });
  let stopping = false;
  const stop = () => {
    stopping = true;
    if (!result) child.kill();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const hasStopped = () => stopping || result !== undefined || child.exitCode !== null || child.signalCode !== null;
    await verifyMetro(child, port, host, simulator, root, hasStopped);
    if (hasStopped()) throw new Error('Dev Metro stopped after verification.');
    onReady?.(url);
    console.log(simulator ? 'Verified KOINO Dev Simulator Metro at ' + url + '.' :
      'Open your verified KOINO Dev install and enter ' + url + ' in the Dev Client.');
    await completed;
    if (result.error) throw result.error;
    if (!stopping && result.code !== 0) throw new Error('Dev Metro exited (' + (result.code ?? result.signal) + ').');
  } finally {
    if (!result && !stopping) stop();
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

function launchSimulatorApp(udid, metroUrl, options) {
  // Expo Dev Launcher reads --initialUrl before using any saved Metro URL.
  run(['simctl', 'launch', '--terminate-running-process', udid, developmentIosId, '--initialUrl', metroUrl], options);
}

async function main() {
  const [flag, requestedDevice, mode, ...extra] = process.argv.slice(2);
  if (process.platform !== 'darwin') throw new Error('KOINO iOS Dev requires macOS with Xcode.');
  const phoneMetroOnly = flag === '--metro-only' && requestedDevice === undefined;
  const phone = flag === '--device' && /^(?:[a-f0-9]{8}-[a-f0-9]{16}|[a-f0-9]{40})$/i.test(requestedDevice ?? '') &&
    (mode === undefined || mode === '--build-only') && extra.length === 0;
  const simulator = flag === '--simulator' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestedDevice ?? '') &&
    (mode === undefined || mode === '--build-only' || mode === '--metro-only') && extra.length === 0;
  if (!phoneMetroOnly && !phone && !simulator) {
    throw new Error('Usage: npm run ios:dev -- --device <iPhone UDID> [--build-only], --metro-only, ' +
      'or --simulator <Simulator UDID> [--build-only|--metro-only]');
  }

  requireStagingFirebaseConfig();
  const root = fs.realpathSync(path.resolve(__dirname, '../..'));
  const options = {
    cwd: root, encoding: 'utf8',
    env: {
      ...process.env, APP_VARIANT: 'development', NODE_ENV: 'development', EXPO_NO_DOTENV: '1',
      RCT_NO_LAUNCH_PACKAGER: 'true', SKIP_BUNDLING: '1',
    },
  };
  const simulatorUdid = simulator ? verifySimulator(requestedDevice, options) : undefined;
  if (phoneMetroOnly || mode === '--metro-only') {
    if (metroListenerPids(iosMetroPort).size) {
      throw new Error('Metro port ' + iosMetroPort + ' is already in use. Stop the existing listener before starting KOINO Dev Metro.');
    }
    if (simulator) verifyInstalledSimulatorApp(simulatorUdid, options);
    await startMetro(root, options, iosMetroPort, simulator,
      simulator ? url => launchSimulatorApp(simulatorUdid, url, options) : undefined);
    return;
  }

  const { workspace, scheme } = nativeProject(root);
  const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'koino-ios-dev-'));
  const derivedData = path.join(scratch, 'DerivedData');
  let keepArtifact = false;
  try {
    const udid = simulator ? simulatorUdid : verifyPhone(requestedDevice, scratch, options);
    const platform = simulator ? 'iphonesimulator' : 'iphoneos';
    const build = [
      'xcodebuild', '-workspace', workspace, '-scheme', scheme, '-configuration', 'Debug',
      '-destination', (simulator ? 'platform=iOS Simulator,' : '') + 'id=' + udid,
      '-derivedDataPath', derivedData, 'APP_VARIANT=development',
      ...(simulator ? ['-sdk', platform, 'CODE_SIGNING_ALLOWED=YES', 'CODE_SIGN_IDENTITY=-'] : []),
    ];
    const artifact = appFromBuildSettings(
      execFileSync(xcrun, [...build, '-showBuildSettings', '-json'], { ...options, maxBuffer: 8 * 1024 * 1024 }),
      derivedData, platform,
    );
    run([...build, 'build'], options);
    const realArtifact = fs.realpathSync(artifact);
    if (realArtifact !== artifact || !isInside(derivedData, realArtifact)) {
      throw new Error('The built .app does not resolve to the verified DerivedData output path.');
    }
    verifyBuiltIos(realArtifact, simulator ? platform : undefined);
    console.log('Verified iOS Dev artifact: ' + realArtifact);
    if (mode === '--build-only') {
      keepArtifact = true;
      return;
    }
    await startMetro(root, options, await availablePort(simulator ? loopbackHost : undefined), simulator, url => {
      if (simulator) {
        run(['simctl', 'install', udid, realArtifact], options);
        launchSimulatorApp(udid, url, options);
      } else {
        run(['devicectl', 'device', 'install', 'app', '--device', udid, realArtifact], options);
      }
    });
  } finally {
    if (!keepArtifact) fs.rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
