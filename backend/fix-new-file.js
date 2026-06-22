const fs = require('fs');
const f = '../dataset/cfg_dataset_50_new (1).json';
const data = JSON.parse(fs.readFileSync(f, 'utf8'));

// Fix each sample: clean grammars, fix epsilon, fix wrong examples
const fixes = {
  0: { grammar: ['S -> a X c', 'X -> b b b | b b X b b'], accepted: ['`abbbc`','`aabbbbbcc`','`aaabbbbbbbccc`'], rejected: ['`abbc`','`abbbbbbc`','`abc`','`aabbbbbbbcc`'] },
  1: { grammar: ['S -> D M D', 'M -> a M b | epsilon', 'D -> dollar'], accepted: ['`dollar dollar`','`dollar ab dollar`','`dollar aabb dollar`'], rejected: ['`dollar aab dollar`','`ab`','`dollar dollar dollar`'] },
  2: { grammar: ['NOT_CONTEXT_FREE'], accepted: ['`abab`','`aababb`'], rejected: ['`aabb`','`abba`','`ab`'] },
  3: { grammar: ['S -> a S a | b S b | a | b'], accepted: ['`a`','`aba`','`aabaa`','`bab`'], rejected: ['`ab`','`ba`','`aab`','`abba`','`baab`'] },
  5: { grammar: ['S -> Z 1 Z', 'Z -> epsilon | 0 Z'], accepted: ['`1`','`01`','`10`','`0010`'], rejected: ['`11`','`0`','`epsilon`','`011`'] },
  6: { grammar: ['S -> A B | A | B', 'A -> a A b | a b', 'B -> c B d | c d'], accepted: ['`ab`','`cd`','`abcd`','`aabbccdd`'], rejected: ['`epsilon`','`abdc`','`aab`','`abccd`'] },
  9: { grammar: ['S -> X b b X', 'X -> epsilon | a X | b X'], accepted: ['`bb`','`abb`','`bba`','`abba`'], rejected: ['`a`','`b`','`aba`','`epsilon`'] },
  10: { grammar: ['S -> a S c | a c | M', 'M -> b | b M'], accepted: ['`b`','`ac`','`abc`','`aabcc`','`abbc`'], rejected: ['`epsilon`','`aabb`','`acc`','`c`'] },
  11: { grammar: ['S -> epsilon | a S b S | a S c S | b S a S | c S a S'], accepted: ['`epsilon`','`ab`','`ac`','`aabbac`'], rejected: ['`a`','`b`','`abc`','`aab`'] },
  13: { grammar: ['S -> P Q', 'P -> a P b | a b', 'Q -> b Q c | b c'], accepted: ['`abbc`','`aabbbc`','`abbbcc`','`aabbbcc`'], rejected: ['`abc`','`aabb`','`aabbc`','`abccc`'] },
  14: { grammar: ['S -> X a X', 'X -> epsilon | b b X | a X'], accepted: ['`a`','`abb`','`bba`','`abba`'], rejected: ['`b`','`bb`','`ab`','`epsilon`'] },
  15: { grammar: ['S -> a S c | a B c', 'B -> epsilon | b B | B d'], accepted: ['`ac`','`abc`','`acd`','`abcd`'], rejected: ['`a`','`c`','`aabc`','`aabcc`'] },
  19: { grammar: ['NOT_CONTEXT_FREE'], accepted: ['`aba`','`aabbaa`','`aaabbbaaaa`'], rejected: ['`aabba`','`ab`','`aabbab`','`epsilon`'] },
  22: { grammar: ['S -> S0', 'S0 -> a S1 | b S2 | epsilon', 'S1 -> a S2 | b S0', 'S2 -> a S0 | b S1'], accepted: ['`epsilon`','`aaa`','`ab`','`bbb`'], rejected: ['`a`','`b`','`aa`','`bb`'] },
  23: { grammar: ['NOT_CONTEXT_FREE'], accepted: ['`abcd`','`aabbccdd`'], rejected: ['`abccd`','`abdc`','`ab`','`epsilon`'] },
  24: { grammar: ['S -> C | C C C S', 'C -> a | b'], accepted: ['`a`','`b`','`abba`','`aabb`'], rejected: ['`epsilon`','`ab`','`abc`','`aaabb`'] },
  25: { grammar: ['S -> a S c c | T', 'T -> b T c | epsilon'], accepted: ['`epsilon`','`acc`','`bc`','`aaccbc`'], rejected: ['`ac`','`abc`','`accc`','`b`'] },
  28: { grammar: ['S -> a S a | B | a a', 'B -> b | b B'], accepted: ['`b`','`aa`','`aba`','`aabaa`'], rejected: ['`epsilon`','`ab`','`ba`','`aaba`'] },
  31: { grammar: ['S -> a S a | b S b | a c a | b c b'], accepted: ['`aca`','`bcb`','`abcba`','`aacaa`'], rejected: ['`c`','`acb`','`abcab`','`epsilon`'] },
  33: { grammar: ['S -> a T | b T', 'T -> a T c c | b T c c | c c'], accepted: ['`abcc`','`aacc`','`bbcc`','`aabbcccc`'], rejected: ['`abc`','`ac`','`abccc`','`aaccc`'] },
  34: { grammar: ['S -> epsilon | c S | S c | a S b S | b S a S'], accepted: ['`epsilon`','`ab`','`cab`','`acbc`'], rejected: ['`a`','`b`','`aab`','`abc`'] },
  36: { grammar: ['S -> a M b', 'M -> a M b | a M | M b | a | b'], accepted: ['`aab`','`abbb`','`aaabb`','`aabbb`'], rejected: ['`ab`','`a`','`b`','`aabb`'] },
  38: { grammar: ['S -> b c | a S b'], accepted: ['`bc`','`abbc`','`aabbbc`','`aaabbbbc`'], rejected: ['`abc`','`aabbc`','`bbc`','`ac`'] },
  40: { grammar: ['S -> a S a | b S b | a a', 'M -> b | b M'], accepted: ['`aa`','`aaaa`','`baab`','`abaaba`'], rejected: ['`a`','`ab`','`aba`','`abba`'] },
  43: { grammar: ['S -> S0', 'S0 -> b S0 | a S1 | epsilon', 'S1 -> b S1 | a S2', 'S2 -> b S2 | a S3', 'S3 -> b S3 | a S0'], accepted: ['`epsilon`','`aaaa`','`baaaa`','`aaaab`'], rejected: ['`a`','`aa`','`aaa`','`epsilon`'] },
  44: { grammar: ['S -> a S b b | a b'], accepted: ['`ab`','`aabbb`','`aaabbbbb`','`aaaabbbbbbb`'], rejected: ['`aab`','`abb`','`aabb`','`abbb`'] },
  46: { grammar: ['S -> a M a | a S a', 'M -> b b | b b M'], accepted: ['`abba`','`aabbaa`','`aabbbbaa`'], rejected: ['`aba`','`aaba`','`abbbba`','`epsilon`'] },
  47: { grammar: ['S -> a a | a S b | b S a | a a S | S a a'], accepted: ['`aa`','`aab`','`aba`','`abaa`'], rejected: ['`a`','`aaa`','`ab`','`epsilon`'] },
  48: { grammar: ['S -> a b c | a S b'], accepted: ['`abc`','`aabbc`','`aaabbbc`','`aaaabbbbc`'], rejected: ['`ab`','`aabb`','`abcc`','`bc`'] },
  49: { grammar: ['S -> S1 | S2', 'S1 -> a b | a S1 b', 'S2 -> a b b | a S2 b b'], accepted: ['`ab`','`abb`','`aabb`','`aabbbb`'], rejected: ['`abbb`','`aaab`','`aabbb`','`epsilon`'] },
};

for (const [idx, fix] of Object.entries(fixes)) {
  const i = parseInt(idx);
  if (fix.grammar) data[i].grammar = fix.grammar;
  if (fix.accepted) data[i].accepted_examples = fix.accepted;
  if (fix.rejected) data[i].rejected_examples = fix.rejected;
}

// Also fix sample 9's duplicate in rejected 
// Sample 9 (d50.json): already handled separately

fs.writeFileSync(f, JSON.stringify(data, null, 2));
console.log('Fixed cfg_dataset_50_new (1).json');
