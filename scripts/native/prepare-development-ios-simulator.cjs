const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function prepareIntelSqliteVec() {
  if (process.platform !== 'darwin') throw new Error('Simulator setup requires macOS with Xcode.');
  if (process.arch !== 'x64') return;

  const { requireStagingFirebaseConfig } = require('../../state/store/firebase-development-config.cjs');
  const plist = require('@expo/plist').default;
  requireStagingFirebaseConfig();

  const sqlitePackageFile = require.resolve('expo-sqlite/package.json');
  if (require(sqlitePackageFile).version !== '16.0.10') {
    throw new Error('Review the Intel sqlite-vec build before changing the expo-sqlite version.');
  }
  const xcframework = path.join(path.dirname(sqlitePackageFile), 'ios', 'vec.xcframework');
  const metadataPath = path.join(xcframework, 'Info.plist');
  const metadata = plist.parse(fs.readFileSync(metadataPath, 'utf8'));
  const simulator = metadata.AvailableLibraries.find(library =>
    library.SupportedPlatform === 'ios' && library.SupportedPlatformVariant === 'simulator');
  const upstreamSlice = 'ios-arm64-simulator';
  const universalSlice = 'ios-arm64_x86_64-simulator';
  const binaryPath = 'vec.framework/vec';
  const xcrun = (...args) => execFileSync('/usr/bin/xcrun', args, { stdio: 'inherit' });

  if (simulator?.LibraryIdentifier === universalSlice && simulator.BinaryPath === binaryPath &&
      simulator.SupportedArchitectures.includes('x86_64')) {
    xcrun('lipo', path.join(xcframework, universalSlice, binaryPath), '-verify_arch', 'arm64', 'x86_64');
    console.log('Verified the existing Intel sqlite-vec simulator slice.');
    return;
  }
  if (simulator?.LibraryIdentifier !== upstreamSlice || simulator.BinaryPath !== binaryPath ||
      simulator.SupportedArchitectures.join(' ') !== 'arm64') {
    throw new Error('Unexpected Expo sqlite-vec simulator layout. Review the Intel sqlite-vec build.');
  }

  const scratch = fs.mkdtempSync(path.join(xcframework, '.koino-intel-'));
  try {
    const source = path.join(__dirname, 'sqlite-vec', 'sqlite-vec.c');
    const intelBinary = path.join(scratch, 'vec-x86_64');
    const universalBinary = path.join(scratch, 'vec');
    // The standalone extension uses the SQLite API table, including when Expo uses SQLCipher.
    xcrun('--sdk', 'iphonesimulator', 'clang', '-target', 'x86_64-apple-ios15.1-simulator',
      '-dynamiclib', '-O3', '-Wl,-install_name,@rpath/vec.framework/vec',
      '-Wl,-exported_symbol,_sqlite3_vec_init', source, '-o', intelBinary);
    const armBinary = path.join(xcframework, upstreamSlice, binaryPath);
    xcrun('lipo', '-create', armBinary, intelBinary, '-output', universalBinary);
    xcrun('lipo', universalBinary, '-verify_arch', 'arm64', 'x86_64');

    const destinationBinary = path.join(xcframework, universalSlice, binaryPath);
    const destinationFramework = path.dirname(destinationBinary);
    fs.mkdirSync(destinationFramework, { recursive: true });
    fs.copyFileSync(path.join(path.dirname(armBinary), 'Info.plist'), path.join(destinationFramework, 'Info.plist'));
    fs.renameSync(universalBinary, destinationBinary);

    simulator.LibraryIdentifier = universalSlice;
    simulator.SupportedArchitectures = ['arm64', 'x86_64'];
    const newMetadata = path.join(scratch, 'Info.plist');
    fs.writeFileSync(newMetadata, plist.build(metadata));
    fs.renameSync(newMetadata, metadataPath);
    console.log('Prepared the Intel sqlite-vec simulator slice. Run CocoaPods to update the Dev workspace.');
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

try {
  prepareIntelSqliteVec();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
