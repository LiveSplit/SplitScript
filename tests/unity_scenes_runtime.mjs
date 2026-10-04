import assert from 'node:assert/strict';
import fs from 'node:fs';
import {SplitScriptHost} from './support/splitscript_host.mjs';
import {createSceneFixture} from './support/unity_scene_fixture.mjs';
const wasm=process.argv[2];
const catalog=JSON.parse(fs.readFileSync(new URL('./fixtures/unity-scene-profiles.json',import.meta.url)));
let cases=0;
async function start(f){const h=await SplitScriptHost.instantiate(wasm);h.addProcess('game.exe',f.process);h.start();return h;}
async function run(options={}){
    const f=createSceneFixture(options),h=await start(f);
    h.updateUntil(()=>h.variables.has('scene'),JSON.stringify(options),120);
    const path=options.path??'Assets/Scenes/Forest.unity',name=path.split('/').at(-1).replace(/\.unity$/,'');
    assert.equal(h.variables.get('scene'),`-1:${name}:${path}`);
    assert.equal(h.variables.get('loaded'),`${name},Other`);
    assert.equal(h.variables.get('persistent'),f.layout.persistent===null?'absent':'DontDestroyOnLoad');
    assert.equal(h.variables.get('root'),'World');assert.equal(h.variables.get('child'),'Player','roots must traverse forward, not backward');
    cases++;return {f,h};
}
// Catalog supplies only test versions, never the memory offsets or signatures.
const versions=new Set();
for(const row of catalog.builds){
    for(const v of [row.version,[...row.version.slice(0,3),0],[...row.version.slice(0,3),65535]])versions.add(JSON.stringify([row.width,v]));
    if(row.version[2]>0)versions.add(JSON.stringify([row.width,[row.version[0],row.version[1],row.version[2]-1,65535]]));
}
for(const encoded of versions){const [width,version]=JSON.parse(encoded);await run({width,version});}
for(const width of [32,64])for(const version of [[5,6,1,0],[2017,2,0,0],[2018,1,9,0],[6000,2,0,0],[6000,9,1,0]])await run({width,version});
for(const width of [32,64])await run({width,version:[5,6,0,0],embedded:true});
for(const format of ['elf','mach'])await run({format});
for(const version of [[2021,1,0,0],[2023,1,0,0]])for(const path of ['', 'Boot.unity','a'.repeat(31),'Assets/Scenes/Deeply/Nested/Second.unity','a'.repeat(256)+'.unity'])await run({version,path});
for(const width of [32,64]){
    const {f,h}=await run({width});const p=BigInt(f.layout.p);
    // Empty root ring: never dereference the sentinel as a transform.
    f.ptr(f.head,f.head);f.ptr(f.head+p,f.head);h.update();assert.equal(h.variables.get('root'),'missing');cases++;
    // A broken list cannot monopolize the host, and never invents a match.
    f.ptr(f.head+p,f.nodes[0]);f.ptr(f.nodes[0]+p,f.nodes[0]);f.text(0x70000n,'Unrelated');h.update();assert.equal(h.variables.get('root'),'missing');cases++;
    // Snapshots remain unchanged on a failed table entry / scene read.
    const before=h.variables.get('loaded');f.ptr(f.table+p,0);h.update();assert.equal(h.variables.get('loaded'),before);cases++;
    f.ptr(f.table+p,0x21000n);f.scenePath(f.scene,'Assets/Scenes/Repaired.unity');h.update();assert.equal(h.variables.get('loaded'),'Repaired,Other');cases++;
    const scene=h.variables.get('scene');f.denied.push([f.scene+BigInt(f.layout.index),4]);h.update();assert.equal(h.variables.get('scene'),scene);cases++;
    f.denied=[];
    const read=h.process('game.exe').read;
    h.process('game.exe').read=r=>{const ok=read(r);if(r.address===0x21000n+BigInt(f.layout.index))f.u32(f.manager+BigInt(f.layout.loaded)+2n*p,1);return ok;};
    h.update();assert.equal(h.variables.get('loaded'),'Repaired,Other','changed array header published a partial snapshot');cases++;
    h.process('game.exe').read=read;
    f.u32(f.manager+BigInt(f.layout.loaded)+2n*p,0);f.ptr(f.manager+BigInt(f.layout.loaded),0);h.update();assert.equal(h.variables.get('loaded'),'');cases++;
    // Reattach with a different patch/layout; persistent absence is a value.
    h.setProcessOpen('game.exe',false);h.update(3);h.addProcess('game.exe',createSceneFixture({width,version:[5,6,0,0]}).process);
    h.updateUntil(()=>h.variables.get('persistent')==='absent','reattach with no persistent scene',120);cases++;
}
for(const width of [32,64])for(const same of [true,false]){
    const f=createSceneFixture({width});f.anchor(0x900,same?f.base+0x1800n:f.base+0x1810n);const h=await start(f);
    if(same)h.updateUntil(()=>h.variables.has('scene'),'duplicate anchor same global',120);
    else {h.update(40);assert(!h.variables.has('scene'),'conflicting manager globals accepted');h.setProcessOpen('game.exe',false);h.update(3);const reads=f.reads;h.update(4);assert.equal(f.reads,reads);}
    cases++;
}
for(const width of [32,64]){
    const f=createSceneFixture({width,version:[5,5,9,0]}),h=await start(f);h.update(15);assert(!h.variables.has('scene'));
    assert.equal(h.messages.filter(m=>m.includes('measured Windows layout')).length,1);
    h.setProcessOpen('game.exe',false);h.update(3);const reads=f.reads;h.update(4);assert.equal(f.reads,reads);cases++;
}
for(const format of ['elf','mach']){
    const f=createSceneFixture({format});
    if(format==='elf')f.u16(f.base+18n,183);else f.u32(f.base+4n,0x100000c);
    const h=await start(f);h.update(12);assert(!h.variables.has('scene'));assert(h.messages.some(m=>m.includes('Unix x64')));cases++;
}
// A non-engine executable can be visible before UnityPlayer is loaded.
for(const missingVersion of [false,true]) {
    const f=createSceneFixture({version:[5,5,9,0],embedded:true}),h=await start(f);h.update(12);assert(!h.variables.has('scene'));
    if(missingVersion) { f.u32(f.base+0x118n,0); h.update(3); }
    const ready=createSceneFixture(),process=h.process('game.exe');
    process.modules.set('UnityPlayer.dll',{address:ready.base,size:BigInt(ready.image.length),path:'UnityPlayer.dll'});
    process.read=ready.process.read;
    h.updateUntil(()=>h.variables.has('scene'),'late UnityPlayer load',120);cases++;
}
// Malformed inline-spare length and persistent read failures retain state.
{
    const {f,h}=await run({version:[2023,1,0,0]});const prior=h.variables.get('scene');
    f.raw(f.scene+BigInt(f.layout.path),32)[31]=255;h.update();assert.equal(h.variables.get('scene'),prior);cases++;
    f.scenePath(f.scene,'Repaired.unity');f.denied.push([f.manager+BigInt(f.layout.persistent+f.layout.index),4]);
    h.update();assert.equal(h.variables.get('persistent'),'DontDestroyOnLoad');cases++;
}
console.log(JSON.stringify({unitySceneCases:cases}));
