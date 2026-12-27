# 雪痕是怎么形成的

`trajectory.js` 给自动书写的每一笔安排下落、减速、转向和抬起。手写直接使用采样到的位置、时间和可用的压力。`finger.js` 用带阻尼的弹簧驱动有侧倾的指腹，按时间和行程细分运动。每个接触点都读取当前表面，分开记录原雪层的下陷、压实损失和能继续移动的雪。被推出的雪依照运动方向向前和两侧搬运，局部陡坡会向低处滑塌。后续笔画可以再推走它。

同一片雪地上有松软区和黏结区。松雪更容易被压实，能留下较长的干净笔段。指腹在有黏结力的地方会带起表层的雪。转向、携带量超过局部承载能力或抬指时，聚起来的雪团会从一侧脱落。沟边缺少支撑的地方，尤其是两笔相交处，部分雪会滑回沟里。雪团的体积从原有雪量中扣除，露出雪面的部分才会向周围投影。

`snow.js` 生成雪层厚度、短而断续的扫痕、残雪块和环境投影。扫痕沿不同方向分布，去掉了产生同心纹的径向采样。斑驳雪面的边缘分布着露出的硬底、薄层和零散雪块。它们都有各自的剩余雪量，后续手势仍能推移这些残雪。指腹边缘会压实一圈更浅的雪，沟底的透光程度随余雪厚度和压实程度改变。

阳光和天空光分别计算。低角度的夕照会被雪堆挡住，背光处仍有偏冷的天光。蓝调里光源范围更大。光在相邻的覆雪位置间扩散，随后根据剩余雪量混入底色。生成器使用相对长度和时间步长，不提供经过标定的牛顿或毫米读数。

这是二维网格上的分层高度场，能在浏览器中局部更新。模型未解算三维雪粒的全部运动、融化、再冻结、复杂的手部关节或完整的光谱传输。手写和线条图案经过指尖模型。爪印和印刷、行楷等轮廓字形采用模板压印，回放时整块出现。个别字从系统字体提取骨架，笔顺可能与现实书写不同。

## 研究参考

- [Perovich，Light reflection and transmission by a temperate snow cover](https://www.cambridge.org/core/journals/journal-of-glaciology/article/light-reflection-and-transmission-by-a-temperate-snow-cover/846E2D56FD160E17ACC746867DD4A2F8) 在黑色平台上测量了不同厚度雪层的反射和透射。这里用剩余覆盖量决定底色的可见度。曲线按参考图调整，未套用实测厚度。
- [Warren，Optical properties of snow](https://agupubs.onlinelibrary.wiley.com/doi/10.1029/RG020i001p00067) 讨论雪的散射与云层对入射光的影响。程序分别处理天空光、方向光和局部遮挡，阴天使用较柔和的照明。
- [Stomakhin 等，A Material Point Method for Snow Simulation](https://alexey.stomakhin.com/research/siggraph2013_snow.pdf) 讨论雪的弹塑性和压实硬化。这里借鉴了压实后阻力改变的机制，采用网格近似，没有实现论文中的三维物质点法。

## 代码结构

- `src/physics` 负责接触求解、压实、雪团搬运与回落。
- `src/render` 负责雪面和光照、相机及高清导出。交互预览最大约 148 万像素。导出沿用当前的雪层高度和笔迹，在更细的网格上分块重算光照，长边通常为 2220 像素，总像素上限为 384 万。
- `src/writing` 负责字形、笔势、图案和排版。小画的笔画路径在 [doodles.js](../src/writing/doodles.js)，六套构图在 [illustrations.js](../src/writing/illustrations.js)。书写时会记下主题和随机种子，保证回放与预览一致。
- `src/ui` 负责交互、回放、样式和有容量上限的历史缓存。
- `src/app.html` 是页面模板。`scripts/build.cjs` 生成入口并复制独立的 JS 和 CSS。修改模板后请重新构建。Tabler Icons 的 MIT 许可随页面附带。

[返回项目首页](../README.md)
