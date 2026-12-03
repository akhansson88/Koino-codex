#!/usr/bin/env node
// Shared gates for anything that can reach KOINO production (koino-codex).
//
// Production is opt-in. A release is only legitimate when it comes from a
// tagged commit on main that matches origin/main. Development (koino-dev) is
// the default everywhere else.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const repoRoot = path.resolve(import.meta.dirname, '..');
export const PROD_PROJECT = 'koino-codex';
export const DEV_PROJECT = 'koino-dev';
export const PROD_TAG_PATTERN = /^prod-\d{4}\.\d{2}\.\d{2}-\d+$/;
export const PROD_BRANCH = 'main';

// Files that never block a release: local run logs and scratch build output.
const IGNORED_CHANGE = [
  /\.log$/i,
  /^\?\?\s+android\.backup-production\//,
  /^\?\?\s+android\.build-/,
];

export class GuardError extends Error {}

function git(args, { allowFailure = false } = {}) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  if (result.status !== 0) {
    if (allowFailure) return '';
    throw new GuardError(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout || '').trim()}`);
  }
  return (result.stdout || '').trim();
}

export function headSha() {
  return git(['rev-parse', 'HEAD']);
}

export function currentBranch() {
  // In CI a tag or merge commit leaves a detached HEAD.
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  return branch === 'HEAD' ? null : branch;
}

export function blockingChanges() {
  const lines = git(['status', '--porcelain']).split('\n').filter(Boolean);
  return lines.filter((line) => !IGNORED_CHANGE.some((pattern) => pattern.test(line)));
}

export function requireCleanTree() {
  const changes = blockingChanges();
  if (changes.length > 0) {
    throw new GuardError(
      `Working tree has uncommitted changes; commit or stash them first:\n  ${changes.join('\n  ')}`,
    );
  }
}

export function requireOnMain() {
  const branch = currentBranch();
  const inCi = process.env.KOINO_CI === '1' || process.env.CI === 'true';
  if (!inCi && branch !== PROD_BRANCH) {
    throw new GuardError(
      `Production only deploys from ${PROD_BRANCH}; you are on ${branch ?? 'a detached HEAD'}.`,
    );
  }
}

export function requireSyncedWithOrigin() {
  if (process.env.KOINO_SKIP_FETCH !== '1') {
    git(['fetch', '--quiet', 'origin', PROD_BRANCH]);
  }
  const head = headSha();
  const remote = git(['rev-parse', `origin/${PROD_BRANCH}`]);
  if (head !== remote) {
    throw new GuardError(
      `HEAD ${head.slice(0, 8)} is not origin/${PROD_BRANCH} ${remote.slice(0, 8)}. Push or pull first.`,
    );
  }
}

export function releaseTagsOnHead() {
  const tags = git(['tag', '--points-at', 'HEAD']).split('\n').filter(Boolean);
  return tags.filter((tag) => PROD_TAG_PATTERN.test(tag));
}

export function requireReleaseTag() {
  const tags = releaseTagsOnHead();
  if (tags.length === 0) {
    throw new GuardError(
      `No release tag on HEAD. Run "npm run release:tag" first; it creates prod-YYYY.MM.DD-N on ${PROD_BRANCH}.`,
    );
  }
  const tag = tags.sort().at(-1);
  const remote = git(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], { allowFailure: true });
  if (!remote) {
    throw new GuardError(`Release tag ${tag} exists locally but is not pushed to origin.`);
  }
  return tag;
}

export function requireProductionVariant() {
  const result = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['expo', 'config', '--type', 'public', '--json'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, APP_VARIANT: 'production', EXPO_NO_DOTENV: '1' },
  });
  if (result.status !== 0) {
    throw new GuardError(`Could not resolve the Expo config:\n${(result.stderr || result.stdout || '').trim()}`);
  }
  let config;
  try {
    const start = result.stdout.indexOf('{');
    config = JSON.parse(result.stdout.slice(start));
  } catch {
    throw new GuardError('Expo config was not valid JSON; refusing to build.');
  }
  const problems = [];
  if (config.name !== 'KOINO') problems.push(`name is "${config.name}", expected "KOINO"`);
  if (config.android?.package !== 'com.akhansson.koinomvp') {
    problems.push(`android.package is "${config.android?.package}"`);
  }
  if (config.scheme !== 'koino') problems.push(`scheme is "${config.scheme}", expected "koino"`);

  const firebaseFile = path.join(repoRoot, 'state', 'store', 'firebase-production.json');
  const firebase = JSON.parse(fs.readFileSync(firebaseFile, 'utf8'));
  if (firebase.projectId !== PROD_PROJECT) {
    problems.push(`state/store/firebase-production.json points at ${firebase.projectId}`);
  }
  if (problems.length > 0) {
    throw new GuardError(`Resolved config is not a production build:\n  ${problems.join('\n  ')}`);
  }
}

export function requireProductionReady({ needTag = true } = {}) {
  requireCleanTree();
  requireOnMain();
  requireSyncedWithOrigin();
  const tag = needTag ? requireReleaseTag() : null;
  requireProductionVariant();
  return { tag, sha: headSha() };
}

export function banner(target, detail) {
  const line = '='.repeat(64);
  console.log(`\n${line}\n  ${target.toUpperCase()}\n${line}`);
  for (const [key, value] of Object.entries(detail)) {
    console.log(`  ${key}: ${value}`);
  }
  console.log(`${line}\n`);
}

export { git };
