'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto'),
  zlib = require('node:zlib'),
  assert = require('node:assert/strict');
const validator = require('gltf-validator');
const ROOT = path.resolve(__dirname, '../../..');
const out = path.resolve(process.argv[2] || path.join(ROOT, 'Output/EarthOL/releases'));
const repo = 'xinminyu168-spec/starling-3d-studio';
const arbor = '21c190905a4e41a4f18b984d6ff498a951dcbaa7',
  atlas = '48fc32983c3d5deeb723b921d07a0c92023f4dbb';
const specs = [
  [
    'SRC-ARBOR-4',
    'Arbor Earth 4.0',
    'arbor-earth/Arbor-Earth-source.zip',
    arbor,
    'ca30b3e7904dcac913c9ab44e05be30fd544aca6',
    29468503,
    282,
  ],
  [
    'SRC-ATLAS-2',
    'Atlas Studio 2.0',
    'atlas-studio/Atlas-source.zip',
    atlas,
    '9afd6812067993de5440e93ffa00bb545532a081',
    24352198,
    79,
  ],
  [
    'ATLAS-MODELS-2',
    'Atlas Studio 2.0 GLB',
    'atlas-studio/Atlas-Models.zip',
    atlas,
    '44cf7525038be3d8f5bd021553e4a3d56eb2acd9',
    19288184,
    9,
  ],
];
const names = {
  rover: '野外保障车',
  coupe: '双门跑车',
  airliner: '双发客机',
  drone: '航拍无人机',
  rescue: '救援直升机',
  orbital: '曙光空间站',
};
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const gitBlob = (b) =>
  crypto
    .createHash('sha1')
    .update('blob ' + b.length + '\0')
    .update(b)
    .digest('hex');
const json = (v) => Buffer.from(JSON.stringify(v, null, 2) + '\n');
function put(name, b) {
  const p = path.join(out, name);
  if (fs.existsSync(p)) {
    if (fs.readFileSync(p).equals(b)) return;
    if (name.endsWith('.zip')) throw Error('Refusing to replace a different package: ' + p);
  }
  const tmp = p + '.' + process.pid + '.part';
  fs.writeFileSync(tmp, b, { flag: 'wx' });
  fs.renameSync(tmp, p);
}
function openZip(b, expected) {
  const e = b.lastIndexOf(Buffer.from('504b0506', 'hex'));
  assert(e >= 0);
  assert.equal(e + 22 + b.readUInt16LE(e + 20), b.length);
  let p = b.readUInt32LE(e + 16),
    n = b.readUInt16LE(e + 10);
  if (expected) assert.equal(n, expected);
  const files = new Map();
  for (let k = 0; k < n; k++) {
    assert.equal(b.readUInt32LE(p), 0x02014b50);
    const l = b.readUInt16LE(p + 28),
      file = b.toString('utf8', p + 46, p + 46 + l);
    assert(!files.has(file) && !file.split(/[\\/]/).includes('..') && !file.match(/^[\\/]|:/));
    const offset = b.readUInt32LE(p + 42),
      m = b.readUInt16LE(p + 10);
    assert.equal(b.readUInt32LE(offset), 0x04034b50);
    assert([0, 8].includes(m));
    const start = offset + 30 + b.readUInt16LE(offset + 26) + b.readUInt16LE(offset + 28);
    const raw = b.subarray(start, start + b.readUInt32LE(p + 20));
    const data = m === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: 150000000 });
    assert.equal(data.length, b.readUInt32LE(p + 24), file);
    assert.equal(zlib.crc32(data), b.readUInt32LE(p + 16), file);
    files.set(file, data);
    p += 46 + l + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  assert.equal(p, e);
  return files;
}
async function readSource(file, source) {
  const candidates = [
    path.join(out, path.basename(file)),
    path.join(ROOT, 'Projects/starling-3d-studio', file),
  ];
  const local = candidates.find((p) => fs.existsSync(p));
  if (local) return fs.readFileSync(local);
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(source, { signal: AbortSignal.timeout(100000) });
      if (!r.ok) throw Error('HTTP ' + r.status);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (i === 2) throw e;
    }
  }
}
async function modelInfo(file, b) {
  const key = path.basename(file, '.glb');
  assert(names[key]);
  assert.equal(b.toString('ascii', 0, 4), 'glTF');
  assert.equal(b.readUInt32LE(4), 2);
  assert.equal(b.readUInt32LE(8), b.length);
  const g = JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
  const { issues } = await validator.validateBytes(b, { maxIssues: 0 });
  assert.equal(issues.numErrors + issues.numWarnings, 0);
  assert(!issues.truncated);
  const tris = (i) =>
    g.meshes[i].primitives.reduce((s, p) => {
      assert.equal(p.mode ?? 4, 4);
      return s + g.accessors[p.indices ?? p.attributes.POSITION].count / 3;
    }, 0);
  assert(g.images.every((i) => i.bufferView != null && !i.uri) && g.buffers.every((i) => !i.uri));
  const uvs = g.meshes.every((m) => m.primitives.every((p) => p.attributes.TEXCOORD_0 != null));
  assert(uvs);
  return {
    id: 'ATLAS-' + key.toUpperCase(),
    name: names[key],
    category: '交通与文明资产',
    path: file,
    status: 'validated',
    bytes: b.length,
    sha256: sha256(b),
    triangles: g.nodes.reduce((n, t) => n + (t.mesh == null ? 0 : tris(t.mesh)), 0),
    uniqueMeshTriangles: g.meshes.reduce((n, _, i) => n + tris(i), 0),
    meshes: g.meshes.length,
    nodes: g.nodes.length,
    materials: g.materials.length,
    images: g.images.length,
    allImagesEmbedded: true,
    uv0: uvs,
    animations: g.animations?.length ?? 0,
    extensions: g.extensionsUsed ?? [],
    materialSlots: {
      baseColor: g.materials.filter((m) => m.pbrMetallicRoughness?.baseColorTexture).length,
      normal: g.materials.filter((m) => m.normalTexture).length,
      metallicRoughness: g.materials.filter((m) => m.pbrMetallicRoughness?.metallicRoughnessTexture).length,
      occlusion: g.materials.filter((m) => m.occlusionTexture).length,
    },
    validation: {
      validator: validator.version(),
      errors: issues.numErrors,
      warnings: issues.numWarnings,
      infos: issues.numInfos,
      codes: [...new Set(issues.messages.map((m) => m.code))],
    },
  };
}
async function mirror([id, title, file, commit, blob, size, entries]) {
  const name = path.basename(file),
    src = 'https://raw.githubusercontent.com/' + repo + '/' + commit + '/' + file;
  const b = await readSource(file, src);
  assert.equal(b.length, size);
  assert.equal(gitBlob(b), blob);
  const files = openZip(b, entries),
    assets = [];
  if (file.endsWith('Models.zip')) {
    const checks = JSON.parse(files.get('checks.json'));
    for (const [p, d] of files)
      if (p.endsWith('.glb')) {
        assert.equal(checks.exports.find((x) => x.id === path.basename(p, '.glb')).size, d.length);
        assets.push(await modelInfo(p, d));
      }
    assert.equal(assets.length, 6);
  } else {
    const entry = id.includes('ARBOR') ? 'source/package.json' : 'package.json';
    const meta = JSON.parse(files.get(entry));
    assets.push({
      id,
      name: title,
      category: '源码与生成器',
      path: entry,
      status: 'verified',
      version: meta.version,
      licenseFile: id.includes('ARBOR') ? 'source/LICENSE' : 'LICENSE',
    });
  }
  const side = {
    package: name,
    bytes: b.length,
    sha256: sha256(b),
    status: 'verified',
    entries,
    crc32Verified: files.size,
    gitBlob: blob,
    repository: repo,
    commit,
    path: file,
    source: src,
    assets,
  };
  put(name + '.json', json(side));
  put(name, b);
  assert.equal(sha256(fs.readFileSync(path.join(out, name))), side.sha256);
  console.log(name, side.bytes, side.sha256, 'verified', side.entries);
  return { files, side };
}
async function main() {
  fs.mkdirSync(out, { recursive: true });
  const list = await Promise.all(specs.map(mirror));
  if (fs.existsSync(path.join(__dirname, 'materials.cjs')))
    await require('./materials.cjs')({ list, out, put, json, sha256, openZip });
}
main().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
