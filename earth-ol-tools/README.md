# Earth OL · 自然资产制作与校验工具

基于 Arbor Earth 4 与 Atlas Studio 2.0 的两个固定版本。本目录包含植物导出、移动网格、视图对照、来源核查和离线恢复工具。运行时使用 Node.js 24。已公开上游的原始代码和素材许可随源包保存。

## 重建公开源包与材质

在 `releases` 中执行 `npm ci --ignore-scripts`，然后执行 `node release.cjs ../artifacts/releases`。程序对照原始提交和各文件哈希，输出三个原始包和去重后的自然环境贴图包。详见[材质说明](releases/README.md)。

## 生成植物

在 `plants` 下执行以下命令。版本和 282 个上游条目在导出前校验。

```sh
npm ci --ignore-scripts
node source.mjs ../artifacts/releases/Arbor-Earth-source.zip
node export.mjs HD 1 1
node export.mjs Mobile 1 1
```

每个批次最多十个预设。最后一批为 6 个。其余批次依次将末尾两个数字改成相同批号，直至 16。按批次校验 ZIP、GLB 和清单，先将每批的归档存入持久存储并核验大小、SHA-256，再将该批标记为已备份。完整批次齐备后执行 `node proof.mjs` 和 `node verify.mjs`。详情见[植物说明](plants/README.md)。

## 从私有索引恢复

`node checkpoint.cjs ASSET_INDEX.json downloads` 检查下载目录及其子目录是否包含索引所列文件。可在结尾附上指定包名，仅检查所选文件。哈希不符或缺包返回非零退出码。

在本目录执行 `npm ci --ignore-scripts` 后，增加 `--restore <新目录>` 可解包到新位置。示例为 `node checkpoint.cjs ASSET_INDEX.json downloads --restore restored Arbor-Earth-source.zip Arbor-Mobile-01.zip`。下载目录和恢复目标须分开，恢复目标须不存在。

工具只处理本地路径与公开上游。私人索引、授权信息、作品、模型和工程快照应存入有权限控制的独立归档。生产批次使用只增不覆盖的版本快照。
