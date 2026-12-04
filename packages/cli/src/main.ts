#!/usr/bin/env node
/**
 * phantom-sim: run a patient script with no server and no Nightscout, and write the run as CSV.
 *
 *   phantom-sim script.json              CSV to standard output, the event log to standard error
 *   phantom-sim script.json --out run.csv
 *   phantom-sim --example                print an example script
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { ScriptError, parseScript, runScript, scriptCsv, type Script } from '@phantom/model';

const EXAMPLE: Script = {
  patient: 'adult-average',
  minutes: 24 * 60,
  variability: { level: 'realistic', seed: 1 },
  sensor: { seed: 1 },
  events: [
    { t: 450, kind: 'carbs', grams: 45, type: 'mixed' },
    { t: 450, kind: 'bolus', units: 4.5 },
    { t: 750, kind: 'carbs', grams: 60 },
    { t: 750, kind: 'bolus', units: 6 },
    { t: 900, kind: 'disturbance', type: 'stress', minutes: 90, severity: 1 },
    { t: 1110, kind: 'carbs', grams: 70, type: 'high-fat' },
    { t: 1110, kind: 'bolus', units: 7 },
  ],
};

const USAGE = 'usage: phantom-sim <script.json> [--out run.csv] | --example';

function main(argv: string[]): number {
  if (argv.includes('--example')) {
    process.stdout.write(JSON.stringify(EXAMPLE, null, 2) + '\n');
    return 0;
  }
  const file = argv.find((a) => !a.startsWith('--'));
  const outAt = argv.indexOf('--out');
  const out = outAt >= 0 ? argv[outAt + 1] : undefined;
  if (!file || (outAt >= 0 && !out)) {
    process.stderr.write(USAGE + '\n');
    return 2;
  }
  let script: Script;
  try {
    script = parseScript(JSON.parse(readFileSync(file, 'utf8')));
  } catch (err) {
    const why =
      err instanceof ScriptError || err instanceof SyntaxError ? err.message : String(err);
    process.stderr.write(`phantom-sim: ${file}: ${why}\n`);
    return 2;
  }
  const result = runScript(script);
  const csv = scriptCsv(result);
  if (out) writeFileSync(out, csv);
  else process.stdout.write(csv);
  for (const e of result.log) {
    const size =
      e.kind === 'snack' || e.kind === 'missed_meal' ? `${e.amount.toFixed(1)} g` : `${e.amount}`;
    process.stderr.write(`${e.t}\t${e.source}\t${e.kind}\t${size}\tseverity ${e.sev.toFixed(2)}\n`);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
