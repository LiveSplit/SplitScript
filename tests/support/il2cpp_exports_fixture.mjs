// Independently authored PE exports and getter bodies used by runtime fixtures.
// Offsets do not come from the profile catalog or the discovery implementation.
export function installIl2cppExports(image, {base = 0x1000n, width = 64,
    assemblies = base + 0x800n, typeInfo = base + 0x900n,
    assemblyCode = 0x500, typeCode = 0x700, fallback = false} = {}) {
    const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
    const u16 = (at, value) => view.setUint16(at, value, true);
    const u32 = (at, value) => view.setUint32(at, value >>> 0, true);
    const rel = (at, target) => view.setInt32(at, Number(target - base - BigInt(at + 4)), true);
    const wide = width === 64, directory = wide ? 0x108 : 0xf8;
    u32(directory, 0x1900); u32(directory + 4, 0x80);
    u32(0x1914, 2); u32(0x1918, 2); u32(0x191c, 0x1950);
    u32(0x1920, 0x1960); u32(0x1924, 0x1970);
    u32(0x1950, assemblyCode); u32(0x1954, typeCode);
    u32(0x1960, 0x1a00); u32(0x1964, 0x1b00);
    u16(0x1970, 0); u16(0x1972, 1);
    for (const [at, name] of [[0x1a00, 'il2cpp_domain_get_assemblies'],
        [0x1b00, fallback ? 'il2cpp_type_get_class_or_element_class' : 'il2cpp_image_get_class']]) {
        image.fill(0, at, at + 256);
        image.set(new TextEncoder().encode(name), at);
    }
    if (wide) {
        image.set([0x48,0x8d,0x05,0,0,0,0,0xc3], assemblyCode); rel(assemblyCode + 3, assemblies);
        image.set([0x48,0x8b,0x05,0,0,0,0,0x48,0x83,0x3c,0xc8,0,0xc3], typeCode); rel(typeCode + 3, typeInfo);
    } else {
        image.set([0xb8,0,0,0,0,0xc3], assemblyCode); u32(assemblyCode + 1, Number(assemblies));
        image.set([0xa1,0,0,0,0,0x83,0x3c,0x88,0,0xc3], typeCode); u32(typeCode + 1, Number(typeInfo));
    }
    return {assemblyCode, typeCode, rel, u32, u16};
}
