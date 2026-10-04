import assert from 'node:assert/strict';
import {SplitScriptHost} from './support/splitscript_host.mjs';
const base = 0x100010000n;
let cases = 0;
async function setup(mode, length, {missing = false, size = 0x4000, address = base, hitAt, gaps = true} = {}) {
    const scanBase = address;
    const host = await SplitScriptHost.instantiate(process.argv[2]);
    const bytes = new Uint8Array(size).fill(0x11);
    const needle = Uint8Array.from({length}, (_, i) => (0xa5 + i * 37) & 255);
    const mask = Uint8Array.from({length}, (_, i) => [0xe0, 0xff, 0x01, 0x5a][i % 4]);
    const hit = hitAt ?? (size > 0x100000 ? 1_100_000 : 0x2ffe);
    function insert() {
        bytes.set(needle.map((b, i) => (b & mask[i]) | (0x93 & ~mask[i])), hit);
        if (mode === 6) new DataView(bytes.buffer).setInt32(hit + length, 0x800 - hit - length - 4, true);
    }
    if (!missing) insert();
    const config = new DataView(new ArrayBuffer(24));
    config.setBigUint64(0, scanBase, true); config.setBigUint64(8, BigInt(size), true);
    config.setUint32(16, length, true); config.setUint32(20, mode, true);
    let reads = 0, pollReads = 0;
    host.addProcess('game.exe', {modules: {'game.exe': {address:scanBase, size}}, ranges:[{address:scanBase,bytes,flags:2}],
        read({address, length:n, outputPointer}) {
            address = BigInt.asUintN(64, address);
            let input;
            if(address>=0x100n && address+BigInt(n)<=0x118n) input=new Uint8Array(config.buffer,Number(address-0x100n),n);
            else if(address>=0x200n && address+BigInt(n)<=0x200n+BigInt(length)) input=needle.subarray(Number(address-0x200n),Number(address-0x200n)+n);
            else if(address>=0x400n && address+BigInt(n)<=0x400n+BigInt(length)) input=mask.subarray(Number(address-0x400n),Number(address-0x400n)+n);
            else {
                reads++; pollReads++;
                const at=Number(address-scanBase);
                assert(address+BigInt(n)<=(1n<<64n),'read wrapped the address space');
                assert(at>=0 && at+n<=size,`out-of-range process read mode=${mode} at=${address} start=${scanBase} length=${n}`);
                // Leave the middle page inaccessible, including the overlap before it.
                if(gaps && at<0x2000 && at+n>0x1000) { host.bytes(outputPointer,n).fill(0xa5); return false; }
                input=bytes.subarray(at,at+n);
            }
            host.bytes(outputPointer,n).set(input);return true;
        }});
    host.start();
    return {host, insert, hit, get reads(){return reads;}, update(){pollReads=0;host.update();assert(pollReads<=390);}};
}
for(let mode=0;mode<=6;mode++) for(const length of [1,3,17,255]) {
    const f=await setup(mode,length);
    for(let i=0;i<20&&!f.host.variables.has('found');i++)f.update();
    assert.equal(f.host.variables.get('found'),String(base+BigInt(f.hit)),`${mode}/${length}`);
    if(mode===4||mode===5)assert.equal(f.host.variables.get('index'),'0');
    cases++;
}
for(const length of [1,255]) {
    const f=await setup(0,length,{missing:true});
    for(let i=0;i<10&&!f.host.variables.has('found');i++)f.update();
    assert.equal(f.host.variables.get('found'),'absent'); cases++;
}
{
    const f=await setup(1,255,{missing:true});for(let i=0;i<5;i++)f.update();
    assert(!f.host.variables.has('found'));f.insert();
    for(let i=0;i<10&&!f.host.variables.has('found');i++)f.update();
    assert.equal(f.host.variables.get('found'),String(base+BigInt(f.hit)));cases++;
}
for(const cancel of [false,true]) {
    const f=await setup(0,255,{size:1_200_000}); f.update();f.update();
    assert(!f.host.variables.has('found'));
    if(cancel){f.host.setProcessOpen('game.exe',false);f.update();const reads=f.reads;f.update();f.update();assert.equal(f.reads,reads);}
    else {for(let i=0;i<10&&!f.host.variables.has('found');i++)f.update();assert.equal(f.host.variables.get('found'),String(base+BigInt(f.hit)));}
    cases++;
}
// The requested range exceeds the address space and spans several poll windows.
// Never wrap into low memory; still find a complete match in the final bytes.
for(let mode=0;mode<=6;mode++) for(const missing of [false,true]) {
    const address=(1n<<64n)-4096n;
    const hitAt=mode===6?4000:4095;
    const f=await setup(mode,1,{address,hitAt,missing,size:1_200_000,gaps:false});
    for(let i=0;i<10&&!f.host.variables.has('found');i++)f.update();
    if(!missing)assert.equal(f.host.variables.get('found'),String(address+BigInt(hitAt)),`end address mode ${mode}`);
    else if(mode===0)assert.equal(f.host.variables.get('found'),'absent');
    else assert(!f.host.variables.has('found'));
    f.host.setProcessOpen('game.exe',false);f.update();const reads=f.reads;f.update();assert.equal(f.reads,reads);cases++;
}
console.log(JSON.stringify({dynamicSignatureScanCases:cases}));
