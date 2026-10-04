import assert from 'node:assert/strict';
import {SplitScriptHost} from './support/splitscript_host.mjs';

const wasm = process.argv[2];
const base = 0x100010000n;
const patterns = [
    [[0xaa, 0xbb, 0xcc, 0xdd], [255, 255, 255, 255]],
    [[0xaa], [255]],
    [[1, 0x20], [15, 0xf0]],
    [[0, 0, 0], [0, 0, 0]],
    [Array.from({length: 255}, (_, i) => (i * 37 + 0x81) & 255), Array(255).fill(255)],
    [[0, 0, 0xaa, 0xbb], [255, 255, 255, 255]],
    [[...Array(16).fill(0), 0xab], [...Array(16).fill(0), 255]],
];
let cases = 0;

// Deliberately independent: enumerate every complete candidate byte by byte.
function oracle(bytes, start, size, blocked, pattern) {
    const [needle, mask] = patterns[pattern];
    for (let at = start; at + needle.length <= start + size; at++) {
        if (needle.every((value, i) => !blocked.has(Math.floor((at + i) / 4096))
            && (bytes[at + i] & mask[i]) === value)) return String(base + BigInt(at));
    }
    return 'absent';
}
function plant(bytes, at, pattern) {
    const [needle, mask] = patterns[pattern];
    if (at >= 0 && at + needle.length <= bytes.length) {
        bytes.set(needle.map((value, i) => value | (0x5a & ~mask[i])), at);
    }
}
async function setup({start = 0, size = 12288, pattern = 0, denied = [], hits = [], mode = 0} = {}) {
    const bytes = new Uint8Array(Math.max(16384, start + size + 256)).fill(0x11);
    const blocked = new Set(denied);
    for (const hit of hits) plant(bytes, hit, pattern);
    const host = await SplitScriptHost.instantiate(wasm);
    const config = new DataView(new ArrayBuffer(24));
    config.setBigUint64(0, base + BigInt(start), true);
    config.setBigUint64(8, BigInt(size), true);
    config.setUint32(16, pattern, true);
    config.setUint32(20, mode, true);
    let reads = 0, pollReads = 0;
    host.addProcess('game.exe', {read({address, length, outputPointer}) {
        const out = host.bytes(outputPointer, length);
        if (address >= 0x100n && address + BigInt(length) <= 0x118n) {
            out.set(new Uint8Array(config.buffer, Number(address - 0x100n), length));
            return true;
        }
        reads++; pollReads++;
        const at = Number(address - base);
        assert(at >= start && at + length <= start + size, 'read escaped requested range');
        assert(length <= 4096 + patterns[pattern][0].length - 1, 'scan read grew');
        for (let page = Math.floor(at / 4096); page <= Math.floor((at + length - 1) / 4096); page++) {
            if (blocked.has(page)) {
                out.fill(0xaa); // Failed host reads need not leave scratch untouched.
                return false;
            }
        }
        out.set(bytes.subarray(at, at + length));
        return true;
    }});
    host.start();
    function update() {
        pollReads = 0;
        host.update();
        assert(pollReads <= 390, `unbounded fallback reads in one update: ${pollReads}`);
    }
    return {host, bytes, blocked, update, get reads() {return reads;}, expected: () => oracle(bytes, start, size, blocked, pattern)};
}
async function run(options) {
    const f = await setup(options);
    for (let tick = 0; tick < 12 && !f.host.variables.has('found'); tick++) f.update();
    assert.equal(f.host.variables.get('found'), f.expected(), JSON.stringify(options));
    const reads = f.reads;
    f.update(); f.update();
    assert.equal(f.reads, reads, 'finite scan restarted after completion');
    cases++;
}

// Previously a failed overlap skipped the whole readable page containing this hit.
await run({denied: [1], hits: [40]});
// Unaligned 4 KiB reads can touch three pages; preserve the first readable crossing.
await run({start: 4095, size: 8193, denied: [2], hits: [4095]});
for (let pattern = 0; pattern < patterns.length; pattern++) {
    const len = patterns[pattern][0].length;
    for (const start of [0, 1, 4080, 4095, 4096]) {
        for (const size of new Set([0, 1, len - 1, len, 17, 4096, 12288 - start])) {
            for (const denied of [[], [0], [1], [2]]) {
                await run({pattern, start, size, denied, hits: [start - 2, 4094, 4099, 8193, start + size - len, start + size]});
            }
        }
    }
}
// No invented bytes before a one-byte first-page fragment (ASR #178).
await run({pattern: 5, start: 4095, size: 256, hits: [4093]});
// Every SIMD lane, the scalar tail and a later decoy must preserve the first
// complete match. Include a nibble anchor that also matches the filler bytes,
// and a constrained byte after sixteen leading wildcards.
for (const pattern of [0, 1, 2, 6]) {
    const len = patterns[pattern][0].length;
    for (const count of [15, 16, 17, 31, 32, 33]) {
        await run({pattern, start: 3, size: count + len - 1});
        for (let lane = 0; lane < Math.min(count, 17); lane++) {
            await run({pattern, start: 3, size: count + len - 1, hits: [3 + lane]});
        }
    }
    for (let lane = 0; lane < 16; lane++) {
        await run({pattern, start: 3, size: 96 + len, hits: [3 + lane, 67]});
    }
}
// Cooperative continuation beyond one 512 KiB window.
await run({start: 7, size: 1_200_000, denied: [1, 127, 128, 200], hits: [1_100_000]});
// Waiting scans restart after absence, preserving retries.
{
    const f = await setup({start: 5, size: 16379, denied: [1], mode: 1});
    for (let i = 0; i < 5; i++) f.update();
    assert(!f.host.variables.has('found'));
    plant(f.bytes, 43, 0);
    for (let i = 0; i < 6 && !f.host.variables.has('found'); i++) f.update();
    assert.equal(f.host.variables.get('found'), String(base + 43n)); cases++;
}
// An attachment ending during a multi-window scan cancels all future reads.
{
    const f = await setup({size: 1_200_000});
    f.update();
    assert(!f.host.variables.has('found'));
    f.host.setProcessOpen('game.exe', false);
    f.update(); const reads = f.reads;
    f.update(); f.update();
    assert.equal(f.reads, reads); assert(!f.host.variables.has('found')); cases++;
}
console.log(JSON.stringify({signatureBoundaryCases: cases}));
