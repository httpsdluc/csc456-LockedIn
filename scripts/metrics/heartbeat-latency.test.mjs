import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('reports the mean and outcome counts for inclusive UTC dates and one mode', (t) => {
  const runs = mkdtempSync(path.join(os.tmpdir(), 'heartbeat-history-'));
  t.after(() => rmSync(runs, { recursive: true, force: true }));
  const fixtures = [
    ['2026-10-30', 'demo', 'passed', 999],
    ['2026-10-31', 'demo', 'passed', 0],
    ['2026-11-01', 'demo', 'passed', 31],
    ['2026-11-01', 'demo', 'failed', null],
    ['2026-11-01', 'demo', 'unavailable', null],
    ['2026-11-01', 'live', 'failed', null],
    ['2026-11-02', 'demo', 'passed', 999],
  ];
  for (const [id, [date, mode, status, readinessLatencyMs]] of fixtures.entries()) {
    const directory = path.join(runs, date.slice(0, 7));
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, id + '.json'), JSON.stringify({
      timestamp: date + 'T23:59:59Z', mode, status, readinessLatencyMs,
    }));
  }
  const from = '2026-10-31';
  const through = '2026-11-01';
  const script = fileURLToPath(new URL('./heartbeat-latency.mjs', import.meta.url));
  const report = (mode) => JSON.parse(execFileSync(process.execPath, [script, runs, from, through, mode]));
  assert.deepEqual(report('demo'), { from, through, mode: 'demo', meanReadinessLatencyMs: 15.5, samples: 2, failed: 1, unavailable: 1 });
  assert.deepEqual(report('live'), { from, through, mode: 'live', meanReadinessLatencyMs: null, samples: 0, failed: 1, unavailable: 0 });
});
