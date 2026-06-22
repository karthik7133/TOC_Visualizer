import * as fs from 'fs';
import * as path from 'path';
import { cfgToPDA } from './core/pda/cfg-parser';
import { PDASchema, SimulationStep, SimulateResponse } from './interfaces/schema.interface';

// ─── Simulate — PDA (Copied from controller for testing) ────────────────────
function simulatePDA(pda: PDASchema, input: string): SimulateResponse {
  type PDAConfig = { state: string; inputIdx: number; stack: string[]; history: SimulationStep[] };

  const initial: PDAConfig = {
    state: pda.startState, inputIdx: 0,
    stack: [pda.startStackSymbol],
    history: [{ stepIndex: 0, state: pda.startState, symbol: null, edgeId: null, memorySnapshot: [pda.startStackSymbol], accepted: false, rejected: false }],
  };

  const queue: PDAConfig[] = [initial];
  const seen = new Set<string>();

  const LIMIT = 100_000;
  let visited = 0;
  let longestRejectPath: SimulationStep[] = initial.history;

  while (queue.length && visited++ < LIMIT) {
    const cfg = queue.shift()!;
    const { state, inputIdx, stack, history } = cfg;

    const stackKey = stack.slice(-10).join(',');
    const dedupKey = `${state}|${inputIdx}|${stackKey}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    if (history.length > longestRejectPath.length) longestRejectPath = history;

    if (pda.acceptStates.includes(state) && inputIdx === input.length) {
      const steps = [...history];
      steps[steps.length - 1].accepted = true;
      return { steps, accepted: true };
    }

    if (stack.length === 0) continue;
    const topOfStack = stack[stack.length - 1];

    const tryTransitions = (symbol: string) => {
      const epsilonKeys = symbol === 'ε' ? ['ε', ''] : [symbol];
      for (const key of epsilonKeys) {
        const entries = pda.transitions[state]?.[key] ?? [];
        for (const entry of entries) {
          if (entry.topOfStack !== topOfStack) continue;
          const newStack = [...stack.slice(0, -1), ...[...entry.pushSymbols].reverse()];
          const newIdx   = symbol === 'ε' ? inputIdx : inputIdx + 1;
          const sym      = symbol === 'ε' ? null : symbol;
          const step: SimulationStep = {
            stepIndex:      history.length,
            state:          entry.targetState,
            symbol:         sym,
            edgeId:         `${state}-${symbol === 'ε' ? 'ε' : symbol}-${entry.targetState}`,
            memorySnapshot: [...newStack].reverse(),
            accepted: false, rejected: false,
          };
          queue.push({ state: entry.targetState, inputIdx: newIdx, stack: newStack, history: [...history, step] });
        }
      }
    };

    tryTransitions('ε');
    if (inputIdx < input.length) tryTransitions(input[inputIdx]);
  }

  const steps = [...longestRejectPath];
  steps[steps.length - 1] = { ...steps[steps.length - 1], rejected: true };
  return { steps, accepted: false };
}

// ─── Verification Logic ────────────────────────────────────────────────────────
const datasetDir = path.resolve(__dirname, '../../dataset');
const files = fs.readdirSync(datasetDir).filter(f => f.endsWith('.json'));

let totalTests = 0;
let passedTests = 0;
let totalSamples = 0;
const errors: string[] = [];

for (const file of files) {
  console.log(`\nVerifying file: ${file}`);
  const content = fs.readFileSync(path.join(datasetDir, file), 'utf8');
  let data: any[];
  try {
    data = JSON.parse(content);
  } catch (e) {
    console.error(`Failed to parse JSON in ${file}`);
    continue;
  }

  for (let i = 0; i < data.length; i++) {
    const sample = data[i];
    totalSamples++;
    
    if (sample.grammar && sample.grammar.length > 0 && sample.grammar[0] === 'NOT_CONTEXT_FREE') {
      console.log(`[SKIP] Sample ${i} is NOT_CONTEXT_FREE`);
      continue;
    }

    let pda: PDASchema;
    try {
      const cfgStr = sample.grammar.join('\n');
      pda = cfgToPDA(cfgStr);
    } catch (e) {
      errors.push(`[ERROR] File ${file}, Sample ${i}: Failed to parse grammar. Error: ${(e as Error).message}`);
      continue;
    }

    const testExamples = (examples: string[], shouldAccept: boolean) => {
      for (const ex of examples) {
        totalTests++;
        const exClean = ex.replace(/`/g, '');
        const input = exClean === 'epsilon' ? '' : exClean;
        
        const result = simulatePDA(pda, input);
        if (result.accepted === shouldAccept) {
          passedTests++;
        } else {
          errors.push(`[FAIL] File ${file}, Sample ${i}: Example '${ex}' expected to be ${shouldAccept ? 'accepted' : 'rejected'} but was ${result.accepted ? 'accepted' : 'rejected'}`);
        }
      }
    };

    testExamples(sample.accepted_examples || [], true);
    testExamples(sample.rejected_examples || [], false);
  }
}

const results = {
  totalSamples,
  totalTests,
  passedTests,
  failedTests: totalTests - passedTests,
  errors
};
fs.writeFileSync('verify-results.json', JSON.stringify(results, null, 2));

console.log(`\n=== VERIFICATION SUMMARY ===`);
console.log(`Total Samples Checked: ${totalSamples}`);
console.log(`Total Tests Run: ${totalTests}`);
console.log(`Passed: ${passedTests}`);
console.log(`Failed: ${totalTests - passedTests}`);
console.log(`Results written to verify-results.json`);

