import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SplitScriptHost} from './support/splitscript_host.mjs';
import {createIl2cppPeFixture} from './support/il2cpp_pe_fixture.mjs';

const [wasm] = process.argv.slice(2);
const profiles = JSON.parse(await readFile(new URL('./fixtures/il2cpp-pe-profiles.json', import.meta.url))).builds;
// Independently measured instance_size offsets, x86 then x64.
const sizes = {'2018.1.0':[0x80,0xe8], '2018.2.0':[0x88,0xf0], '2018.3.0':[0x84,0xec],
    '2019.1.0':[0x80,0xf4], '2020.2.0':[0x80,0xf8], '2022.2.0':[0x80,0xf8],
    '6000.5.0':[0x80,0xf8], '6000.6.0':[0x80,0xf0]};
let cases = 0;
for (const [choice, profile] of profiles.entries()) {
    const size = sizes[profile.version.slice(0,3).join('.')][profile.width === 64 ? 1 : 0];
    for (const mode of ['reference', 'value', 'wrong namespace', 'unreadable parent', 'null parent',
        'unreadable name', 'unreadable namespace', 'null descriptor', 'null class', 'unreadable size',
        'zero size', 'oversized', 'work budget', 'reference budget', 'descriptor overflow', 'class overflow']) {
        const fixture = createIl2cppPeFixture(profile), {memory} = fixture;
        const bytes = profile.width / 8, limit = (1n << BigInt(profile.width)) - 1n;
        const number = (at, count, value) => {
            let n = BigInt.asUintN(count * 8, BigInt(value));
            for (let i = 0; i < count; i++, n >>= 8n) memory.set(at + BigInt(i), Number(n & 255n));
        };
        const text = (at, value) => {
            const data = new TextEncoder().encode(value);
            for (let i = 0; i < 256; i++) memory.set(at + BigInt(i), data[i] ?? 0);
        };
        const type = 0x70000n, generic = 0x71000n, klass = 0x72000n, parent = 0x72400n;
        const name = 0x72800n, namespace = 0x72900n;
        const parentSlot = klass + BigInt(bytes === 8 ? 0x58 : 0x2c);
        const cached = generic + BigInt((profile.version[0] === 6000 && profile.version[1] >= 6 ? 2 : 3) * bytes);
        number(0x60000n, 4, choice); number(0x60008n, 8, type);
        const seed = () => {
            number(0x60004n, 4, 6);
            number(type, bytes, generic); number(cached, bytes, klass);
            number(parentSlot, bytes, parent);
            number(parent + BigInt(2*bytes), bytes, name);
            number(parent + BigInt(3*bytes), bytes, namespace);
            text(name, 'ValueType'); text(namespace, 'System');
            // No version-dependent valuetype flag is present in this fixture.
            number(klass + BigInt(size), 4, 2 * bytes + 24);
        };
        seed();
        if (mode === 'reference' || mode === 'reference budget') {
            text(name, 'Object'); memory.delete(klass + BigInt(size));
            memory.delete(namespace); // References do not require namespace or size reads.
        }
        if (mode === 'wrong namespace') text(namespace, 'Game');
        if (mode === 'unreadable parent') memory.delete(parentSlot);
        if (mode === 'null parent') number(parentSlot, bytes, 0);
        if (mode === 'unreadable name') memory.delete(name);
        if (mode === 'unreadable namespace') memory.delete(namespace);
        if (mode === 'unreadable size') memory.delete(klass + BigInt(size));
        if (mode === 'zero size') number(klass + BigInt(size), 4, 2 * bytes);
        if (mode === 'oversized') number(klass + BigInt(size), 4, 2 * bytes + 1025);
        if (mode === 'null descriptor') number(type, bytes, 0);
        if (mode === 'null class') number(cached, bytes, 0);
        if (mode === 'descriptor overflow') number(type, bytes, limit - 1n);
        if (mode === 'class overflow') number(cached, bytes, limit - 1n);
        if (mode === 'work budget') number(0x60004n, 4, 5);
        if (mode === 'reference budget') number(0x60004n, 4, 4);
        const original = fixture.process.read;
        fixture.process.read = request => {
            const address = BigInt.asUintN(64, request.address);
            assert(address + BigInt(request.length - 1) <= limit, 'overflowing host read');
            return original({...request, address});
        };
        const host = await SplitScriptHost.instantiate(wasm);
        host.addProcess('game.exe', fixture.process); host.start();
        const label = `${profile.name}: ${mode}`;
        host.updateUntil(() => host.variables.has('result'), label);
        const success = ['reference', 'value', 'wrong namespace', 'reference budget', 'null parent'].includes(mode);
        assert.equal(host.variables.get('result') === 'ok', success, `${label}: ${host.variables.get('result')}`);
        if (success) assert.equal(host.variables.get('size'), mode === 'value' ? '24' : '0', label);
        else {
            if (mode === 'work budget') assert.match(host.variables.get('result'), /work limit exceeded/, label);
            seed(); host.variables.delete('result');
            host.updateUntil(() => host.variables.get('result') === 'ok', `${label}: repair`);
            assert.equal(host.variables.get('size'), '24', label);
        }
        cases++;
    }
}
console.log(JSON.stringify({il2cppGenericStorageCases: cases}));
