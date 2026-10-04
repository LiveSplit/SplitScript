// Independently specified memory shapes. Never read offsets from the importer.
export function sceneLayout(version, width, unix = false) {
    const wide = width === 64, p = width / 8;
    const since = (a,b,c=0) => version[0]>a || version[0]===a && (version[1]>b || version[1]===b && version[2]>=c);
    if (unix) version = [2018,4,0,0];
    let path=wide?0x18:0x10, index=wide?0xa0:0x74, roots=wide?0xb8:0x8c;
    let gameObject=wide?0x30:0x1c, children=wide?0x70:0x50;
    let name=wide?0x60:0x3c, reference=wide?0x28:0x18;
    if (since(2017,1)) {path=wide?0x10:0xc;index=wide?0x98:0x70;roots=wide?0xb0:0x88;name=wide?0x68:0x48;}
    if (since(2018,2)) {path+=p;index+=p;roots+=p;}
    if (since(2018,3)) {path=wide?0x10:0xc;index=wide?0x98:0x70;roots=wide?0xb0:0x88;name=wide?0x60:0x3c;}
    if (since(2022,3,5)) roots=wide?0xe8:0xac;
    if (since(2023,1)) {roots=wide?0xb0:0x70;index=wide?0x98:0x58;reference=wide?0x18:0x10;}
    if (since(2023,1,4)) roots=wide?0xe8:0x94;
    if (since(2023,2)) {gameObject=wide?0x20:0x14;children=wide?0x60:0x48;name=wide?0x50:0x34;}
    if (!wide && since(6000,0,59)) roots=0x98;
    if (!wide && since(6000,1)) roots=0x94;
    if (!wide && since(6000,2,2)) roots=0x98;
    if (since(6000,3)) children=wide?0x48:0x28;
    if (since(6000,5)) {path=0x10;index=wide?0x98:0x5c;roots=wide?0x110:0xc0;gameObject=wide?0x28:0x20;children=wide?0x50:0x40;name=wide?0x58:0x40;reference=wide?0x20:0x18;}
    return {p,path,index,roots,gameObject,children,name,reference,components:gameObject,
        loaded:wide||since(2017,1)?8:4, active:wide?0x48:since(2017,1)?0x28:0x24,
        persistent:since(5,6,2)?wide?0x70:since(2017,1)?0x40:0x38:null,
        pathShape:!wide||!since(2021,1)?0:since(2023,1)?2:1,
        rootSlot:since(2023,1),
        anchor:unix?'unix':wide?since(6000,2)?'count':'prologue':since(2022,2)?'at':since(2017,3)?'eax':'ecx'};
}

export function createSceneFixture({version=[2022,3,0,0],width=64,embedded=false,format='pe',path='Assets/Scenes/Forest.unity'}={}) {
    const layout=sceneLayout(version,width,format!=='pe'), p=BigInt(layout.p);
    const base=width===64?0x100400000n:0x400000n;
    const image=new Uint8Array(0x2000), heap=new Uint8Array(0x90000);
    const raw=(address,length)=>{
        address=BigInt(address);
        if(address>=base && address+BigInt(length)<=base+BigInt(image.length))return image.subarray(Number(address-base),Number(address-base)+length);
        if(address>=0x10000n && address+BigInt(length)<=0xa0000n)return heap.subarray(Number(address-0x10000n),Number(address-0x10000n)+length);
        return null;
    };
    const number=(at,n,value)=>{const bytes=raw(at,n);if(!bytes)throw Error(`bad fixture write ${at}`);const v=new DataView(bytes.buffer,bytes.byteOffset,n);if(n===8)v.setBigUint64(0,BigInt(value),true);else if(n===4)v.setUint32(0,Number(value)>>>0,true);else v.setUint16(0,Number(value),true);};
    const ptr=(at,v)=>number(at,layout.p,v), u32=(at,v)=>number(at,4,v), u16=(at,v)=>number(at,2,v);
    const text=(at,s)=>{const bytes=raw(at,Math.max(128,new TextEncoder().encode(s).length+1));bytes.fill(0);bytes.set(new TextEncoder().encode(s));};
    const manager=0x10000n, scene=0x20000n, second=0x21000n, table=0x30000n;
    const scenePath=(at,value,storage=0x40000n)=>{
        const field=at+BigInt(layout.path);raw(field,32).fill(0);
        const bytes=new TextEncoder().encode(value);
        if(layout.pathShape===0 || bytes.length>31){ptr(field,storage);text(storage,value);if(layout.pathShape!==0){ptr(field+p,bytes.length);ptr(field+2n*p,bytes.length);}}
        else {raw(field,32).set(bytes);if(layout.pathShape===2)raw(field,32)[31]=31-bytes.length;else raw(field,32).fill(0xcc,bytes.length+1);}
    };
    u16(base,0x5a4d);u32(base+0x3cn,0x80);u32(base+0x80n,0x4550);u16(base+0x84n,width===64?0x8664:0x14c);u16(base+0x98n,width===64?0x20b:0x10b);
    const resource=width===64?0x118n:0x108n;
    u32(base+resource,0x200);u32(base+resource+4n,0x400);
    u16(base+0x20en,1);u32(base+0x210n,16);u32(base+0x214n,0x80000040);
    u16(base+0x24en,1);u32(base+0x254n,0x80000070);u16(base+0x27en,1);u32(base+0x284n,0xa0);u32(base+0x2a0n,0x300);
    u32(base+0x328n,0xfeef04bd);u16(base+0x330n,version[1]);u16(base+0x332n,version[0]);u16(base+0x336n,version[2]);u16(base+0x334n,version[3]??0);
    if(format==='elf'){u32(base,0x464c457f);image[4]=2;image[5]=1;u16(base+18n,62);}
    if(format==='mach'){u32(base,0xfeedfacf);u32(base+4n,0x1000007);}
    const anchors={
        prologue:[[0x48,0x83,0xec,0x20,0x4c,0x8b,0x35,0,0,0,0,0x33,0xf6],7],
        count:[[0x48,0x8b,0x05,0,0,0,0,0x8b,0x40,0x18,0xc3],3],
        ecx:[[0x55,0x8b,0xec,0x83,0xec,8,0x8b,0x0d,0,0,0,0,0x53,0x8d,0x41,8,0x33,0xdb,0x89,0x45,0xf8,0x39,0x18,0x74],8],
        eax:[[0xa1,0,0,0,0,0x53,0x33,0xdb,0x89,0x45,0xfc],1],
        at:[[0xa1,0,0,0,0,0x3b,0x50,0x10],1],
        unix:[[0x41,0x54,0x53,0x50,0x4c,0x8b,0x35,0,0,0,0,0x41,0x83],7],
    };
    const anchor=(offset=0x500,global=base+0x1800n)=>{
        const [bytes,disp]=anchors[layout.anchor];image.set(bytes,offset);
        u32(base+BigInt(offset+disp),width===64?Number(BigInt.asUintN(32,global-base-BigInt(offset+disp+4))):Number(global));
        ptr(global,manager);
    };
    anchor();ptr(manager+BigInt(layout.loaded),table);u32(manager+BigInt(layout.loaded)+2n*p,2);
    // Old code read the waiting-for-load vector instead of the loaded vector.
    ptr(manager+BigInt(layout.loaded)+4n*p,0xdead000n);
    ptr(manager+BigInt(layout.active),scene);ptr(table,scene);ptr(table+p,second);
    scenePath(scene,path);u32(scene+BigInt(layout.index),0xffffffff);
    scenePath(second,'Assets/Scenes/Other.unity',0x42000n);u32(second+BigInt(layout.index),7);
    if(layout.persistent!==null){const at=manager+BigInt(layout.persistent);scenePath(at,'DontDestroyOnLoad',0x44000n);u32(at+BigInt(layout.index),0xffffffff);}
    const head=scene+BigInt(layout.roots), nodes=[0x50000n,0x50100n], transforms=[0x60000n,0x60200n], objects=[0x61000n,0x61200n];
    ptr(head,nodes[1]);ptr(head+p,nodes[0]);
    for(let i=0;i<2;i++){
        ptr(nodes[i],i===0?head:nodes[i-1]);ptr(nodes[i]+p,i===1?head:nodes[i+1]);ptr(nodes[i]+2n*p,transforms[i]);
        ptr(transforms[i]+BigInt(layout.gameObject),objects[i]);ptr(objects[i]+BigInt(layout.name),0x70000n+BigInt(i)*0x100n);text(0x70000n+BigInt(i)*0x100n,'World');
        const child=0x62000n+BigInt(i)*0x200n,childObject=child+0x100n,children=0x65000n+BigInt(i)*0x100n;
        ptr(transforms[i]+BigInt(layout.children),children);ptr(transforms[i]+BigInt(layout.children)+2n*p,1);ptr(children,child);
        ptr(child+BigInt(layout.gameObject),childObject);ptr(childObject+BigInt(layout.name),0x72000n+BigInt(i)*0x100n);text(0x72000n+BigInt(i)*0x100n,i===0?'Player':'Wrong');
    }
    const pairs=0x80000n,component=0x81000n,managed=0x82000n,slot=0x83000n;
    ptr(objects[0]+BigInt(layout.components),pairs);ptr(objects[0]+BigInt(layout.components)+2n*p,2);
    ptr(pairs+p,transforms[0]);ptr(pairs+3n*p,component);ptr(component+BigInt(layout.reference),layout.rootSlot?slot:managed);
    ptr(slot,managed);ptr(managed,0x90000n);
    // A Transform matching the same header must still be excluded.
    ptr(transforms[0]+BigInt(layout.reference),layout.rootSlot?0x83100n:0x82100n);ptr(0x83100n,0x82100n);ptr(0x82100n,0x90000n);
    let reads=0;const moduleName=embedded?'game.exe':format==='elf'?'UnityPlayer.so':format==='mach'?'UnityPlayer.dylib':'UnityPlayer.dll';
    const f={base,image,heap,layout,manager,scene,table,head,nodes,transforms,objects,component,managed,slot,pairs,ptr,u32,u16,text,raw,anchor,scenePath,
        get reads(){return reads;},denied:[],process:{pointerSize:layout.p,modules:{[moduleName]:{address:base,size:BigInt(image.length)}},
        read(r){reads++;if(f.denied.some(([a,n])=>r.address<BigInt(a)+BigInt(n)&&r.address+BigInt(r.length)>BigInt(a)))return false;const b=raw(r.address,r.length);if(!b)return false;r.host.bytes(r.outputPointer,r.length).set(b);return true;}}};
    return f;
}
