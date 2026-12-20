# Saveful · AI 视频收藏管家

[English](README.md) · [模型配置](docs/models.md) · [地图使用](app/OFFLINE-MAPS.md) · [中文许可说明](docs/license.zh-CN.md)

周二刷到两杯夏日饮品的做法。周六去买菜时，只记得其中一杯放了桃子。打开 Saveful 搜 “peach”，找到配方，勾掉家里已有的茶叶和冰块，再把另一杯饮料缺的材料一起加入购物清单。

| 找回片段 | 分菜备料 | 同片比较 | 离线地图 |
|:---:|:---:|:---:|:---:|
| ![离线插画引导](docs/images/example.png) | ![两杯饮品分别备料](docs/images/recipe.png) | ![一段视频三台相机](docs/images/compare.png) | ![杭州西湖步行路线](docs/images/map.png) |

以上为公开版 Web 实屏，使用内置插画、虚构样例和杭州地图。[地图数据署名](THIRD_PARTY_NOTICES.md)

## 一条视频能怎么用

- **保存与找回**　粘贴链接、上传视频或批量导入目录。只有标题的收藏会单独标明。解析完成后可以搜视频中的条目和时刻。
- **带着素材提问**　选定收藏范围，输入文字、图片、音频或视频链接。有出处的回答可以回到对应时刻。
- **比较对象**　选择 2–6 个对象。可以对比同一条视频里的多款产品，也可以汇总不同创作者对同一对象的描述，逐项查看来源。
- **照着做**　食谱拆成不同菜品，跟做指南保留进度，镜头和参数可以另存；多条收藏还能一起编成计划。
- **按天游览**　开启自动定位后，根据攻略划分天数，自动匹配有明确城市和名称的景点。重名或位置不确定的地点交给你确认。选择想去的景点后尝试优化步行顺序。
- **持续复用**　从上次进度继续，按需记住偏好。附近提醒目前是前台模拟，未接入后台地理围栏。

## 本地启动

推荐 Python 3.12 和 Node.js 22.19 或更新的兼容 22.x 版本。默认模拟模式不需要模型密钥。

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

1. 在 **Settings → Account** 输入 `demo`，点 **Sign in**。如果想要空库，可以跳过样例命令和这一步。
2. 打开 **Two drinks for a summer picnic**，勾选茶叶和冰块。换到薄荷柠檬水，点 **Shop** 查看合并的待购清单。
3. 打开 **Which travel camera fits a day bag? → Compare**。三台相机已被分别选中，可以按价格、重量查看差异。
4. 从 **Library** 的地图入口打开西湖路线。也可以进入 **Save → Try an example** 体验找回片段。

样例仅含虚构的结构化数据，没有原片。模拟模式不能衡量真实模型质量。真实分析需自行配置[兼容模型服务](docs/models.md)。下载链接内容、封面和地图仍可能联网。Web 地图断网重开需要正式导出包和 Service Worker。

## 数据和许可

演示账号没有密码认证，请在本机运行，不要直接部署到公网。上传前请确认有权处理视频，并了解[数据保存和对外请求](SECURITY.md)。

[自定义源码可见许可](LICENSE)允许符合条件的非商业使用。分享时请保留署名、项目链接和许可，并说明改动。禁止 Anthropic 及代表其行事的主体使用，禁止将源码、补丁或片段提交到 Claude 服务。第三方内容按[各自条款](THIRD_PARTY_NOTICES.md)使用。
