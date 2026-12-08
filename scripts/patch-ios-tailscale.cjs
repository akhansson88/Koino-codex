// KOINO iOS development: HTTPS support for remote debugging.
// Review when upgrading Expo Dev Launcher or React Native.

const fs = require('node:fs');
const path = require('node:path');

function prepare(pkg, version, relative, changes) {
  const root = path.dirname(require.resolve(pkg + '/package.json'));
  const actual = require(path.join(root, 'package.json')).version;

  if (actual !== version) {
    throw new Error('Review iOS HTTPS patch for ' + pkg);
  }

  const file = path.join(root, relative);
  const original = fs.readFileSync(file, 'utf8');
  let source = original;

  for (const [before, after, count = 1] of changes) {
    if (source.split(after).length - 1 === count) continue;

    if (source.split(before).length - 1 !== count) {
      throw new Error('Unexpected patch context: ' + file);
    }

    source = source.replaceAll(before, after);
  }

  return { file, original, source };
}

const patches = [
  prepare('expo-dev-launcher', '6.0.21',
    'ios/Unsafe/RCTPackagerConnection+EXDevLauncherPackagerConnectionInterceptor.m',
    [
      [
        'components.scheme = @"http";',
        'components.scheme = [url.scheme isEqualToString:@"https"] ? @"https" : @"http";'
      ]
    ]
  ),
  prepare('react-native', '0.81.5',
    'React/DevSupport/RCTInspectorDevServerHelper.mm',
    [
      [
        '  if ([bundleURL port]) {',
        '  if ([bundleURL.scheme isEqualToString:@"https"]) {\n    port = @443;\n  }\n  if ([bundleURL port]) {'
      ],
      [
        '@"http://%@/inspector/device?',
        '@"%@://%@/inspector/device?'
      ],
      [
        '@"http://%@/open-debugger?',
        '@"%@://%@/open-debugger?'
      ],
      [
        'getServerHost(bundleURL),',
        '([bundleURL.scheme isEqualToString:@"https"] ? @"https" : @"http"),\n                                               getServerHost(bundleURL),',
        2
      ]
    ]
  )
];

for (const { file, original, source } of patches) {
  if (source !== original) fs.writeFileSync(file, source);
}

console.log('KOINO iOS HTTPS patches verified.');
