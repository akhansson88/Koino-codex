const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const plist = require('@expo/plist').default;
const { developmentIosId } = require('../../state/store/firebase-development-config.cjs');

const codesign = '/usr/bin/codesign';
const allowedEntitlements = new Set(['application-identifier', 'keychain-access-groups', 'aps-environment']);

function verifyKeychainScope(entitlements) {
  const identifier = entitlements?.['application-identifier'];
  const groups = entitlements?.['keychain-access-groups'];
  const appScoped = identifier === developmentIosId || (typeof identifier === 'string' &&
    /^[A-Z0-9]{10}$/.test(identifier.slice(0, 10)) && identifier.slice(10) === '.' + developmentIosId);
  if (!appScoped || !Array.isArray(groups) || groups.length !== 1 || groups[0] !== identifier ||
      Object.keys(entitlements).some(name => !allowedEntitlements.has(name)) ||
      (Object.hasOwn(entitlements, 'aps-environment') && entitlements['aps-environment'] !== 'development')) {
    throw new Error('Unexpected Simulator Keychain entitlements.');
  }
}

function verifySimulatorSignature(appDirectory, executable) {
  let scratch;
  try {
    if (typeof executable !== 'string' || path.basename(executable) !== executable) {
      throw new Error('Invalid Simulator executable name.');
    }
    const binary = path.join(appDirectory, executable);
    if (!fs.lstatSync(binary).isFile()) throw new Error('Invalid Simulator executable path.');
    execFileSync(codesign, ['--verify', '--deep', '--strict', appDirectory], { stdio: 'pipe' });
    const signature = spawnSync(codesign, ['--display', '--verbose=2', appDirectory], { encoding: 'utf8' });
    if (signature.status !== 0 || !/^Signature=adhoc$/m.test(signature.stderr)) {
      throw new Error('Expected an ad hoc Simulator signature.');
    }

    // Xcode embeds Simulator entitlements in the executable, outside the host code signature.
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'koino-ios-entitlements-'));
    const xml = path.join(scratch, 'app.plist');
    const der = path.join(scratch, 'app.der');
    execFileSync('/usr/bin/segedit', [binary, '-extract', '__TEXT', '__entitlements', xml,
      '-extract', '__TEXT', '__ents_der', der], { stdio: 'pipe' });
    const entitlements = plist.parse(fs.readFileSync(xml, 'utf8'));
    const derEntitlements = plist.parse(execFileSync('/usr/bin/derq', ['query', '-i', der, '-x'], { encoding: 'utf8' }));
    verifyKeychainScope(entitlements);
    if (!isDeepStrictEqual(entitlements, derEntitlements)) throw new Error('Simulator XML and DER entitlements disagree.');
  } catch (cause) {
    throw new Error('KOINO Dev needs the verified Simulator Keychain signature. Rebuild with npm run ios:dev -- --simulator <UDID>.', { cause });
  } finally {
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
  }
}

module.exports = { verifySimulatorSignature };
