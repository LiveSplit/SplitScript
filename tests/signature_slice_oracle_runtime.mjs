import assert from 'node:assert/strict';
import {SplitScriptHost} from './support/splitscript_host.mjs';
let seed=0x165173;
function next(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>24;}
let cases=0;
for(const length of [1,2,3,17,255])for(const size of [0,1,16,256,600])for(const start of [0,1,255,0xffffffff]) {
    const needle=Uint8Array.from({length},next),mask=Uint8Array.from({length},next);
    if(cases%7===0)mask.fill(0);
    const bytes=Uint8Array.from({length:size},next);
    for(const at of [0,13,size-length])if(at>=0&&at+length<=size)bytes.set(needle.map((n,i)=>(n&mask[i])|(next()&~mask[i])),at);
    const positions=[];
    for(let at=start;at+length<=size;at++)if(needle.every((n,i)=>(bytes[at+i]&mask[i])===(n&mask[i])))positions.push(at);
    const config=new DataView(new ArrayBuffer(12));config.setUint32(0,length,true);config.setUint32(4,size,true);config.setUint32(8,start,true);
    const host=await SplitScriptHost.instantiate(process.argv[2]);
    const ranges=[[0x100,new Uint8Array(config.buffer)],[0x200,needle],[0x400,mask],[0x1000,bytes]];
    host.addProcess('game.exe',{read({address,length,outputPointer}){
        const at=Number(address),range=ranges.find(([base,bytes])=>at>=base&&at+length<=base+bytes.length);
        assert(range,'unexpected memory read');host.bytes(outputPointer,length).set(range[1].subarray(at-range[0],at-range[0]+length));return true;
    }});host.start();host.updateUntil(()=>host.variables.has('matches'),'slice oracle',5);
    assert.equal(host.variables.get('matches'),positions.join(','),`${length}/${size}/${start}`);cases++;
}
console.log(JSON.stringify({signatureSliceOracleCases:cases}));
