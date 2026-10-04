import assert from 'node:assert/strict';
import fs from 'node:fs';
import {SplitScriptHost} from './support/splitscript_host.mjs';
import {createSceneFixture} from './support/unity_scene_fixture.mjs';
const wasm=process.argv[2],catalog=JSON.parse(fs.readFileSync(new URL('./fixtures/unity-scene-profiles.json',import.meta.url)));
let cases=0;
for(const row of catalog.builds)for(const mode of ['valid','null native','null reference','wrong header','too many','null slot']){
    if(mode==='null slot'&&row.reference!=='RootSlot')continue;
    const f=createSceneFixture({width:row.width,version:row.version}),p=BigInt(f.layout.p);
    if(mode==='null native')f.ptr(f.pairs+3n*p,0);
    if(mode==='null reference')f.ptr(f.component+BigInt(f.layout.reference),0);
    if(mode==='null slot')f.ptr(f.slot,0);
    if(mode==='wrong header')f.ptr(f.managed,0x90008n);
    if(mode==='too many')f.ptr(f.objects[0]+BigInt(f.layout.components)+2n*p,129);
    const h=await SplitScriptHost.instantiate(wasm);h.addProcess('game.exe',f.process);h.start();
    h.updateUntil(()=>h.variables.has('component'),`${row.method}/${mode}`,120);
    assert.equal(h.variables.get('component'),String(mode==='valid'?f.managed:0));cases++;
}
console.log(JSON.stringify({unityComponentCases:cases}));
