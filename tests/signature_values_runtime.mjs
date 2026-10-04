import assert from 'node:assert/strict';
import {SplitScriptHost} from './support/splitscript_host.mjs';
const h = await SplitScriptHost.instantiate(process.argv[2]);
h.addProcess('game.exe'); h.start();
h.updateUntil(() => h.variables.has(process.argv[3] === 'literal' ? 'pastEnd' : 'invalidLong'), 'signature values', 10);
const expected = process.argv[3] === 'literal'
    ? {literal:'0', overlap:'1', pastEnd:'99'}
    : {masked:'1', absent:'99', literal:'0', empty:'99', pastEnd:'99', overlap:'0:1:99', haystack:'1:1:1', invalidEmpty:'true', invalidLengths:'true', invalidLong:'true'};
assert.deepEqual(Object.fromEntries(h.variables), expected);
console.log(JSON.stringify({signatureValues: Object.keys(expected).length}));
