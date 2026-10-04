// Map measured builds to independent synthetic memory shapes. The runtime API
// has no version-family tags; these labels belong only to the fixture builders.
import {readFile} from 'node:fs/promises';
const shapes = {
    pe: ['V1', 'V1', 'EarlyBdwgc', 'EarlyBdwgc', 'V2', 'V2', 'V1Cattrs', 'V1Cattrs', 'V1', 'V1', 'V1Cattrs', 'V1Cattrs', 'V3', 'V3'],
    elf: ['V1', 'V2', 'V1Cattrs', 'V3'],
    mach: ['V3', 'V3'],
};
async function catalog(platform) {
    const value = JSON.parse(await readFile(new URL(`../fixtures/mono-${platform}-profiles.json`, import.meta.url)));
    if (value.builds.length !== shapes[platform].length) throw new Error('Update the independent Mono fixture mapping');
    return {...value, builds: value.builds.map((row, index) => ({...row, version: shapes[platform][index]}))};
}
export const monoPeProfiles = await catalog('pe');
export const monoElfProfiles = await catalog('elf');
export const monoMachProfiles = await catalog('mach');
