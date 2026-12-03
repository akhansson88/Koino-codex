#!/usr/bin/env node
// Release actions for KOINO. Every production path goes through the same gate:
// main + clean tree + HEAD == origin/main + a pushed prod-YYYY.MM.DD-N tag.
//
//   npm run release:status
//   npm run release:promote            fast-forward main to feat/i18n
//   npm run release:tag                tag HEAD on main and push the tag
//   npm run release:build:android      EAS build + guard
//   npm run release:update             EAS Update to the production branch + guard
//   npm run release:submit:android     EAS submit to Play internal + guard

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import {
  GuardError,
  PROD_TAG_PATTERN,
  banner,
  currentBranch,
  git,
  headSha,
  releaseTagsOnHead,
  repoRoot,
  requireCleanTree,
  requireOnMain,
  requireProductionReady,
  requireSyncedWithOrigin,
} from './release-guard.mjs';

function sh(command, args, extraEnv = {}) {
  console.log(`> ${command} ${args.join(' ')}\n`);
  const result = spawnSync(`${command} ${args.join(' ')}`, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, APP_VARIANT: 'production', EXPO_NO_DOTENV: '1', ...extraEnv },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function nextTagName() {
  const today = new Date();
  const stamp = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('.');
  const existing = git(['tag', '--list', `prod-${stamp}-*`])
    .split('\n')
    .filter(Boolean)
    .map((tag) => Number(tag.split('-').at(-1)))
    .filter(Number.isFinite);
  return `prod-${stamp}-${Math.max(0, ...existing) + 1}`;
}

function commandStatus() {
  const branch = currentBranch() ?? 'detached HEAD';
  const tags = releaseTagsOnHead();
  const rc = JSON.parse(fs.readFileSync(`${repoRoot}/.firebaserc`, 'utf8'));
  console.log(`branch:        ${branch}`);
  console.log(`commit:        ${headSha().slice(0, 8)} ${git(['log', '-1', '--pretty=%s'])}`);
  console.log(`default:       ${rc.projects?.default}`);
  console.log(`prod:          ${rc.projects?.prod}`);
  console.log(`prod tags:     ${tags.join(', ') || 'none on HEAD'}`);
  console.log(`next tag:      ${nextTagName()}`);
}

function commandPromote() {
  requireCleanTree();
  const source = process.argv[3] || 'feat/i18n';
  const original = currentBranch();
  git(['fetch', '--quiet', 'origin']);

  // main can move while the source branch works (translation sync, hotfixes).
  // Bring it into the source branch first so the promotion stays a fast-forward.
  const diverged = git(['rev-list', '--count', `${source}..origin/main`]);
  if (Number(diverged) > 0) {
    console.log(`Merging origin/main into ${source} (${diverged} commit(s) it does not have)`);
    if (original !== source) git(['checkout', source]);
    git(['merge', 'origin/main', '--no-edit']);
    git(['push', 'origin', source]);
    if (original && original !== source) git(['checkout', original]);
  }

  const behind = git(['rev-list', '--count', `main..${source}`]);
  console.log(`Promoting ${source} -> main (${behind} commit(s) ahead)`);
  git(['checkout', 'main']);
  try {
    git(['merge', '--ff-only', source]);
    git(['push', 'origin', 'main']);
  } finally {
    if (original && original !== 'main') git(['checkout', original]);
  }
  console.log(`main is now ${headSha().slice(0, 8)} and pushed.`);
}

function commandTag() {
  requireCleanTree();
  requireOnMain();
  requireSyncedWithOrigin();
  const tag = nextTagName();
  if (!PROD_TAG_PATTERN.test(tag)) throw new GuardError(`Refusing malformed tag ${tag}`);
  const subject = git(['log', '-1', '--pretty=%s']);
  git(['tag', '-a', tag, '-m', `${tag}: ${subject}`]);
  git(['push', 'origin', tag]);
  console.log(`Tagged ${tag} at ${headSha().slice(0, 8)} and pushed.`);
}

function commandBuild(platform) {
  const { tag } = requireProductionReady();
  const targets = platform === 'all' ? ['android', 'ios'] : [platform];
  for (const target of targets) {
    const profile = target === 'ios' ? 'production' : 'store-internal';
    banner(`KOINO PRODUCTION BUILD (${target})`, { tag, profile, commit: headSha().slice(0, 8) });
    sh('eas', ['build', '--platform', target, '--profile', profile, '--non-interactive']);
  }
}

function commandUpdate() {
  const { tag } = requireProductionReady();
  banner('KOINO PRODUCTION OTA UPDATE', { tag, branch: 'production', commit: headSha().slice(0, 8) });
  sh('eas', ['update', '--branch', 'production', '--auto', '--non-interactive']);
}

function commandSubmit(platform) {
  const { tag } = requireProductionReady();
  const profile = platform === 'ios' ? 'production' : 'internal';
  banner(`KOINO PRODUCTION SUBMIT (${platform})`, { tag, profile, commit: headSha().slice(0, 8) });
  sh('eas', ['submit', '--platform', platform, '--profile', profile, '--non-interactive']);
}

const [command, arg] = process.argv.slice(2);

try {
  if (command === 'status') commandStatus();
  else if (command === 'promote') commandPromote();
  else if (command === 'tag') commandTag();
  else if (command === 'build') commandBuild(arg || 'android');
  else if (command === 'update') commandUpdate();
  else if (command === 'submit') commandSubmit(arg || 'android');
  else {
    console.log('Usage: node scripts/release.mjs <status|promote|tag|build|update|submit> [android|ios|all]');
    process.exit(command ? 1 : 0);
  }
} catch (error) {
  if (error instanceof GuardError) {
    console.error(`\nBLOCKED: ${error.message}\n`);
    process.exit(1);
  }
  throw error;
}
