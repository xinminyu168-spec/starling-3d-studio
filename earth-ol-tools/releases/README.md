# 地球 OL · 发布包镜像与自然材质

在新电脑上安装 Node.js 24 和 npm。在本目录执行以下命令，最后一个参数可以换成目标目录。

```sh
npm ci --ignore-scripts
node release.cjs ../../../Output/EarthOL/releases
```

本工具保留原始 ZIP 字节。它会先检查目标目录内的同名文件，再检查本工作区的项目副本，缺少时再读取指定提交的公开文件。重复运行会校验已有版本。内容错误时程序会退出并保留问题文件，换用新的目标目录即可重新生成。工具不执行 Git 推送、云盘上传或自动部署。

## 可恢复内容

| 包名 | 来源与验证 |
| --- | --- |
| Arbor-Earth-source.zip | [Arbor Earth 4.0 发布提交](https://github.com/xinminyu168-spec/starling-3d-studio/commit/21c190905a4e41a4f18b984d6ff498a951dcbaa7) 的 282 项。原包内源码在 source 目录。 |
| Atlas-source.zip | [Atlas Studio 2.0 发布提交](https://github.com/xinminyu168-spec/starling-3d-studio/commit/48fc32983c3d5deeb723b921d07a0c92023f4dbb) 的 79 项。 |
| Atlas-Models.zip | 同一 Atlas 提交的 6 个交通航天 GLB、说明、许可和原验证记录。重新执行 glTF Validator 全文件检查。 |
| EarthOL-Nature-Materials-v1.zip | 从以上源码包回收并去重的 8 对 1K 自然材质和 2 张 2K HDR 环境贴图。解压后可直接打开 index.html 切换基础色与法线。 |

三份原始文件都要通过固定 Git 对象哈希、文件长度、ZIP 目录和所有条目 CRC 校验。工具同时写入每个 `.zip.json` 文件，记录包名、字节数、SHA-256 和资产表。交通模型的 triangles 统计已放置节点引用的三角面，uniqueMeshTriangles 按共享网格去重计算。静态交通主体没有场景、动画或灯光。

## 材质与恢复校验

- 在解压后的自然材质目录执行 `node verify.cjs`。该检查仅使用 Node.js 内置模块，逐个核对 18 张图片的字节数与 SHA-256。
- [Poly Haven](https://polyhaven.com/license) 原始素材以 CC0 发布。catalog.json 固定 2026-12-12 核查的上游作者和 MD5，名称及哈希可从每个资产对应的 `https://api.polyhaven.com/files/{id}` 与 `https://api.polyhaven.com/info/{id}` 复核。
- 索引按原始图像识别来源。Atlas 的 terrain-grass 与 Arbor 的 grass 匹配 [Rocky Terrain 02](https://polyhaven.com/a/rocky_terrain_02)，Arbor 的 loam 匹配 [Forest Ground 04](https://polyhaven.com/a/forest_ground_04)。
- 8 项跨包重复引用均保存在 manifest.json 的 sources 数组中。每份图像只保存一次。原始包的授权文件仍保留在各自压缩包内。

