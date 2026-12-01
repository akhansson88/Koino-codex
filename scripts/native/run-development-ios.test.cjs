const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const nativePath = require('node:path');
const path = nativePath.posix;
const test = require('node:test');
const vm = require('node:vm');

const root = '/checkout';
const device = '00008110-001234560123401E';
const simulator = '7552548F-BD58-422B-99FB-376690C32C30';
const devBundleId = 'com.akhansson.koino.dev';
const devRuntime = '2.1.0-development';
const devScheme = 'koino-dev';
const tempAlias = '/var/folders/fixture/T';
const temp = path.join('/private' + tempAlias, 'koino-ios-dev-test');
const workspace = 'KOINODev.xcworkspace';
const port = 49800;
const lanHost = '192.168.1.16';
const loopbackHost = '127.0.0.1';
const productName = 'KOINODev.app';
const products = path.join('Build', 'Products', 'Debug-iphoneos');
const simulatorProducts = path.join('Build', 'Products', 'Debug-iphonesimulator');
const installedApp = '/simulator/containers/KOINODev.app';
const expectedArtifact = path.join(temp, 'DerivedData', products, productName);
const aliasedProductsDirectory = path.join(tempAlias, path.basename(temp), 'DerivedData', products);
const filename = nativePath.join(__dirname, 'run-development-ios.cjs');
const source = fs.readFileSync(filename, 'utf8');
const expoCli = '/checkout/node_modules/expo/bin/cli';
const simulatorMetroEntry = '/checkout/scripts/native/start-ios-simulator-metro.cjs';
const config = { extra: { koinoVariant: 'development' } };

async function launch({
  platform = 'darwin',
  args = ['--device', device],
  stagingError,
  generatedError,
  xcodeEnvironment = 'export NODE_BINARY=/usr/bin/node',
  builtError,
  installedError,
  bundleId = devBundleId,
  buildPlatform = args[0] === '--simulator' ? 'iphonesimulator' : 'iphoneos',
  signingAllowed = 'YES',
  signingIdentity = buildPlatform === 'iphonesimulator' ? '-' : 'Apple Development',
  buildVariant = 'development',
  deviceModel = 'iPhone17,1',
  simulatorState = 'Booted',
  simulatorAvailable = true,
  simulatorUdid = simulator,
  simulatorDeviceType = 'com.apple.CoreSimulator.SimDeviceType.iPhone-13-Pro',
  simulatorRuntime = 'com.apple.CoreSimulator.SimRuntime.iOS-18-5',
  lanAvailable = true,
  productsDirectory,
  existingArtifact = false,
  resolvedArtifact,
  listenerPids = args.includes('--metro-only') ? ['', '42\n'] : ['42\n'],
  listenerAddresses = [[loopbackHost]],
  manifestConfig = config,
  manifestRoot = root,
  manifestRuntime = devRuntime,
  manifestDevelopment = true,
  manifestHost = args[0] === '--simulator' ? loopbackHost : lanHost,
  manifestPort = args.includes('--metro-only') ? 8082 : port,
} = {}) {
  const calls = [];
  const errors = [];
  const metroOnly = args.includes('--metro-only');
  const usesSimulator = args[0] === '--simulator';
  const buildProducts = usesSimulator ? simulatorProducts : products;
  const fileContents = new Map([[path.join(root, 'ios', '.xcode.env'), xcodeEnvironment]]);
  let builtArtifact;
  const metro = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null, pid: 42 });
  const closeMetro = () => {
    metro.exitCode = 0;
    metro.emit('exit', 0, null);
  };
  metro.kill = () => {
    calls.push({ step: 'stop metro' });
    closeMetro();
  };
  const processState = {
    argv: ['node', filename, ...args],
    env: { APP_VARIANT: 'production', CI: '1', EXPO_PACKAGER_PROXY_URL: 'https://stale.example.test' },
    execPath: '/usr/bin/node',
    platform,
    cwd: () => root,
    on() {},
    once() {},
    removeListener() {},
    stderr: { write: value => errors.push(value) },
    stdout: { write() {} },
  };
  const devices = { result: { devices: [{
    identifier: 'fixture-coredevice',
    hardwareProperties: { udid: device, productType: deviceModel, platform: 'iOS', reality: 'physical' },
    deviceProperties: { name: 'Fixture iPhone', osVersionNumber: '18.2', developerModeStatus: 'enabled' },
    connectionProperties: { pairingState: 'paired', tunnelState: 'connected' },
  }] } };
  const simulators = { devices: { [simulatorRuntime]: [{
    udid: simulatorUdid, state: simulatorState, isAvailable: simulatorAvailable,
    deviceTypeIdentifier: simulatorDeviceType,
  }] } };
  const fileSystem = {
    existsSync: filename => filename === builtArtifact || filename.endsWith('.xcworkspace') ||
      fileContents.has(filename) || (existingArtifact && filename === expectedArtifact),
    statSync: () => ({ isDirectory: () => true, isFile: () => true }),
    lstatSync: () => ({ isDirectory: () => true, isFile: () => true }),
    mkdtempSync: () => temp,
    realpathSync: value => {
      if (value === tempAlias) return path.dirname(temp);
      if (value === builtArtifact) return resolvedArtifact ?? path.join(temp, 'DerivedData', buildProducts, productName);
      return value;
    },
    readFileSync: filename => {
      assert.ok(fileContents.has(filename), 'Unexpected file: ' + filename);
      return fileContents.get(filename);
    },
    rmSync() {},
  };
  const manifest = {
    runtimeVersion: manifestRuntime,
    launchAsset: { url: 'http://' + manifestHost + ':' + manifestPort + '/index.bundle?platform=ios&dev=true' },
    extra: {
      expoClient: manifestConfig,
      expoGo: { developer: { projectRoot: manifestRoot }, packagerOpts: { dev: manifestDevelopment } },
    },
  };
  let derivedData = temp;
  let listenerChecks = 0;
  let addressChecks = 0;
  const sync = (command, argv, options) => {
    const params = Array.from(argv);
    let stdout = '';
    let step;
    if (command.endsWith('/lsof') || command === 'lsof') {
      calls.push({ step: 'metro listener', params, options });
      let stdout = listenerPids[Math.min(listenerChecks++, listenerPids.length - 1)];
      if (params.includes('-Fpn') && stdout) {
        const addresses = listenerAddresses[Math.min(addressChecks++, listenerAddresses.length - 1)];
        const listenerPort = params.find(value => value.startsWith('-iTCP:')).slice(6);
        const names = addresses.map((address, index) =>
          'f' + (15 + index) + '\n' + (address ? 'n' + address + ':' + listenerPort + '\n' : '')).join('');
        // lsof includes a file descriptor even if it cannot report the address.
        stdout = stdout.trim().split(/\s+/).map(pid => 'p' + pid + '\n' + (names || 'f15\n')).join('');
      }
      return { status: stdout ? 0 : 1, stdout, stderr: '' };
    }
    if (params.includes('-showBuildSettings')) {
      step = 'settings';
      derivedData = params[params.indexOf('-derivedDataPath') + 1];
      stdout = JSON.stringify([{
        target: 'KOINODev',
        buildSettings: {
          PRODUCT_TYPE: 'com.apple.product-type.application',
          CONFIGURATION: 'Debug',
          APP_VARIANT: buildVariant,
          SDK_NAME: buildPlatform + '18.5',
          SUPPORTED_PLATFORMS: 'iphoneos iphonesimulator',
          CODE_SIGNING_ALLOWED: signingAllowed,
          CODE_SIGN_IDENTITY: signingIdentity,
          INFOPLIST_FILE: 'KOINODev/Info.plist',
          PRODUCT_BUNDLE_IDENTIFIER: bundleId,
          PLATFORM_NAME: buildPlatform,
          TARGET_BUILD_DIR: productsDirectory || path.join(derivedData, buildProducts),
          FULL_PRODUCT_NAME: productName,
          WRAPPER_EXTENSION: 'app',
        },
      }]);
    } else if (params.includes('list') && params.includes('devices')) {
      if (params[0] === 'simctl') {
        step = 'simulators';
        stdout = JSON.stringify(simulators);
      } else {
        step = 'devices';
        fileContents.set(params[params.indexOf('--json-output') + 1], JSON.stringify(devices));
      }
    } else if (params.includes('install')) {
      step = 'install';
      if (params[0] === 'devicectl') queueMicrotask(closeMetro);
    } else if (params.includes('get_app_container')) {
      step = 'installed app';
      stdout = installedApp + '\n';
    } else if (params[0] === 'simctl' && params[1] === 'launch') {
      step = 'launch app';
      queueMicrotask(closeMetro);
    } else if (params.includes('build')) {
      step = 'build';
      builtArtifact = path.join(derivedData, buildProducts, productName);
    } else {
      assert.fail('Unexpected subprocess: ' + command + ' ' + params.join(' '));
    }
    calls.push({ step, params, options });
    return { status: 0, stdout, stderr: '' };
  };
  const fixtureModule = { exports: {} };
  const mocks = {
    'node:fs': fileSystem,
    'node:path': path,
    'node:os': {
      tmpdir: () => tempAlias,
      networkInterfaces: () => lanAvailable ? { en0: [{ address: lanHost, family: 'IPv4', internal: false }] } : {},
    },
    'node:net': { createServer: () => {
      const server = new EventEmitter();
      server.listen = (...values) => {
        queueMicrotask(values.at(-1));
        return server;
      };
      server.address = () => ({ port });
      server.close = callback => { if (callback) queueMicrotask(callback); return server; };
      return server;
    } },
    'node:timers/promises': { setTimeout: async () => {} },
    '@expo/config-plugins': { IOSConfig: { Paths: {
      getAllXcodeProjectPaths: () => [path.join(root, 'ios', 'KOINODev.xcodeproj')],
      findSchemeNames: () => ['KOINODev'],
    } } },
    'node:child_process': {
      spawnSync: sync,
      execFileSync: (command, argv, options) => sync(command, argv, options).stdout,
      spawn: (command, argv, options) => {
        calls.push({ step: 'start metro', command, params: Array.from(argv), options });
        return metro;
      },
    },
    '../../state/store/firebase-development-config.cjs': {
      developmentIosId: devBundleId, developmentRuntimeVersion: devRuntime, developmentScheme: devScheme,
      requireStagingFirebaseConfig() {
        calls.push({ step: 'staging' });
        if (stagingError) throw new Error(stagingError);
      },
      validateDevelopmentConfig(actual, actualId) {
        assert.equal(actualId, devBundleId);
        if (actual !== config) throw new Error('Unexpected staging manifest.');
        return {};
      },
    },
    './verify-development-ios.cjs': {
      verifyGeneratedIos(projectRoot) {
        assert.equal(projectRoot, root);
        calls.push({ step: 'verify source' });
        if (generatedError) throw new Error(generatedError);
      },
      verifyBuiltIos(artifact, platform) {
        calls.push({ step: 'verify artifact', artifact, platform });
        if (artifact === installedApp && installedError) throw new Error(installedError);
        if (builtError) throw new Error(builtError);
      },
    },
  };
  const fixtureRequire = name => {
    assert.ok(Object.hasOwn(mocks, name), 'Unexpected import: ' + name);
    return mocks[name];
  };
  fixtureRequire.resolve = name => {
    assert.equal(name, 'expo/bin/cli');
    return expoCli;
  };
  fixtureRequire.main = fixtureModule;

  await vm.runInNewContext(source, {
    module: fixtureModule,
    require: fixtureRequire,
    process: processState,
    __dirname: path.join(root, 'scripts', 'native'),
    console: {
      log(message) {
        if (message.startsWith('Open your verified KOINO Dev install')) {
          calls.push({ step: 'metro ready', message });
          if (metroOnly && !usesSimulator) queueMicrotask(closeMetro);
        }
      },
      error: value => errors.push(value),
    },
    fetch: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:' + (metroOnly ? 8082 : port) + '/?platform=ios');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers['expo-platform'], 'ios');
      calls.push({ step: 'manifest' });
      return { ok: true, json: async () => manifest };
    },
    URL,
    AbortSignal,
  });
  return { calls, errors, exitCode: processState.exitCode, derivedData };
}

const steps = result => result.calls.map(call => call.step);

test('refuses unsupported platforms and missing device selection before subprocesses', async () => {
  for (const options of [
    { platform: 'win32' },
    { args: [] },
    { args: ['--device', '--help'] },
    { args: ['--device', simulator] },
    { args: ['--simulator', device] },
    { args: ['--simulator', simulator, '--build-only', '--metro-only'] },
    { args: ['--metro-only', '--build-only'] },
  ]) {
    const result = await launch(options);
    assert.equal(result.exitCode, 1);
    assert.ok(!result.calls.some(call => call.params));
  }
});

test('refuses missing, invalid or production staging configuration before native or Metro work', async () => {
  for (const stagingError of [
    'A reviewed Firebase staging configuration is required.',
    'Firebase staging configuration is invalid.',
    'Firebase staging configuration references production.',
  ]) {
    const result = await launch({ stagingError });
    assert.equal(result.exitCode, 1);
    assert.match(result.errors.join('\n'), /staging configuration/);
    assert.deepEqual(steps(result), ['staging']);
  }
});

test('refuses stale generated native source or non-Dev effective settings before compiling', async () => {
  for (const [options, reason] of [
    [{ generatedError: 'Xcode source references production.' }, /source references production/],
    [{ bundleId: 'com.akhansson.koino' }, /Effective Xcode settings/],
    [{ buildPlatform: 'iphonesimulator' }, /Effective Xcode settings/],
    [{ buildVariant: 'production' }, /Effective Xcode settings/],
    [{ xcodeEnvironment: 'export APP_VARIANT=production' }, /APP_VARIANT setting/],
    [{ productsDirectory: '/stale/DerivedData' }, /isolated DerivedData/],
    [{ deviceModel: 'iPad17,1' }, /physical iPhone/],
  ]) {
    const result = await launch(options);
    assert.equal(result.exitCode, 1);
    assert.match(result.errors.join('\n'), reason);
    assert.ok(!steps(result).includes('build'));
    assert.ok(!steps(result).includes('install'));
  }
});

test('refuses an unsafe compiled artifact or an unverified Metro before installing', async () => {
  const badManifest = /expected KOINO Dev iOS manifest/;
  for (const [options, reason] of [
    [{ builtError: 'The built app contains stale production metadata.' }, /stale production metadata/],
    [{ manifestConfig: { extra: { koinoVariant: 'production' } } }, /Unexpected staging manifest/],
    [{ manifestRoot: '/stale/checkout' }, badManifest],
    [{ manifestRuntime: '2.1.0' }, badManifest],
    [{ manifestDevelopment: false }, badManifest],
    [{ manifestHost: '203.0.113.9' }, badManifest],
    [{ manifestPort: 8081 }, badManifest],
    [{ listenerPids: ['73\n'] }, /port is held by an unverified process/],
    [{ listenerPids: ['42\n', '73\n'] }, /port is held by an unverified process/],
  ]) {
    const result = await launch(options);
    assert.equal(result.exitCode, 1);
    assert.match(result.errors.join('\n'), reason);
    assert.ok(steps(result).includes('build'));
    assert.ok(!steps(result).includes('install'));
  }
});

test('builds with isolated settings, verifies the exact artifact and starts Dev Metro before installing on the selected iPhone', async () => {
  const result = await launch();
  assert.equal(result.exitCode, undefined, result.errors.join('\n'));
  assert.ok(steps(result).indexOf('staging') < steps(result).indexOf('verify source'));
  assert.ok(steps(result).indexOf('verify source') < steps(result).indexOf('build'));
  assert.ok(steps(result).indexOf('settings') < steps(result).indexOf('build'));
  assert.ok(steps(result).indexOf('build') < steps(result).indexOf('verify artifact'));
  assert.ok(steps(result).indexOf('verify artifact') < steps(result).indexOf('install'));
  assert.ok(steps(result).indexOf('manifest') < steps(result).indexOf('install'));
  const settings = result.calls.find(call => call.step === 'settings');
  const build = result.calls.find(call => call.step === 'build');
  assert.equal(path.isAbsolute(result.derivedData), true);
  assert.ok(settings.params.includes(result.derivedData) && build.params.includes(result.derivedData));
  assert.ok(build.params.includes(path.join(root, 'ios', workspace)));
  assert.ok(build.params.includes('Debug'));
  assert.ok(build.params.some(value => value === 'id=' + device || value.endsWith(',id=' + device)));
  assert.ok(build.params.includes('APP_VARIANT=development'));
  assert.ok(!build.params.includes('-allowProvisioningUpdates'));
  assert.ok(!build.params.some(value => /^CODE_SIGN(?:ING_ALLOWED|_IDENTITY)=/.test(value)));
  const artifact = result.calls.find(call => call.step === 'verify artifact').artifact;
  assert.ok(artifact.startsWith(result.derivedData + '/'));
  const metro = result.calls.find(call => call.step === 'start metro');
  assert.equal(metro.params[0], expoCli);
  assert.ok(metro.params.includes('--dev-client'));
  assert.ok(metro.params.includes(devScheme));
  assert.ok(metro.params.includes('--lan'));
  assert.ok(metro.params.includes(String(port)));
  assert.equal(Object.hasOwn(metro.options.env, 'CI'), false);
  assert.equal(metro.options.env.REACT_NATIVE_PACKAGER_HOSTNAME, lanHost);
  const install = result.calls.find(call => call.step === 'install');
  assert.equal(install.params.at(-1), artifact);
  assert.ok(install.params.includes(device));
  for (const call of result.calls.filter(call => call.params && call.step !== 'metro listener')) {
    assert.equal(call.options.env.APP_VARIANT, 'development', call.step);
  }
});


test('build-only stops after validating the fresh artifact, without Metro or installation', async () => {
  const result = await launch({ args: ['--device', device, '--build-only'] });
  assert.equal(result.exitCode, undefined, result.errors.join('\n'));
  assert.ok(steps(result).includes('verify artifact'));
  assert.ok(!steps(result).includes('start metro'));
  assert.ok(!steps(result).includes('install'));
});

test('metro-only serves a verified staging manifest on the same port without building or installing', async () => {
  const result = await launch({ args: ['--metro-only'], generatedError: 'No generated workspace' });
  assert.equal(result.exitCode, undefined, result.errors.join('\n'));
  assert.deepEqual(steps(result), [
    'staging', 'metro listener', 'start metro', 'metro listener', 'manifest', 'metro listener', 'metro ready',
  ]);
  const metro = result.calls.find(call => call.step === 'start metro');
  assert.equal(metro.params.at(-1), '8082');
  assert.equal(metro.options.env.APP_VARIANT, 'development');
  assert.equal(metro.options.env.EXPO_OFFLINE, '1');
  assert.equal(metro.options.env.EXPO_NO_DOTENV, '1');
  assert.equal(Object.hasOwn(metro.options.env, 'CI'), false);
  assert.match(result.calls.at(-1).message, /http:\/\/192\.168\.1\.16:8082/);
});

test('metro-only refuses an occupied port before spawning Expo', async () => {
  const result = await launch({ args: ['--metro-only'], listenerPids: ['73\n'] });
  assert.equal(result.exitCode, 1);
  assert.match(result.errors.join('\n'), /Metro port 8082 is already in use/);
  assert.deepEqual(steps(result), ['staging', 'metro listener']);
});

test('metro-only refuses invalid staging configuration or an unverified server before printing the connection URL', async () => {
  for (const [options, reason] of [
    [{ stagingError: 'Invalid staging configuration' }, /staging configuration/],
    [{ listenerPids: ['', '73\n'] }, /port is held by an unverified process/],
    [{ listenerPids: ['', '42\n', '73\n'] }, /port is held by an unverified process/],
    [{ manifestConfig: { extra: { koinoVariant: 'production' } } }, /Unexpected staging manifest/],
    [{ manifestPort: 8081 }, /expected KOINO Dev iOS manifest/],
  ]) {
    const result = await launch({ args: ['--metro-only'], ...options });
    assert.equal(result.exitCode, 1);
    assert.match(result.errors.join('\n'), reason);
    assert.ok(!steps(result).includes('metro ready'));
  }
});

test('accepts the macOS /var alias for the isolated temporary directory', async () => {
  const result = await launch({ productsDirectory: aliasedProductsDirectory });
  assert.equal(result.exitCode, undefined, result.errors.join('\n'));
  assert.equal(result.calls.find(call => call.step === 'verify artifact').artifact, expectedArtifact);
  assert.equal(result.calls.find(call => call.step === 'install').params.at(-1), expectedArtifact);
});

test('rejects a pre-existing app reported through the temporary directory alias before building', async () => {
  const result = await launch({ productsDirectory: aliasedProductsDirectory, existingArtifact: true });
  assert.equal(result.exitCode, 1);
  assert.match(result.errors.join('\n'), /must build a new \.app inside the isolated DerivedData directory/);
  assert.ok(!steps(result).includes('build'));
});

test('rejects an app that resolves to a different path within DerivedData after building', async () => {
  const result = await launch({
    productsDirectory: aliasedProductsDirectory,
    resolvedArtifact: path.join(temp, 'DerivedData', 'unexpected', productName),
  });
  assert.equal(result.exitCode, 1);
  assert.match(result.errors.join('\n'), /does not resolve to the verified DerivedData output path/);
  assert.ok(steps(result).includes('build'));
  assert.ok(!steps(result).includes('verify artifact'));
  assert.ok(!steps(result).includes('install'));
});

test('refuses an unavailable, non-booted, unselected or unsupported simulator', async () => {
  for (const options of [
    { simulatorAvailable: false },
    { simulatorState: 'Shutdown' },
    { simulatorUdid: 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE' },
    { simulatorDeviceType: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch' },
    { simulatorRuntime: 'com.apple.CoreSimulator.SimRuntime.iOS-16-4' },
  ]) {
    const result = await launch({ args: ['--simulator', simulator], ...options });
    assert.equal(result.exitCode, 1);
    assert.ok(steps(result).includes('simulators'));
    for (const step of ['devices', 'settings', 'build', 'start metro', 'install', 'launch app']) {
      assert.ok(!steps(result).includes(step), step);
    }
  }
});

test('rejects mismatched simulator build settings and never installs an unsafe artifact', async () => {
  for (const options of [
    { buildPlatform: 'iphoneos' },
    { signingAllowed: 'NO' },
    { signingIdentity: 'Apple Development' },
    { builtError: 'Wrong artifact platform or isolation metadata.' },
  ]) {
    const result = await launch({ args: ['--simulator', simulator], ...options });
    assert.equal(result.exitCode, 1);
    assert.ok(steps(result).includes('settings'));
    assert.equal(steps(result).includes('build'), Boolean(options.builtError));
    assert.ok(!steps(result).includes('start metro'));
    assert.ok(!steps(result).includes('install'));
    assert.ok(!steps(result).includes('launch app'));
  }
});

test('installs the verified simulator Debug app and opens its Dev Client after checking loopback Metro', async () => {
  const result = await launch({ args: ['--simulator', simulator.toLowerCase()], lanAvailable: false });
  assert.equal(result.exitCode, undefined, result.errors.join('\n'));
  const build = result.calls.find(call => call.step === 'build');
  assert.ok(build.params.includes('platform=iOS Simulator,id=' + simulator));
  assert.equal(build.params[build.params.indexOf('-sdk') + 1], 'iphonesimulator');
  assert.ok(build.params.includes('CODE_SIGNING_ALLOWED=YES'));
  assert.ok(build.params.includes('CODE_SIGN_IDENTITY=-'));
  assert.ok(build.params.includes('APP_VARIANT=development'));
  assert.deepEqual(result.calls.find(call => call.step === 'simulators').params, ['simctl', 'list', 'devices', 'booted', '-j']);
  assert.ok(!steps(result).includes('devices'));
  const verify = result.calls.find(call => call.step === 'verify artifact');
  assert.equal(verify.artifact, path.join(temp, 'DerivedData', simulatorProducts, productName));
  assert.equal(verify.platform, 'iphonesimulator');
  const metro = result.calls.find(call => call.step === 'start metro');
  assert.equal(metro.params[0], simulatorMetroEntry);
  assert.ok(metro.params.includes('--localhost'));
  assert.ok(!metro.params.includes('--lan'));
  assert.equal(metro.options.env.APP_VARIANT, 'development');
  assert.equal(metro.options.env.EXPO_OFFLINE, '1');
  assert.equal(Object.hasOwn(metro.options.env, 'CI'), false);
  assert.deepEqual(result.calls.find(call => call.step === 'install').params, ['simctl', 'install', simulator, verify.artifact]);
  assert.ok(steps(result).indexOf('verify artifact') < steps(result).indexOf('start metro'));
  assert.ok(steps(result).indexOf('manifest') < steps(result).indexOf('install'));
  assert.ok(steps(result).indexOf('install') < steps(result).indexOf('launch app'));
  assertSimulatorLaunch(result, port);
});

function assertSimulatorLaunch(result, expectedPort) {
  const command = result.calls.find(call => call.step === 'launch app').params;
  assert.deepEqual(command, [
    'simctl', 'launch', '--terminate-running-process', simulator, devBundleId,
    '--initialUrl', 'http://' + loopbackHost + ':' + expectedPort,
  ]);
}

test('validates the app already installed on the requested simulator before starting Metro-only', async () => {
  const result = await launch({ args: ['--simulator', simulator, '--metro-only'], generatedError: 'No generated workspace' });
  assert.equal(result.exitCode, undefined, result.errors.join('\n'));
  const container = result.calls.find(call => call.step === 'installed app');
  assert.deepEqual(container.params, ['simctl', 'get_app_container', simulator, devBundleId, 'app']);
  const verify = result.calls.find(call => call.step === 'verify artifact');
  assert.equal(verify.artifact, installedApp);
  assert.equal(verify.platform, 'iphonesimulator');
  assert.ok(steps(result).indexOf('verify artifact') < steps(result).indexOf('start metro'));
  assert.ok(steps(result).indexOf('manifest') < steps(result).indexOf('launch app'));
  for (const step of ['verify source', 'settings', 'build', 'install']) {
    assert.ok(!steps(result).includes(step), step);
  }
  assertSimulatorLaunch(result, 8082);
});

test('does not open the simulator app with an unsafe installed artifact or a non-loopback manifest', async () => {
  const unverifiedApp = await launch({
    args: ['--simulator', simulator, '--metro-only'], installedError: 'Wrong installed app or isolation metadata.',
  });
  assert.equal(unverifiedApp.exitCode, 1);
  assert.ok(steps(unverifiedApp).includes('installed app'));
  assert.ok(!steps(unverifiedApp).includes('start metro'));
  assert.ok(!steps(unverifiedApp).includes('launch app'));

  const lanManifest = await launch({ args: ['--simulator', simulator], manifestHost: lanHost });
  assert.equal(lanManifest.exitCode, 1);
  assert.match(lanManifest.errors.join('\n'), /expected KOINO Dev iOS manifest/);
  assert.ok(!steps(lanManifest).includes('install'));
  assert.ok(!steps(lanManifest).includes('launch app'));
});

test('requires actual exclusive loopback binding before and after checking the simulator manifest', async () => {
  for (const listenerAddresses of [
    [['*']],
    [[lanHost]],
    [['[::]']],
    [[loopbackHost, '*']],
    [[loopbackHost, null]],
    [[]],
    [[loopbackHost], ['*']],
  ]) {
    const result = await launch({ args: ['--simulator', simulator, '--metro-only'], listenerAddresses });
    assert.equal(result.exitCode, 1);
    assert.match(result.errors.join('\n'), /must listen exclusively on 127\.0\.0\.1:8082/);
    assert.ok(!steps(result).includes('launch app'));
    assert.ok(steps(result).includes('stop metro'));
  }
});

test('simulator build-only verifies the simulator artifact and exits before serving Metro', async () => {
  const result = await launch({ args: ['--simulator', simulator, '--build-only'], lanAvailable: false });
  assert.equal(result.exitCode, undefined, result.errors.join('\n'));
  assert.equal(result.calls.find(call => call.step === 'verify artifact').platform, 'iphonesimulator');
  for (const step of ['start metro', 'install', 'launch app']) {
    assert.ok(!steps(result).includes(step), step);
  }
});
