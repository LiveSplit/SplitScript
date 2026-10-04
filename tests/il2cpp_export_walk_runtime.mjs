import assert from 'node:assert/strict';
import {SplitScriptHost} from './support/splitscript_host.mjs';
import {createIl2cppPeFixture} from './support/il2cpp_pe_fixture.mjs';
const wasm = process.argv[2];
let cases = 0;
function fixture(width, options = {}) {
    const f = createIl2cppPeFixture({width, version:[2022,2,0,0], ...options});
    const v = new DataView(f.image.buffer);
    f.put = (at, bytes) => f.image.set(bytes, at);
    f.u32 = (at, value) => v.setUint32(at, Number(value), true);
    f.rel = (at, target) => v.setInt32(at, target - at - 4, true);
    f.call = (at, target) => { f.put(at,[0xe8,0,0,0,0]); f.rel(at+1,target); };
    f.jump = (at, target) => { f.put(at,[0xe9,0,0,0,0]); f.rel(at+1,target); };
    f.bounds = rows => {
        f.u32(0x120,0x1c00); f.u32(0x124,rows.length*12);
        rows.forEach(([a,b],i)=>{ f.u32(0x1c00+i*12,a); f.u32(0x1c04+i*12,b); });
    };
    return f;
}
async function start(f) {
    const host=await SplitScriptHost.instantiate(wasm);
    host.addProcess('game.exe',f.process);host.start();return host;
}
async function run(label,f,valid=true,minTicks=0) {
    const host=await start(f);
    const complete=()=>host.messages.includes('42') || host.messages.some(m=>m.startsWith('IL2CPP export walk'));
    let ticks=0;
    while(!complete()&&ticks<2000){host.update();ticks++;}
    assert(complete(),`${label}: did not finish within the tick budget`);
    assert(ticks>=minTicks,`${label}: long walk monopolized an update (${ticks} ticks)`);
    assert.equal(host.messages.includes('42'),valid,`${label}: ${host.messages}`);
    if (!valid) {const reads=f.reads;host.update(8);assert.equal(f.reads,reads,`${label}: rejected walk kept reading`);}
    cases++;return host;
}
for (const width of [32,64]) {
    for (const fallback of [false,true]) await run(`${width}/export ${fallback}`,fixture(width,{fallback}));
    {
        const f=fixture(width);f.image.copyWithin(0x540,0x500,0x508);
        if(width===64)f.rel(0x543,0xc00);
        f.image.fill(0x90,0x500,0x540);f.call(0x500,0x540);f.put(0x505,[0xc3]);
        await run(`${width}/assembly getter call`,f);
    }
    {
        const f=fixture(width);
        if(width===64)f.put(0x501,[0x8b]);
        else {f.put(0x500,[0xa1]);f.put(0x505,[0x5d,0xc3]);}
        await run(`${width}/inline master getter`,f);
    }
    {
        const f=fixture(width);
        f.put(width===64?0x707:0x705,width===64?[0x4c,0x8d,0x34,0xc8,0xc3]:[0x8b,0x34,0x88,0xc3]);
        await run(`${width}/addressed type table`,f);
    }
    for(const calls of [4,5]) {
        const f=fixture(width);f.image.copyWithin(0x1000,0x700,0x710);
        if(width===64)f.rel(0x1003,0xc20);
        let at=0x700;
        for(let i=0;i<calls;i++){const to=i===calls-1?0x1000:0x800+i*0x40;f.call(at,to);f.put(at+5,[0xc3]);at=to;}
        await run(`${width}/type call depth ${calls}`,f,calls===4);
    }
    {
        const f=fixture(width);f.image.copyWithin(0x580,0x500,0x508);
        if(width===64)f.rel(0x583,0xc00);
        f.image.fill(0x90,0x500,0x580);f.put(0x500,[0x74,0x7e,0xc3]);
        await run(`${width}/conditional branch`,f);
    }
    {
        const f=fixture(width);f.image.copyWithin(0x580,0x500,0x508);
        if(width===64)f.rel(0x583,0xc00);
        f.jump(0x500,0x580);await run(`${width}/tail jump`,f);
    }
    for(const bytes of [[0xb8,0xe8,0,0,0,0xc3],[0x67,0x90],[0xc5,0xf8,0x77],[0x62,0xf1,0,0],[0xff,0xe0],[0xeb,0xfe]]) {
        const f=fixture(width);f.image.fill(0x90,0x500,0x600);f.put(0x500,bytes);
        // An otherwise valid getter after the terminating/unsupported instruction is unreachable.
        const g=fixture(width);f.put(0x550,g.image.subarray(0x500,0x508));if(width===64)f.rel(0x553,0xc00);
        await run(`${width}/stop ${bytes}`,f,false);
    }
    {
        const f=fixture(width);f.put(0x500,[0x0f,0x84,0,0,0,0]);f.rel(0x502,0x580);f.put(0x506,[0xc3]);
        const g=fixture(width);f.put(0x580,g.image.subarray(0x500,0x508));if(width===64)f.rel(0x583,0xc00);
        if(width===64)f.bounds([[0x500,0x507],[0x580,0x588],[0x700,0x710]]);
        await run(`${width}/external conditional target`,f);
    }
    {
        const f=fixture(width);f.image.copyWithin(0x580,0x500,0x508);if(width===64)f.rel(0x583,0xc00);
        f.call(0x500,0x540);f.call(0x505,0x580);f.put(0x50a,[0xc3]);
        const g=fixture(width);f.put(0x540,g.image.subarray(0x500,0x508));
        if(width===64)f.rel(0x543,0x2100);else f.u32(0x541,f.base+0x2100n);
        await run(`${width}/outside global skipped`,f);
    }
    {
        const f=fixture(width);f.u32(0x1950,0x1ffd);f.put(0x1ffd,[0xb8,0,0]);
        await run(`${width}/truncated module tail`,f,false);
    }
    {
        const f=fixture(width,{imageSize:0x6000});f.u32(0x1950,0x3000);f.image.fill(0x90,0x3000,0x3900);
        const g=fixture(width);f.put(0x3800,g.image.subarray(0x500,0x508));if(width===64)f.rel(0x3803,0xc00);
        await run(`${width}/2048 instruction bound`,f,false);
        f.image.fill(0x90,0x3000,0x3900);f.put(0x37f0,g.image.subarray(0x500,0x508));if(width===64)f.rel(0x37f3,0xc00);
        await run(`${width}/code cache and cooperative slices`,f,true,32);
    }
    {
        const f=fixture(width);const read=f.process.read;let failures=2;
        f.process.read=r=>r.address===f.base+0x500n&&r.length===256&&failures-->0?false:read(r);
        await run(`${width}/transient code reads`,f);assert(failures<0);
    }
    {
        const f=fixture(width);f.image.fill(0,0x1a00,0x1a40);const host=await start(f);host.update(10);assert(!host.messages.includes('42'));
        host.setProcessOpen('game.exe',false);host.update(2);const reads=f.reads;host.update(5);assert.equal(f.reads,reads);
        host.addProcess('game.exe',fixture(width).process);host.updateUntil(()=>host.messages.includes('42'),'reattach after pending export',2000);cases++;
    }
    {
        const f=fixture(width,{imageSize:0x6000});
        for(let i=0;i<65;i++){const at=0x500+i*6;f.put(at,[0x0f,0x84,0,0,0,0]);f.rel(at+2,0x2000+i*16);f.put(0x2000+i*16,[0xc3]);}
        f.put(0x500+65*6,[0xc3]);if(width===64)f.bounds([[0x500,0x3000]]);
        const g=fixture(width);f.put(0x2400,g.image.subarray(0x500,0x508));if(width===64)f.rel(0x2403,0xc00);
        await run(`${width}/64 pending branch bound`,f,false);
        f.put(0x2000,g.image.subarray(0x500,0x508));if(width===64)f.rel(0x2003,0xc00);
        await run(`${width}/earlier branch still searched`,f);
    }
    {
        const f=fixture(width,{imageSize:0x9000});f.u32(0x1950,0x3000);
        for(let i=0;i<513;i++){f.call(0x3000+i*5,0x5000+i*8);f.put(0x5000+i*8,[0xc3]);}
        f.put(0x3000+513*5,[0xc3]);const g=fixture(width);
        f.put(0x6000,g.image.subarray(0x500,0x508));if(width===64)f.rel(0x6003,0xc00);
        await run(`${width}/512 next-function bound`,f,false);
        f.put(0x5000,g.image.subarray(0x500,0x508));if(width===64)f.rel(0x5003,0xc00);
        await run(`${width}/earlier function still searched`,f);
    }
    if(width===64) {
        const f=fixture(width);f.bounds([[0x500,0x504],[0x700,0x710]]);
        await run('pattern crossing function end',f,false);
        const g=fixture(width);g.bounds([[0x500,0x505],[0x700,0x710]]);g.call(0x500,0x580);g.put(0x580,[0xc3]);
        const h=fixture(width);g.put(0x505,h.image.subarray(0x500,0x508));g.rel(0x508,0xc00);
        await run('non-returning call followed by neighboring getter',g,false);
    }
}
console.log(JSON.stringify({il2cppExportWalkCases:cases}));
