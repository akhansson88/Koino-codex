#!/usr/bin/env node
// The only supported way to deploy KOINO backend changes.
//
//   npm run deploy:dev                 rules + functions -> koino-dev
//   npm run deploy:dev -- --only database
//   npm run deploy:prod                guarded: main + tag + clean tree -> koino-codex
//
// Anything that reaches koino-codex must pass the release guard first.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEV_PROJECT,
  PROD_PROJECT,
  GuardError,
  banner,
  headSha,
  repoRoot,
  requireProductionReady,
} from './release-guard.mjs';

const FIREBASE_TOOLS = process.env.KOINO_FIREBASE_TOOLS || 'firebase-tools@15';

function usage() {
  console.log(`Usage: node scripts/deploy.mjs <dev|prod> [--only <targets>] [--check-only] [--dry-run]

  --only       Comma-separated Firebase deploy targets (default: database,functions)
  --check-only Run every gate, print the plan, deploy nothing
  --dry-run    Pass --dry-run to the Firebase CLI`);
}

function parseArgs(argv) {
  const args = { target: null, only: 'database,functions', checkOnly: false, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--only') args.only = argv[++i];
    else if (arg === '--check-only') args.checkOnly = true;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg.startsWith('--project')) throw new GuardError('Pass a target (dev|prod), not a project id.');
    else if (!args.target) args.target = arg;
    else throw new GuardError(`Unexpected argument: ${arg}`);
  }
  return args;
}

function assertDefaultIsDev() {
  const rc = JSON.parse(fs.readFileSync(path.join(repoRoot, '.firebaserc'), 'utf8'));
  if (rc.projects?.default !== DEV_PROJECT) {
    throw new GuardError(
      `.firebaserc default is "${rc.projects?.default}"; it must be "${DEV_PROJECT}" so an unqualified deploy lands in development.`,
    );
  }
}

function runDeploy(project, only, dryRun) {
  const cliArgs = ['--yes', FIREBASE_TOOLS, 'deploy', '--only', only, '--project', project];
  if (dryRun) cliArgs.push('--dry-run');
  console.log(`> npx ${cliArgs.join(' ')}\n`);
  const result = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', cliArgs, {
    cwd: repoRoot,
    stdio: 'inherit',
    env: { ...process.env, KOINO_DEPLOY_TARGET: project },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.target) {
    usage();
    process.exit(args.help ? 0 : 1);
  }

  assertDefaultIsDev();

  if (args.target === 'dev') {
    banner('KOINO development', { project: DEV_PROJECT, targets: args.only, commit: headSha().slice(0, 8) });
    if (args.checkOnly) return;
    runDeploy(DEV_PROJECT, args.only, args.dryRun);
  } else if (args.target === 'prod') {
    const { tag, sha } = requireProductionReady();
    banner('KOINO PRODUCTION', { project: PROD_PROJECT, targets: args.only, tag, commit: sha.slice(0, 8) });
    if (args.checkOnly) return;
    runDeploy(PROD_PROJECT, args.only, args.dryRun);
  } else {
    throw new GuardError(`Unknown target "${args.target}". Use dev or prod.`);
  }
}

try {
  main();
} catch (error) {
  if (error instanceof GuardError) {
    console.error(`\nBLOCKED: ${error.message}\n`);
    process.exit(1);
  }
  throw error;
}
