import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SplitScriptHost } from "./support/splitscript_host.mjs";
import { createIl2cppPeFixture } from "./support/il2cpp_pe_fixture.mjs";

const [wasmPath, explicitWidth] = process.argv.slice(2);
if (!wasmPath) throw new Error("usage: node tests/il2cpp_profiles_runtime.mjs <module.wasm>");
const profiles = JSON.parse(await readFile(new URL("./fixtures/il2cpp-pe-profiles.json", import.meta.url)));
let cases = 0;
async function run(label, fixture, expected) {
    const host = await SplitScriptHost.instantiate(wasmPath);
    host.addProcess("game.exe", fixture.process);
    host.start();
    host.updateUntil(() => host.messages.includes("42"), label, 2000);
    if (expected) assert(host.messages.some(message => message.includes(expected)), `${label}: wrong selection ${host.messages}`);
    assert(fixture.reads < 1000, `${label}: excessive metadata work`);
    cases++;
}
if (explicitWidth === "invalid") {
    const fixture = createIl2cppPeFixture({ version: [2022, 3, 0, 37029], playerVersion: null });
    const host = await SplitScriptHost.instantiate(wasmPath);
    host.addProcess("game.exe", fixture.process);
    host.start();
    host.updateUntil(() => host.messages.includes("IL2CPP profile is invalid or has the wrong pointer width"), "reject invalid custom profile");
    host.update(20);
    assert(!host.messages.includes("42"));
    assert(fixture.reads < 10, "invalid profile started scanning metadata");
    cases++;
} else if (explicitWidth) {
    const width = Number(explicitWidth);
    const profile = profiles.builds.find(p => p.width === width && p.version[0] === 2022);
    await run(`explicit without UnityPlayer ${width}`, createIl2cppPeFixture({ ...profile, playerVersion: null }));
    const host = await SplitScriptHost.instantiate(wasmPath);
    host.addProcess("game.exe", createIl2cppPeFixture({ ...profile, width: width === 32 ? 64 : 32 }).process);
    host.start();
    host.updateUntil(() => host.messages.includes("IL2CPP profile is invalid or has the wrong pointer width"), "reject mismatched width");
    host.update(20);
    assert(!host.messages.includes("42"));
    host.setProcessOpen("game.exe", false);
    host.update();
    host.addProcess("game.exe", createIl2cppPeFixture({ ...profile, playerVersion: null }).process);
    host.updateUntil(() => host.messages.includes("42"), "new process after width mismatch", 2000);
    cases++;
} else {
for (const profile of profiles.builds) {
    await run(profile.name, createIl2cppPeFixture({...profile, secondField: true}), profile.name);
}
for (const width of [32, 64]) {
    const profile = profiles.builds.find(p => p.width === width && p.version[0] === 2022);
    await run(`Lunistice demo nearest ${width}`, createIl2cppPeFixture({ ...profile, playerVersion: [2022, 3, 13, 37029] }), profile.name);
    // Probe each boundary and the immediately preceding minor; fourth
    // components must never influence the patch-based choice.
    const boundaries = [[2018,1,0], [2018,2,0], [2018,3,0], [2019,1,0],
        [2020,2,0], [2022,2,0], [6000,5,0], [6000,6,0]];
    for (const [index, start] of boundaries.entries()) {
        for (const fourth of [0, 65535]) {
            const expected = profiles.builds.find(p => p.width === width && p.version.slice(0,3).join('.') === start.join('.'));
            await run(`boundary ${start} / ${fourth} / ${width}`,
                createIl2cppPeFixture({...expected, playerVersion: [...start, fourth], secondField: true}), expected.name);
        }
        if (index > 0) {
            const previous = boundaries[index-1];
            const expected = profiles.builds.find(p => p.width === width && p.version.slice(0,3).join('.') === previous.join('.'));
            await run(`before boundary ${start} / ${width}`, createIl2cppPeFixture({...expected,
                playerVersion: [start[0], start[1]-1, 65535, 65535]}), expected.name);
        }
    }
    for (const playerVersion of [[5,6,0,0], [2018,0,65535,65535]]) {
        const host = await SplitScriptHost.instantiate(wasmPath);
        const fixture = createIl2cppPeFixture({width, playerVersion});
        host.addProcess("game.exe", fixture.process); host.start();
        host.updateUntil(() => host.messages.some(m => m.includes("predates the first measured layout")), "reject unsupported player");
        host.update(20); assert(!host.messages.includes("42"));
        host.setProcessOpen("game.exe", false); host.update();
        host.addProcess("game.exe", createIl2cppPeFixture(profile).process);
        host.updateUntil(() => host.messages.includes("42"), "reattach after unsupported version", 2000);
        cases++;
    }
    const newest = profiles.builds.find(p => p.width === width && p.version[0] === 6000 && p.version[1] === 6);
    await run(`newer than measured ${width}`, createIl2cppPeFixture({ ...newest, playerVersion: [6001, 1, 0, 0] }), newest.name);
}
}
console.log(JSON.stringify({ cases }));
