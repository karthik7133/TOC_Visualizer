import * as dotenv from 'dotenv';
dotenv.config();

const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434';
const OLLAMA_MODEL    = process.env.OLLAMA_MODEL    ?? 'llama3';

/**
 * System prompt that forces the model to return raw JSON only.
 * Injected on every request so even a general-purpose model like llama3
 * follows the schema contract.  When your fine-tuned model is ready,
 * simply set OLLAMA_MODEL= in .env and remove/adjust this prompt.
 */
/**
 * STEP-1 PROMPT: Ask the model ONLY for a regex.
 * Smaller, focused task → much higher accuracy than asking for full JSON.
 * The backend then compiles the regex using our own provably-correct pipeline.
 */
const REGEX_EXTRACT_PROMPT = `You are an automata theory expert.
Your ONLY job: given a natural language description of a formal language, output a JSON object with TWO fields:
  1. "regex": the correct regular expression for the language
  2. "alphabet": an array of the alphabet symbols mentioned in the description (e.g., ["0","1"] for "over {0,1}")

RULES:
- Output ONLY a valid JSON object: {"regex": "...", "alphabet": ["...", "..."]}
- No explanation, no markdown, no code fences, no extra text outside the JSON.
- Regex operators ONLY: | (union), * (Kleene star), + (one or more), ? (zero or one), () for grouping.
- Do NOT use \\w, \\d, ^, $, or any other regex metacharacters.
- Alphabet symbols are literal characters (e.g., a, b, 0, 1).
- Use "e" for epsilon (empty string) if needed.
- If the alphabet is not mentioned, infer it from the symbols used in the regex.

EXAMPLES:
  "strings over {a,b} containing ab as substring"  →  {"regex":"(a|b)*ab(a|b)*", "alphabet":["a","b"]}
  "strings over {0,1} starting with 00"             →  {"regex":"00(0|1)*", "alphabet":["0","1"]}
  "strings over {a,b} ending with bb"               →  {"regex":"(a|b)*bb", "alphabet":["a","b"]}
  "strings over {0,1} with even number of 0s"       →  {"regex":"(1*(01*01*)*)", "alphabet":["0","1"]}
  "binary strings ending in 00"                     →  {"regex":"(0|1)*00", "alphabet":["0","1"]}
  "strings over {a,b,c} divisible by 3"             →  {"regex":"NONREGULAR", "alphabet":["a","b","c"]}
  "NFA for strings that contain 001 over {0,1}"     →  {"regex":"(0|1)*001(0|1)*", "alphabet":["0","1"]}

Now give ONLY the JSON for:`

/**
 * FULL JSON PROMPT: fallback for PDA/TM or when regex extraction fails.
 */
const SYSTEM_PROMPT = `You are an automata theory expert assistant.
RULES (strictly follow every rule):
1. Output ONLY a single valid JSON object. No markdown, no code fences, no prose.
2. Match one of the schemas below exactly.
3. FOR DFAs and NFAs: You MUST include the "regex" field containing a valid, correct regular expression representing the requested language. Use only symbols from the alphabet, | for union, * for Kleene star, () for grouping, and ε for epsilon. For example, for "start with 00 and end with 1", regex is "00(0|1)*1".

DFA schema:
{ "type":"DFA", "regex":"string", "states":["q0","q1","q2"], "alphabet":["0","1"], "startState":"q0", "acceptStates":["q2"], "transitions":{ "q0":{"0":"q1","1":"q2"} } }

NFA schema (value is array of states):
{ "type":"NFA", "regex":"string", "states":["q0","q1","q2"], "alphabet":["0","1"], "startState":"q0", "acceptStates":["q2"], "transitions":{ "q0":{"0":["q1","q2"], "":["q1"]} } }

PDA schema:
{ "type":"PDA", "states":["q0","q1","q2"], "alphabet":["0","1"], "stackAlphabet":["Z","A"], "startState":"q0", "acceptStates":["q2"], "startStackSymbol":"Z", "transitions":{ "q0":{ "0":[{"topOfStack":"Z","targetState":"q0","pushSymbols":["A","Z"]}], "1":[{"topOfStack":"A","targetState":"q1","pushSymbols":[]}] } } }

TM schema:
{ "type":"TM", "states":["q0","q1","qAccept","qReject"], "alphabet":["0","1"], "tapeAlphabet":["0","1","B"], "startState":"q0", "acceptState":"qAccept", "rejectState":"qReject", "blankSymbol":"B", "transitions":{ "q0":{"0":{"targetState":"q0","writeSymbol":"0","direction":"R"},"1":{"targetState":"q1","writeSymbol":"1","direction":"R"},"B":{"targetState":"qAccept","writeSymbol":"B","direction":"R"}} } }`;

interface OllamaAPIResponse {
  response: string;
  done: boolean;
}

/** Wraps fetch() with a timeout and a readable error for connection failures. */
async function ollamaFetch(
  url: string,
  init: RequestInit,
  timeoutMs = 45_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    clearTimeout(timer);
    return res;
  } catch (err: unknown) {
    clearTimeout(timer);
    const msg = err instanceof Error ? err.message : String(err);
    if (/abort/i.test(msg)) {
      throw new Error(
        `Ollama request timed out after ${timeoutMs / 1000}s. ` +
        'The model may be slow or overloaded. Try again or use a faster model.'
      );
    }
    if (/fetch failed|ECONNREFUSED|ENOTFOUND/i.test(msg)) {
      throw new Error(
        `Cannot connect to Ollama at ${url.replace('/api/generate', '')}.` +
        ' Make sure Ollama is running (run: ollama serve) and the model is pulled.' +
        ` Model expected: ${OLLAMA_MODEL}`
      );
    }
    throw err;
  }
}

/**
 * Repairs JSON that contains duplicate state keys inside the "transitions" block
 * (e.g. "q0": {"0": ...}, "q0": {"1": ...}) by merging them into one key per state.
 */
function repairTransitionsJSON(rawJson: string): string {
  const transitionsIndex = rawJson.indexOf('"transitions"');
  if (transitionsIndex === -1) return rawJson;

  const openBraceIndex = rawJson.indexOf('{', transitionsIndex);
  if (openBraceIndex === -1) return rawJson;

  let braceCount = 1;
  let closeBraceIndex = -1;
  let inString = false;
  let escape = false;

  for (let i = openBraceIndex + 1; i < rawJson.length; i++) {
    const char = rawJson[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (char === '\\') {
      escape = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (char === '{') {
        braceCount++;
      } else if (char === '}') {
        braceCount--;
        if (braceCount === 0) {
          closeBraceIndex = i;
          break;
        }
      }
    }
  }

  if (closeBraceIndex === -1) return rawJson;

  const transitionsContent = rawJson.substring(openBraceIndex + 1, closeBraceIndex);
  const pairs: { key: string; valueStr: string }[] = [];
  let i = 0;
  while (i < transitionsContent.length) {
    const char = transitionsContent[i];
    if (char === '"') {
      let key = '';
      i++; // skip open quote
      while (i < transitionsContent.length) {
        if (transitionsContent[i] === '\\' && transitionsContent[i + 1] === '"') {
          key += '"';
          i += 2;
        } else if (transitionsContent[i] === '"') {
          i++; // skip close quote
          break;
        } else {
          key += transitionsContent[i];
          i++;
        }
      }

      while (i < transitionsContent.length && transitionsContent[i] !== ':') {
        i++;
      }
      i++; // skip colon

      while (i < transitionsContent.length && transitionsContent[i] !== '{') {
        i++;
      }

      const valStartIndex = i;
      let valBraceCount = 1;
      let valInString = false;
      let valEscape = false;
      i++; // skip opening brace

      while (i < transitionsContent.length) {
        const valChar = transitionsContent[i];
        if (valEscape) {
          valEscape = false;
          i++;
          continue;
        }
        if (valChar === '\\') {
          valEscape = true;
          i++;
          continue;
        }
        if (valChar === '"') {
          valInString = !valInString;
          i++;
          continue;
        }
        if (!valInString) {
          if (valChar === '{') {
            valBraceCount++;
          } else if (valChar === '}') {
            valBraceCount--;
            if (valBraceCount === 0) {
              break;
            }
          }
        }
        i++;
      }
      const valEndIndex = i;
      i++; // skip closing brace

      const valueStr = transitionsContent.substring(valStartIndex, valEndIndex + 1);
      pairs.push({ key, valueStr });
    } else {
      i++;
    }
  }

  const grouped: { [key: string]: string[] } = {};
  for (const pair of pairs) {
    if (!grouped[pair.key]) {
      grouped[pair.key] = [];
    }
    grouped[pair.key].push(pair.valueStr);
  }

  const mergedPairs: string[] = [];
  for (const [state, valueStrs] of Object.entries(grouped)) {
    if (valueStrs.length === 1) {
      mergedPairs.push(`"${state}": ${valueStrs[0]}`);
    } else {
      try {
        const mergedObj: any = {};
        for (const valStr of valueStrs) {
          const parsedVal = JSON.parse(valStr);
          Object.assign(mergedObj, parsedVal);
        }
        mergedPairs.push(`"${state}": ${JSON.stringify(mergedObj)}`);
      } catch (err) {
        mergedPairs.push(`"${state}": ${valueStrs[valueStrs.length - 1]}`);
      }
    }
  }

  const repairedTransitions = `{\n    ${mergedPairs.join(',\n    ')}\n  }`;
  const beforeTransitions = rawJson.substring(0, openBraceIndex);
  const afterTransitions = rawJson.substring(closeBraceIndex + 1);

  return beforeTransitions + repairedTransitions + afterTransitions;
}

export class OllamaClient {
  private readonly baseUrl: string;
  private readonly model: string;

  constructor() {
    this.baseUrl = OLLAMA_BASE_URL;
    this.model   = OLLAMA_MODEL;
    console.log(`[Ollama] Using model "${this.model}" at ${this.baseUrl}`);
  }

  async generate(userPrompt: string): Promise<string> {
    const body = {
      model:  this.model,
      system: SYSTEM_PROMPT,
      prompt: userPrompt,
      format: 'json',
      stream: false,
      options: {
        temperature: 0.1,
        top_p: 0.9,
        num_predict: 2048,
      },
    };

    const res = await ollamaFetch(`${this.baseUrl}/api/generate`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Ollama API error ${res.status}: ${text}`);
    }

    const data = (await res.json()) as OllamaAPIResponse;
    const trimmed = data.response.trim();
    // Repair duplicate transitions keys in the JSON response before returning
    return repairTransitionsJSON(trimmed);
  }

  /**
   * Step-1 of the two-step pipeline: ask the model for a regex AND the alphabet.
   * Returns { regex, alphabet } or null on failure.
   */
  async extractRegex(description: string): Promise<{ regex: string; alphabet: string[] } | null> {
    const body = {
      model:  this.model,
      system: REGEX_EXTRACT_PROMPT,
      prompt: description,
      format: 'json',
      stream: false,
      options: {
        temperature: 0.05,
        top_p: 0.9,
        num_predict: 256,
      },
    };

    const res = await ollamaFetch(`${this.baseUrl}/api/generate`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    });

    if (!res.ok) return null;

    try {
      const data = (await res.json()) as OllamaAPIResponse;
      const parsed = JSON.parse(data.response.trim()) as { regex?: string; alphabet?: string[] };

      const regex = (parsed.regex ?? '').trim();
      if (!regex || regex.toUpperCase() === 'NONREGULAR' || regex.length > 300) return null;

      // Alphabet: prefer what the model returned, then fall back to heuristic extraction
      const alphabet: string[] = (parsed.alphabet && parsed.alphabet.length > 0)
        ? parsed.alphabet.map(String).filter(s => s.length === 1)
        : extractAlphabetFromDescription(description);

      return { regex, alphabet };
    } catch {
      return null;
    }
  }
}

// ─── Ensemble: 3-Model Majority Voting ───────────────────────────────────────
// Uses all 3 fine-tuned automata models (automata-engine, automata-qwen,
// automata-qwen2) in parallel.  If 2 or 3 agree on the same regex → that
// regex wins.  If all 3 disagree → return the one from the primary model
// (automata-qwen2) or whichever compiles successfully first.
// potti_ai is excluded — it is NOT fine-tuned on TOC topics.

export const ENSEMBLE_MODELS = [
  'automata-qwen2',    // primary  (most recently trained)
  'automata-engine',   // secondary
  'automata-qwen',     // tertiary
] as const;

export type EnsembleModel = typeof ENSEMBLE_MODELS[number];

interface ModelResult {
  model: EnsembleModel;
  regex: string | null;
  alphabet: string[];
  durationMs: number;
  error?: string;
}

/** Query a single model for a regex+alphabet.  Returns ModelResult. */
async function queryModelForRegex(
  model: EnsembleModel,
  description: string,
  baseUrl: string,
): Promise<ModelResult> {
  const start = Date.now();
  const body = {
    model,
    system: REGEX_EXTRACT_PROMPT,
    prompt: description,
    format: 'json',
    stream: false,
    options: { temperature: 0.05, top_p: 0.9, num_predict: 256 },
  };

  try {
    const res = await ollamaFetch(`${baseUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, 45_000);

    const durationMs = Date.now() - start;
    if (!res.ok) return { model, regex: null, alphabet: [], durationMs, error: `HTTP ${res.status}` };

    const data = (await res.json()) as OllamaAPIResponse;
    const parsed = JSON.parse(data.response.trim()) as { regex?: string; alphabet?: string[] };
    const regex = (parsed.regex ?? '').trim();

    if (!regex || regex.toUpperCase() === 'NONREGULAR' || regex.length > 300) {
      return { model, regex: null, alphabet: [], durationMs, error: 'NONREGULAR or empty' };
    }

    const alphabet: string[] = (parsed.alphabet && parsed.alphabet.length > 0)
      ? parsed.alphabet.map(String).filter(s => s.length === 1)
      : extractAlphabetFromDescription(description);

    return { model, regex, alphabet, durationMs };
  } catch (err) {
    return { model, regex: null, alphabet: [], durationMs: Date.now() - start, error: String(err) };
  }
}

/**
 * EnsembleOllamaClient — queries all 3 fine-tuned models in parallel.
 *
 * Voting strategy:
 *   1. All 3 queried simultaneously.
 *   2. If 2+ return the SAME regex → that regex wins (majority vote).
 *   3. If all 3 differ → use primary model's result (automata-qwen2).
 *   4. If primary fails → try secondary, then tertiary.
 *
 * Falls back to plain OllamaClient.generate() for non-regex tasks.
 */
export class EnsembleOllamaClient extends OllamaClient {
  constructor() {
    super();
    console.log(`[Ensemble] Models: ${ENSEMBLE_MODELS.join(', ')}`);
  }

  /**
   * Ensemble regex extraction with majority voting.
   * Returns { regex, alphabet, winner, allResults } so the controller can log
   * which model won and the full breakdown.
   */
  async ensembleExtractRegex(description: string): Promise<{
    regex: string;
    alphabet: string[];
    winner: EnsembleModel;
    allResults: ModelResult[];
  } | null> {
    console.log(`[Ensemble] Querying ${ENSEMBLE_MODELS.length} models in parallel for: "${description.slice(0, 60)}"`);

    // Query all 3 models simultaneously
    const allResults = await Promise.all(
      ENSEMBLE_MODELS.map(m => queryModelForRegex(m, description, OLLAMA_BASE_URL))
    );

    // Log each result
    for (const r of allResults) {
      const status = r.regex ? `✓ "${r.regex}"` : `✗ ${r.error ?? 'null'}`;
      console.log(`  [${r.model}] ${status}  (${r.durationMs}ms)`);
    }

    const successful = allResults.filter(r => r.regex !== null);
    if (successful.length === 0) {
      console.warn('[Ensemble] All models failed to return a valid regex.');
      return null;
    }

    // ── Majority vote: group by regex value ──────────────────────────────────
    const counts = new Map<string, ModelResult[]>();
    for (const r of successful) {
      const key = r.regex!.replace(/\s+/g, '');   // normalise whitespace for comparison
      if (!counts.has(key)) counts.set(key, []);
      counts.get(key)!.push(r);
    }

    // Find the most common regex
    let bestGroup: ModelResult[] = [];
    for (const group of counts.values()) {
      if (group.length > bestGroup.length) bestGroup = group;
    }

    // If 2 or more agree → consensus found
    if (bestGroup.length >= 2) {
      const winner = bestGroup[0];
      console.log(`[Ensemble] ✅ Majority vote (${bestGroup.length}/${ENSEMBLE_MODELS.length}): "${winner.regex}" — winner: ${winner.model}`);
      return { regex: winner.regex!, alphabet: winner.alphabet, winner: winner.model, allResults };
    }

    // All 3 disagree — use primary model's result
    const primary = allResults.find(r => r.model === 'automata-qwen2' && r.regex);
    if (primary) {
      console.log(`[Ensemble] ⚠️  No consensus — using primary model (${primary.model}): "${primary.regex}"`);
      return { regex: primary.regex!, alphabet: primary.alphabet, winner: primary.model, allResults };
    }

    // Primary failed — use any successful result
    const fallback = successful[0];
    console.log(`[Ensemble] ⚠️  Primary unavailable — fallback to ${fallback.model}: "${fallback.regex}"`);
    return { regex: fallback.regex!, alphabet: fallback.alphabet, winner: fallback.model, allResults };
  }

  /** Convenience wrapper matching OllamaClient.extractRegex() signature */
  async extractRegex(description: string): Promise<{ regex: string; alphabet: string[] } | null> {
    const result = await this.ensembleExtractRegex(description);
    if (!result) return null;
    return { regex: result.regex, alphabet: result.alphabet };
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * STEP-1 PROMPT for PDA: extract only the CFG productions.
 * The backend then calls cfgToPDA() for a provably correct PDA via
 * the grammar-simulation (leftmost derivation) construction.
 */
const CFG_EXTRACT_PROMPT = `You are a formal language theory expert.
Your ONLY job: given a natural language description of a context-free language, output the correct Context-Free Grammar (CFG) for it.

RULES:
- Output ONLY raw CFG production lines. No JSON, no markdown, no backticks, no explanation.
- Format: each line is   LHS -> RHS1 | RHS2 | ...
- Use UPPERCASE for non-terminals (variables): S, A, B, P, Q, T, C ...
- Use lowercase letters or digits for terminals: a, b, 0, 1, (, ), ...
- Use "e" for epsilon (empty string / empty production).
- The FIRST line must define the start symbol S.
- ONLY output NOTCFL if the language is PROVABLY not context-free (e.g. {a^n b^n c^n}, {ww}).

CRITICAL MISCONCEPTIONS TO AVOID:
- {a^i b^j | i != j}  IS context-free  (it is NOT {a^n b^n c^n})
- {a^n b^m | n > m}   IS context-free
- {a^n b^m | n < m}   IS context-free
- {a^n b^m | n >= m}  IS context-free
- {a^n b^m | n != m}  IS context-free
- Only {a^n b^n c^n} and similar 3-counter languages are NOT context-free.

EXAMPLES (memorize and follow these exactly):

"L = {a^n b^n | n >= 1}"               -> S -> aSb | ab
"L = {a^n b^n | n >= 0}"               -> S -> aSb | e
"L = {0^n 1^n | n >= 1}"               -> S -> 0S1 | 01
"L = {1^n 0^n | n >= 1}"               -> S -> 1S0 | 10
"L = {a^n b^2n | n >= 1}"              -> S -> aSbb | abb
"L = {a^2n b^n | n >= 1}"              -> S -> aaSb | aab
"L = {a^n b^3n | n >= 1}"              -> S -> aSbbb | abbb
"L = {1^n 0^2n | n >= 1}"              -> S -> 1S00 | 100
"L = {0^n 1^2n | n >= 1}"              -> S -> 0S11 | 011

"L = {a^n b^m | n > m >= 0}"           -> S -> aPb | a
P -> aPb | a | e
"L = {a^n b^m | n < m, n >= 0}"        -> S -> aQb | b
Q -> aQb | b | e
"L = {a^i b^j | i != j}"              -> S -> P | Q
P -> aPb | aP | a
Q -> aQb | Qb | b
"L = {a^n b^m | n != m}"              -> S -> P | Q
P -> aPb | aP | a
Q -> aQb | Qb | b
"L = {a^n b^m | n >= m >= 1}"         -> S -> aSb | aA
A -> aA | a
"L = {a^n b^m | m > n >= 0}"          -> S -> aQb | b
Q -> aQb | b | e

"palindromes over {a,b}"              -> S -> aSa | bSb | a | b | e
"palindromes over {0,1}"              -> S -> 0S0 | 1S1 | 0 | 1 | e
"L = {ww^R | w in {a,b}*}"           -> S -> aSa | bSb | e
"L = {ww^R | w in {0,1}+}"           -> S -> 0S0 | 1S1 | 00 | 11
"balanced parentheses"                -> S -> SS | (S) | e
"balanced square brackets"            -> S -> SS | [S] | e
"strings with equal a's and b's"      -> S -> aSbS | bSaS | e
"strings with equal 0's and 1's"      -> S -> 0S1S | 1S0S | e

"L = {a^n b^m c^n | n,m >= 1}"       -> S -> aSc | aBc
B -> bB | b
"L = {a^n b^m c^(n+m) | n,m >= 1}"  -> S -> AC
A -> aAc | ac
C -> bCc | bc
"L = {a^n b^n c^m | n >= 1, m >= 0}" -> S -> TC
T -> aTb | ab
C -> cC | e
"L = {a^n b^n c^m d^m | n,m >= 1}"  -> S -> AB
A -> aAb | ab
B -> cBd | cd
"L = {a^i b^j c^k | i=j or j=k}"    -> S -> P | Q
P -> aPb | ab
P -> PC
C -> cC | e
Q -> aQ | AR
A -> aA | e
R -> bRc | bc
"L = {a^n b^m | m = 2n, n >= 1}"    -> S -> aSbb | abb
"L = {a^n b^m | m = 3n, n >= 1}"    -> S -> aSbbb | abbb
"centre-marked palindrome xcx^R"     -> S -> aSa | bSb | c

NOT context-free (output NOTCFL for these only):
- {a^n b^n c^n | n >= 1}
- {ww | w in {a,b}*}
- {a^(n^2) | n >= 1}

Now output ONLY the CFG (no explanation, no comments) for:`;



/**
 * Wraps OllamaClient to add the PDA two-step extractCFG method.
 * Must be defined AFTER the class because it uses CFG_EXTRACT_PROMPT.
 */
export async function extractCFGFromAI(
  client: OllamaClient,
  description: string,
): Promise<string | null> {
  const baseUrl = (client as any).baseUrl as string;
  const model   = (client as any).model as string;

  const attemptExtract = async (temp: number): Promise<string | null> => {
    const body = {
      model,
      system: CFG_EXTRACT_PROMPT,
      prompt: description,
      stream: false,
      options: {
        temperature: temp,
        top_p: 0.9,
        num_predict: 512,   // multi-production grammars need more tokens
      },
    };

    const res = await ollamaFetch(`${baseUrl}/api/generate`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    }, 60_000);   // 60s timeout for CFG (prompt is longer)

    if (!res.ok) return null;

    const data = (await res.json()) as { response: string };
    const raw  = data.response.trim();

    // Reject non-CFL declaration — surface as a thrown error so controller shows user-friendly message
    if (raw.toUpperCase().startsWith('NOTCFL')) {
      throw new Error('This language is not context-free and cannot be represented by a PDA.');
    }

    // Must contain at least one production arrow to be a valid CFG
    if (!raw || !raw.includes('->')) return null;

    // Reject if too long (probably hallucinated prose)
    if (raw.length > 1000) return null;

    return raw;
  };

  // First attempt: very low temperature (deterministic)
  const first = await attemptExtract(0.05);
  if (first) return first;

  // Retry: slightly higher temperature if first attempt was empty
  console.log('[CFG] First attempt empty, retrying with temperature 0.15...');
  return attemptExtract(0.15);
}

/**
 * Deterministically extract the alphabet from patterns like
 * "over {0,1}" or "over {a, b, c}" in the description text.
 * Falls back to an empty array (caller will use regex-derived symbols).
 */
export function extractAlphabetFromDescription(description: string): string[] {
  // Match patterns: {0,1}, {a, b}, {a,b,c}, over(0,1), etc.
  const braceMatch  = description.match(/\{\s*([^}]+)\s*\}/);
  const parenMatch  = description.match(/over\s*\(\s*([^)]+)\s*\)/i);
  const raw = braceMatch?.[1] ?? parenMatch?.[1];
  if (!raw) return [];

  return raw
    .split(/[,\s]+/)
    .map(s => s.trim())
    .filter(s => s.length === 1)  // only single characters
    .filter((v, i, a) => a.indexOf(v) === i); // unique
}
