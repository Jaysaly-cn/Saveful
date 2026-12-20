"""Offline query analysis, candidate ranking and evidence for saved videos."""
import math
import os
import re
import unicodedata

from .ai.jsonutil import fmt_ts, to_seconds

_STOP = set("""
a an the of to in on for and or is was what where which how my i me that this it did do
saved save video videos are be with why who when meant any about there can you could would
please find show looking look remember recall saw seen watched watch clip clips one ones
some someone somebody something person people had has have from at by as just like think
maybe only had they he she his her their them we us out up then back again month week
yesterday before long ago recently earlier trying help want get give need does s m d don
said says talked talking mention mentioned explains explained part beginning ending
scene footage near end towards start finally
shown shows showing appears see really still also very kind another
thing stuff those these around during anyone moment section no not never without
""".split())
_NOISE = """
帮我找 找一下 搜一下 帮忙 找到 找找 想找 有没有 有一个 有个人 有个 有人 那个人 那个 那条 那段 那种 那部
这个 这条 这段 一个 一条 一段 哪个 哪条 哪段 哪里 哪儿 什么 怎么 之前 以前 上次 上个月 上周 昨天 最近
只记得 记得 好像 似乎 看到 看过 看了 收藏 保存 视频 片段 画面 镜头 博主 东西 里面 出现 关于 推荐
我 的 了 吗 呢 啊 在 把 着 是 和 里 有
开头 一开始 最开始 结尾 最后 快结束 说到 提到 讲到 说的 讲的 讲解 口播 字幕 那句 一下 时候
搜搜 搜索 请问 能不能 有点 印象中 好像是 那次 还记得 其中 一直 还有 然后 就是 应该 怎么样 为什么
那组 那套 这组 这套 那款 办法 方法 调到 调成 设为
""".split()

# Each row counts as one clue even if the query repeats it in another language.
_GROUPS = """
红色 红 red
橙色 橘色 orange
黄色 黄 yellow
绿色 绿 green
蓝色 蓝 blue
紫色 紫 purple violet
黑色 黑 black
白色 白 white
灰色 灰 gray grey
粉色 粉红色 pink
棕色 褐色 brown
银色 silver
金色 golden gold
猫 猫咪 小猫 cat cats kitten kitty
狗 狗狗 小狗 dog dogs puppy
杯子 水杯 茶杯 咖啡杯 杯 cup cups mug mugs
瓶子 水瓶 bottle bottles
雨伞 伞 umbrella umbrellas
背包 双肩包 backpack rucksack
包包 手提包 包 bag bags handbag
手机 smartphone phone cellphone
相机 摄像机 camera cameras
耳机 headphones earbuds earphones
电脑 笔记本电脑 computer laptop
衣服 衣裳 衣着 穿搭 clothes clothing outfit outfits garment garments
外套 夹克 jacket coat
衬衫 上衣 shirt
鞋子 鞋 shoes sneakers
窗户 车窗 窗 window windows
玻璃 glass
镜子 mirror
倒影 反射 反光 眩光 glare reflection reflections
火车 列车 train trains
地铁 subway metro
电车 有轨电车 tram streetcar
汽车 轿车 车 车辆 car cars sedan sedans vehicle vehicles
货车 卡车 truck trucks lorry
公交车 巴士 公共汽车 bus buses
摩托车 motorcycle motorbike
自行车 单车 bicycle bike
桌子 桌上 table desk
椅子 chair
门 door
海边 沙滩 beach
咖啡 coffee
餐厅 餐馆 restaurant
歌曲 歌 音乐 song music
拍摄 拍照 摄影 拍 shoot shoots shooting film filming photograph photographer photography photographic
快门 快门速度 shutter
光圈 aperture
风格 style styles
肤色
参数 数值 配置 parameter parameters values configuration
双指 两指
角标 小红点 红点 通知角标 badge badges
通知 消息提示 notification notifications
打翻 撞翻 碰倒 knock knocks knocked knocking spill spills spilled spilling
摔倒 跌倒 掉落 fall falls falling fell drop drops dropped
打开 开启 open opens opening opened
展开 撑开 unfold unfolds unfolding
关闭 关上 关掉 close closes closing closed
拿着 手持 举着 拿 握着 hold holds holding held
穿着 穿 戴着 戴 wear wears wearing wore
跑步 跑 run running runs
走路 行走 走 walk walks walking
跳跃 跳 jump jumping jumps
跳舞 舞蹈 dance dances dancing
切片 切开 切 cut cutting slice slicing chop chopping
搅拌 stir stirring mix mixing
倒入 倒水 pour pouring pours
旋转 转动 spin spins spinning rotate rotating
折叠 fold folding folded
安装 install installing setup
价格 价钱 多少钱 price cost costs
男人 男子 男生 man men male
女人 女子 女生 woman women female
小孩 孩子 儿童 child children kid kids
男孩 男童 boy boys
女孩 女童 girl girls
树 树木 大树 tree trees
道路 公路 马路 road street
草地 草坪 grass lawn
建筑 建筑物 大楼 building buildings
天空 sky
云朵 云层 云 cloud clouds
山峰 山顶 高山 山 mountain mountains peak
河流 河边 河 river
湖泊 湖面 湖 lake
海洋 大海 海面 ocean sea
海浪 浪花 waves wave
烟雾 浓烟 烟 smoke smoky
火焰 火光 大火 fire flames flame
石头 岩石 rock rocks
太阳 阳光 日光 sun sunlight sunshine
晴天 晴朗 sunny
太空 宇宙 space
地球 earth
星星 星空 stars star
飞机 aircraft airplane plane
船只 小船 船 轮船 渡轮 渡船 boat boats ship ships ferry ferries
前景 foreground
背景 布景 背景板 background backdrop backdrops
后面 后方 背后 behind
上方 上空 above
俯拍 顶拍 俯视 overhead top-down flat-lay
旁边 附近 beside nearby alongside
左边 左侧 向左 left
右边 右侧 向右 right
驶过 路过 经过 走过 passing passes pass passed
行驶 开车 驾驶 驶向 drive driving drives
飞行 飞过 飞翔 fly flies flying
冒出 升起 上升 rise rises rising
移动 移动着 move moving moves
游泳 游动 swim swims swimming
骑行 骑着 骑 ride riding rides cycling
追赶 追逐 追 chase chasing chases chased
推开 推动 推 push pushes pushing pushed
拉开 拉动 拉 pull pulls pulling pulled
放入 放进 放了 placed placing put putting
加入 添加 加入了 add adds adding
煮沸 烧开 沸腾 boil boiling
烘烤 烤制 烘焙 bake baking roast roasting
预热 preheat preheating
加热 heat heating
温度 temperature
面粉 flour
鸡蛋 蛋液 egg eggs
牛奶 milk
黄油 butter
食盐 盐 salt
白糖 砂糖 糖 sugar
清水 水 water
水果 fruit fruits
碗 饭碗 bowl bowls
酸奶 yogurt yoghurt
莓果 berries berry
草莓 strawberry strawberries
芒果 mango mangoes
面团 dough
烤箱 oven
锅底 平底锅 锅 pan pot
步骤 step steps
训练 锻炼 练习 exercise workout training
深蹲 squat squats squatting
篮球 basketball
运球 dribble dribbling dribbles
上篮 layup layups
扣篮 灌篮 dunk dunking dunks
足球 soccer football
网球 tennis
瑜伽 yoga
徒步 hiking hike
露营 camping campsite
旅行 旅游 travel trip
食谱 菜谱 recipe recipes
剪辑 editing
构图 composition framing
收纳 storage organizing
评测 测评 review reviews
呼吸 breathe breathing
重量 体重 weight
尺寸 大小 size
长度 length
宽度 宽 width wide
高度 高度为 height tall
深度 水深 深 depth deep
距离 distance
千克 公斤 kg kilograms kilogram
克 grams gram g
毫升 ml milliliters
厘米 公分 cm centimeters
公里 千米 km kilometers
英尺 feet foot ft
分钟 分鐘 minute minutes mins
秒钟 秒 second seconds sec secs s
小时 hour hours
摄氏度 度 degrees degree celsius
电池 电量 battery batteries
充电 charge charging
屏幕 显示屏 screen display
按钮 按键 button buttons
点击 点按 click clicking tap tapping
选择 选中 select choose selecting
设置 settings
下载 download downloading
对比 比较 compare comparison comparing
便宜 便宜的 cheaper cheap
酒店 旅馆 hotel
车站 站台 station platform
机场 airport
门票 车票 票 ticket tickets
地图 map
地址 address
人行道 sidewalk pavement
路口 路口处 intersection crossing
站立 站着 standing stands
坐下 坐着 seated sitting sits
回头 转身 turning turns turned
蹲下 蹲着 crouch crouches crouching
拿起 捡起 拾起 提起 lift lifted lifting lifts
放下 搁下 降下 lower lowering lowers lowered
抬高 升高 调高 raise raised raising raises
增加 增大 提高 increase increases increasing increased
减少 减小 降低 调低 decrease decreases decreasing reduce reduces reducing
进入 走进 进去 进门 enter enters entering entered
离开 走出 出去 出门 出发 exit exits exiting leave leaves leaving depart departs departing
插入 插上 insert inserts inserting
拔掉 拔出 取下 拆下 remove removes removing removed unplug unplugging
连接 连上 connect connects connecting connected
断开 断掉 disconnect disconnecting disconnected
顺时针 clockwise
逆时针 反时针 counterclockwise anticlockwise
倒退 后退 backwards backward
向前 前进 forward forwards
抬起 举起 举高 hoist hoisting
帽子 帽 hat hats cap
围巾 scarf
裤子 长裤 pants trousers jeans
裙子 连衣裙 dress skirt
眼镜 眼鏡 glasses eyeglasses spectacles
灯光 灯 台灯 光线 光照 lamp lamps light lights lighting
墙面 墙壁 墙 wall walls
地面 地板 floor ground
圆形 圆圈 circle circular round
方形 正方形 square
长方形 矩形 rectangle rectangular
箱子 纸箱 箱 box boxes carton cartons
行李 行李箱 suitcase luggage baggage
柜子 储物柜 寄存柜 locker lockers cabinet
书本 书 book books
书架 shelf bookshelf
钥匙 key keys
桥 桥梁 bridge
港口 码头 港 port harbor harbour pier dock terminal
北边 北面 北 north northern
南边 南面 南 south southern
西边 西面 西 west western
东边 东面 东 east eastern
末班 最后一班 last final
首班 第一班 first
返程 回程 返回 归还 退还 返还 交还 还给 return returned returning
租用 租借 租 rent rental renting hire
支付 付钱 付款 缴纳 交钱 pay pays paid paying payment
退款 退钱 退费 退回 退 拿回 取回 refund refunds refunded reimbursement
押金 保证金 deposit deposits
收费 计费 费用 费率 fee fees fare rate billing billed
回收 回收站 recycle recycling recycled
垃圾 废物 trash waste garbage
地下室 地库 basement underground
车库 停车场 garage parking
麦克风 话筒 麦 microphone microphones mic
录音 录制 record recording recorded
噪声 噪音 杂音 noise
布料 面料 fabric cloth
缝合 缝制 缝纫 sew sewing stitch stitching
内衬 里衬 衬里 lining liner
边缘 底边 edge hem
保留 留出 留下 keep keeping kept
缝隙 缺口 开口 返口 gap hole
里侧 内部 inside interior
翻面 翻转 反转 flip flipping reverse
电话 通话 打电话 call calls calling
做饭 烹饪 炒菜 下厨 cook cooking cooks
头巾 头饰 headscarf hijab
降噪 消噪 cancellation cancelling
基础款 基础版 基本款 basic standard
听见 听到 hear hearing
播报 报站 广播 announcement announcements
存放 寄存 存包 storage store storing
棉被 毛毯 毯子 blanket blankets
纸板 硬纸板 cardboard
压平 折平 flatten flattened flattening
避免 防止 避开 avoid avoiding prevent preventing
消除 清除 去除 清空 去掉 消掉 eliminate eliminating clear clearing dismiss
"""
_ALIASES = {w: tuple(line.split()) for line in _GROUPS.splitlines() for w in line.split()}
_PHRASES = {
    "打开": ("turn on", "turns on", "turning on", "turned on", "switch on", "switches on"),
    "关闭": ("turn off", "turns off", "turning off", "turned off", "switch off", "switches off"),
    "拿起": ("pick up", "picks up", "picked up", "picking up"),
    "放下": ("put down", "puts down", "putting down", "set down", "sets down"),
    "插入": ("plug in", "plugs in", "plugged in", "plugging in"),
    "拔掉": ("take off", "takes off", "taking off", "pull out", "pulls out"),
    "穿着": ("put on", "puts on", "putting on"),
    "拿回": ("get back", "getting back", "got back"),
    "翻面": ("inside out", "upside down", "flip over", "turn over"),
    "开口": ("an opening", "the opening"),
    "肤色": ("skin tone", "skin tones", "skin color", "skin colour"),
    "双指": ("two-finger", "two fingers"),
    "俯拍": ("top down", "flat lay", "from above"),
}
for _key, _phrases in _PHRASES.items():
    _group = _ALIASES[_key] + _phrases
    _ALIASES.update(dict.fromkeys(_group, _group))
_PHRASE = re.compile(r"\b(?:" + "|".join(p for phrases in _PHRASES.values() for p in phrases) + r")\b")
_COLORS = {alias for w in "红 黄 蓝 绿 橙色 紫 黑 白 灰 粉色 棕色 银色 金色".split() for alias in _ALIASES[w]}
_WEAK = _COLORS | {alias for w in "男人 女人 小孩 背景 前景 上方 后面 旁边 左边 右边 北 南 东 西 训练 步骤".split()
                   for alias in _ALIASES[w]}
_CONTEXT = {alias for w in ("手机", "相机", "电脑", "拍摄", "消除", "放入", "参数") for alias in _ALIASES[w]}
_NEGATED = re.compile(r"(?:\b(?:not|never|without|no|don't|doesn't|didn't)\s+(?:to\s+)?"
                      r"|(?:不是|不要|没有|并未|别|未|不)(?:再|去|要)?)$")
_CLAUSE = re.compile(r"[.!?。！？;；\n]")
_ACTOR = r"(?:猫咪?|小猫|小狗|狗狗?|男孩|女孩|男人|女人|男子|女子|小孩|孩子)"
_PASSIVE = re.compile(rf"({_ACTOR})被(?:一只|一个)?({_ACTOR})(追赶|追逐|追|推开|推|拉)")
_PASSIVE_EN = re.compile(r"\b([a-z]+) (?:(?:is|are|was|were|being) )?(chased|pushed|pulled) by "
                         r"(?:(?:the|an?) )?([a-z]+)\b")
_BA = re.compile(r"把([^，。！？,.\s]{1,10}?)(拿起|放下|打开|关闭|关上|推开|放进|放入|取下|拔掉|插入|举起|抬起)")


def _active_order(text):
    # Reorder only for proximity scoring. Keep the displayed and indexed words intact.
    text = _PASSIVE.sub(r"\2\3\1", text)
    text = _PASSIVE_EN.sub(r"\3 \2 \1", text)
    return _BA.sub(r"\2\1", text)


_CJK = r"[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]"
# A short alias inside another known word is not independent evidence.
_SHORT = {}
for _word in _ALIASES:
    if len(_word) == 1 and not _word.isascii():
        _others = [w for w in _ALIASES if _word in w and _ALIASES[w] != _ALIASES[_word]]
        _SHORT[_word] = ("".join(f"(?<!{w[:-1]})" for w in _others if w.endswith(_word))
                         + _word + "".join(f"(?!{w[1:]})" for w in _others if w.startswith(_word)))
_SHORT.update({"包": r"包(?!括|含|装|围)", "白": r"(?<!明)白(?!天|糖)"})
_SPLIT = re.compile("(" + "|".join(sorted(
    [w for w in _ALIASES if not w.isascii()] + _NOISE, key=len, reverse=True)) + ")")
_CLOCK = re.compile(r"(?<!\d)(?:\d{1,2}:)?\d{1,3}:[0-5]\d(?!\d)")
_EARLY = re.compile(r"开头|最开始|一开始|\b(?:beginning|start of)\b")
_LATE = re.compile(r"结尾|最后|快结束|\b(?:at the end|near the end|ending|finally)\b")
_DIGITS = "零一二三四五六七八九"
_UNITS = {alias for unit in "克 千克 毫升 厘米 公里 英尺 分钟 秒 小时 摄氏度".split() for alias in _ALIASES[unit]}
_JOIN = r"\s*[-‐‑–]?\s*"
_UNIT = "(?:" + "|".join(sorted(_UNITS, key=len, reverse=True)) + ")(?![a-z])"
_INTEGER = r"(?:[0-9]{1,4}|[零一二两三四五六七八九十百千]{1,8})"
_AMOUNT = re.compile(rf"(?<![\d./⁄])({_INTEGER}){_JOIN}({_UNIT})")
_FRACTION = re.compile(
    rf"(?<![\d./⁄])(?:([0-9]{{1,4}})\s*[/⁄]\s*([0-9]{{1,4}})|({_INTEGER})\s*分之\s*({_INTEGER}))"
    rf"(?!\d)(?:\s*({_UNIT}))?")


def _spoken_number(n):
    """Standard Mandarin integers in a quantity, e.g. 105 → 一百零五."""
    if n < 10:
        return _DIGITS[n]
    scale, name = (1000, "千") if n >= 1000 else (100, "百") if n >= 100 else (10, "十")
    head, rest = divmod(n, scale)
    prefix = ("" if 10 <= n < 20 else _DIGITS[head]) + name
    if not rest:
        return prefix
    tail = _spoken_number(rest)
    if 10 <= rest < 20:
        tail = "一" + tail
    return prefix + ("零" if rest < scale // 10 else "") + tail


def _number_variants(raw):
    if raw.isascii():
        n = int(raw)
    else:
        n = digit = 0
        for ch in raw.replace("两", "二"):
            if ch in _DIGITS:
                digit = _DIGITS.index(ch)
            else:
                n += (digit or 1) * {"十": 10, "百": 100, "千": 1000}[ch]
                digit = 0
        n += digit
    if n > 9999:
        return (raw,)
    spoken = _spoken_number(n)
    if not raw.isascii() and raw.replace("两", "二") != spoken:
        return (raw,)
    return (str(n), spoken, "两") if n == 2 else (str(n), spoken)


def _windows(text):
    """Overlap so clues at a cut can still appear together in one returned excerpt."""
    if len(text) <= 240:
        yield text
        return
    for start in range(0, len(text), 120):
        yield ("…" if start else "") + text[start:start+240] + ("…" if start+240 < len(text) else "")
        if start + 240 >= len(text):
            break


def _normalize(s):
    text = unicodedata.normalize("NFKC", s or "").casefold()
    # Keep the reranker consistent with unicode61's Latin diacritic folding.
    if re.search(r"[\u00c0-\u024f]", text):
        text = re.sub(r"[\u00c0-\u024f]", lambda m: unicodedata.normalize("NFD", m[0])[0], text)
    return text


def _tokens(q):
    for word in re.findall(rf"\d+/\d+[a-z]*|{_CJK}+|[^\W_\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+", q):
        if not re.match(_CJK, word):
            if word not in _STOP and (len(word) > 1 or word.isdigit() or word in _UNITS):
                yield word
            continue
        for part in _SPLIT.split(word):
            if part and part not in _NOISE and (len(part) > 1 or part in _ALIASES or part == word):
                yield part


class Query:
    def __init__(self, q):
        q = _normalize(q[:1024])
        clock = _CLOCK.search(q)
        self.at = to_seconds(clock[0]) if clock else None
        self.direction = 1 if _LATE.search(q) else -1 if _EARLY.search(q) else 0
        self.groups = []
        seen = set()
        numbers, units, fractions = {}, {}, {}

        def split_fraction(m):
            # One clue for a complete measurement, never separate votes for
            # numerator, denominator and unit. FTS only supplies candidates.
            num = _number_variants(m[1] or m[4])
            den = _number_variants(m[2] or m[3])
            if not num[0].isdigit() or not den[0].isdigit() or den[0] == "0":
                return " "
            suffixes = _ALIASES[m[5]] if m[5] else ()
            label = f"{num[0]}/{den[0]}" + next((s for s in suffixes if s.isascii()), "")
            spoken = rf"(?:{'|'.join(den)})\s*分之\s*(?:{'|'.join(num)})"
            slash = rf"{num[0]}\s*[/⁄]\s*{den[0]}"
            suffix = rf"\s*(?:{'|'.join(suffixes)})(?![a-z])" if suffixes else ""
            fractions[label] = (rf"(?<![.\d/⁄零一二两三四五六七八九十百千])(?:{slash}|{spoken})"
                                rf"(?!\d|[.]\d){suffix}")
            numbers[label] = (den[0], "分之")
            return f" {label} "

        def split_amount(m):
            variants = _number_variants(m[1])
            numbers[variants[0]] = variants
            units.setdefault(variants[0], set()).update(_ALIASES[m[2]])
            return f" {variants[0]} {m[2]} "

        q = _FRACTION.sub(split_fraction, _CLOCK.sub(" ", q))
        q = _active_order(_AMOUNT.sub(split_amount, q))
        q = re.sub(r"\blast (?=month\b|week\b|year\b|night\b|time\b)", "", q)
        q = _PHRASE.sub(lambda m: _ALIASES[m[0]][0], q)
        for word in _tokens(q):
            aliases = numbers.get(word) or _ALIASES.get(word, (word,))
            if aliases in seen:
                continue
            seen.add(aliases)
            variants = list(dict.fromkeys((word, *aliases)))
            if len(word) >= 4 and re.match(_CJK, word) and word not in _ALIASES:
                variants.extend(word[i:i+2] for i in range(min(len(word)-1, 12)))
            self.groups.append(variants)
            if len(self.groups) == 20:
                break
        self.terms = [w for group in self.groups for w in group]
        self.weak = {i for i, group in enumerate(self.groups) if group[0] in _WEAK}
        self.context = {i for i, group in enumerate(self.groups) if group[0] in _CONTEXT}
        # In a multi-clue query, a generic verb or device on its own does
        # not identify a moment. Never discard a query made only of context.
        self.anchors = set()
        if self.context and len(self.groups) >= 3:
            self.anchors = set(range(len(self.groups))) - self.context - self.weak
        self.negated = set()
        self.phrase = " ".join(g[0] for g in self.groups)
        self.patterns = []
        for group in self.groups:
            # Short English words need boundaries (red/credit, cat/catalog).
            parts = []
            for word in sorted(group, key=len, reverse=True):
                pattern = _SHORT.get(word, re.escape(word))
                if group[0] in fractions:
                    parts.append(fractions[group[0]])
                    break
                if group[0] in numbers:
                    # Don't pair a number from one measurement with a different unit elsewhere.
                    suffix = "|".join(sorted(units[group[0]], key=len, reverse=True))
                    pattern = r"(?<![.\d零一二两三四五六七八九十百千])" + pattern + rf"(?={_JOIN}(?:{suffix})(?![a-z]))"
                elif word.isascii():
                    if word.isdigit():
                        pattern = r"(?<!\d)" + pattern + r"(?!\d)"
                    else:
                        suffix = r"(?![a-z])" if len(word) <= 3 or word in _ALIASES else ""
                        pattern = r"(?<![a-z])" + pattern + suffix
                parts.append(pattern)
            self.patterns.append(re.compile("|".join(parts)))
            first = self.patterns[-1].search(q)
            if first and _NEGATED.search(q[max(0, first.start()-20):first.start()]):
                self.negated.add(len(self.patterns)-1)

        self.amounts = {i for i, g in enumerate(self.groups) if g[0] in numbers}
        self.dimensions = {i for i, g in enumerate(self.groups) if g[0] in _ALIASES
                           and _ALIASES[g[0]][0] in ("长度", "宽度", "深度", "高度")}
        self.focus = bool(self.amounts or self.dimensions) and os.getenv("SAVEFUL_MOMENT_RANKING", "1") != "0"

    def hits(self, text):
        hits = {}
        for i, p in enumerate(self.patterns):
            for m in p.finditer(text):
                before = text[max(0, m.start()-20):m.start()]
                if i in self.amounts and before.rstrip().endswith(("/", "⁄", "分之")):
                    continue
                if bool(_NEGATED.search(before)) == (i in self.negated):
                    hits[i] = m.group()
                    break
        return hits

    def weak_only(self, hits):
        return len(self.groups) >= 3 and len(hits) == 1 and set(hits) <= self.weak

    def context_only(self, hits):
        return bool(self.anchors) and self.anchors.isdisjoint(hits)

    def bonus(self, text):
        text = _active_order(text)
        if self.phrase and (self.phrase in text or self.phrase.replace(" ", "") in text):
            return 6 if len(self.groups) > 1 else 2
        # Reward adjacent clues in query order across languages. A different actor
        # in the next sentence should not get the same credit for an action.
        if len(self.patterns) < 2:
            return 0
        positions = [p.search(text) for p in self.patterns]
        score = 0
        for a, b in zip(positions, positions[1:]):
            if not a or not b or not 0 <= b.start() - a.end() <= 18:
                continue
            gap = text[a.end():b.start()]
            if _CLAUSE.search(gap):
                continue
            # Keep modifiers attached to their object, even across languages.
            if a.group() in _COLORS and gap.strip() in ("", "的", "色", "色的", "-"):
                score += 4
            elif not re.search(r"[,，、]|\b(?:and|but|while)\b", gap):
                score += 2
        return min(5, score)

    def time_score(self, seconds):
        if seconds is None:
            return 0
        if self.at is not None:
            return -abs(self.at - seconds)
        return self.direction * seconds

    def passage_score(self, text):
        normalized = _normalize(text)
        hits = self.hits(normalized)
        return 20 * len(hits) + self.bonus(normalized) if hits else 0

    def rank(self, title, summary, body, visuals, points):
        # Count coverage across fields once. Reward coherent passages over repetition.
        covered = set()
        best = 0
        for field, weight in ((visuals, 9), (points, 8), (title, 6), (summary, 3), (body, 1)):
            for line in _normalize(field).splitlines():
                for excerpt in _windows(line):
                    hits = self.hits(excerpt)
                    if hits:
                        covered.update(hits)
                        best = max(best, weight + 12 * len(hits) + self.bonus(excerpt))
        # An exact measurement should beat another video about the same
        # equipment with a different value.
        exact = len(self.amounts & covered)
        if self.weak_only(covered) or self.context_only(covered):
            return 0
        return 20 * len(covered) + 32 * exact + best


def ranked_ids(c, owner, query, limit, collection_id=None, pending=False):
    if not query.terms or limit == 0:
        return []
    scope = "i.user_id=? AND i.status IN ('done','partial')"
    args = [owner]
    if collection_id or pending:
        scope += " AND EXISTS (SELECT 1 FROM item_collections ic WHERE ic.item_id=i.id"
        if collection_id:
            scope += " AND ic.collection_id=?"
            args.append(collection_id)
        if pending:
            scope += " AND ic.confirmed=0"
        scope += ")"

    # unicode61 indexes continuous CJK as one token. Supplement FTS with scoped
    # substring lookup, unioning row IDs before fetching any evidence.
    source = " FROM items_fts JOIN items i ON i.id=items_fts.item_id WHERE " + scope
    sql = "SELECT items_fts.rowid" + source + " AND items_fts MATCH ?"
    params = [*args, " OR ".join(f'"{w}"*' for w in query.terms)]
    literals = [w for w in query.terms if not w.isascii()]
    # English adjacent to a Chinese character can be buried in the same FTS
    # token. Check one common spelling per bilingual clue, not every inflection.
    if literals:
        predicates = ["(instr(title, ?) OR instr(summary, ?) OR instr(body, ?))"] * len(literals)
        params.extend([*args, *(w for w in literals for _ in range(3))])
        mixed = [next((w for w in group if w.isascii() and w.isalpha() and len(w) >= 3), None)
                 for group in query.groups]
        words = list(filter(None, mixed))
        for column in ("title", "summary", "body"):
            # Keep English-only fields on the indexed path.
            if words:
                checks = " OR ".join(f"instr(lower({column}), ?)" for _ in words)
                predicates.append(f"({column} GLOB '*[\u3400-\u9fff][a-zA-Z]*' AND ({checks}))")
                params.extend(words)
        sql += " UNION SELECT items_fts.rowid" + source + " AND (" + " OR ".join(predicates) + ")"
    cursor = c.execute(f"""
        WITH candidates AS ({sql}),
        hits AS (
            SELECT i.id, i.video_id, f.rowid AS rid
            FROM candidates JOIN items_fts f ON f.rowid=candidates.rowid
            JOIN items i ON i.id=f.item_id
        ),
        visuals AS (
            SELECT video_id, group_concat(caption, char(10)) AS captions FROM frames
            WHERE video_id IN (SELECT video_id FROM hits) GROUP BY video_id
        ),
        points AS (
            SELECT video_id, group_concat(text, char(10)) AS passages FROM segments
            WHERE video_id IN (SELECT video_id FROM hits) AND start_s IS NOT NULL GROUP BY video_id
        )
        SELECT h.id, f.title, f.summary, f.body, visuals.captions, points.passages
        FROM hits h JOIN items_fts f ON f.rowid=h.rid
        LEFT JOIN visuals USING(video_id) LEFT JOIN points USING(video_id)""", params)
    scores = [(score, row[0]) for row in cursor if (score := query.rank(*row[1:]))]
    scores.sort(reverse=True)
    return [iid for _, iid in scores[:None if limit < 0 else limit]]


def matches(card, query):
    candidates = []
    partial = []
    covered = set()
    video = card["video"]
    duration = video.get("duration")

    def moment(row):
        if not row or card["depth"] == "caption" or card.get("title_only"):
            return None
        seconds = row.get("start_s")
        if type(seconds) not in (int, float) or not math.isfinite(seconds) or seconds < 0:
            return None
        if duration is not None and seconds >= duration:
            return None
        return seconds if fmt_ts(seconds) == row.get("t") else None

    def add(kind, text, weight, row=None, entry=None, frame=None, proof=None):
        if not text:
            return
        if len(text) > 240:
            text = max(_windows(text), key=query.passage_score)
        normalized = _normalize(text)
        hits = query.hits(normalized)
        if not hits:
            return
        covered.update(hits)
        seconds = moment(row)
        t = row["t"] if seconds is not None else None
        if not t:
            frame = None
        # Time hints only break ties between equally complete, grounded passages.
        # A broad device clue elsewhere in the transcript must not displace
        # a precise, timed action. Keep it as a tie-breaker between moments.
        coverage = len(hits)
        if coverage >= 3 and not t and not query.context.isdisjoint(hits):
            coverage -= 1
        direct = kind in ("point", "visual") and bool(t)
        score = (coverage, bool(t), query.time_score(seconds) if t else 0,
                 direct and not query.amounts, len(hits), weight + query.bonus(normalized))
        strength = "moment" if t else "overview"
        if query.focus:
            # Entries often describe several values at the time of first appearance.
            # Only a timed passage containing the requested fact can outrank an overview.
            complete = query.amounts <= hits.keys() and query.dimensions <= hits.keys()
            # A caption may concatenate an overview and a specific frame. Require a
            # dimension and its value in the same clause when measurements exist.
            if direct and query.dimensions and _AMOUNT.search(normalized):
                direct = any(_AMOUNT.search(part) and query.dimensions <= query.hits(part).keys()
                             and query.amounts <= query.hits(part).keys()
                             for part in re.split(r"[·,，;；。]", normalized))
            if not complete:
                strength = "related"
            elif not direct:
                strength = "overview"
            score = (complete, direct, *score)
            if strength != "moment":
                t = frame = None
        context_only = query.context_only(hits)
        if context_only:
            t = frame = None
            strength = "related"
        bucket = partial if query.weak_only(hits) or context_only else candidates
        hit = {"kind": kind, "text": text, "t": t, "entry_id": entry, "frame_url": frame,
               "strength": strength, "terms": list(dict.fromkeys(hits.values()))}
        if t and proof:
            hit["proof"] = proof
        bucket.append((score, hit))

    # Use the unrounded source times. Entries can carry nearby thumbnails
    # and multiple distinct frames can share a displayed time.
    frames_at, entries_at = {}, {}
    for f in card["frames"]:
        if (s := moment(f)) is not None and f.get("url"):
            frames_at.setdefault(s, set()).add(f["url"])
    for e in card["entries"]:
        s = moment(e)
        frame = e["frame_url"] if e["frame_url"] in frames_at.get(s, ()) else None
        if frame:
            entries_at.setdefault((s, frame), []).append(e["id"])
        fields = [v for k, v in e["fields"].items() if query.hits(_normalize(v))
                  and not (k == "visual" and e["frame_url"] and not frame)]
        parts = [e["name"], e["description"], *fields]
        if query.hits(e["kind"]):
            parts.append(e["kind"])
        add("entry", " · ".join(dict.fromkeys(filter(None, parts))), 8, e, e["id"], frame)
    if card["depth"] != "caption":
        # Preserve the entry action when an exact visual ranks ahead of the same entry.
        for index, f in enumerate(card["frames"]):
            linked = entries_at.get((moment(f), f["url"]), ())
            add("visual", f["caption"], 9, f, linked[0] if len(linked) == 1 else None, f["url"], f"f{index}")
    for index, p in enumerate(card["key_points"]):
        exact = frames_at.get(moment(p), ())
        add("point", p["text"], 7, p, frame=next(iter(exact)) if len(exact) == 1 else None, proof=f"p{index}")
    for note in (card["instruction"], card["custom_answer"]):
        add("note", note, 5)
    for index, entity in enumerate(card["entities"]):
        add("video", " · ".join(filter(None, (entity["name"], entity["address"], entity["city"]))),
            3, entity, proof=f"e{index}")
    for label, value in card["type_fields"].items():
        if isinstance(value, (str, int, float)):
            add("video", f"{label.replace('_', ' ')} · {value}", 1)
    for value in (card["title"], card["summary"], video.get("title"), video.get("author"),
                  video.get("description"), *card["tags"], card.get("transcript")):
        add("video", value, 1)

    # A lone subject without any of the requested context is ambiguous
    # (e.g. a logo badge vs. a notification). Preserve split clues and
    # exact measurements.
    singleton = bool(query.anchors) and len(covered) == 1 and not query.focus
    results, seen, moments, frames = [], set(), set(), set()
    # Clues can be split across fields. Keep the evidence if no passage is stronger.
    for _, hit in sorted(candidates or partial, key=lambda pair: pair[0], reverse=True):
        if singleton:
            hit.update(t=None, frame_url=None, entry_id=None, strength="related")
            hit.pop("proof", None)
        key = " ".join(_normalize(hit["text"]).split())
        if key in seen or hit["t"] in moments or hit["frame_url"] in frames:
            continue
        seen.add(key)
        if hit["t"]:
            moments.add(hit["t"])
        if hit["frame_url"]:
            frames.add(hit["frame_url"])
        results.append(hit)
        if len(results) == 3:
            break
    return results
