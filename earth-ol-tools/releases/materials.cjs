'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { zipSync } = require('fflate');
const entries = require('./catalog.json');

// Read dimensions from the JPEG frame and Radiance resolution record, without re-encoding.
function dimensions(b, sky) {
  if (sky) {
    const h = b.toString('ascii', 0, 100).match(/^-Y (\d+) \+X (\d+)$/m);
    assert(h);
    return [+h[2], +h[1]];
  }
  assert.equal(b.readUInt16BE(0), 0xffd8);
  let p = 2;
  while (p < b.length - 8) {
    assert.equal(b[p], 0xff);
    if ([0xc0, 0xc1, 0xc2].includes(b[p + 1])) return [b.readUInt16BE(p + 7), b.readUInt16BE(p + 5)];
    const n = b.readUInt16BE(p + 2);
    assert(n > 1);
    p += 2 + n;
  }
  throw Error('Missing JPEG frame');
}
module.exports = async ({ list, out, put, json, sha256, openZip }) => {
  const zipName = 'EarthOL-Nature-Materials-v1.zip';
  const [arbor, atlas] = list;
  const atlasFiles = new Map(
    [...atlas.files].filter(([p]) => /^assets\//.test(p)).map(([p, v]) => [sha256(v), p]),
  );
  const materials = {},
    seen = new Set();
  let duplicates = 0;
  const assets = entries.map((e) => {
    const sky = e.id.startsWith('HDR-');
    const files = e.files.map(([name, md5, channel]) => {
      const src = 'source/media/' + name;
      const b = arbor.files.get(src);
      assert(b, src);
      // MD5 is an upstream file-identity lookup only. Local integrity uses SHA-256.
      assert.equal(crypto.createHash('md5').update(b).digest('hex'), md5, src);
      const hash = sha256(b);
      assert(!seen.has(hash));
      seen.add(hash);
      const [w, h] = dimensions(b, sky);
      assert.equal(h, 1024);
      assert.equal(w, sky ? 2048 : 1024);
      const p = sky ? 'HDR/' + e.source + '.hdr' : 'Materials/' + e.source + '/' + channel + '.jpg';
      const sources = [{ package: arbor.side.package, path: src }];
      const alias = atlasFiles.get(hash);
      if (alias) {
        assert(atlas.files.get(alias).equals(b));
        sources.push({ package: atlas.side.package, path: alias });
        duplicates++;
      }
      materials[p] = b;
      return {
        channel,
        path: p,
        width: w,
        height: h,
        space: sky ? 'linear RGBE' : channel === 'NormalGL' ? 'Non-Color +Y' : 'sRGB',
        bytes: b.length,
        sha256: hash,
        polyHavenMD5: md5,
        sources,
      };
    });
    return {
      id: e.id,
      name: e.name,
      englishName: e.title,
      category: sky ? '自然环境光' : '自然地表材质',
      status: 'verified',
      path: files[0].path,
      authors: e.authors,
      license: 'CC0-1.0',
      source: 'https://polyhaven.com/a/' + e.source,
      sourceMetadata: 'https://api.polyhaven.com/files/' + e.source,
      files,
    };
  });
  assert.equal(duplicates, 8);
  assert.equal(seen.size, 18);
  const meta = {
    version: '1.0.0',
    package: zipName,
    status: 'verified',
    uniqueImages: seen.size,
    duplicateAliases: duplicates,
    sourcePackages: [arbor, atlas].map(({ side: { package: name, source, commit, gitBlob, sha256 } }) => ({
      package: name,
      source,
      commit,
      gitBlob,
      sha256,
    })),
    assets,
  };
  materials['manifest.json'] = json(meta);
  materials['licenses.md'] = Buffer.from(
    [
      '# 地球 OL 自然材质与天空来源',
      '',
      '素材由 Poly Haven 提供，按 [CC0 许可](https://polyhaven.com/license) 发布。各文件的 SHA-256、来源压缩包、原始相对路径与上游校验值见 manifest.json。',
      '',
      '| 编号 | 名称 | 作者 |',
      '| --- | --- | --- |',
      ...assets.map(
        (e) => '| ' + e.id + ' | [' + e.englishName + '](' + e.source + ') | ' + e.authors.join(', ') + ' |',
      ),
      '',
      '已将 18 张图像的 MD5 与 Poly Haven 对应文件的公开校验值逐一比对。Atlas 说明把 terrain-grass 对应为 Forest Ground 04，但这对贴图与 Arbor 的 grass 文件均匹配 [Rocky Terrain 02](https://api.polyhaven.com/files/rocky_terrain_02)。Arbor 的 loam 文件匹配 [Forest Ground 04](https://api.polyhaven.com/files/forest_ground_04)。',
      '',
    ].join('\n'),
  );
  materials['README.md'] = Buffer.from(
    [
      '# 地球 OL 自然地表与天空 · 第 1 版',
      '',
      '将整个压缩包解压到同一目录，在浏览器中打开 index.html 浏览纹理。所有图片都已包含在包内，不依赖网页演示或构建工具。',
      '',
      'Materials 下有 8 个子目录。每套材质包含 1024 × 1024 的 BaseColor.jpg 与 NormalGL.jpg。颜色图按 sRGB 读取，法线图按非颜色数据读取，在 Blender 中通过切线空间法线贴图节点连接到着色器。使用 DirectX 法线时翻转绿色通道。巨石贴图来自 Boulder 01 的模型纹理，使用时需要匹配 UV。',
      '',
      '此包保留来源版本的真实通道。粗糙度、金属度、AO 与位移图在这些自然材质的发布文件中缺失，应用端可根据实际地表另设参数。',
      '',
      'HDR 下有两张 2048 × 1024 等距柱状环境贴图。将日间或黄昏 HDR 载入世界环境纹理即可使用。',
      '',
      'manifest.json 的 sources 记录两个项目中对应的原文件名。8 项跨包重复引用已按字节核实，图像仅存一份。如需还原项目内的素材文件，将每个 files.path 指向的源文件按 sources.path 复制到对应项目解压目录。',
      '',
      '在本目录运行 node verify.cjs，可用 SHA-256 验证每张原始图。只需 Node.js 24，无其他依赖。来源与许可见 licenses.md。',
      '',
    ].join('\n'),
  );
  materials['verify.cjs'] = Buffer.from(
    [
      "'use strict';",
      "const {readFileSync}=require('node:fs'),{join}=require('node:path'),{createHash}=require('node:crypto'),assert=require('node:assert/strict');",
      "const rows=require('./manifest.json').assets.flatMap(a=>a.files);assert.equal(rows.length,18);",
      "for(const f of rows){const b=readFileSync(join(__dirname,f.path));assert.equal(b.length,f.bytes);assert.equal(createHash('sha256').update(b).digest('hex'),f.sha256,f.path)}",
      "console.log('PASS',rows.length,'images');",
      '',
    ].join('\n'),
  );
  const template = fs.readFileSync(path.join(__dirname, 'viewer.html'), 'utf8');
  materials['index.html'] = Buffer.from(template.replace('/*CATALOG*/', () => JSON.stringify(assets)));
  const mediaPaths = Object.keys(materials);
  const zip = Buffer.from(zipSync(materials, { level: 0, mtime: new Date(2026, 11, 12, 12, 0, 0) }));
  const check = openZip(zip, mediaPaths.length);
  for (const n of mediaPaths) assert(check.get(n).equals(materials[n]), n);
  const side = {
    ...meta,
    sha256: sha256(zip),
    bytes: zip.length,
    entries: check.size,
    crc32Verified: check.size,
  };
  put(zipName + '.json', json(side));
  put(zipName, zip);
  assert.equal(sha256(fs.readFileSync(path.join(out, zipName))), side.sha256);
  console.log(zipName, side.bytes, side.sha256, 'verified', side.entries);
};
