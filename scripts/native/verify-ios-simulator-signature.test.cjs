const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const expoPlist = require('@expo/plist');

const filename = path.join(__dirname, 'verify-ios-simulator-signature.cjs');
const source = fs.readFileSync(filename, 'utf8');
const temporary = '/temporary';
const scratch = temporary + '/koino-ios-entitlements-test';
const app = '/isolated/Build/KOINODev.app';
const executable = 'KOINODev';
const binary = app + '/' + executable;
const bundleId = 'com.akhansson.koino.dev';
const appId = 'KOINOSIM01.' + bundleId;
const scopedEntitlements = identifier => ({ 'application-identifier': identifier, 'keychain-access-groups': [identifier] });
const defaultEntitlements = { ...scopedEntitlements(appId), 'aps-environment': 'development' };

function fixture({ entitlements = defaultEntitlements, derEntitlements = entitlements, signature = 'adhoc', failure, executableIsFile = true } = {}) {
  const fixtureModule = { exports: {} };
  const calls = [];
  const mocks = {
    'node:fs': {
      lstatSync(filename) {
        assert.equal(filename, binary);
        return { isFile: () => executableIsFile };
      },
      mkdtempSync(prefix) {
        assert.equal(prefix, temporary + '/koino-ios-entitlements-');
        return scratch;
      },
      readFileSync(filename) {
        assert.equal(filename, scratch + '/app.plist');
        return expoPlist.default.build(entitlements);
      },
      rmSync(filename, options) {
        assert.equal(filename, scratch);
        assert.equal(options.recursive, true);
        calls.push('remove scratch');
      },
    },
    'node:os': { tmpdir: () => temporary },
    'node:path': path.posix,
    'node:util': require('node:util'),
    'node:child_process': {
      execFileSync(command, argv) {
        calls.push([command, ...argv]);
        if (command === failure) throw new Error('Fixture native verification failed.');
        if (command === '/usr/bin/derq') return expoPlist.default.build(derEntitlements);
      },
      spawnSync(command, argv) {
        calls.push([command, ...argv]);
        return { status: 0, stderr: 'Executable=' + binary + '\nSignature=' + signature + '\n' };
      },
    },
    '@expo/plist': expoPlist,
    '../../state/store/firebase-development-config.cjs': { developmentIosId: bundleId },
  };
  vm.runInNewContext(source, { module: fixtureModule, require: name => mocks[name] }, { filename });
  return { ...fixtureModule.exports, calls };
}

test('verifies Xcode ad hoc signing and compares both simulated entitlement sections', () => {
  const { verifySimulatorSignature, calls } = fixture();
  verifySimulatorSignature(app, executable);
  assert.deepEqual(calls, [
    ['/usr/bin/codesign', '--verify', '--deep', '--strict', app],
    ['/usr/bin/codesign', '--display', '--verbose=2', app],
    ['/usr/bin/segedit', binary, '-extract', '__TEXT', '__entitlements', scratch + '/app.plist',
      '-extract', '__TEXT', '__ents_der', scratch + '/app.der'],
    ['/usr/bin/derq', 'query', '-i', scratch + '/app.der', '-x'],
    'remove scratch',
  ]);
  const withoutTeam = fixture({ entitlements: scopedEntitlements(bundleId) });
  assert.doesNotThrow(() => withoutTeam.verifySimulatorSignature(app, executable));
});

test('rejects unsigned, non-ad-hoc and invalidly scoped Simulator builds', () => {
  for (const configuration of [
    { failure: '/usr/bin/codesign' },
    { signature: 'Developer ID' },
    { failure: '/usr/bin/segedit' },
    { executableIsFile: false },
    { entitlements: {} },
    { entitlements: scopedEntitlements('KOINOSIM01.com.akhansson.koino') },
    { entitlements: scopedEntitlements('invalid-prefix.' + bundleId) },
    { entitlements: { ...defaultEntitlements, 'keychain-access-groups': [appId, 'other.group'] } },
    { entitlements: { ...defaultEntitlements, 'aps-environment': 'production' } },
    { entitlements: { ...defaultEntitlements, 'com.apple.security.application-groups': ['other.group'] } },
    { derEntitlements: scopedEntitlements(appId) },
  ]) {
    const { verifySimulatorSignature } = fixture(configuration);
    assert.throws(() => verifySimulatorSignature(app, executable), /verified Simulator Keychain signature.*Rebuild/);
  }
  assert.throws(() => fixture().verifySimulatorSignature(app, '../KOINODev'), /verified Simulator Keychain signature/);
});
