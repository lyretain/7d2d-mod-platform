import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { reportDiagnostic } from '../../updater/src/diagnostics-queue.js';
import { loadLastGood, syncDedicatedServer } from './server-sync.js';

async function tail(file, maxLines = 300) {
  if (!file) return '';
  try {
    const content = await readFile(file, 'utf8');
    return content.split(/\r?\n/).slice(-maxLines).join('\n').slice(-128 * 1024);
  } catch { return ''; }
}

async function report(config, event) {
  try {
    const result = await reportDiagnostic(config.baseUrl, config.modsDir ? `${config.modsDir}/.modplatform` : './data', event);
    if (result.queued) console.error('Diagnostic queued for retry after network recovery');
  } catch (error) {
    console.error(`Unable to queue diagnostic: ${error.message}`);
  }
}

function runChild(config, shutdown) {
  return new Promise((resolve, reject) => {
    const child = spawn(config.command, config.args || [], {
      cwd: config.cwd || process.cwd(),
      env: { ...process.env, ...(config.environment || {}) },
      stdio: 'inherit',
      windowsHide: true
    });
    const stop = () => child.kill(shutdown.reason === 'SIGINT' ? 'SIGINT' : 'SIGTERM');
    shutdown?.addEventListener('abort', stop, { once: true });
    // Failed spawns also emit close. Only finish once, after the child is gone.
    let startError;
    child.on('error', (error) => { startError = error; });
    child.once('close', (code, signal) => {
      shutdown?.removeEventListener('abort', stop);
      if (startError) reject(startError);
      else resolve({ code, signal });
    });
  });
}

async function attempt(config, shutdown) {
  const { side, gameVersion, packId, packVersion } = config;
  const session = { sessionId: randomUUID(), side, gameVersion, packId, packVersion };
  const startFailure = { code: 1, ranMs: 0 };
  if (config.syncBeforeStart) {
    let state;
    try {
      ({ state } = await syncDedicatedServer(config, shutdown));
      console.log(`Server mods synchronized: ${state.packId} v${state.packVersion}`);
    } catch (error) {
      if (shutdown?.aborted) return startFailure;
      // Even the offline diagnostics queue would create a conflicting control directory.
      if (error.code === 'LEGACY_STATE') {
        console.error(error.message);
        return startFailure;
      }
      await report(config, {
        ...session, stage: 'server_sync', exceptionType: error.name, message: error.message,
        stackTrace: error.stack, occurredAt: new Date().toISOString()
      });
      state = await loadLastGood(config);
      if (!state) {
        console.error(`Refusing to start after failed sync: ${error.message}`);
        return startFailure;
      }
      console.error(`Sync failed (${error.message}); using installed ${state.packId} v${state.packVersion}`);
    }
    session.packId = state.packId;
    session.packVersion = state.packVersion;
  }
  if (shutdown?.aborted) return startFailure;
  session.startedAt = new Date().toISOString();
  const start = performance.now();
  let exit;
  try {
    exit = await runChild(config, shutdown);
  } catch (error) {
    if (!shutdown?.aborted) await report(config, {
      ...session, stage: 'process_start', exceptionType: error.name, message: error.message,
      stackTrace: error.stack, logExcerpt: await tail(config.logFile), occurredAt: new Date().toISOString()
    });
    return startFailure;
  }
  const ranMs = performance.now() - start;
  const failed = exit.code !== 0;
  if (!shutdown?.aborted) await report(config, {
    ...session, stage: failed ? 'process_exit' : 'successful_session',
    exceptionType: failed ? 'AbnormalProcessExit' : 'Success',
    message: failed ? `Process exited with code ${exit.code}, signal ${exit.signal || 'none'}` : 'Process exited normally',
    logExcerpt: failed ? await tail(config.logFile) : '', exitCode: exit.code, occurredAt: new Date().toISOString()
  });
  return { code: exit.code ?? 1, ranMs };
}

export function nextRestart(failures, ranMs, limit) {
  const count = ranMs < 60_000 ? failures + 1 : 0;
  if (count >= limit) return null;
  return { failures: count, delayMs: Math.min(30_000, 1000 * 2 ** Math.max(0, count - 1)) };
}

export async function runGuardian(config, shutdown) {
  if (!config.baseUrl || !config.command || !config.side || !config.gameVersion) throw new Error('guardian config requires baseUrl, command, side and gameVersion');
  if (config.syncBeforeStart && !config.modsDir) throw new Error('syncBeforeStart requires modsDir');
  const { restartPolicy = 'never', maxRestartFailures = 3 } = config;
  if (!['never', 'on-failure'].includes(restartPolicy)) throw new Error('restartPolicy must be never or on-failure');
  if (!Number.isSafeInteger(maxRestartFailures) || maxRestartFailures < 1) throw new Error('maxRestartFailures must be a positive integer');

  let failures = 0;
  while (!shutdown?.aborted) {
    const { code, ranMs } = await attempt(config, shutdown);
    if (shutdown?.aborted) break;
    if (code === 0 || restartPolicy === 'never') return code;
    const next = nextRestart(failures, ranMs, maxRestartFailures);
    if (!next) {
      console.error('Too many rapid server failures; guardian will not restart.');
      return code;
    }
    failures = next.failures;
    console.error(`Server failed; retrying in ${next.delayMs} ms`);
    try {
      await delay(next.delayMs, undefined, { signal: shutdown });
    } catch (error) {
      if (!shutdown?.aborted) throw error;
    }
  }
  return 0;
}
