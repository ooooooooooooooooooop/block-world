export const SOURCE_TYPE = 'authored-local';

export const EASTER_EGG_CATEGORIES = Object.freeze({
  'food-noodles': '嗦粉与饮食槽点',
  'traffic-maze': '交通与城市迷宫槽点',
  'xiangjiang-fishing': '湘江钓鱼空军梗',
  'yuelu-campus': '岳麓山与校园青春梗',
  'dialect-market': '湘普谐音与市井黑话',
  'weather-seasons': '天气与四季槽点',
  'home-cozy': '小窝与居家梗',
  'hospital-wellness': '医院与养生槽点',
});

function makeEgg({
  id,
  category,
  title,
  line,
  followUp,
  speaker,
  districts = ['street-default'],
  hours = { start: 0, end: 23 },
  weathers = ['clear', 'mist', 'rain'],
  activities = ['walking'],
  actions = [],
  weight = 1,
  heatBase = 82,
}) {
  return Object.freeze({
    id,
    category,
    categoryLabel: EASTER_EGG_CATEGORIES[category] ?? category,
    title,
    line,
    followUp,
    speaker,
    districts: Object.freeze([...districts]),
    hours: Object.freeze({ ...hours }),
    weathers: Object.freeze([...weathers]),
    activities: Object.freeze([...activities]),
    actions: Object.freeze([...actions]),
    weight,
    heatBase,
    sourceType: SOURCE_TYPE,
  });
}

export const CHANGSHA_EASTER_EGGS = Object.freeze([
  // 1. 嗦粉与饮食槽点 (5条)
  makeEgg({
    id: 'food-no-spice-trap',
    category: 'food-noodles',
    title: '老板的“免辣”承诺',
    line: '你再三嘱咐“免辣免辣”，老板满口答应，转头还是往码子里舀了半勺红油：“莫慌，这个只是提香，不算辣。”',
    followUp: '端起碗喝第一口汤，额头已经开始微微冒汗。',
    speaker: '粉店老板',
    districts: ['old-street', 'old-neighborhood', 'wuyi', 'urban', 'campus'],
    hours: { start: 6, end: 14 },
    activities: ['eating', 'walking'],
    actions: ['order-noodles', 'eat-breakfast'],
    weight: 1.3,
    heatBase: 96,
  }),
  makeEgg({
    id: 'food-flat-vs-round-noodle',
    category: 'food-noodles',
    title: '扁粉圆粉世纪之争',
    line: '隔壁桌两个老口子为了“扁粉挂汤还是圆粉爽滑”争了十五分钟，最后各自加了一个煎蛋和一根兰花干收场。',
    followUp: '其实端上来嗦第一口的时候，大家都会闭嘴点头。',
    speaker: '嗦粉老口子',
    districts: ['old-street', 'old-neighborhood', 'urban', 'wuyi'],
    hours: { start: 6, end: 11 },
    activities: ['eating', 'walking'],
    actions: ['order-noodles', 'choose-noodle-type'],
    weight: 1.2,
    heatBase: 92,
  }),
  makeEgg({
    id: 'food-stinky-tofu-truth',
    category: 'food-noodles',
    title: '臭豆腐的真香定律',
    line: '五米开外还在捂鼻子嘀咕“这味道也太冲了”，咬破黑金脆壳灌进蒜蓉辣椒汁的那一秒，眼神瞬间诚实。',
    followUp: '边哈气边再加一串小香肠，嘴上却说“就尝一口”。',
    speaker: '巷口摊主',
    districts: ['old-street', 'wuyi', 'martyrs-park', 'riverfront'],
    hours: { start: 11, end: 23 },
    activities: ['eating', 'walking', 'shopping'],
    actions: ['buy-snack', 'eat-stinky-tofu'],
    weight: 1.15,
    heatBase: 90,
  }),
  makeEgg({
    id: 'food-milktea-every-ten-meters',
    category: 'food-noodles',
    title: '十米一家还在排队',
    line: '左手边一家茶饮店排了十八个人，往前走十米又有一家，里面还是十八个人——全长沙人仿佛在同步点幽兰拿铁。',
    followUp: '取餐号刚叫到 382，你低头看了看手里的小票：419。',
    speaker: '等茶市民',
    districts: ['wuyi', 'old-street', 'campus', 'juzizhou'],
    hours: { start: 10, end: 22 },
    activities: ['shopping', 'walking', 'eating'],
    actions: ['buy-milktea', 'queue-drink'],
    weight: 1.25,
    heatBase: 95,
  }),
  makeEgg({
    id: 'food-pozi-2am-jam',
    category: 'food-noodles',
    title: '凌晨两点的坡子街',
    line: '凌晨两点钟，坡子街和冬瓜山还在像中午十二点一样堵车，炭火烤牛油的香味隔着两条巷子都能勾人魂。',
    followUp: '外地朋友问长沙人几点睡觉，夜宵摊老板回他：这不才刚热锅嘛。',
    speaker: '夜宵摊食客',
    districts: ['old-street', 'wuyi', 'old-neighborhood'],
    hours: { start: 22, end: 4 },
    activities: ['eating', 'walking', 'riding'],
    actions: ['night-snack', 'order-bbq'],
    weight: 1.2,
    heatBase: 94,
  }),

  // 2. 交通与城市迷宫槽点 (5条)
  makeEgg({
    id: 'traffic-wuyi-20-exits',
    category: 'traffic-maze',
    title: '五一广场地铁迷宫',
    line: '从 7 号口刷卡进来，绕了一圈地下商业街再从 14 号口钻出来，抬头一看国金中心换了个朝向，手机定位在原地转了三圈。',
    followUp: '路过的长沙本地人淡定指路：“别信箭头，跟着人群走准没错。”',
    speaker: '五一迷路路人',
    districts: ['wuyi', 'urban'],
    hours: { start: 7, end: 23 },
    activities: ['walking', 'shopping'],
    actions: ['metro-exit', 'check-map'],
    weight: 1.35,
    heatBase: 97,
  }),
  makeEgg({
    id: 'traffic-lishan-drift',
    category: 'traffic-maze',
    title: '立珊专线漂移传说',
    line: '麓山南路的弯道在立珊专线老司机手里像一条直线，车厢广播刚报完“下一站桃子湖”，你扶稳扶手的心已经提到了嗓子眼。',
    followUp: '坐过一趟立珊专线，往后坐什么过山车都觉得不够刺激。',
    speaker: '车厢乘客',
    districts: ['yuelu', 'campus', 'yuelu-academy'],
    hours: { start: 7, end: 21 },
    activities: ['riding', 'walking'],
    actions: ['take-bus', 'commute-campus'],
    weight: 1.2,
    heatBase: 91,
  }),
  makeEgg({
    id: 'traffic-ebike-rain-ice',
    category: 'traffic-maze',
    title: '电驴雨天刹车溜冰',
    line: '一下雨，马路上的白色斑马线和铁板井盖就自动切换成溜冰场模式，电驴骑手过弯全靠双脚点地护体。',
    followUp: '雨衣帽檐被风吹翻，前面黄灯一亮，心里默默念三遍“稳住稳住”。',
    speaker: '电驴通勤族',
    districts: ['urban', 'wuyi', 'old-neighborhood', 'campus'],
    hours: { start: 7, end: 22 },
    weathers: ['rain', 'mist'],
    activities: ['riding'],
    actions: ['ride-scooter', 'brake-wet'],
    weight: 1.3,
    heatBase: 89,
  }),
  makeEgg({
    id: 'traffic-jiefangxi-3am',
    category: 'traffic-maze',
    title: '解放西凌晨三点早高峰',
    line: '别的城市凌晨三点叫深夜，解放西凌晨三点叫“第二波早高峰”，霓虹灯下等网约车的队伍能从路口排到巷尾。',
    followUp: '代驾小哥折叠车一蹬，在人群缝隙里丝滑穿梭。',
    speaker: '夜班代驾',
    districts: ['wuyi', 'old-street'],
    hours: { start: 1, end: 5 },
    activities: ['walking', 'riding'],
    actions: ['call-taxi', 'late-night-walk'],
    weight: 1.2,
    heatBase: 93,
  }),
  makeEgg({
    id: 'traffic-bridge-bike-wins',
    category: 'traffic-maze',
    title: '过江单车反超网约车',
    line: '周末傍晚过橘子洲大桥的车流缓缓蠕动，旁边骑共享单车吹风过江的小伙已经迎着晚霞下桥了。',
    followUp: '湘江风吹在脸上，几块钱一小时的骑行体验瞬间值回票价。',
    speaker: '过桥骑友',
    districts: ['riverfront', 'juzizhou', 'wuyi'],
    hours: { start: 17, end: 21 },
    weathers: ['clear', 'mist'],
    activities: ['riding'],
    actions: ['rent-bike', 'cross-bridge'],
    weight: 1.1,
    heatBase: 86,
  }),

  // 3. 湘江钓鱼空军梗 (5条)
  makeEgg({
    id: 'fishing-never-empty-handed',
    category: 'xiangjiang-fishing',
    title: '钓鱼佬永不空军',
    line: '忙活了一整天，最后提上岸一只半旧人字拖。钓友面不改色地收竿：“今天重在修身养性，湘江水气养人。”',
    followUp: '只要钓箱没彻底空着回去，精神上就不算空军。',
    speaker: '湘江钓友',
    districts: ['riverfront', 'juzizhou', 'martyrs-park'],
    hours: { start: 5, end: 23 },
    activities: ['fishing'],
    actions: ['catch-junk', 'miss-fish'],
    weight: 1.35,
    heatBase: 94,
  }),
  makeEgg({
    id: 'fishing-line-snap-excuse',
    category: 'xiangjiang-fishing',
    title: '大青鱼切线甩锅学',
    line: '“刚刚那条绝对有二十斤往上！要不是子线老化、加上下游货轮刚好掀了个浪，今天妥妥破纪录！”',
    followUp: '旁边围观的大爷点点头：越是跑掉的鱼，斤两越往上涨。',
    speaker: '江岸老钓手',
    districts: ['riverfront', 'juzizhou'],
    hours: { start: 6, end: 22 },
    activities: ['fishing'],
    actions: ['line-snap', 'miss-fish'],
    weight: 1.3,
    heatBase: 91,
  }),
  makeEgg({
    id: 'fishing-night-flashlight-beacon',
    category: 'xiangjiang-fishing',
    title: '江边夜钓强光灯阵',
    line: '夜幕一落，湘江风光带一排蓝光夜钓灯齐刷刷亮起，不知道的还以为江边在开露天灯光秀。',
    followUp: '散步路过的老口子总要凑近探头问一句：“师傅，今晚口好冒？”',
    speaker: '夜跑路人',
    districts: ['riverfront', 'juzizhou'],
    hours: { start: 19, end: 3 },
    weathers: ['clear', 'mist'],
    activities: ['fishing', 'walking'],
    actions: ['night-fishing', 'cast-rod'],
    weight: 1.15,
    heatBase: 85,
  }),
  makeEgg({
    id: 'fishing-landing-net-curse',
    category: 'xiangjiang-fishing',
    title: '抄网永远在关键时卡壳',
    line: '平白无故钓上二两小鲫鱼随便飞上岸，好不容易等来一条大货咬钩，低头一看抄网还折叠绑在背包侧袋里。',
    followUp: '手忙脚乱单手撑竿的瞬间，全江岸的空气都凝固了。',
    speaker: '岸边围观群众',
    districts: ['riverfront', 'martyrs-park'],
    hours: { start: 6, end: 20 },
    activities: ['fishing'],
    actions: ['hook-big-fish', 'cast-rod'],
    weight: 1.15,
    heatBase: 83,
  }),
  makeEgg({
    id: 'fishing-bait-math',
    category: 'xiangjiang-fishing',
    title: '打窝经济学',
    line: '算了算今天的窝料、红虫和瓶装水开销，再看看护鱼桶里那两条小餐条，够去菜市场买两条活蹦乱跳的大雄鱼了。',
    followUp: '但下次出太阳，还是会准时拎着桶来江边报到。',
    speaker: '算账钓友',
    districts: ['riverfront', 'martyrs-park', 'old-neighborhood'],
    hours: { start: 8, end: 19 },
    activities: ['fishing', 'shopping'],
    actions: ['buy-bait', 'finish-fishing'],
    weight: 1.1,
    heatBase: 84,
  }),

  // 4. 岳麓山与校园青春梗 (5条)
  makeEgg({
    id: 'yuelu-cable-car-temptation',
    category: 'yuelu-campus',
    title: '半山腰的索道诱惑',
    line: '山脚信誓旦旦“今天全靠两条腿锻炼身体”，爬到半山亭腿肚子一软，立刻开始认真打听索道和观光车在哪买票。',
    followUp: '下山坐滑道的时候风呼呼吹，刚才的汗全白流但心情极好。',
    speaker: '爬山青年',
    districts: ['yuelu', 'yuelu-academy'],
    hours: { start: 7, end: 18 },
    activities: ['hiking', 'walking'],
    actions: ['climb-hill', 'rest-pavilion'],
    weight: 1.3,
    heatBase: 90,
  }),
  makeEgg({
    id: 'campus-backstreet-snacks',
    category: 'yuelu-campus',
    title: '大学城后街烟火气',
    line: '下课铃刚响不到十分钟，登高路和麓山南路的小吃摊前就挤满了端着烤冷面、梅菜扣肉饼和糖油粑粑的大学生。',
    followUp: '十块钱就能吃得肚皮滚圆，快乐就是这么朴实无华。',
    speaker: '后街学生',
    districts: ['campus', 'yuelu'],
    hours: { start: 11, end: 22 },
    activities: ['eating', 'walking'],
    actions: ['buy-snack', 'leave-class'],
    weight: 1.2,
    heatBase: 88,
  }),
  makeEgg({
    id: 'campus-canteen-auntie-shake',
    category: 'yuelu-campus',
    title: '食堂阿姨手抖玄学',
    line: '大勺一舀本来看着满满当当，手腕刚抬到半空忽然优雅地轻轻一抖，三分之一的辣椒炒肉精准落回铁盘里。',
    followUp: '只有冲着你笑眯眯喊一声“同学今天多打点”，才知道今天是幸运日。',
    speaker: '干饭同学',
    districts: ['campus'],
    hours: { start: 11, end: 13 },
    activities: ['eating'],
    actions: ['canteen-meal', 'order-food'],
    weight: 1.25,
    heatBase: 89,
  }),
  makeEgg({
    id: 'campus-night-run-buzzer-beater',
    category: 'yuelu-campus',
    title: '操场夜跑与绝杀吹牛',
    line: '傍晚的操场跑道一圈圈人影晃动，隔壁篮球半场刚投进一个压哨打板三分，那声吼叫能一直吹到下学期开学。',
    followUp: '晚风裹着青草味吹过来，连耳机里的歌都变得格外燃。',
    speaker: '球场少年',
    districts: ['campus', 'yuelu'],
    hours: { start: 18, end: 22 },
    weathers: ['clear', 'mist'],
    activities: ['walking', 'resting'],
    actions: ['night-run', 'play-basketball'],
    weight: 1.15,
    heatBase: 85,
  }),
  makeEgg({
    id: 'campus-rolled-trousers-youth',
    category: 'yuelu-campus',
    title: '卷裤脚与冰绿豆沙',
    line: '校服裤脚习惯性往上卷两折，下晚自习顺路在巷子口来一碗冰镇绿豆沙配炸炸炸，是好几代长沙学生的共同记忆。',
    followUp: '多年以后路过校门口，还是会下意识看看那家老摊子在不在。',
    speaker: '老毕业生',
    districts: ['campus', 'old-neighborhood', 'yuelu'],
    hours: { start: 16, end: 22 },
    activities: ['walking', 'eating'],
    actions: ['buy-snack', 'stroll-campus'],
    weight: 1.1,
    heatBase: 84,
  }),

  // 5. 湘普谐音与市井黑话 (5条)
  makeEgg({
    id: 'dialect-changsha-slang-lesson',
    category: 'dialect-market',
    title: '塑普日常十级词典',
    line: '“恰饭冒？”“莫急莫急，搞完这单就走！”——在长沙街头待三天，不知不觉连“弗兰人”“搞坨数”“耐得烦”都学会了。',
    followUp: '哪怕普通话带点塑普尾音，听起来也莫名其妙觉得亲切。',
    speaker: '热心街坊',
    districts: ['old-neighborhood', 'old-street', 'urban', 'wuyi'],
    hours: { start: 7, end: 22 },
    activities: ['walking', 'shopping', 'eating'],
    actions: ['talk-npc', 'greet-local'],
    weight: 1.25,
    heatBase: 91,
  }),
  makeEgg({
    id: 'dialect-square-dance-treaty',
    category: 'dialect-market',
    title: '广场舞领地和平协议',
    line: '烈士公园边上两支广场舞队隔着十米各自摆开音响，领队大妈们早已达成默契：音浪不越界，舞步各精彩。',
    followUp: '连路边乘凉的大爷都能精准分辨哪边放的是《最炫民族风》。',
    speaker: '公园大爷',
    districts: ['martyrs-park', 'park-culture', 'old-neighborhood'],
    hours: { start: 18, end: 21 },
    weathers: ['clear', 'mist'],
    activities: ['walking', 'resting'],
    actions: ['park-stroll', 'watch-dance'],
    weight: 1.15,
    heatBase: 86,
  }),
  makeEgg({
    id: 'dialect-market-scallion-bonus',
    category: 'dialect-market',
    title: '菜市场的“添根葱”哲学',
    line: '“老板少两块钱撒！”“哎哟妹陀我这进价都高，给你添两根香葱莫啰嗦！”——买卖双方都在这一来一回里心满意足。',
    followUp: '拎着塑料袋走出老巷菜场，总觉得手里沉甸甸的满是烟火气。',
    speaker: '菜场摊主',
    districts: ['old-neighborhood', 'old-street'],
    hours: { start: 7, end: 12 },
    activities: ['shopping', 'walking'],
    actions: ['buy-groceries', 'bargain'],
    weight: 1.15,
    heatBase: 83,
  }),
  makeEgg({
    id: 'dialect-mahjong-three-need-one',
    category: 'dialect-market',
    title: '“三缺一”紧急呼叫',
    line: '茶室门口传出中气十足的电话声：“快点骑车过来撒，就差你一个角哒，茶都给你泡得滚烫！”',
    followUp: '长沙人的下午茶，一半在茶杯里，一半在搓麻将的清脆碰撞声里。',
    speaker: '茶室老板',
    districts: ['old-neighborhood', 'old-street', 'urban'],
    hours: { start: 13, end: 23 },
    activities: ['resting', 'walking'],
    actions: ['pass-teahouse', 'rest-bench'],
    weight: 1.1,
    heatBase: 82,
  }),
  makeEgg({
    id: 'dialect-gao-everything',
    category: 'dialect-market',
    title: '万能动词“搞”字诀',
    line: '搞碗粉、搞杯茶、搞脚走、莫搞哒、搞得赢——在长沙生活，只需要掌握一个“搞”字，基本能应付八成日常对话。',
    followUp: '讲究的就是一个直截了当、不拖泥带水。',
    speaker: '巷口老口子',
    districts: ['street-default', 'old-street', 'wuyi', 'old-neighborhood'],
    hours: { start: 0, end: 23 },
    activities: ['walking', 'eating', 'shopping'],
    actions: ['talk-npc', 'order-food'],
    weight: 1.05,
    heatBase: 87,
  }),

  // 6. 天气与四季槽点 (5条)
  makeEgg({
    id: 'weather-only-summer-winter',
    category: 'weather-seasons',
    title: '春秋随机闪现三天',
    line: '前天还在穿短袖嗦冰粉，昨天刮了一阵风，今天街上已经羽绒服和短袖同框擦肩而过。',
    followUp: '长沙的春天和秋天属于限时体验卡，稍不留神就自动跳过。',
    speaker: '换季路人',
    districts: ['wuyi', 'urban', 'campus', 'riverfront'],
    hours: { start: 8, end: 21 },
    weathers: ['clear', 'mist', 'rain'],
    activities: ['walking', 'riding'],
    actions: ['check-weather', 'change-outfit'],
    weight: 1.25,
    heatBase: 93,
  }),
  makeEgg({
    id: 'weather-huinantian-sweating-walls',
    category: 'weather-seasons',
    title: '回南天墙壁都在冒汗',
    line: '湿气一上来，连楼道瓷砖都在往下滴水珠，阳台的衣服晾了五天依然带着一股“刚洗完”的倔强湿润感。',
    followUp: '家里除湿机嗡嗡响个不停，一倒能倒出半桶水。',
    speaker: '社区住户',
    districts: ['old-neighborhood', 'urban', 'riverfront'],
    hours: { start: 7, end: 22 },
    weathers: ['mist', 'rain'],
    activities: ['resting', 'walking'],
    actions: ['go-home', 'walk-rain'],
    weight: 1.3,
    heatBase: 88,
  }),
  makeEgg({
    id: 'weather-river-wind-hairstyle',
    category: 'weather-seasons',
    title: '湘江边发型即时报废',
    line: '出门前对着镜子整整吹了十分钟的完美刘海，走到湘江风光带迎风站了三秒，直接变成“江风限定狂野款”。',
    followUp: '帽檐死死按住也不管用，风永远从你意想不到的角度钻进来。',
    speaker: '江边散步青年',
    districts: ['riverfront', 'juzizhou'],
    hours: { start: 9, end: 22 },
    weathers: ['clear', 'mist'],
    activities: ['walking', 'riding'],
    actions: ['walk-riverfront', 'cross-bridge'],
    weight: 1.2,
    heatBase: 86,
  }),
  makeEgg({
    id: 'weather-summer-sidewalk-steamer',
    category: 'weather-seasons',
    title: '盛夏五百米蒸笼挑战',
    line: '大晴天下午两点走在大街上，树荫和地下过街通道瞬间成了全城最抢手的避暑胜地，买瓶冰水三分钟就变温。',
    followUp: '但只要拐进有冷气的商场或地铁口，全身毛孔立刻发出叹息。',
    speaker: '避暑行人',
    districts: ['wuyi', 'urban', 'old-street'],
    hours: { start: 12, end: 16 },
    weathers: ['clear'],
    activities: ['walking', 'shopping'],
    actions: ['buy-drink', 'enter-mall'],
    weight: 1.15,
    heatBase: 85,
  }),
  makeEgg({
    id: 'weather-sun-rain-ambush',
    category: 'weather-seasons',
    title: '东边出太阳西边落雨',
    line: '刚才还亮着大太阳，走过一个路口突然豆大的雨点噼里啪啦砸下来，伞刚撑开，前面路面的阳光又亮得刺眼。',
    followUp: '长沙出门包里常备一把晴雨伞，是成年人最后的体面。',
    speaker: '躲雨行人',
    districts: ['urban', 'wuyi', 'martyrs-park', 'campus'],
    hours: { start: 10, end: 19 },
    weathers: ['rain', 'mist'],
    activities: ['walking', 'riding'],
    actions: ['walk-rain', 'take-shelter'],
    weight: 1.2,
    heatBase: 84,
  }),

  // 7. 小窝与居家梗 (5条)
  makeEgg({
    id: 'home-26-furniture-plastic-stool',
    category: 'home-cozy',
    title: '26件家具不如塑料红凳嗦粉',
    line: '给小窝添齐了二十六件家具，真皮沙发堆着换洗外套，每天端着米粉外卖坐在客厅嗦得最踏实的，还是那张十来块钱的红色塑料矮凳。',
    followUp: '高度趁脚又耐脏，辣汤溅上去拿湿纸巾一擦就亮堂，比茶几还顺手。',
    speaker: '小窝屋主',
    districts: ['old-neighborhood', 'urban', 'old-street'],
    hours: { start: 18, end: 23 },
    activities: ['resting', 'eating'],
    actions: ['sit-stool', 'decorate-home', 'go-home', 'order-noodles'],
    weight: 1.35,
    heatBase: 92,
  }),
  makeEgg({
    id: 'home-washer-forgotten-laundry',
    category: 'home-cozy',
    title: '滚筒洗衣机里的臭豆腐余韵',
    line: '昨晚在坡子街端着臭豆腐挤完人群，回来把冲锋衣丢进滚筒洗衣机猛洗四十分钟，烘干打开舱门一闻，领口居然还留着一丝顽强的蒜蓉辣香。',
    followUp: '算了，再倒半盖金纺开一次快洗，权当给衣柜提前开胃了。',
    speaker: '居家青年',
    districts: ['old-neighborhood', 'urban', 'old-street'],
    hours: { start: 7, end: 23 },
    activities: ['resting'],
    actions: ['do-laundry', 'go-home'],
    weight: 1.2,
    heatBase: 87,
  }),
  makeEgg({
    id: 'home-taiping-loft-rain',
    category: 'home-cozy',
    title: '太平老街阁楼听湘江雨',
    line: '傍晚回到太平老街的木梁小阁楼，湘江水汽顺着青瓦屋檐漫上来，雨点打在老式雨棚上噼啪作响，刚好煮一壶热安化黑茶暖手。',
    followUp: '楼下青石板路反着暖黄路灯，窝在藤椅里听雨声能发呆一整个晚上。',
    speaker: '老街阁楼租客',
    districts: ['old-street', 'old-neighborhood', 'riverfront'],
    hours: { start: 17, end: 23 },
    weathers: ['rain', 'mist'],
    activities: ['resting'],
    actions: ['open-window', 'go-home', 'listen-rain'],
    weight: 1.2,
    heatBase: 86,
  }),
  makeEgg({
    id: 'home-huinantian-dehumidifier',
    category: 'home-cozy',
    title: '回南天除湿机倒满一桶水',
    line: '长沙回南天一到，地板瓷砖都在冒汗珠，客厅那台除湿机嗡嗡转了一下午，水箱居然哗啦倒出满满一大桶，晾了三天的袜子全靠它续命。',
    followUp: '摸了摸总算干爽起来的被窝，觉得这几度电费花得比奶茶还值。',
    speaker: '除湿守夜人',
    districts: ['old-neighborhood', 'urban', 'campus'],
    hours: { start: 8, end: 23 },
    weathers: ['rain', 'mist'],
    activities: ['resting'],
    actions: ['do-laundry', 'go-home', 'check-weather'],
    weight: 1.25,
    heatBase: 89,
  }),
  makeEgg({
    id: 'home-juzizhou-firework-balcony',
    category: 'home-cozy',
    title: '橘子洲烟花阳台抢视野',
    line: '听说今晚橘子洲有烟花，提前半小时就端着冰绿豆沙在江景阳台搬好小马扎占住栏杆边的好位置，楼上楼下邻居齐刷刷探出头来等第一声响。',
    followUp: '江风带着夜宵摊的孜然味吹过，满城抬头看同一片夜空的默契太热闹了。',
    speaker: '江景阳台住户',
    districts: ['riverfront', 'juzizhou', 'old-neighborhood', 'urban'],
    hours: { start: 19, end: 22 },
    weathers: ['clear', 'mist'],
    activities: ['resting'],
    actions: ['open-window', 'go-home', 'watch-fireworks'],
    weight: 1.25,
    heatBase: 90,
  }),

  // 8. 医院与养生槽点 (5条)
  makeEgg({
    id: 'wellness-iced-coffee-plus-huoxiang',
    category: 'hospital-wellness',
    title: '冰美式配藿香正气水',
    line: '年轻人一边熬夜喝冰美式和全糖奶茶，一边顺路进社区诊所量个血压，顺手买两盒藿香正气水和清凉油做心理防线。',
    followUp: '主打一个“用养生单品对冲熬夜伤害”的微妙平衡。',
    speaker: '药店柜员',
    districts: ['urban', 'old-neighborhood', 'wuyi', 'campus'],
    hours: { start: 9, end: 22 },
    activities: ['wellness', 'shopping'],
    actions: ['buy-medicine', 'check-blood-pressure', 'buy-milktea'],
    weight: 1.35,
    heatBase: 95,
  }),
  makeEgg({
    id: 'wellness-spicy-stomach-rescue',
    category: 'hospital-wellness',
    title: '挑战重辣后的胃部自救',
    line: '昨晚豪气干云喊着“特辣加麻”，今天一大早老老实实捧着温白粥、酸奶和健胃片在长椅上慢慢缓神。',
    followUp: '嘴上发誓“下次一定吃清汤”，两天后路过辣椒炒肉又忘了。',
    speaker: '养胃食客',
    districts: ['old-neighborhood', 'urban', 'old-street'],
    hours: { start: 7, end: 13 },
    activities: ['wellness', 'eating'],
    actions: ['buy-medicine', 'eat-congee'],
    weight: 1.2,
    heatBase: 88,
  }),
  makeEgg({
    id: 'wellness-shoulder-massage-scream',
    category: 'hospital-wellness',
    title: '社区理疗按肩颈的名场面',
    line: '推拿师傅大拇指刚按上斜方肌，屋里就传出一声短促又克制的“嘶——”，按完出门觉得脖子能转一百八十度。',
    followUp: '顺便买了两贴膏药贴在后颈，感觉自己又可以再逛三条街。',
    speaker: '理疗室常客',
    districts: ['old-neighborhood', 'urban'],
    hours: { start: 10, end: 21 },
    activities: ['wellness', 'resting'],
    actions: ['massage-neck', 'visit-clinic'],
    weight: 1.15,
    heatBase: 83,
  }),
  makeEgg({
    id: 'wellness-herbal-tea-season',
    category: 'hospital-wellness',
    title: '换季凉茶与润喉糖续命',
    line: '刚觉得嗓子有点发干，抽屉里的胖大海、罗汉果和清热凉茶包立刻全员上岗，保温杯里永远飘着几颗枸杞。',
    followUp: '哪怕杯子旁边还摆着半包辣条，也不耽误自己做个养生青年。',
    speaker: '保温杯达人',
    districts: ['campus', 'urban', 'old-neighborhood'],
    hours: { start: 8, end: 22 },
    weathers: ['clear', 'mist', 'rain'],
    activities: ['wellness', 'resting'],
    actions: ['drink-tea', 'visit-clinic'],
    weight: 1.1,
    heatBase: 81,
  }),
  makeEgg({
    id: 'wellness-sleep-early-promise',
    category: 'hospital-wellness',
    title: '体检后的“今晚一定早睡”',
    line: '拿着体检单走出社区医院，郑重立下誓言“今晚十点半准时睡觉”，结果十点半准时上床后，刷手机刷到了凌晨一点半。',
    followUp: '睡前最后一条念头是：明天一定要补个午觉。',
    speaker: '晚睡青年',
    districts: ['urban', 'old-neighborhood', 'campus'],
    hours: { start: 22, end: 3 },
    activities: ['wellness', 'resting'],
    actions: ['checkup-done', 'stay-up-late'],
    weight: 1.15,
    heatBase: 86,
  }),
]);

const DISTRICT_LABELS = Object.freeze({
  'old-street': '老街旧城',
  wuyi: '五一商圈',
  juzizhou: '橘子洲',
  yuelu: '岳麓山与大学城',
  'yuelu-academy': '岳麓山与岳麓书院',
  riverfront: '湘江与滨江水岸',
  'park-culture': '公园与文博',
  campus: '高校校园',
  'martyrs-park': '烈士公园与年嘉湖',
  'old-neighborhood': '老社区与街巷',
  urban: '常规城区',
  'street-default': '长沙街头',
});

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function toFiniteNumber(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeHour(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const floored = Math.floor(value);
  return ((floored % 24) + 24) % 24;
}

function normalizeString(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function hourInWindow(hour, window) {
  if (hour === null || !window) return true;
  const { start, end } = window;
  if (start <= end) {
    return hour >= start && hour <= end;
  }
  return hour >= start || hour <= end;
}

function hashString(input) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

export function listEasterEggs(filter) {
  if (!isPlainObject(filter)) {
    return [...CHANGSHA_EASTER_EGGS];
  }

  const category = normalizeString(filter.category);
  const district = normalizeString(filter.district);
  const weather = normalizeString(filter.weather);
  const activity = normalizeString(filter.activity);
  const action = normalizeString(filter.action ?? filter.recentAction);
  const hour = normalizeHour(filter.hour);
  const keyword = normalizeString(filter.keyword ?? filter.search);

  return CHANGSHA_EASTER_EGGS.filter((egg) => {
    if (category && egg.category !== category) return false;
    if (district && !egg.districts.includes(district) && !egg.districts.includes('street-default')) {
      return false;
    }
    if (weather && !egg.weathers.includes(weather)) return false;
    if (activity && !egg.activities.includes(activity)) return false;
    if (action && !egg.actions.includes(action)) return false;
    if (hour !== null && !hourInWindow(hour, egg.hours)) return false;
    if (keyword) {
      const haystack = `${egg.title} ${egg.line} ${egg.followUp} ${egg.categoryLabel} ${egg.speaker}`;
      if (!haystack.includes(keyword)) return false;
    }
    return true;
  });
}

function scoreEgg(egg, context, seenOrder, seed, step) {
  let score = egg.weight * 10;

  if (context.recentAction && egg.actions.includes(context.recentAction)) {
    score += 45;
  }
  if (context.activity && egg.activities.includes(context.activity)) {
    score += 25;
  }
  if (context.district) {
    if (egg.districts.includes(context.district)) {
      score += 22;
    } else if (egg.districts.includes('street-default')) {
      score += 6;
    } else {
      score -= 8;
    }
  }
  if (context.weather && egg.weathers.includes(context.weather)) {
    score += 12;
  } else if (context.weather) {
    score -= 10;
  }
  if (context.hour !== null) {
    if (hourInWindow(context.hour, egg.hours)) {
      score += 10;
    } else {
      score -= 12;
    }
  }

  const seenIndex = seenOrder.indexOf(egg.id);
  if (seenIndex !== -1) {
    // 刚看过的压到最后，越早看过的越先轮换回来
    score -= 60 + seenIndex * 5;
  }

  const tieBreaker = (hashString(`${seed}:${step}:${egg.id}`) % 1000) / 1000;
  return score + tieBreaker;
}

export function createEasterEggFeed(options) {
  const safeOptions = isPlainObject(options) ? options : {};
  const seed = Math.trunc(toFiniteNumber(safeOptions.seed, 1));
  const cooldownSeconds = Math.max(0, toFiniteNumber(safeOptions.cooldownSeconds, 45));
  const historySize = Math.max(1, Math.min(CHANGSHA_EASTER_EGGS.length - 1, Math.trunc(toFiniteNumber(safeOptions.historySize, 12))));

  let lastTriggerTime = null;
  let lastTriggeredId = null;
  let triggerCount = 0;
  const seenSet = new Set();
  const seenQueue = [];

  function recordSeen(id) {
    seenSet.add(id);
    const existing = seenQueue.indexOf(id);
    if (existing !== -1) {
      seenQueue.splice(existing, 1);
    }
    seenQueue.push(id);
    if (seenQueue.length > historySize) {
      seenQueue.shift();
    }
  }

  function evaluateTrigger(rawContext) {
    const ctxObj = isPlainObject(rawContext) ? rawContext : {};
    const nowSeconds = toFiniteNumber(ctxObj.nowSeconds, null);
    const effectiveNow = nowSeconds !== null && nowSeconds >= 0
      ? nowSeconds
      : (lastTriggerTime === null ? 0 : lastTriggerTime);

    if (lastTriggerTime !== null) {
      const elapsed = effectiveNow - lastTriggerTime;
      // 时间倒退（effectiveNow < lastTriggerTime，即 elapsed < 0）或未满冷却时长一律拦截
      if (elapsed < cooldownSeconds) {
        return Object.freeze({
          triggered: false,
          reason: 'cooldown',
          cooldownRemaining: Number((cooldownSeconds - elapsed).toFixed(3)),
          egg: null,
          score: 0,
          sourceType: SOURCE_TYPE,
        });
      }
    }

    const context = {
      district: normalizeString(ctxObj.district),
      hour: normalizeHour(ctxObj.hour),
      weather: normalizeString(ctxObj.weather),
      activity: normalizeString(ctxObj.activity),
      recentAction: normalizeString(ctxObj.recentAction ?? ctxObj.action),
    };

    // 严格优先从未见彩蛋集合中择优触发；全池耗尽时重置本轮已见状态并避免与上一条紧邻重复
    let candidates = CHANGSHA_EASTER_EGGS.filter((egg) => !seenSet.has(egg.id));
    if (candidates.length === 0) {
      seenSet.clear();
      candidates = CHANGSHA_EASTER_EGGS.filter(
        (egg) => CHANGSHA_EASTER_EGGS.length <= 1 || egg.id !== lastTriggeredId,
      );
    }

    let bestEgg = null;
    let bestScore = -Infinity;

    for (const egg of candidates) {
      const score = scoreEgg(egg, context, seenQueue, seed, triggerCount);
      if (score > bestScore) {
        bestScore = score;
        bestEgg = egg;
      }
    }

    if (!bestEgg) {
      return Object.freeze({
        triggered: false,
        reason: 'empty-pool',
        cooldownRemaining: 0,
        egg: null,
        score: 0,
        sourceType: SOURCE_TYPE,
      });
    }

    lastTriggerTime = effectiveNow;
    lastTriggeredId = bestEgg.id;
    triggerCount += 1;
    recordSeen(bestEgg.id);

    return Object.freeze({
      triggered: true,
      reason: 'matched',
      cooldownRemaining: 0,
      egg: bestEgg,
      score: Number(bestScore.toFixed(3)),
      triggerCount,
      sourceType: SOURCE_TYPE,
    });
  }

  function getState() {
    return Object.freeze({
      seed,
      cooldownSeconds,
      historySize,
      lastTriggerTime,
      triggerCount,
      seenIds: Object.freeze([...seenQueue]),
      sourceType: SOURCE_TYPE,
    });
  }

  function reset() {
    lastTriggerTime = null;
    lastTriggeredId = null;
    triggerCount = 0;
    seenSet.clear();
    seenQueue.length = 0;
  }

  return Object.freeze({
    evaluateTrigger,
    getState,
    reset,
    sourceType: SOURCE_TYPE,
  });
}

export function pickAmbientTopicBoard(rawOptions) {
  const opts = isPlainObject(rawOptions) ? rawOptions : {};
  const district = normalizeString(opts.district) ?? 'street-default';
  const hour = normalizeHour(opts.hour);
  const weather = normalizeString(opts.weather);
  const seed = Math.trunc(toFiniteNumber(opts.seed, 1));
  const rawLimit = Math.trunc(toFiniteNumber(opts.limit, 3));
  const limit = Math.max(1, Math.min(8, rawLimit));

  const context = {
    district,
    hour,
    weather,
    activity: normalizeString(opts.activity),
    recentAction: normalizeString(opts.recentAction),
  };

  const ranked = CHANGSHA_EASTER_EGGS.map((egg) => {
    const score = scoreEgg(egg, context, [], seed, 0);
    const heatJitter = hashString(`${seed}:board:${egg.id}:${district}`) % 5;
    const heat = Math.min(99, Math.max(70, Math.round(egg.heatBase + (score > 40 ? 3 : 0) - heatJitter)));
    return { egg, score, heat };
  }).sort((a, b) => b.score - a.score || a.egg.id.localeCompare(b.egg.id));

  // 尽量让榜单覆盖不同维度，避免同一话题霸屏
  const picked = [];
  const usedCategories = new Set();
  for (const item of ranked) {
    if (picked.length >= limit) break;
    if (!usedCategories.has(item.egg.category)) {
      usedCategories.add(item.egg.category);
      picked.push(item);
    }
  }
  for (const item of ranked) {
    if (picked.length >= limit) break;
    if (!picked.includes(item)) {
      picked.push(item);
    }
  }

  const districtLabel = DISTRICT_LABELS[district] ?? '长沙街头';
  const topics = Object.freeze(
    picked.map((item, idx) =>
      Object.freeze({
        rank: idx + 1,
        id: item.egg.id,
        category: item.egg.category,
        categoryLabel: item.egg.categoryLabel,
        title: item.egg.title,
        line: item.egg.line,
        speaker: item.egg.speaker,
        heat: item.heat,
        tag: `#${item.egg.categoryLabel}`,
        sourceType: SOURCE_TYPE,
      }),
    ),
  );

  return Object.freeze({
    title: `今日${districtLabel}热议 Top${topics.length}`,
    district,
    districtLabel,
    hour,
    weather,
    topics,
    sourceType: SOURCE_TYPE,
  });
}

function makeStreetEncounter({
  id,
  district,
  districts,
  titleZh,
  titleEn,
  scene,
  sceneEn,
  ambientSoundZh,
  ambientSoundEn,
  soundCues = [],
  hours = { start: 0, end: 23 },
  weathers = ['clear', 'mist'],
  prefersJustStoppedRaining = false,
  requiresJustStoppedRaining = false,
  mood = 'urban-warmth',
  weight = 1,
}) {
  return Object.freeze({
    id,
    district,
    districts: Object.freeze([...new Set([district, ...(districts ?? [])])]),
    title: Object.freeze({ zh: titleZh, en: titleEn }),
    titleZh,
    titleEn,
    scene,
    sceneEn,
    ambientSound: Object.freeze({
      zh: ambientSoundZh,
      en: ambientSoundEn,
      cues: Object.freeze([...soundCues]),
    }),
    hours: Object.freeze({ ...hours }),
    weathers: Object.freeze([...weathers]),
    prefersJustStoppedRaining,
    requiresJustStoppedRaining,
    mood,
    weight,
    sourceType: SOURCE_TYPE,
  });
}

export const CHANGSHA_STREET_ENCOUNTERS = Object.freeze([
  makeStreetEncounter({
    id: 'xiangjiang-dusk-huagu-sax',
    district: 'xiangjiang',
    districts: ['xiangjiang', 'riverfront'],
    titleZh: '江畔晚风里的花鼓戏与萨克斯',
    titleEn: 'Huagu Opera & Dusk Saxophone by the Xiangjiang',
    scene:
      '日头落到岳麓山背，湘江风光带的石栏边亮起暖黄路灯。东头几位老口子围着二胡和大筒，字正腔圆地哼起《刘海砍樵》；隔着二十来米树影，一位穿着格子衬衫的中年大叔正迎着江风吹起悠长萨克斯，两段截然不同的调子在晚风里交错，居然谁也不抢谁的拍子。',
    sceneEn:
      'As sunset dips behind Yuelu Mountain, warm lamps glow along the Xiangjiang stone balustrade. A cluster of locals hums Huagu opera beside an erhu, while twenty meters away a saxophonist leans into the river breeze—two worlds of melody blending effortlessly over the water.',
    ambientSoundZh: '大筒与二胡的清亮过门、低沉温润的萨克斯长音、江面拍岸轻浪与散步交谈声',
    ambientSoundEn: 'Huagu datong strings, mellow dusk saxophone phrasing, gentle river lapping, and evening footsteps',
    soundCues: ['huagu-datong', 'dusk-saxophone', 'river-lapping'],
    hours: { start: 17, end: 22 },
    weathers: ['clear', 'mist', 'cloudy'],
    mood: 'warm-nostalgia',
    weight: 1.25,
  }),
  makeStreetEncounter({
    id: 'taiping-alley-orange-cat',
    district: 'taiping',
    districts: ['taiping', 'old-street', 'old-neighborhood'],
    titleZh: '太平街青砖墙根晒太阳的胖橘猫',
    titleEn: 'Sun-Basking Ginger Cat along Taiping Alley Brick Wall',
    scene:
      '午后的斜阳刚巧越过老屋飞檐，落在太平街一段斑驳的青砖墙根和旧木门坎上。一只圆滚滚的胖橘猫把肚皮摊在晒得微烫的青石板上打盹，路过的茶铺老板随手揉了两下它的下巴，它连眼睛都懒得睁开，只象征性地甩了甩蓬松的尾巴尖。',
    sceneEn:
      'Afternoon sunlight slips past upturned eaves onto the weathered gray bricks of Taiping Street. A plump ginger cat stretches across a warm flagstone, answering a passing shopkeeper’s chin scratch with nothing more than a lazy flick of its tail tip.',
    ambientSoundZh: '近处细微的猫咪呼噜声、老木门轻吱呀声、远处巷口油锅轻响与青石板慢脚步',
    ambientSoundEn: 'Soft feline purring, creaking timber shutters, distant sizzling alley stalls, and unhurried footsteps on flagstones',
    soundCues: ['cat-purr', 'alley-footsteps', 'wooden-shutter'],
    hours: { start: 10, end: 17 },
    weathers: ['clear', 'cloudy'],
    mood: 'lazy-sunlight',
    weight: 1.2,
  }),
  makeStreetEncounter({
    id: 'wuyi-underpass-guitar-busker',
    district: 'wuyi',
    districts: ['wuyi', 'underpass', 'urban'],
    titleZh: '五一地下通道的吉他弹唱',
    titleEn: 'Acoustic Guitar Busker in Wuyi Underpass',
    scene:
      '穿过五一广场车水马龙的地面走下台阶，地下过街通道的瓷砖墙面自带一层清澈混响。灯带下，背着旧木吉他的年轻人坐在折叠琴箱上轻轻扫弦，唱起一段慢板民谣；提着奶茶和购物袋的行人经过时脚步不自觉放缓，等副歌落尾才笑着汇入扶梯人潮。',
    sceneEn:
      'Below the bustle of Wuyi Square, the tiled pedestrian underpass carries a natural warm reverb. Beneath the strip lights, a young guitarist perched on a worn case strums an unhurried folk chorus as passersby slow their stride to listen before heading up the escalators.',
    ambientSoundZh: '瓷砖通道里的木吉他扫弦混响、清澈人声哼唱、隐约地铁低频震动与行人不紧不慢的鞋跟声',
    ambientSoundEn: 'Reverberant acoustic guitar strumming, mellow vocal melody, faint metro rumble, and unhurried tile footsteps',
    soundCues: ['underpass-guitar-reverb', 'soft-vocals', 'distant-metro-hum'],
    hours: { start: 15, end: 23 },
    weathers: ['clear', 'mist', 'rain', 'cloudy'],
    mood: 'urban-resonance',
    weight: 1.25,
  }),
  makeStreetEncounter({
    id: 'xiangjiang-post-rain-double-rainbow',
    district: 'xiangjiang',
    districts: ['xiangjiang', 'riverfront', 'juzizhou'],
    titleZh: '雨后湘江水汽散开的双彩虹',
    titleEn: 'Double Rainbow Rising Over Post-Rain Xiangjiang Mist',
    scene:
      '一阵急雨刚收住，湘江宽阔的水面上蒸腾起一层薄薄的乳白水汽。一束澄亮斜阳恰好穿破岳麓山后的云缝，一明一暗两道彩虹完整地跨过橘子洲头与江心货轮的桅杆；湿漉漉的护栏还挂着水珠，空气里满是青草、江水与雨后微凉的泥土香。',
    sceneEn:
      'Moments after a passing shower clears, a veil of silver mist lifts off the Xiangjiang. Slanting sunlight breaks over Yuelu’s ridge, arching a vivid primary rainbow and a softer twin bow right over Orange Isle while damp railings glisten in the cool breeze.',
    ambientSoundZh: '屋檐与树叶残余的滴水声、雨后变得通透的江浪轻拍、远处货轮一声低沉汽笛与江风拂耳',
    ambientSoundEn: 'Lingering droplets from leaves, crisp post-rain river waves, a distant barge horn, and cool clearing wind',
    soundCues: ['post-rain-drips', 'river-breeze', 'distant-barge-horn'],
    hours: { start: 6, end: 20 },
    weathers: ['clear', 'mist', 'cloudy', 'rain'],
    prefersJustStoppedRaining: true,
    requiresJustStoppedRaining: true,
    mood: 'after-rain-wonder',
    weight: 1.4,
  }),
  makeStreetEncounter({
    id: 'juzizhou-low-flying-gulls',
    district: 'juzizhou',
    districts: ['juzizhou', 'xiangjiang', 'riverfront'],
    titleZh: '橘子洲头低飞掠水的江鸥',
    titleEn: 'River Gulls Skimming the Water off Juzizhou Tip',
    scene:
      '站在橘子洲头的亲水石阶边，几只雪白带灰翼的江鸥贴着泛起碎金波纹的江面低飞掠过，翅尖几乎点破微卷的浪花，随即借着江心上升气流优雅地斜身盘旋。岸边柳枝被风拂得轻轻晃动，江面拖出一道道转瞬即逝的银亮涟漪。',
    sceneEn:
      'Along the water steps at the tip of Juzizhou, several silver-winged river gulls glide inches above sunlit ripples, wingtips nearly brushing the spray before banking into the mid-river updraft past swaying willows.',
    ambientSoundZh: '江鸥清亮短促的鸣叫、羽翼划开湿润空气的轻扑声、江水拍打洲头石阶的沙沙回响',
    ambientSoundEn: 'Crisp river gull calls, light wingbeats over the current, and rhythmic water lapping against stone steps',
    soundCues: ['river-gull-calls', 'wingbeat-breeze', 'stone-step-waves'],
    hours: { start: 7, end: 18 },
    weathers: ['clear', 'mist', 'cloudy'],
    mood: 'river-breeze',
    weight: 1.2,
  }),
  makeStreetEncounter({
    id: 'old-street-morning-noodle-queue',
    district: 'old-street',
    districts: ['old-street', 'old-neighborhood', 'taiping', 'urban'],
    titleZh: '清晨老粉馆门口的长队与炭火香',
    titleEn: 'Dawn Queue & Charcoal Broth Aroma at an Old Noodle Shop',
    scene:
      '天刚蒙蒙亮，老巷口那家开了二十多年的粉馆刚卸下木门板。炉膛里的蜂窝煤烧得正旺，大铁锅里乳白大骨汤翻滚着白雾，早起的街坊已经排到了拐角电线杆旁；有人干脆把红塑料矮凳当桌子，一勺滚烫的辣椒肉丝码子浇下去，炭火香混着猪油蒜叶味飘满半条巷子。',
    sceneEn:
      'At first light, wooden shutters come down at a twenty-year-old neighborhood noodle shop. Coal embers glow beneath a steaming bone-broth cauldron as early regulars form a winding queue—some already perched on low red plastic stools while chili-pork topping and lard aroma fill the lane.',
    ambientSoundZh: '蜂窝煤炉微弱噼啪声、沸汤下粉的哗啦水汽、瓷碗与筷子清脆碰撞声和街坊熟络的早安寒暄',
    ambientSoundEn: 'Crackling coal embers, boiling broth steam, clinking porcelain bowls and chopsticks, and warm dawn banter in Changsha dialect',
    soundCues: ['coal-hearth-crackle', 'boiling-broth-steam', 'bowl-chopstick-clink'],
    hours: { start: 5, end: 10 },
    weathers: ['clear', 'mist', 'rain', 'cloudy'],
    mood: 'morning-hearth',
    weight: 1.3,
  }),
  makeStreetEncounter({
    id: 'yuelu-pavilion-pine-wind',
    district: 'yuelu',
    districts: ['yuelu', 'yuelu-academy', 'campus'],
    titleZh: '岳麓山半山古亭的松风与檐铃',
    titleEn: 'Pine Wind & Eave Bells at a Yuelu Hillside Pavilion',
    scene:
      '沿着石阶拐进岳麓山半山腰的树荫，一阵带着松针清气的山风顺着山谷穿亭而过，吹得歇脚石凳旁落了几片红枫叶。亭子角落里两位提着鸟笼的大爷正轻声对弈，檐角铜铃偶尔叮当轻响一声，山下城市的车声仿佛被整片山林悄悄滤得极远。',
    sceneEn:
      'Stepping into the shaded stone steps halfway up Yuelu Mountain, a pine-scented valley breeze drifts through an old pavilion, nudging maple leaves across the benches. Two elders play a quiet game beside covered birdcages while an eave bell chimes softly above the muffled hum of the city below.',
    ambientSoundZh: '穿林松涛沙沙声、古亭檐角偶发的清脆铜铃、木棋落盘轻响与林间零星鸟鸣',
    ambientSoundEn: 'Rustling hillside pines, an occasional bronze eave bell, soft wooden chess pieces on stone, and woodland birdsong',
    soundCues: ['pine-forest-wind', 'bronze-eave-bell', 'woodland-birds'],
    hours: { start: 6, end: 18 },
    weathers: ['clear', 'mist', 'cloudy'],
    mood: 'mountain-serenity',
    weight: 1.15,
  }),
]);

const STREET_ENCOUNTER_DISTRICT_ALIASES = Object.freeze({
  xiangjiang: 'xiangjiang',
  riverfront: 'xiangjiang',
  dufu: 'xiangjiang',
  taiping: 'taiping',
  'taiping-street': 'taiping',
  taipingjie: 'taiping',
  wuyi: 'wuyi',
  'wuyi-square': 'wuyi',
  'wuyi-underpass': 'wuyi',
  underpass: 'wuyi',
  juzizhou: 'juzizhou',
  'orange-isle': 'juzizhou',
  'old-street': 'old-street',
  'old-neighborhood': 'old-street',
  pozi: 'old-street',
  yuelu: 'yuelu',
  'yuelu-academy': 'yuelu',
  'yuelu-mountain': 'yuelu',
  campus: 'yuelu',
  urban: 'urban',
});

const STREET_ENCOUNTER_WEATHER_ALIASES = Object.freeze({
  clear: 'clear',
  sunny: 'clear',
  fine: 'clear',
  mist: 'mist',
  fog: 'mist',
  haze: 'mist',
  cloudy: 'cloudy',
  overcast: 'cloudy',
  rain: 'rain',
  rainy: 'rain',
  drizzle: 'rain',
  shower: 'rain',
  storm: 'rain',
});

function normalizeEncounterDistrict(value) {
  const raw = normalizeString(value);
  if (!raw) return 'xiangjiang';
  const lowered = raw.toLowerCase();
  return STREET_ENCOUNTER_DISTRICT_ALIASES[lowered] ?? lowered;
}

function normalizeEncounterWeather(value) {
  const raw = normalizeString(value);
  if (!raw) return 'clear';
  const lowered = raw.toLowerCase();
  return STREET_ENCOUNTER_WEATHER_ALIASES[lowered] ?? 'clear';
}

function isNearHourWindow(hour, window) {
  if (hour === null || !window) return false;
  const prev = (hour + 23) % 24;
  const next = (hour + 1) % 24;
  return hourInWindow(prev, window) || hourInWindow(next, window);
}

function scoreStreetEncounter(encounter, context) {
  let score = encounter.weight * 10;

  if (encounter.requiresJustStoppedRaining && !context.justStoppedRaining) {
    return -1000;
  }

  if (context.justStoppedRaining && encounter.prefersJustStoppedRaining) {
    score += 75;
  }

  if (encounter.district === context.district) {
    score += 44;
  } else if (encounter.districts.includes(context.district)) {
    score += 32;
  } else {
    score -= 10;
  }

  if (hourInWindow(context.hour, encounter.hours)) {
    score += 24;
  } else if (isNearHourWindow(context.hour, encounter.hours)) {
    score += 6;
  } else {
    score -= 14;
  }

  if (encounter.weathers.includes(context.weather)) {
    score += 14;
  } else {
    score -= 12;
  }

  const tieBreaker =
    (hashString(
      `street-encounter:${context.seed}:${context.district}:${context.hour}:${context.weather}:${context.justStoppedRaining}:${encounter.id}`,
    ) %
      1000) /
    1000;

  return score + tieBreaker;
}

export function evaluateStreetEncounter(rawContext = {}) {
  const ctxObj = isPlainObject(rawContext) ? rawContext : {};
  const district = normalizeEncounterDistrict(ctxObj.district);
  const hour = normalizeHour(ctxObj.hour) ?? 19;
  const weather = normalizeEncounterWeather(ctxObj.weather);
  const justStoppedRaining = ctxObj.justStoppedRaining === true;
  const seed = Math.trunc(toFiniteNumber(ctxObj.seed, 0));

  const context = {
    district,
    hour,
    weather,
    justStoppedRaining,
    seed,
  };

  let bestEncounter = CHANGSHA_STREET_ENCOUNTERS[0];
  let bestScore = -Infinity;

  for (const encounter of CHANGSHA_STREET_ENCOUNTERS) {
    const score = scoreStreetEncounter(encounter, context);
    if (score > bestScore) {
      bestScore = score;
      bestEncounter = encounter;
    }
  }

  let matchedReason = 'ambient-fallback';
  if (justStoppedRaining && bestEncounter.prefersJustStoppedRaining) {
    matchedReason = 'post-rain-phenomenon';
  } else if (
    (bestEncounter.district === district || bestEncounter.districts.includes(district)) &&
    hourInWindow(hour, bestEncounter.hours)
  ) {
    matchedReason = 'district-time-harmony';
  } else if (bestEncounter.district === district || bestEncounter.districts.includes(district)) {
    matchedReason = 'district-harmony';
  }

  return Object.freeze({
    encounter: bestEncounter,
    id: bestEncounter.id,
    title: bestEncounter.title,
    titleZh: bestEncounter.titleZh,
    titleEn: bestEncounter.titleEn,
    scene: bestEncounter.scene,
    sceneEn: bestEncounter.sceneEn,
    ambientSound: bestEncounter.ambientSound,
    district,
    hour,
    weather,
    justStoppedRaining,
    seed,
    matchedReason,
    score: Number(bestScore.toFixed(3)),
    sourceType: SOURCE_TYPE,
  });
}
