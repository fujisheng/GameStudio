# GameStudio 七大主流游戏画风 Style DNA 词典（L2 参考）

| 画风 ID | 核心特征 | 禁忌 Anti-Patterns | Unity URP 建议 |
| :--- | :--- | :--- | :--- |
| `pixel_art` | 固定 PPU、1px 深色轮廓、受限 32 色盘、可控抖动 | 混像素(Mixels)、双线性模糊 | Point Filter, Compression=None |
| `anime_cel` | 2-3 阶明暗带、冷暗暖亮、清脆边缘光 | 脏灰暗部、廉价紫蓝霓虹 | ACES, Bloom Thresh=0.95 |
| `stylized_handpainted` | 概括体块、明度梯度、手绘笔触 | 写实毛孔噪点、照片拼贴 | ACES, Trilinear |
| `low_poly` | 硬面法线、干净剪影、大气雾效 | 高频脏旧贴图、过杂微细节 | Neutral, Bloom=0.18 |
| `dark_fantasy` | 低明度高对比、局部暖色视觉锚点、做旧金属石材 | 糖果高饱和、全局全亮 | ACES, Bloom Thresh=0.90 |
| `photoreal_pbr` | 30-240 sRGB Albedo、物理金属/粗糙度分离 | 纯黑 Albedo、卡通描边 | ACES, Bloom Thresh=1.15 |
| `scifi_vector` | 硬表面倒角、功能性排版、克制强调色 | 泛滥紫粉赛博渐变、炫光堆砌 | Neutral, Bloom Thresh=1.00 |
