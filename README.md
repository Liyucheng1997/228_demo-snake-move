# 蛇类三维图鉴 · Snakes 3D

用代码从零建模的 8 种蛇。没有任何外部模型或贴图：头骨、鳞片、眼睛、栖息地全部由程序生成，镜头可以一直推到能看清虹膜纤维和每一枚鳞片的纵棱。

![Three.js](https://img.shields.io/badge/Three.js-r170-black) ![version](https://img.shields.io/badge/version-2.0-green) ![license](https://img.shields.io/badge/license-MIT-blue)

![菱斑响尾蛇](docs/rattlesnake.jpg)

| | |
|---|---|
| ![兜帽](docs/cobra.jpg) 眼镜蛇展开兜帽 | ![鳞片](docs/scales.jpg) 缅甸蟒的背鳞 |
| ![骨骼](docs/skeleton.jpg) 骨骼视图 | ![海蛇](docs/ocean.jpg) 青环海蛇与水下焦散 |

![8 个物种](docs/species.jpg)

## 使用

双击 `index.html` 即可，**离线可用**（Three.js 已打包在 `vendor/`）。也可以起本地服务器：

```bash
python -m http.server 8765 --bind 127.0.0.1
```

用 `?sp=python` 指定初始物种：`python` `cobra` `rattlesnake` `sidewinder` `corn` `bamboo` `krait` `seasnake`。

| 操作 | |
|---|---|
| 拖拽 / 滚轮 / 右键 | 旋转 / 缩放 / 平移 |
| `1`–`7` | 全身、头部、正面、眼睛、头顶、鳞片、尾部 |
| `H` | 隐藏界面 |
| `P` | 高清截图 |

左侧面板还可以切换行为、运动方式、骨骼 / 内脏 / 红外视图、影棚、画质，以及**导出 GLB 模型**（鳞片会烘焙成颜色与法线贴图，可直接用于 Blender、Unity）。

## 物种

| 物种 | 科 | 栖息地 | 建模要点与特色行为 |
|---|---|---|---|
| 缅甸蟒 *Python bivittatus* | 蟒科 | 森林 | 方吻厚唇、唇窝、55 行细鳞与虹彩、残留后肢“距”；直线潜行、绞杀、颤抖孵卵 |
| 眼镜蛇 *Naja naja* | 眼镜蛇科 | 森林 | 颈肋撑开的兜帽与“眼镜”斑、腹面黑横带、前沟牙；竖身展帽 |
| 菱斑响尾蛇 *Crotalus atrox* | 蝰科 | 沙漠 | 平顶三角头、眶上嵴、颊窝、折叠管牙、8 节响环；咬后追踪、群聚冬眠 |
| 角响尾蛇 *Crotalus cerastes* | 蝰科 | 沙漠 | 眶上角；侧进运动留下 J 形足迹、埋沙伏击 |
| 玉米蛇 *Pantherophis guttatus* | 游蛇科 | 森林 | 流线型头、九大头盾、鞍斑与格纹腹鳞；振尾拟态 |
| 竹叶青 *Trimeresurus stejnegeri* | 蝰科 | 竹林 | 细颈长吻、红眼竖瞳、红白侧纹；栖枝、尾部诱捕 |
| 银环蛇 *Bungarus multicinctus* | 眼镜蛇科 | 森林（夜） | 三角形体截面、扩大的六角形脊鳞；藏头翘尾 |
| 青环海蛇 *Hydrophis cyanocinctus* | 海蛇亚科 | 海洋 | 小头、桨状尾；游泳、上浮换气、捕食鳗鱼 |

每种蛇都有吐信、捕食、防御、晒太阳、蜕皮、冬眠、繁殖的完整演示，带分阶段讲解。

## 建模方法

- **头部**（`js/head.js`）：由背中线、吻棱、颊部、唇线、下颌等解剖轮廓线逐截面放样，再沿法线雕出眼窝、眶上嵴、毒腺、鼻孔、颊窝与唇窝。头盾和小鳞是布在三维表面上的“线段种子”，按加权 Voronoi 划分后在 GPU 上烘焙。
- **体鳞**（`js/skinshader.js`）：不用鳞片贴图。片元着色器直接解析求出每一枚覆瓦状鳞片的轮廓、翘起、纵棱和鳞缝，分辨率不受限制；鳞行数和腹鳞数取自真实物种。皮肤被撑开时（兜帽、吞咽）鳞片大小不变、间距变大，露出鳞间皮肤。
- **眼睛**：角膜折射到后方的虹膜平面，侧看有纵深；瞳孔随昼夜缩放，蜕皮前变成“蓝眼”。
- **口腔**：腭穹、牙龈嵴、钩状齿、牙鞘与可折叠毒牙；张口时颌关节处皮肤渐变弯折，嘴角有弹性皮膜。
- **解剖视图**：头骨由脑颅、额骨、上颌骨、翼骨、方骨、下颌等分块建模，蝰蛇的上颌骨短而可转动。
- **环境**（`js/nature.js`）：地面、岩石、树皮在世界坐标里逐像素生成，没有贴图重复；足迹是沙面的真实凹陷；阳光带林冠光斑，水下是焦散。
- **渲染**（`js/render.js`）：HDR、环境遮蔽、自动对焦的景深、辉光；三档画质，持续掉帧时自动降档。

## 代码结构

```
index.html          界面与样式
js/util.js          数学、噪声、协程辅助
js/species.js       8 个物种的形态参数、花纹函数与文案
js/skinshader.js    鳞片 / 头部 / 眼睛 / 口腔材质
js/head.js          头部雕刻、头盾划分与烘焙
js/skin.js          花纹图与腹鳞分布表
js/snake.js         身体放样、运动驱动器、骨骼与内脏
js/nature.js        自然材质、植被、天空
js/world.js         四种栖息地、影棚、冬眠洞穴、光照与粒子
js/render.js        后期管线与画质
js/behavior.js      各行为的“剧本”（生成器协程）
js/prey.js audio.js ui.js export.js main.js
tests/smoke.py      冒烟测试：8 个物种 × 全部行为与视图
tools/thumbs.py     重新生成物种卡片图
```

改动后运行 `python tests/smoke.py`（需要 `pip install playwright` 与本机 Chrome，约 1 分钟）。升级 Three.js 时运行 `npm install && npm run vendor`。

## License

MIT
