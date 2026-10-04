import assert from 'node:assert/strict';
import {SplitScriptHost} from './support/splitscript_host.mjs';
const host=await SplitScriptHost.instantiate(process.argv[2]);
const bytes=new Uint8Array(1_200_000);bytes.set([0xa1,0xb2],700_000);
const polls=[];let reads=0;
host.addProcess('game.exe',{read({address,length,outputPointer}){
    reads++;const at=Number(address-0x10000n);assert(at>=0&&at+length<=bytes.length);
    host.bytes(outputPointer,length).set(bytes.subarray(at,at+length));return true;
}});host.start();
for(let i=0;i<10&&!host.variables.has('found');i++){reads=0;host.update();polls.push(reads);}
assert.equal(host.variables.get('found'),String(0x10000+700_000));
assert(polls.filter(n=>n>0).length>=2,'concurrent scans did not suspend');
reads=0;host.update(3);assert.equal(reads,0,'losing scan was not cancelled');
console.log(JSON.stringify({interleavedSignatureScans:2,polls}));
