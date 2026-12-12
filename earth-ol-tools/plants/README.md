# Earth OL · Arbor 植物库

156 个原始预设各有高清、移动近景和移动远景三款静态 GLB。单位为米，glTF 坐标系采用 Y 轴向上。每个模型都内嵌基础色、法线和 ORM，叶片使用透明裁切。草本和花卉使用交叉面片，树木与灌木另有树皮材质。

## 查找与使用

1. 在 PLANTS.csv 搜索中文、英文、学名、生境或编号。每行列出两个分包及三条 GLB 路径。PLANTS.json 还包含尺寸范围、校验值、来源和验证器版本。
2. 特写使用 Arbor-HD 分包。沙盘的 Near 与 Far 两档同存于 Arbor-Mobile 分包。相同 PL 编号共用种子和配方。落地时使用模型原有生长基点，个别叶片根部略低于地面。
3. 每个 ZIP 自带 manifest.json、授权声明以及按物种分类的 recipe.json 和 preview.webp。缩略图源于原版图鉴。Arbor-Proofs-v1.zip 的 16 张图使用实际 GLB 基础色、顶点颜色、透明裁切和简化光照绘制，每株三档使用相同机位和比例。
4. 三种 GLB 均用于静态实例化。风动、积雪、环境光照等需要由场景另行渲染。场景标签由原版图鉴提供，适合选材，缺少实测温湿度等参数。
5. 近景硬预算每株 3,000 三角面，远景 1,500。移动木本保留主干和一级分枝，按空间范围分组冠层，部分密集树种将多个叶片合成一簇。旅人蕉保留全部宽叶。个别细枝与稀疏冠层在贴近时可见缝隙，例如 PL009。沙盘实机帧率、具体屏幕占比的切换距离和 Blender 回读需在目标环境另测。

## 恢复已有分包

安装 Node.js 24，解压工具并进入工具目录，执行 `npm ci --ignore-scripts`。将 32 个 ZIP 及可选的 PLANTS.json、Arbor-Proofs-v1.zip 放入 `release/`，运行 `node verify.mjs`。验证器读取每个模型的实际数据和清单，核对 SHA-256、物种、GLB 结构、PBR 贴图、三角面预算和 glTF 验证结果，再重建 CSV、JSON 与各包旁的 .zip.json。已有汇总表时还核对归档文件哈希，校验失败即停止。

## 从源码重建

以下命令适用于独立工具目录。使用新的输出目录，以便保留此前云端版本。

```sh
npm ci --ignore-scripts
node source.mjs /path/to/Arbor-Earth-source.zip
node export.mjs HD 1 16
node export.mjs Mobile 1 16
node proof.mjs
node verify.mjs
```

- [上游原始源码包](https://github.com/xinminyu168-spec/starling-3d-studio/blob/21c190905a4e41a4f18b984d6ff498a951dcbaa7/arbor-earth/Arbor-Earth-source.zip) 固定至 21c1909。省略 source.mjs 的参数时会从固定 GitHub 提交读取。程序校验官方发布包的 SHA-256 和 282 项文件后解压至 vendor 子目录。无需运行上游的编辑器构建。
- 批次范围包含首尾，第 16 批为最后 6 款。单独重建某批可执行 `node export.mjs Mobile 10 10`。遇到已有完整分包和对应清单时，确认归档哈希后跳过。若缺少旁部清单，优先用全部分包执行 verify.mjs 恢复，或者在新目录重建。
- 可用环境变量 ARBOR_SOURCE 指定带有 src 和 editor 的已解压源码根目录，PLANT_OUTPUT 指定输出目录。工具位于原制作工程中且没有 vendor 时，优先读取工程既有的 Arbor 源码，并使用该工程的植物输出目录。
- 每个分包以临时文件写入、读回哈希一致后重命名。ZIP 与同名 .zip.json 同时存在表示本地可交付。云端上传和云端哈希验证由外层归档流程负责。重建时 PNG 编码和并发顺序可能改变二进制排列，应以各版本清单核验对应归档。
- proof.mjs 的图鉴使用系统字体，建议安装微软雅黑或 Noto Sans CJK SC。其软件投影便于检查静态轮廓和贴图，尚未模拟目标引擎的全部 PBR 光照。

## 来源

Arbor Earth 4.0 基于 ProcThreeTree，版权归 SamG-Coder 和贡献者所有，各模型包均保留上游 MIT 声明。依赖版本固定在 package-lock.json。请将许可说明与分发的素材一并保留。

