import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const home=path.dirname(fileURLToPath(import.meta.url));
const vendor=path.resolve(home,'vendor/arbor-21c1909/source');
const workspace=path.resolve(home,'../../tools/arbor/source');
const local=fs.existsSync(path.join(workspace,'src/index.js'))&&!fs.existsSync(vendor);
export const root=path.resolve(process.env.ARBOR_SOURCE??(local?workspace:vendor));
export const output=path.resolve(process.env.PLANT_OUTPUT??path.resolve(home,local?'../../../Output/EarthOL/plants':'release'));

