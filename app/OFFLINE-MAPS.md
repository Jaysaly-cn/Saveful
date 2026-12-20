# Saveful 离线地图

从 Library 右上角的地图图标进入，也可以从旅行攻略的 Locate on offline map、地点条目的 Map 进入。Web 直达路径为 `/offline-map`。首次使用需要刷新到新版前端和后端。

## 自动分天与排路

单独保存攻略并完成解析后，后台会尝试定位有城市的公共地点并准备每日地图。旧收藏或批量解析的攻略在打开时补做。视频明确的天数优先，缺少依据时沿用上一个分组，默认从第一天开始。备选地点不自动加入。无需在每个景点上重新搜索。

- 在视频详情的 Daily routes 切换日期。Check places 把未能唯一匹配的地点排在前面。点名称可选候选、换关键词查找或输入 WGS84 坐标。可以取消不去的景点，已确认和勾选结果按用户和视频版本保留。
- 每天支持 1–12 个已定位地点。有至少三个点时自动尝试排路，固定首站、已到访和有时间约束的站点位置。只在步行服务核实更短后才更改显示顺序。Original order 可切回攻略次序。原视频行程仍可在 Video itinerary & visits 调整。没有可用步行路线或相邻两站直线距离达到 15 公里时只展示地点。
- 每天分别点 Save offline 将当前结果下载到本机。改动选点后可另存一份。自动排路不考虑交通班次、实时路况和营业时间。
- 后端默认开启自动查询，可在启动前设 `SAVEFUL_AUTO_ROUTES=0` 关闭新地点自动检索。模拟模型也不自动查询。自动查询将城市与地点名发给地名服务，选中的坐标用于步行距离矩阵与路线，底图按区域请求。请在部署前向用户说明数据流向。已生成的候选及路线缓存在服务端，用户手动搜索和下载的功能独立保留。

## 手动建图

1. 选 New map → From saves，从已解析的收藏选地点。也可从攻略按天选择，或手动输入地名加城市、WGS84 经纬度（纬度在前）。含明确坐标的部分地图链接可以直接粘贴。暂不解析短链和 GCJ-02 / BD-09 坐标。
2. 手动建图时，Find place 在用户提交搜索时发起查询。对照城市、地址和坐标，点加号确认。组合地点可以拆开查，重名时请人工核对。
3. 每张图支持同一区域的 1–12 个点，箭头调整先后。Save offline map 下载地图，按顺序请求步行路线。未找到可用路线时只显示地点。不同城市可分开保存。
4. 在 My maps 重开地图。可以拖动、缩放、点选站点、记录到访或删除下载。修改路线另存一份，新增地点和重新算路需要联网。地图到访记录与原攻略及 Plan 分开。视频换版后不会把旧标记自动绑定到新版。
5. Web 版在 localhost、127.0.0.1 或 HTTPS 上使用正式导出包，首次看到 Available offline 后可在同一浏览器同一来源直接重开 `/offline-map`。清除站点存储、切换账号或端口会影响可用性。地图页缓存不包含视频、API 响应或整套应用。回看原片需要连接服务。

## 部署与数据

- 安装 `app/package-lock.json` 和 `backend/requirements.txt` 中的依赖。客户端使用 react-native-svg。后端通过 mapbox-vector-tile 解码底图。静态站点需在 SPA 重写前提供 `/offline-map-sw.js`，类型为 JavaScript。桌面体验包的 preview.py 已配置。
- 搜索仅向 [Photon](https://github.com/komoot/photon) 发送当前查询。步行路线使用 [FOSSGIS 的 OSRM 步行服务](https://routing.openstreetmap.de/about.html)，仅发送选定的坐标。它们的公共实例用于低频试用。正式部署请配置 `SAVEFUL_PHOTON` 和 `SAVEFUL_WALK`，分别指向兼容的服务根地址和步行服务根地址。分布式部署应统一限流。
- 取图通过 [OpenFreeMap](https://openfreemap.org/) 的公开矢量服务，只按选定区域请求，每次最多 6 块，最多并行 4 个请求。下载结果在设备上按服务和用户保存，服务器进程内短期复用公共查询和图块。地点、路线覆盖与步行时间可能存在误差，未提供实时交通、GPS 导航、开放时间或无障碍保障。
- 地图数据 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)。矢量底图来自 OpenFreeMap、© [OpenMapTiles](https://openmaptiles.org/)。随附的杭州与伦敦地图数据包 `assets/hangzhou.json`、`assets/london.json` 以 ODbL 1.0 提供，含街道几何、标签、站点及路径。杭州地点经 Photon 查询，伦敦取自 OpenStreetMap 路网节点。路线由 OSRM 计算。
