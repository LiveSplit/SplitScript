import assert from "node:assert/strict";
import { SplitScriptHost } from "./support/splitscript_host.mjs";
import { createMonoPeFixture } from "./support/mono_pe_fixture.mjs";

const [wasmPath, family, explicitWidth = "64"] = process.argv.slice(2);
if (!wasmPath) throw new Error("usage: node tests/mono_profiles_runtime.mjs <module.wasm>");
import {monoPeProfiles as profiles} from './support/mono_profile_catalog.mjs';
let cases = 0;
async function run(label, fixture, expected = "exact PDB build profile") {
    const host = await SplitScriptHost.instantiate(wasmPath);
    host.addProcess("game.exe", fixture.process);
    host.start();
    host.updateUntil(() => host.messages.includes("42"), label, 2000);
    if (expected !== null) assert(host.messages.some(message => message.includes(expected)), `${label}: wrong selection ${host.messages}`);
    assert(fixture.reads < 1000, `${label}: excessive metadata work`);
    cases++;
}
if (family) {
    for (const width of [Number(explicitWidth)]) {
        const fixture = createMonoPeFixture({version: family, width, exact: false});
        const host = await SplitScriptHost.instantiate(wasmPath);
        const module = host.module.bind(host);
        const runtime = Object.keys(fixture.process.modules)[0];
        host.module = (handle, name) => {
            assert.equal(name, runtime, 'explicit selection queried an unrelated module');
            return module(handle, name);
        };
        host.addProcess('game.exe', fixture.process); host.start();
        host.updateUntil(() => host.messages.includes('42'), `explicit ${family} ${width}`);
        assert.deepEqual(host.messages, ['42']); cases++;
        const mismatch = await SplitScriptHost.instantiate(wasmPath);
        mismatch.addProcess('game.exe', createMonoPeFixture({version: family, width: width === 32 ? 64 : 32, exact: false}).process);
        mismatch.start();
        mismatch.updateUntil(() => mismatch.messages.some(m => m.includes('wrong pointer width')), 'reject explicit wrong width');
        mismatch.update(10); assert(!mismatch.messages.includes('42')); cases++;

    }
} else {
    for (const profile of profiles.builds) {
        await run(profile.guid, createMonoPeFixture(profile));
    }
    for (const width of [32, 64]) {
        const profile = profiles.builds.find(p => p.width === width && p.version === "V1");
        await run(`false signature ${width}`, createMonoPeFixture({ ...profile, falseCandidate: true }));
        await run(`alternate signature ${width}`, createMonoPeFixture({ ...profile, signatureVariant: 1 }));
        await run(`module edge ${width}`, createMonoPeFixture({ ...profile, exportOffset: 0xff0 }));
        // Independent version boundary cases, including the 2018.1 reversion
        // and the 2017.1 BDWGC layout. The fourth component is not a boundary.
        for (const [version, playerVersion] of [
            ['V1', [5,0,0]], ['V1', [2017,4,5]], ['V1Cattrs', [2017,4,6]],
            ['V1Cattrs', [2017,4,40]], ['V1', [2018,1,0]], ['V1', [2018,1,6,65535]],
            ['V1Cattrs', [2018,1,7]], ['V1Cattrs', [6000,0,0]],
            ['EarlyBdwgc', [2017,1,0]], ['EarlyBdwgc', [2017,1,99]],
            ['V2', [2017,2,0]], ['V2', [2021,1,99]], ['V3', [2021,2,0]],
        ]) {
            await run(`version ${playerVersion} ${width}`, createMonoPeFixture({version, width, playerVersion}), 'selected UNITY_');
        }
        await run(`main executable ${width}`, createMonoPeFixture({version: 'V1', width, playerVersion: [5,0,0], playerAsMain: true}), 'selected UNITY_');
        await run(`wrong age ${width}`, createMonoPeFixture({...profile, age: profile.age + 1, playerVersion: [5,0,0]}), 'selected UNITY_');
        for (const version of ['V2', 'V3']) {
            const modern = profiles.builds.find(p => p.width === width && p.version === version);
            const playerVersion = version === 'V2' ? [2020,1,0] : [2021,2,0];
            const malformed = createMonoPeFixture({...modern, playerVersion});
            new DataView(malformed.image.buffer).setUint32(0x810, 23, true);
            await run(`malformed ID ${version} ${width}`, malformed, 'selected UNITY_');
            await run(`exact beats player ${version} ${width}`, createMonoPeFixture({...modern, playerVersion: [5,0,0]}));
        }
        for (const [fixture, message] of [
            [createMonoPeFixture({version: 'V1', width, playerVersion: [4,9,99]}), 'No measured Mono profile'],
            [createMonoPeFixture({version: 'EarlyBdwgc', width, playerVersion: [2017,0,99]}), 'No measured Mono profile'],
            [createMonoPeFixture({...profile, runtimeLibrary: 'mono-2.0-bdwgc.dll'}), 'does not match'],
        ]) {
            const host = await SplitScriptHost.instantiate(wasmPath);
            host.addProcess('game.exe', fixture.process); host.start();
            host.updateUntil(() => host.messages.some(m => m.includes(message)), message);
            const reads = fixture.reads; host.update(10);
            assert.equal(fixture.reads, reads); assert(!host.messages.includes('42'));
            cases++;
        }

        const wrongWidth = createMonoPeFixture({ ...profile, width: width === 32 ? 64 : 32 });
        const host = await SplitScriptHost.instantiate(wasmPath);
        host.addProcess("game.exe", wrongWidth.process);
        host.start();
        host.updateUntil(() => host.messages.some(m => m.includes("does not match the runtime library or architecture")), "width mismatch");
        host.update(20);
        assert(!host.messages.includes("42"), "a mismatched profile must not publish state");
        host.setProcessOpen("game.exe", false);
        host.update();
        const replacement = createMonoPeFixture(profile);
        host.addProcess("game.exe", replacement.process);
        host.updateUntil(() => host.messages.includes("42"), "retry after rejected process exits", 2000);
        cases++;

        for (const failure of ["missing instruction", "truncated instruction", "outside export"]) {
            const fixture = createMonoPeFixture(profile);
            fixture.image.fill(0, 0x500, 0x600);
            const view = new DataView(fixture.image.buffer);
            if (failure === "truncated instruction") {
                view.setUint32(0x300, 0xffd, true);
                fixture.image.set(width === 64 ? [0x48, 0x8b, 0x0d] : [0xff, 0x35], 0xffd);
            } else if (failure === "outside export") {
                view.setUint32(0x300, 0x2000, true);
            }
            const rejected = await SplitScriptHost.instantiate(wasmPath);
            rejected.addProcess("game.exe", fixture.process);
            rejected.start();
            if (failure === "outside export") {
                // The PE reader rejects the RVA before Mono sees it, so discovery
                // remains pending until module metadata changes or the process exits.
                rejected.update(30);
                assert(!rejected.messages.includes("42"));
                rejected.setProcessOpen("game.exe", false);
                rejected.update();
                rejected.addProcess("game.exe", createMonoPeFixture(profile).process);
                rejected.updateUntil(() => rejected.messages.includes("42"), "cancel invalid export", 2000);
                cases++;
                continue;
            }
            rejected.updateUntil(() => rejected.messages.some(message => message.includes(
                "instruction was not found"
            )), failure, 100);
            const reads = fixture.reads;
            rejected.update(20);
            assert(!rejected.messages.includes("42"), `${failure}: invalid discovery published state`);
            assert.equal(fixture.reads, reads, `${failure}: failed discovery kept scanning`);
            cases++;
        }
    }
}
console.log(JSON.stringify({ monoProfileCases: cases }));
