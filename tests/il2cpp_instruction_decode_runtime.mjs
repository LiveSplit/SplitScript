import assert from 'node:assert/strict';
import {SplitScriptHost} from './support/splitscript_host.mjs';
const wasm=process.argv[2];
// Independent instruction lengths and flow: 0 next, 1 branch, 2 jump, 3 call, 4 stop.
const cases=[
 [[0x90],1],[[0xc3],1,4],[[0xcc],1,4],[[0xc2,8,0],3,4],[[0xca,8,0],3,4],
 [[0x0f,0x0b],2,4],[[0xff,0xe0],2,4],[[0xff,0xd0],2],
 [[0xe8,0xfb,0xff,0xff,0xff],5,3,-5],[[0xe9,2,0,0,0],5,2,2],[[0xeb,0xfe],2,2,-2],
 [[0x74,0x80],2,1,-128],[[0xe3,0x7f],2,1,127],[[0x0f,0x85,0xfa,0xff,0xff,0xff],6,1,-6],
 [[0x8b,0x04,0x25,0,0,0,0],7],[[0x8b,0x44,0x24,8],4],[[0x8b,0x84,0x24,0,0,0,0],7],
 [[0xb8,0xe8,0,0,0],5],[[0xf6,0xc0,0xff],3],[[0xf7,0xc0,1,0,0,0],6],[[0xf7,0xd0],2],
 [[0x66,0xb8,1,0],4],[[0x66,0xf7,0xc0,1,0],5],[[0x0f,0x3a,0x0f,0xc0,1],5],
 [[0x0f,0x38,0x00,0xc0],4],[[0xf3,0x0f,0x1e,0xfa],4],[[0xc8,1,0,0],4],
 [[0x67,0x90],0],[[0xc5,0xf8,0x77],0],[[0x62,0xf1,0,0],0],[[0x9a,0,0,0,0,0,0],0],[[0xea,0,0,0,0,0,0],0],
 [[0xe8,0,0],0],[[0x8b],0],[[0x8b,0x04],0],[[0x0f],0],[[0x0f,0x3a],0],
 [Array(16).fill(0x66).concat(0x90),0],
];
let count=0;
for(const width of [32,64]) for(const [bytes,len,flow=0,rel=0] of [
 ...cases,
 ...(width===64?[
  [[0x48,0xb8,0xe8,0,0,0,0,0,0,0],10],[[0x48,0x66,0xb8,1,0],5],
  [[0x66,0x48,0xb8,1,0,0,0,0,0,0,0],11],[[0x66,0xe8,0,0,0,0],6,3,0],
  [[0xa1,0,0,0,0,0,0,0,0],9],[[0x48,0x8b,0x05,0,0,0,0],7],[[0xc5,0],0],
 ]:[[[0x40],1],[[0x66,0xe8,0,0],0],[[0x66,0x0f,0x85,0,0],0],[[0xa1,0,0,0,0],5],[[0xc5,0],2],[[0x62,0],2]])
]) {
 const host=await SplitScriptHost.instantiate(wasm);
 const code=Uint8Array.from(bytes);
 host.addProcess('game.exe',{modules:{'code.dll':{address:0x1000n,size:BigInt(code.length)}},read(r){
  if(r.address===0x2000n&&r.length===1){r.host.bytes(r.outputPointer,1)[0]=width===64?1:0;return true;}
  const at=Number(r.address-0x1000n);if(at<0||at+r.length>code.length)return false;
  r.host.bytes(r.outputPointer,r.length).set(code.subarray(at,at+r.length));return true;
 }});
 host.start();host.updateUntil(()=>host.variables.has('instruction'),`${width}/${bytes}`);
 const expected=len?BigInt(len)|(BigInt(flow)<<8n)|(BigInt(rel>>>0)<<32n):0n;
 assert.equal(BigInt(host.variables.get('instruction')),expected,`${width}/${bytes.map(n=>n.toString(16))}`);count++;
}
console.log(JSON.stringify({il2cppDecoderCases:count}));
