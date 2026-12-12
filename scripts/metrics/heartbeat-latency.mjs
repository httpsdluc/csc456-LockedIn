import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const [runsDir, from, through, mode] = process.argv.slice(2);
function validDate(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day);
}

if (process.argv.length !== 6 || !validDate(from) || !validDate(through) ||
    from > through || !['demo', 'live', 'unknown'].includes(mode)) {
  throw new Error('Usage: node heartbeat-latency.mjs <history runs directory> <from YYYY-MM-DD> <through YYYY-MM-DD> <demo|live|unknown>');
}

let samples = 0;
let totalMs = 0;
let failed = 0;
let unavailable = 0;
for (const month of readdirSync(runsDir)) {
  if (month < from.slice(0, 7) || month > through.slice(0, 7)) continue;
  const directory = path.join(runsDir, month);
  for (const filename of readdirSync(directory)) {
    if (!filename.endsWith('.json')) continue;
    const record = JSON.parse(readFileSync(path.join(directory, filename), 'utf8'));
    const day = record.timestamp.slice(0, 10);
    if (record.mode !== mode || day < from || day > through) continue;
    switch (record.status) {
      case 'passed':
        if (!Number.isFinite(record.readinessLatencyMs) || record.readinessLatencyMs < 0) {
          throw new Error(`Invalid readiness latency in ${filename}`);
        }
        samples++;
        totalMs += record.readinessLatencyMs;
        break;
      case 'failed': failed++; break;
      case 'unavailable': unavailable++; break;
      default: throw new Error(`Unknown heartbeat status in ${filename}`);
    }
  }
}

console.log(JSON.stringify({
  from, through, mode, meanReadinessLatencyMs: samples ? totalMs / samples : null,
  samples, failed, unavailable,
}, null, 2));
