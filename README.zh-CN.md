# Saveful · AI 视频收藏管家

[English](README.md) · [观看路演](https://jaysaly-cn.github.io/Saveful/?lang=zh) · [本地启动](#本地启动) · [模型配置](docs/models.md) · [中文许可说明](docs/license.zh-CN.md)

**只记得视频里的一步，也能找回那几秒。** Saveful 是一款本地优先的视频收藏工具。粘贴链接或上传视频后，你可以搜索片段、带着截图提问，还能把几条收藏整理成购物清单或旅行计划。

[![点击观看 1 分 17 秒路演。用截图问橙咖配方，找到浓缩咖啡的用量和教程里的对应时刻。](docs/images/roadshow-zh.jpg)](https://jaysaly-cn.github.io/Saveful/?lang=zh)

**[播放四段路演精选](https://jaysaly-cn.github.io/Saveful/?lang=zh)** · 1 分 17 秒 · 画面含中文字幕，可静音观看 · [MP4 原片](https://jaysaly-cn.github.io/Saveful/saveful.mp4)

| 点击跳到片段 | 看看 Saveful 怎么帮忙 |
| --- | --- |
| [0:00 · 给妈妈买一束花](https://jaysaly-cn.github.io/Saveful/?lang=zh#flowers) | 把花束照片、店址和备注存到一起。锁屏通知是**概念演示**，公开版仅在前台模拟附近提醒。 |
| [0:20 · 橙咖还差哪一步](https://jaysaly-cn.github.io/Saveful/?lang=zh#espresso) | 用截图问“接下来加多少浓缩？”Saveful 找到答案 **30 克**，还能带你回到原教程的**第 8 秒**核对。 |
| [0:38 · 陪爸爸选手机](https://jaysaly-cn.github.io/Saveful/?lang=zh#phones) | 把两条测评里的三款手机放在一起比，点开出处，回看爸爸最关心的屏幕和续航。 |
| [0:58 · 找回拉花教程](https://jaysaly-cn.github.io/Saveful/?lang=zh#latte) | 开启偏好学习后，刚比完两杯拿铁的配方，以前存过的拉花教程又出现在推荐里。 |

## 公开版可以直接体验什么

路演使用早期版本录屏和模拟场景。[在本机启动样例库](#本地启动)后，**无需模型密钥**就能体验图中的四个示例。想分析自己的视频，可以[配置兼容模型](docs/models.md)。

| 找回片段 | 合并饮品清单 | 对比三台相机 | 漫步西湖 |
|:---:|:---:|:---:|:---:|
| ![离线插画引导](docs/images/example.png) | ![两杯饮品分别备料](docs/images/recipe.png) | ![一段视频三台相机](docs/images/compare.png) | ![杭州西湖步行路线](docs/images/map.png) |

截图来自公开版 Web，使用内置插画、虚构样例和[杭州离线地图](THIRD_PARTY_NOTICES.md)。

- **忘了标题，也能搜细节。** 单条保存或批量导入链接，只有标题的收藏会单独标明。解析完成后可以搜索片段，或带着图片、音频、视频链接提问。有出处的回答可以回到对应时刻。
- **选购前，核对每个说法。** 一次对比 2–6 个对象，既能比较同一条视频中的不同型号，也能汇总不同创作者对同一型号的描述，逐项查看来源。
- **做到一半，下次接着来。** 勾掉已有食材，继续上次的跟做步骤，或把多条收藏编成计划。出游时可以按天整理景点，确认重名地点，再尝试缩短步行路线。

## 本地启动

Saveful 使用 Expo、FastAPI 和 SQLite。推荐 Python 3.12 和 Node.js 22.19 或更新的兼容 22.x 版本。

```sh
git clone https://github.com/Jaysaly-cn/Saveful.git
cd Saveful/backend
python -m venv .venv
```

Windows PowerShell 使用 `.\.venv\Scripts\Activate.ps1` 激活环境，macOS 和 Linux 使用 `source .venv/bin/activate`。然后在同一个终端执行

```sh
python -m pip install -r requirements.txt
python -m scripts.demo
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

另开终端，从仓库根目录启动前端

```sh
cd app
npm ci
npm run web -- --localhost
```

打开 Expo 输出的本机地址。若首页无法加载，先查[后端状态](http://127.0.0.1:8000/api/health)。

## 第一次体验

1. 在 **Settings → Account** 展开个人资料，在 **Library** 一栏输入 `demo`，点 **Sign in**。如果想要空库，可以跳过样例命令和这一步。
2. 打开 **Two drinks for a summer picnic**，勾选茶叶和冰块。换到薄荷柠檬水，点 **Shop** 查看合并的待购清单。
3. 打开 **Which travel camera fits a day bag? → Compare**。三台相机已被分别选中，可以按价格、重量查看差异。
4. 从 **Library** 的地图入口打开西湖路线。也可以进入 **Save → Try an example** 体验找回片段。

样例仅含虚构的结构化数据，没有原片。模拟模式不能衡量真实模型质量。下载链接内容、封面和地图仍可能联网。[Web 地图](app/OFFLINE-MAPS.md)断网重开需要正式导出包和 Service Worker。

## 用自己的模型分析视频

在运行后端的电脑上打开 **Settings → AI models → My models**，填写服务地址、密钥和模型名称。视频理解可以单独配置服务和密钥。点 **Test models** 测试，确认后点 **Save settings**，无需改代码或重启。[查看图文设置指南](docs/models.md#中文速查)

模型配置对这台后端上的所有资料库生效。界面输入的密钥以**明文**保存在后端电脑的本地文件中，请只在可信设备上使用。

## 数据和许可

演示账号没有密码认证，请在本机运行，不要直接部署到公网。上传前请确认有权处理视频，并了解[数据保存和对外请求](SECURITY.md)。

[自定义源码可见许可](LICENSE)允许符合条件的非商业使用。分享时请保留署名、项目链接和许可，并说明改动。禁止 Anthropic 及代表其行事的主体使用，禁止将源码、补丁或片段提交到 Claude 服务。第三方内容按[各自条款](THIRD_PARTY_NOTICES.md)使用。
