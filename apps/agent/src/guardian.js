#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { runGuardian } from './supervisor.js';

function parseArgs(argv) {
  const output = {};
  for (let index = 0; index < argv.length; index += 1) if (argv[index].startsWith('--')) output[argv[index].slice(2)] = argv[++index];
  return output;
}

const args = parseArgs(process.argv.slice(2));
if (!args.config) {
  console.error('Usage: npm run agent -- --config guardian.config.json');
  process.exit(2);
}
const config = JSON.parse(await readFile(path.resolve(args.config), 'utf8'));
const shutdown = new AbortController();
const stop = (signal) => shutdown.abort(signal);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
try {
  process.exitCode = await runGuardian(config, shutdown.signal);
} finally {
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
}
