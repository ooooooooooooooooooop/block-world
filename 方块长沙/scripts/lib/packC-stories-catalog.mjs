import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PHOTO_LOOKOUTS } from '../../src/city-experience.mjs';
import { SCENIC_DATA } from '../../src/scenic-routes.mjs';
import {
  CONTENT_SCOPE as NARRATIVE_CONTENT_SCOPE,
  FACTUAL_SOURCE as NARRATIVE_FACTUAL_SOURCE,
  MODEL_PRICING,
  buildSafePoiInput,
  computeSourceHash,
  estimateCostUsd,
  validateNarrativeEntry,
} from './poi-narratives-validator.mjs';
import {
  estimateTtsCostUsd,
  safeAudioId,
} from './pack2-validator.mjs';

export { MODEL_PRICING, safeAudioId };

export const PACKC_SCHEMA_VERSION = 1;
export const PACKC_CONTENT_SCOPE = 'expressive-stories-and-chronicles-only';
export const PACKC_FACTUAL_SOURCE = 'pois.json+PHOTO_LOOKOUTS+SCENIC_DATA';
export const PACKC_PROMPT_VERSION = 'v1-packC';
export const PACKC_DEFAULT_TEXT_MODEL = 'gpt-6.2-astra';
export const PACKC_DEFAULT_TTS_MODEL = 'gpt-4o-mini-tts-2025-12-15';
export const PACKC_SECONDS_PER_CHAR = 0.25;
export const PACKC_OPUS_KBPS = 24;

export const PACKC_ROUTE_COUNT = 12;
export const PACKC_EPISODES_PER_ROUTE = 9;
export const PACKC_EXPECTED_EPISODE_COUNT = PACKC_ROUTE_COUNT * PACKC_EPISODES_PER_ROUTE;
export const PACKC_EXPECTED_CHRONICLE_COUNT = 551;

export const PACKC_HOSTS = Object.freeze({
  marin: Object.freeze({
    voice: 'marin',
    speaker: '林溪',
    role: '星城漫步电台主播，声线清朗灵动，擅长捕捉街角光影、步履节奏与城市声音细节',
  }),
  cedar: Object.freeze({
    voice: 'cedar',
    speaker: '周南',
    role: '星城漫步电台主播，声线沉稳温润，熟稔湖湘人文脉络与老城地理记忆',
  }),
});

export const PACKC_HOST_VOICES = Object.freeze(['marin', 'cedar']);

export const PACKC_EPISODE_SPECS = Object.freeze({
  minChars: 220,
  maxChars: 280,
  targetChars: 250,
  minTurns: 2,
  maxTurns: 6,
  targetTurns: 4,
  turnMinChars: 16,
  turnMaxChars: 150,
  titleLimits: Object.freeze([4, 24]),
  summaryLimits: Object.freeze([16, 68]),
  ttsInstructionsLimits: Object.freeze([16, 200]),
  avgInputTokens: 1380,
  avgOutputTokens: 780,
});

export const PACKC_CHRONICLE_LIMITS = Object.freeze({
  dayVignette: Object.freeze([45, 95]),
  sunsetVignette: Object.freeze([45, 95]),
  nightVignette: Object.freeze([45, 95]),
  deepEssay: Object.freeze([160, 240]),
  'albumCaptions.firstVisit': Object.freeze([12, 42]),
  'albumCaptions.goldenHour': Object.freeze([12, 42]),
  'albumCaptions.nightShot': Object.freeze([12, 42]),
});

export const PACKC_CHRONICLE_SPECS = Object.freeze({
  avgInputTokens: 1180,
  avgOutputTokens: 980,
});

export const PACKC_PILOT_KEYS = Object.freeze([
  'radio:wuyi-old-street:ep01',
  'radio:yuelu-academy-pulse:ep02',
  'chronicle:poi:cs-a-2025-0022',
]);

export const PACKC_CLICHE_PATTERNS = Object.freeze([
  '不妨把脚步放慢些',
  '不妨放慢脚步',
  '走进这里仿佛穿越',
  '仿佛穿越回',
  '仿佛穿越时空',
  '欢迎来到',
  '亲爱的游客',
  '各位游客朋友',
  '大家好，欢迎',
  '令人流连忘返',
  '美不胜收',
  '人间烟火气，最抚凡人心',
]);

const CLICHE_REGEX = new RegExp(
  PACKC_CLICHE_PATTERNS.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
  'g',
);

const COMMERCIAL_BRAND_PATTERN = /茶颜悦色|文和友|超级文和友|费大厨|笨萝卜|黑色经典|墨茉点心局|柠季|古茗|喜茶|星巴克|麦当劳|肯德基|瑞幸|海底捞|炊烟小炒黄牛肉/g;
const DISTRICT_PATTERN = /芙蓉区|天心区|岳麓区|开福区|雨花区|望城区|长沙县|浏阳市|宁乡市/g;
const CHINESE_DIGITS = '零〇一二两三四五六七八九十百千万亿';
const NUMBER_OR_CN = `(?:\\d+(?:\\.\\d+)?|[${CHINESE_DIGITS}]+)`;
const UNLOCATED_SPATIAL_PATTERN = new RegExp([
  '(?:就在|位于|坐落于|地处|紧邻|毗邻|正对|斜对).{0,16}(?:路口|街口|街角|十字路口|交叉口|交叉处|交汇口|交汇处|转角|桥头|对面|东侧|西侧|南侧|北侧|东南侧|西南侧|东北侧|西北侧|左侧|右侧)',
  '(?:交叉[口处]|交汇[口处]|[路街巷道]与[\\u4e00-\\u9fa5]{1,8}[路街巷道]|入口(?:就在|位于|坐落于))',
  '(?:路口|街口|街角|十字路口|转角|马路|大道|桥头|牌坊|广场|主楼|门楼)(?:的)?(?:东|西|南|北|东南|西南|东北|西北|左|右|前|后)(?:侧|边|面|角|旁|口)',
  '(?:站在|停在|立于|走过|拐进|转过|穿过|沿着|顺着)(?:.{0,4})?(?:街口|路口|街角|十字路口|转角|门前|大门前|正门前|入口处|广场前|马路对面)',
  '(?:左手边|右手边|左转|右转|拐角处|转角处|斜对面|正对面)',
  `(?:步行|走路|徒步|漫步|驱车|驾车|骑行|走上|走过|只需走)(?:约|仅需|不到|大约|不过|只需)?\\s*${NUMBER_OR_CN}\\s*(?:余|多|来)?(?:分钟|刻钟|小时|步)`,
  '(?:步行|徒步|抬脚|抬步|举步|出门|下车|过马路|转个弯|穿过马路|跨过街道)(?:即可|便可|就能|即达|可达|直达|到达|抵达|便到|即到|就到)',
  '(?:几步之遥|咫尺之遥|一街之隔|一步之遥|步行直达|步行可达|信步可达|抬步即达)',
  '(?:门前|大门前|正门前|门口|大门口|正门口|门廊下|门楼下|牌坊下|入口处|出口处|检票口|售票处|游客中心)(?:广场|前坪|台阶|石阶|空地|绿地|路口|街角|两侧|旁|边)?',
  '(?:东|西|南|北|正|主|侧|后|大)门(?:前|口|外|内|旁|侧|处|广场|台阶|石阶)',
  '入口广场|主入口|前坪',
  '(?:抬头|仰头|抬眼|举目|放眼|低头|俯身|驻足|立于|站在).{0,6}(?:可见|便见|即见|望见|仰望|俯瞰|映入眼帘|便是|就是|能看到|可以看到|玻璃幕墙|大楼|主楼|高楼|飞檐|门楼|牌坊|雕塑|广场|街景|建筑群)',
  '玻璃幕墙|落地窗|外立面|主楼立面|已立模|实景建模|模型外观|打卡点位|打卡机位|拍摄机位|最佳机位',
  '(?:眼前|面前|脚下|身旁|身侧|正前方|不远处)(?:便是|就是|铺开|矗立|立着|可见|展开|延伸)',
].join('|'), 'g');

function makeRoute({
  routeId,
  title,
  subtitle,
  theme,
  mood,
  scenicAreaId = null,
  stops,
}) {
  return Object.freeze({
    routeId,
    title,
    subtitle,
    theme,
    mood,
    scenicAreaId,
    poiIds: Object.freeze(stops.map((stop) => stop.poiId)),
    episodePlans: Object.freeze(
      stops.map((stop, index) => Object.freeze({
        episodeNumber: index + 1,
        episodeCode: `ep${String(index + 1).padStart(2, '0')}`,
        focusPoiId: stop.poiId,
        scenicStopId: stop.scenicStopId ?? null,
        angle: stop.angle,
        timeMood: stop.timeMood,
      })),
    ),
  });
}

export const PACKC_RADIO_ROUTES = Object.freeze([
  makeRoute({
    routeId: 'wuyi-old-street',
    title: '五一老街烟火线',
    subtitle: '从五一广场街口穿入太平街、坡子街与古城旧巷',
    theme: '老城街巷的市井脉动、商埠余韵与日常烟火',
    mood: '明快亲切、贴近街头步行节奏',
    stops: [
      { poiId: 'cs-prd-fccc3ef517', angle: '老城十字街口的晨光与人群汇流', timeMood: 'day' },
      { poiId: 'osm-way-640440238', angle: '街心旧亭与老城南北轴线的回望', timeMood: 'day' },
      { poiId: 'osm-relation-13580383', angle: '长沙府城旧界在今日街道肌理中的隐约折线', timeMood: 'day' },
      { poiId: 'cs-prd-70eee17876', angle: '青石板与麻石坡道里的老街风貌', timeMood: 'sunset' },
      { poiId: 'osm-relation-20950759', angle: '老粮栈建筑轮廓与旧时商埠行当记忆', timeMood: 'sunset' },
      { poiId: 'cs-prd-94383b3f5e', angle: '繁华街巷深处一隅清幽的汉代文人旧迹', timeMood: 'sunset' },
      { poiId: 'osm-way-1523977885', angle: '老巷故居外的静谧树影与近现代人物足迹', timeMood: 'sunset' },
      { poiId: 'cs-prd-713a4d0628', angle: '灯火亮起时的老街食香与晚风交谈', timeMood: 'night' },
      { poiId: 'osm-node-10796263238', angle: '一碗清汤米粉背后的长沙街坊日常收尾', timeMood: 'night' },
    ],
  }),
  makeRoute({
    routeId: 'yuelu-academy-pulse',
    title: '岳麓山麓文脉线',
    subtitle: '由自卑亭循山径登麓，串联书院、红叶亭台与山巅长廊',
    theme: '千年书院学风、山林古建与登高望城心境',
    mood: '温润清雅、松弛有呼吸感',
    scenicAreaId: 'yuelu-mountain',
    stops: [
      { poiId: 'osm-way-312552700', angle: '登高必自卑的起步心气与山脚林荫', timeMood: 'day' },
      { poiId: 'cs-prd-4612f9c845', scenicStopId: 'yuelu-mountain:academy', angle: '青瓦灰墙间的湖湘学统与山风书声', timeMood: 'day' },
      { poiId: 'osm-way-321958795', scenicStopId: 'yuelu-mountain:academy-museum', angle: '书院建筑群落与东方讲学空间秩序', timeMood: 'day' },
      { poiId: 'osm-way-1544616076', scenicStopId: 'yuelu-mountain:fengyu-garden', angle: '石桥池水与园林停步间的清风雅意', timeMood: 'day' },
      { poiId: 'cs-prd-4bedd46839', scenicStopId: 'yuelu-mountain:aiwan', angle: '清风峡谷与飞檐亭影里的四季山色', timeMood: 'sunset' },
      { poiId: 'cs-prd-7b295601e3', scenicStopId: 'yuelu-mountain:lushan', angle: '古柏掩映下的山中钟影与静气', timeMood: 'sunset' },
      { poiId: 'osm-node-4810794224', scenicStopId: 'yuelu-mountain:huang-xing', angle: '苍松翠柏间的近代湖湘风骨回响', timeMood: 'sunset' },
      { poiId: 'cs-prd-d54d76d804', scenicStopId: 'yuelu-mountain:yunlu', angle: '山脊古树与俯瞰江城的开阔视角', timeMood: 'sunset' },
      { poiId: 'osm-node-4394565692', scenicStopId: 'yuelu-mountain:gallery', angle: '暮色漫过山脊时回望长沙城廓与湘江流向', timeMood: 'night' },
    ],
  }),
  makeRoute({
    routeId: 'orange-isle-gallery',
    title: '橘子洲湘江画廊线',
    subtitle: '纵行江心长洲，细读洲上老建筑、竹影与洲头江风',
    theme: '江心长洲的园林画卷、近代洋行遗存与诗意江景',
    mood: '开阔舒展、伴随江风流动感',
    scenicAreaId: 'orange-isle',
    stops: [
      { poiId: 'cs-prd-04272c9c79', scenicStopId: 'orange-isle:entry', angle: '踏上江心长洲的第一阵水汽与林梢风声', timeMood: 'day' },
      { poiId: 'osm-way-1025997507', scenicStopId: 'orange-isle:customs', angle: '洲上旧海关建筑外廊与近代商埠江景', timeMood: 'day' },
      { poiId: 'osm-way-926321428', scenicStopId: 'orange-isle:mobil', angle: '红砖旧影与绿树掩映间的百年水岸记忆', timeMood: 'day' },
      { poiId: 'osm-way-1546045026', scenicStopId: 'orange-isle:middle', angle: '江畔诗词碑刻与湘江秋水意象的对读', timeMood: 'day' },
      { poiId: 'osm-way-1545897821', scenicStopId: 'orange-isle:tang', angle: '老洋房院落外侧游道的幽静树影', timeMood: 'sunset' },
      { poiId: 'osm-node-4393348190', angle: '清风穿过竹林与洲岸步道的细碎声响', timeMood: 'sunset' },
      { poiId: 'osm-way-447781370', scenicStopId: 'orange-isle:heritage', angle: '洲岛园林中的湖湘传统手作与戏韵印象', timeMood: 'sunset' },
      { poiId: 'cs-prd-65a73941e5', scenicStopId: 'orange-isle:sculpture', angle: '暮色里仰望洲头群雕与两岸渐渐亮起的灯带', timeMood: 'night' },
      { poiId: 'osm-node-3741318540', scenicStopId: 'orange-isle:wangjiang', angle: '立于洲头水际听江声拍岸、看一江两岸灯影', timeMood: 'night' },
    ],
  }),
  makeRoute({
    routeId: 'xiangjiang-east-skyline',
    title: '湘江东岸天际线',
    subtitle: '沿东岸自南向北，从老铁路与江阁一路走向三馆一厅',
    theme: '湘江东岸由工业记忆、古典江阁向现代滨江天际线的渐变',
    mood: '视野开阔、富有建筑节奏感',
    stops: [
      { poiId: 'osm-way-546822136', angle: '城南丘陵林海里听风望江的舒朗起步', timeMood: 'day' },
      { poiId: 'osm-way-547357061', angle: '旧日铁轨意向与江岸绿道交织的工业情怀', timeMood: 'day' },
      { poiId: 'osm-way-568702026', angle: '临江草坡与江面波光里的悠闲午后', timeMood: 'day' },
      { poiId: 'osm-way-547357069', angle: '沿湘江风光带慢步看两岸山形水势铺陈', timeMood: 'sunset' },
      { poiId: 'cs-prd-8fd28c3acb', angle: '江畔飞檐重阁在落日余晖中的剪影层次', timeMood: 'sunset' },
      { poiId: 'cs-prd-fccc3ef517', angle: '由水岸向城心抬望现代楼宇群与街头暮色', timeMood: 'sunset' },
      { poiId: 'osm-way-273844033', angle: '老城北岸临江公园的晚风与舒展草木', timeMood: 'night' },
      { poiId: 'osm-relation-16731308', angle: '两江交汇处的开阔江面与对岸流光倒影', timeMood: 'night' },
      { poiId: 'cs-a-2025-0120', angle: '滨江文化建筑群的几何体量与静谧夜空', timeMood: 'night' },
    ],
  }),
  makeRoute({
    routeId: 'chaozong-historic-lanes',
    title: '潮宗街历史街巷线',
    subtitle: '慢走潮宗街、西园北里、古城门旧址与开福古刹外巷',
    theme: '麻石老街、旧城门地名记忆与城北文化街巷的新生',
    mood: '细腻怀旧、克制而有烟火温度',
    stops: [
      { poiId: 'cs-a-2025-0251', angle: '麻石路与修旧如旧砖墙间的城北慢生活', timeMood: 'day' },
      { poiId: 'osm-node-9358270882', angle: '潮宗门旧名里的临江挑水与老街往事', timeMood: 'day' },
      { poiId: 'osm-node-9358287327', angle: '通泰门原址周边街巷格局与城北老地名', timeMood: 'day' },
      { poiId: 'osm-way-1304088932', angle: '深巷院落与历代文士聚居的静雅气息', timeMood: 'day' },
      { poiId: 'osm-way-539607659', angle: '清水塘畔旧居外侧的林木清荫与岁月记忆', timeMood: 'sunset' },
      { poiId: 'osm-way-1563618226', angle: '闹市一隅旧址门楣下的沉静回望', timeMood: 'sunset' },
      { poiId: 'osm-way-640440238', angle: '黄昏车流环绕下老亭轮廓的守望感', timeMood: 'sunset' },
      { poiId: 'cs-prd-ea5ea0dc05', angle: '城北古刹红墙外侧的暮鼓余韵与平和气息', timeMood: 'night' },
      { poiId: 'osm-way-1316139288', angle: '老街北端公园晚风里的闲话收束', timeMood: 'night' },
    ],
  }),
  makeRoute({
    routeId: 'campus-redbrick-youth',
    title: '高校红砖青春线',
    subtitle: '穿行麓山南路校园林荫、桃子湖水光与后湖艺术岸线',
    theme: '无围墙大学城的红砖绿荫、青春步履与湖畔创意聚落',
    mood: '轻快明亮、带校园林荫的清风感',
    scenicAreaId: 'houhu-art-park',
    stops: [
      { poiId: 'osm-node-3933408807', angle: '麓山脚下黉门牌坊与清晨书声的相遇', timeMood: 'day' },
      { poiId: 'osm-node-12082074791', angle: '老校门红砖轮廓与几代学子的林荫路记忆', timeMood: 'day' },
      { poiId: 'osm-node-12082074774', angle: '树荫广场上的课间闲谈与轻快节奏', timeMood: 'day' },
      { poiId: 'osm-way-1539092536', angle: '桃子湖水面微风、柳影与环湖慢行体验', timeMood: 'day' },
      { poiId: 'osm-way-272516775', angle: '山脚小园里朗读声与树影交错的松弛午后', timeMood: 'sunset' },
      { poiId: 'cs-prd-3377ea4fb8', scenicStopId: 'houhu-art-park:lake-east', angle: '后湖水面落日倒影与山影相接的柔和色温', timeMood: 'sunset' },
      { poiId: 'osm-way-983563026', scenicStopId: 'houhu-art-park:art-centre', angle: '老民居与当代艺术空间在湖畔共生的气息', timeMood: 'sunset' },
      { poiId: 'osm-way-382796824', angle: '晚风里的图书馆前坪草木与求知灯火', timeMood: 'night' },
      { poiId: 'osm-node-5344997561', angle: '校碑石影下回味青春与城市共长的余韵', timeMood: 'night' },
    ],
  }),
  makeRoute({
    routeId: 'huxiang-museums-trace',
    title: '湖湘文博探源线',
    subtitle: '串联湘博、马王堆、简牍馆、隆平稻香与现代科普场馆外景',
    theme: '从汉风简牍到稻作文明与当代匠心的湖湘文化纵深',
    mood: '沉静博雅、像两位策展同行的漫谈',
    stops: [
      { poiId: 'cs-a-2025-0023', angle: '博物大馆简洁几何外立面与湖湘历史厚重感', timeMood: 'day' },
      { poiId: 'osm-node-7579104893', angle: '城东土丘遗迹与西汉楚风文化的悠远想象', timeMood: 'day' },
      { poiId: 'cs-prd-bfcf83fa87', angle: '竹木简牍背后的吴楚城邑治理与市井笔迹', timeMood: 'day' },
      { poiId: 'osm-way-466202947', angle: '江河交汇处的城市历史叙述与建筑肌理', timeMood: 'day' },
      { poiId: 'osm-node-4794443122', angle: '从水陆脉络看长沙由山水洲城走向大城的演变', timeMood: 'sunset' },
      { poiId: 'cs-prd-fdf01f852b', angle: '浏阳河畔稻穗造型意象与湖广熟天下的农耕情怀', timeMood: 'sunset' },
      { poiId: 'osm-way-492256966', angle: '山川矿脉与潇湘大地的自然造物故事', timeMood: 'sunset' },
      { poiId: 'cs-a-2025-0231', angle: '现代科技场馆外广场上的好奇心与暮色轮廓', timeMood: 'night' },
      { poiId: 'cs-a-2025-0233', angle: '湘绣、陶艺与传统技艺在当代城市里的绵延回声', timeMood: 'night' },
    ],
  }),
  makeRoute({
    routeId: 'martyrs-park-north-green',
    title: '烈士公园与城北绿意线',
    subtitle: '从年嘉湖畔与烈士塔走向马栏山、月湖与松雅湖烟波',
    theme: '城北连绵湖泊绿地、市民日常与山水林荫的呼吸感',
    mood: '松弛温厚、带湖风与草木清香',
    stops: [
      { poiId: 'cs-prd-5e5f29b166', angle: '城心湖面晨雾与老长沙几代人的公园记忆', timeMood: 'day' },
      { poiId: 'osm-way-640439297', angle: '松柏掩映中的纪念塔影与庄重平和氛围', timeMood: 'day' },
      { poiId: 'osm-way-271093405', angle: '城东小园曲径里的清幽亭影与市声反差', timeMood: 'day' },
      { poiId: 'osm-relation-16760221', angle: '浏阳河湾冲积绿洲上的开阔水岸草坪', timeMood: 'day' },
      { poiId: 'osm-way-1042529049', angle: '创意新城旁一片保留舒展起伏的城市绿坡', timeMood: 'sunset' },
      { poiId: 'osm-way-483142787', angle: '月湖水面斜阳、长桥倒影与漫步人群', timeMood: 'sunset' },
      { poiId: 'cs-a-2025-0014', angle: '城北主题游览地标外围的欢快轮廓与暮色天际', timeMood: 'sunset' },
      { poiId: 'osm-way-471129153', angle: '城北社区公园里卸下一天疲惫的邻里晚风', timeMood: 'night' },
      { poiId: 'osm-way-554625125', angle: '松雅湖开阔水域在夜色下的静谧水光', timeMood: 'night' },
    ],
  }),
  makeRoute({
    routeId: 'south-city-wall-memory',
    title: '城南古城墙记忆线',
    subtitle: '循天心阁城垣、都正街与西文庙坪，走到白沙与城南书院旧脉',
    theme: '老城南垣的城砖肌理、麻石老街与书香革命记忆',
    mood: '沉静醇厚、适合慢步细品',
    stops: [
      { poiId: 'cs-a-2025-0022', angle: '城南高岗飞檐阁影与古潭州地势俯瞰', timeMood: 'day' },
      { poiId: 'cs-prd-e4f8ac08be', angle: '厚重城砖纹理里留存的古城防御与沧桑记忆', timeMood: 'day' },
      { poiId: 'osm-relation-17922539', angle: '城垣外围林荫公园里的闲适棋语与树影', timeMood: 'day' },
      { poiId: 'cs-prd-738ac9ea06', angle: '青砖老屋、木门檐影与清静小巷的转折层次', timeMood: 'day' },
      { poiId: 'osm-node-9358323562', angle: '正南门旧名所系的老城出入咽喉记忆', timeMood: 'sunset' },
      { poiId: 'cs-prd-884c9c0cc8', angle: '文庙旧韵与老城南市井巷弄交错的烟火温度', timeMood: 'sunset' },
      { poiId: 'osm-node-4619022539', angle: '老城书声与百年中学街区的朴素文风', timeMood: 'sunset' },
      { poiId: 'osm-way-273262653', angle: '白沙水脉记忆与城南绿园的清凉晚气', timeMood: 'night' },
      { poiId: 'osm-node-12179472261', angle: '城南江岸旧校舍轮廓里的青春理想回响', timeMood: 'night' },
    ],
  }),
  makeRoute({
    routeId: 'binjiang-newtown-night',
    title: '滨江新城夜色线',
    subtitle: '从渔人码头一路南行至梅溪湖艺术中心与洋湖美术馆水岸',
    theme: '湘江西岸现代滨江水岸、流线艺术建筑与松弛夜韵',
    mood: '摩登松弛、带有水岸晚风的轻快感',
    scenicAreaId: 'meixi-lake',
    stops: [
      { poiId: 'cs-a-2025-0232', angle: '西岸临江欧式建筑群在暮色降临前的暖光层次', timeMood: 'sunset' },
      { poiId: 'osm-way-566508095', angle: '江岸水上公园的木栈道倒影与微凉水风', timeMood: 'sunset' },
      { poiId: 'osm-way-757318881', angle: '新城楼宇之间被珍藏的一片古樟浓荫', timeMood: 'sunset' },
      { poiId: 'osm-way-902042658', angle: '滨江山丘绿地回望江岸灯火渐起的开阔视野', timeMood: 'sunset' },
      { poiId: 'osm-relation-16735978', angle: '西湖水面与远山剪影勾勒的西岸静谧黄昏', timeMood: 'sunset' },
      { poiId: 'cs-prd-c0042e3c70', angle: '白色流线建筑曲线在湖面夜色中的雕塑光影', timeMood: 'night' },
      { poiId: 'osm-way-902352037', scenicStopId: 'meixi-lake:knot-view', angle: '环湖步道与跨湖桥影交织的现代城市客厅', timeMood: 'night' },
      { poiId: 'cs-prd-70f6972909', angle: '清水混凝土极简几何与江畔夜色的留白美学', timeMood: 'night' },
      { poiId: 'cs-prd-c348ba0aff', angle: '临水美术馆外广场灯光倒映湖面的静雅收束', timeMood: 'night' },
    ],
  }),
  makeRoute({
    routeId: 'star-city-bridges-ferries',
    title: '星城桥梁与渡口线',
    subtitle: '寻访旧日江岸渡口、航务遗存、浏阳河口与湘江洲滩',
    theme: '从老渡口木船到跨江长桥的星城水陆变迁与两岸对话',
    mood: '辽阔沧桑又富人情味',
    stops: [
      { poiId: 'osm-way-1527129546', angle: '旧日湘江航务遗存背后的帆影与汽笛记忆', timeMood: 'day' },
      { poiId: 'osm-node-9358305903', angle: '大西门旧址与当年城垣面向湘江的渡口喧声', timeMood: 'day' },
      { poiId: 'osm-way-1540012982', angle: '老江岸庙宇遗迹与水运商旅的祈安风俗', timeMood: 'day' },
      { poiId: 'osm-relation-16734078', angle: '西岸江滩开阔视野与对望老城天际线的空间感', timeMood: 'day' },
      { poiId: 'osm-way-1539176873', angle: '岳麓山下水岸旧居与远航理想的精神映照', timeMood: 'sunset' },
      { poiId: 'osm-relation-16731303', angle: '湘江与浏阳河交汇三角洲头的风向与水色', timeMood: 'sunset' },
      { poiId: 'osm-relation-16741773', angle: '绵延江岸绿道上长桥卧波的黄昏剪影', timeMood: 'sunset' },
      { poiId: 'cs-a-2025-0219', angle: '浏阳河弯道畔灯火流转与民谣旋律里的浪漫夜色', timeMood: 'night' },
      { poiId: 'cs-a-2025-0228', angle: '城南江心绿洲水色与远离尘嚣的江风尾声', timeMood: 'night' },
    ],
  }),
  makeRoute({
    routeId: 'changsha-four-seasons',
    title: '长沙四季风物漫步线',
    subtitle: '以春花、夏湿、秋枫、冬水串起星城四时流转的园林画卷',
    theme: '星城四季植物物候、水岸湿地与城中山水四时节律',
    mood: '诗意从容、随四季光影变幻语气',
    scenicAreaId: 'hunan-botanical',
    stops: [
      { poiId: 'cs-a-2025-0052', scenicStopId: 'hunan-botanical:lake-east', angle: '春日樱湖花影与林间薄雾里的清新启程', timeMood: 'day' },
      { poiId: 'osm-way-492244390', angle: '城东丘陵林木间的早春新绿与轻快步履', timeMood: 'day' },
      { poiId: 'cs-a-2025-0068', scenicStopId: 'yanghu-wetland:tower-front', angle: '初夏湿地荷风、白鹭掠水与辽阔苇荡', timeMood: 'day' },
      { poiId: 'osm-way-643106023', angle: '盛夏浏阳河东岸开阔绿地与晴空云影', timeMood: 'day' },
      { poiId: 'osm-way-566739724', angle: '初秋街巷公园里悄然漫开的桂香与午后光斑', timeMood: 'sunset' },
      { poiId: 'osm-way-546822138', angle: '圭塘河水岸秋风、亲水绿带与落日柔光', timeMood: 'sunset' },
      { poiId: 'cs-prd-4bedd46839', angle: '深秋山谷霜叶初染与古亭飞檐的经典对景', timeMood: 'sunset' },
      { poiId: 'osm-way-552605425', angle: '冬日晴午老公园松柏草坪间的暖意与清朗', timeMood: 'sunset' },
      { poiId: 'osm-way-1277896393', scenicStopId: 'meixi-lake:city-island', angle: '岁末清冽湖风与灯影流转中的四季回环收束', timeMood: 'night' },
    ],
  }),
]);

function hasUsableWorld(poi) {
  return Boolean(poi?.world && Number.isFinite(poi.world.x) && Number.isFinite(poi.world.z));
}

function byId(a, b) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function districtsOf(poi) {
  const values = [
    ...(Array.isArray(poi?.districts) ? poi.districts : []),
    ...(typeof poi?.district === 'string' && poi.district.trim() ? [poi.district.trim()] : []),
  ];
  return [...new Set(values)];
}

function normalizePhotoLookout(lookout) {
  return {
    ...lookout,
    name: lookout.title,
    aliases: lookout.short ? [lookout.short] : [],
    category: '摄影观景点',
    grade: null,
    districts: lookout.id === 'photo:heiwado' ? ['天心区', '芙蓉区'] : [],
    productionScope: { status: 'included-urban' },
    isPhotoLookout: true,
  };
}

function buildToneReference(narrativesById, poiId) {
  const entry = poiId ? narrativesById?.[poiId] : null;
  if (!entry) return null;
  return {
    tagline: entry.tagline ?? null,
    culturalIntro: entry.culturalIntro ?? null,
    detail: entry.detail ?? null,
  };
}

function buildScenicStopMap(scenicData) {
  const map = new Map();
  for (const area of scenicData?.areas ?? []) {
    for (const stop of area.stops ?? []) {
      map.set(`${area.id}:${stop.id}`, { area, stop });
    }
  }
  return map;
}

function buildEpisodeItems(routesSpec, poiById, narrativesById, scenicStopMap) {
  if (routesSpec.length !== PACKC_ROUTE_COUNT) {
    throw new Error(`包 C 漫游路线数必须为 ${PACKC_ROUTE_COUNT}，当前为 ${routesSpec.length}`);
  }
  const routes = [];
  const episodes = [];

  for (const spec of routesSpec) {
    if (spec.episodePlans.length !== PACKC_EPISODES_PER_ROUTE) {
      throw new Error(`路线 ${spec.routeId} 集数必须为 ${PACKC_EPISODES_PER_ROUTE}，当前为 ${spec.episodePlans.length}`);
    }
    const routePois = [];
    const routeDistricts = new Set();
    const routeGrades = new Set();

    for (const poiId of spec.poiIds) {
      const poi = poiById.get(poiId);
      if (!poi) throw new Error(`路线 ${spec.routeId} 引用了不存在的 POI：${poiId}`);
      if (!hasUsableWorld(poi)) throw new Error(`路线 ${spec.routeId} 引用了无有效坐标的 POI：${poiId} (${poi.name})`);
      routePois.push({
        id: poi.id,
        name: poi.name,
        category: poi.category ?? null,
        grade: poi.grade ?? null,
        districts: districtsOf(poi),
        world: { x: poi.world.x, z: poi.world.z },
      });
      for (const d of districtsOf(poi)) routeDistricts.add(d);
      if (poi.grade) routeGrades.add(poi.grade);
    }

    const allowedDistricts = [...routeDistricts];
    const allowedGrades = [...routeGrades];
    routes.push({
      routeId: spec.routeId,
      title: spec.title,
      subtitle: spec.subtitle,
      theme: spec.theme,
      mood: spec.mood,
      scenicAreaId: spec.scenicAreaId,
      poiIds: [...spec.poiIds],
      districts: allowedDistricts,
      episodeCount: spec.episodePlans.length,
      pois: routePois,
    });

    for (const plan of spec.episodePlans) {
      const focusPoi = poiById.get(plan.focusPoiId);
      if (!focusPoi || !hasUsableWorld(focusPoi)) {
        throw new Error(`路线 ${spec.routeId} 第 ${plan.episodeNumber} 集聚焦 POI 无效：${plan.focusPoiId}`);
      }
      let scenicStopInfo = null;
      if (plan.scenicStopId) {
        const found = scenicStopMap.get(plan.scenicStopId);
        if (!found) throw new Error(`路线 ${spec.routeId} 引用了不存在的景区游线站点：${plan.scenicStopId}`);
        scenicStopInfo = {
          id: plan.scenicStopId,
          areaId: found.area.id,
          areaName: found.area.name,
          stopId: found.stop.id,
          stopName: found.stop.name,
        };
      }

      const prevPlan = spec.episodePlans[plan.episodeNumber - 2] ?? null;
      const nextPlan = spec.episodePlans[plan.episodeNumber] ?? null;
      const prevPoi = prevPlan ? poiById.get(prevPlan.focusPoiId) : null;
      const nextPoi = nextPlan ? poiById.get(nextPlan.focusPoiId) : null;
      const key = `radio:${spec.routeId}:${plan.episodeCode}`;
      const safeId = safeAudioId(`${spec.routeId}-${plan.episodeCode}`);
      const safeInput = {
        routeId: spec.routeId,
        routeTitle: spec.title,
        routeSubtitle: spec.subtitle,
        routeTheme: spec.theme,
        routeMood: spec.mood,
        episodeNumber: plan.episodeNumber,
        episodeTotal: PACKC_EPISODES_PER_ROUTE,
        timeMood: plan.timeMood,
        angle: plan.angle,
        focusPlace: buildSafePoiInput(focusPoi, poiById),
        scenicStop: scenicStopInfo,
        previousPlaceName: prevPoi?.name ?? null,
        nextPlaceName: nextPoi?.name ?? null,
        routePlaceNames: routePois.map((p) => p.name),
        allowedDistricts,
        allowedGrades,
        hosts: PACKC_HOSTS,
      };

      const item = {
        key,
        kind: 'radio',
        routeId: spec.routeId,
        routeTitle: spec.title,
        episodeNumber: plan.episodeNumber,
        episodeCode: plan.episodeCode,
        safeId,
        name: `${spec.title} 第${plan.episodeNumber}集·${focusPoi.name}`,
        focusPoiId: focusPoi.id,
        focusPoiName: focusPoi.name,
        poiIds: [...spec.poiIds],
        scenicAreaId: spec.scenicAreaId,
        scenicStopId: plan.scenicStopId,
        timeMood: plan.timeMood,
        angle: plan.angle,
        hosts: [...PACKC_HOST_VOICES],
        minChars: PACKC_EPISODE_SPECS.minChars,
        maxChars: PACKC_EPISODE_SPECS.maxChars,
        targetChars: PACKC_EPISODE_SPECS.targetChars,
        audioDir: `assets/audio/radio/${spec.routeId}`,
        districts: allowedDistricts,
        allowedGrades,
        safeInput,
        toneReference: buildToneReference(narrativesById, focusPoi.id),
      };
      episodes.push({
        ...item,
        sourceHash: computeSourceHash({ key: item.key, safeInput: item.safeInput }),
      });
    }
  }

  return { routes, episodes };
}

function buildPoiChronicleItem(poi, poiById, narrativesById) {
  const located = hasUsableWorld(poi);
  const districts = districtsOf(poi);
  const sourceKind = poi.isPhotoLookout ? 'photo-lookout' : 'poi';
  const key = poi.isPhotoLookout ? `chronicle:photo:${poi.id}` : `chronicle:poi:${poi.id}`;
  const safeId = safeAudioId(poi.isPhotoLookout ? `photo-${poi.id}` : `poi-${poi.id}`);
  const safeInput = {
    ...buildSafePoiInput(poi, poiById),
    sourceKind,
    located,
    productionStatus: poi.productionScope?.status ?? null,
  };
  const item = {
    key,
    kind: 'chronicles',
    sourceKind,
    sourceId: poi.id,
    poiId: poi.id,
    safeId,
    name: poi.name,
    category: poi.category ?? null,
    grade: poi.grade ?? null,
    districts,
    located,
    productionStatus: poi.productionScope?.status ?? null,
    safeInput,
    toneReference: buildToneReference(narrativesById, poi.id),
    validationPoi: {
      id: poi.id,
      name: poi.name,
      grade: poi.grade ?? null,
      districts,
      district: districts[0] ?? null,
    },
  };
  return {
    ...item,
    sourceHash: computeSourceHash({ key: item.key, safeInput: item.safeInput }),
  };
}

function buildStopChronicleItem(area, stop, poiById, narrativesById) {
  const parentPoi = area.poiId ? poiById.get(area.poiId) ?? null : null;
  const linkedPoi = stop.poiId ? poiById.get(stop.poiId) ?? null : null;
  const districts = [...new Set([...districtsOf(parentPoi), ...districtsOf(linkedPoi)])];
  const grade = linkedPoi?.grade ?? parentPoi?.grade ?? null;
  const stopSourceId = `${area.id}:${stop.id}`;
  const key = `chronicle:stop:${stopSourceId}`;
  const safeId = safeAudioId(`stop-${stopSourceId}`);
  const safeInput = {
    id: stopSourceId,
    name: stop.name,
    sourceKind: 'scenic-stop',
    located: true,
    scenicAreaId: area.id,
    scenicAreaName: area.name,
    areaPoiId: area.poiId ?? null,
    linkedPoiId: stop.poiId ?? null,
    linkedPoiName: linkedPoi?.name ?? null,
    districts,
    category: linkedPoi?.category ?? parentPoi?.category ?? '景区游线子站',
    grade,
    role: stop.role ?? 'observation',
  };
  const item = {
    key,
    kind: 'chronicles',
    sourceKind: 'scenic-stop',
    sourceId: stopSourceId,
    areaId: area.id,
    areaName: area.name,
    areaPoiId: area.poiId ?? null,
    stopId: stop.id,
    poiId: stop.poiId ?? null,
    safeId,
    name: stop.name,
    category: safeInput.category,
    grade,
    districts,
    located: true,
    productionStatus: parentPoi?.productionScope?.status ?? 'included-urban',
    safeInput,
    toneReference: buildToneReference(narrativesById, stop.poiId) ?? buildToneReference(narrativesById, area.poiId),
    validationPoi: {
      id: stopSourceId,
      name: stop.name,
      grade,
      districts,
      district: districts[0] ?? null,
    },
  };
  return {
    ...item,
    sourceHash: computeSourceHash({ key: item.key, safeInput: item.safeInput }),
  };
}

export function buildPackCCatalog({
  poisRecords,
  narrativesDocument = null,
  photoLookouts = PHOTO_LOOKOUTS,
  scenicData = SCENIC_DATA,
} = {}) {
  if (!Array.isArray(poisRecords)) throw new TypeError('poisRecords 必须是数组');
  const poiById = new Map(poisRecords.map((poi) => [poi.id, poi]));
  const narrativesById = narrativesDocument?.byId ?? narrativesDocument ?? {};
  const scenicStopMap = buildScenicStopMap(scenicData);

  const { routes, episodes } = buildEpisodeItems(PACKC_RADIO_ROUTES, poiById, narrativesById, scenicStopMap);

  const poiChronicles = [...poisRecords]
    .sort(byId)
    .map((poi) => buildPoiChronicleItem(poi, poiById, narrativesById));
  const stopChronicles = (scenicData?.areas ?? []).flatMap((area) => (
    (area.stops ?? []).map((stop) => buildStopChronicleItem(area, stop, poiById, narrativesById))
  ));
  const lookoutChronicles = [...photoLookouts]
    .map(normalizePhotoLookout)
    .sort(byId)
    .map((lookout) => buildPoiChronicleItem(lookout, poiById, narrativesById));

  const chronicles = [...poiChronicles, ...stopChronicles, ...lookoutChronicles];
  const items = [...episodes, ...chronicles];
  const byKey = new Map(items.map((item) => [item.key, item]));
  if (byKey.size !== items.length) {
    throw new Error(`包 C 清册存在重复 key：总条目 ${items.length}，唯一 key ${byKey.size}`);
  }
  const routesById = new Map(routes.map((route) => [route.routeId, route]));

  return {
    routes,
    routesById,
    episodes,
    chronicles,
    items,
    byKey,
    byKind: {
      radio: episodes,
      chronicles,
    },
    counts: {
      routes: routes.length,
      episodesPerRoute: PACKC_EPISODES_PER_ROUTE,
      episodes: episodes.length,
      chronicles: chronicles.length,
      chroniclePois: poiChronicles.length,
      chronicleScenicStops: stopChronicles.length,
      chroniclePhotoLookouts: lookoutChronicles.length,
      total: items.length,
    },
  };
}

export function loadPackCCatalog(rootDir) {
  const poisFile = path.join(rootDir, 'data', 'pois.json');
  const narrativesFile = path.join(rootDir, 'data', 'poi-narratives.json');
  const poisDoc = JSON.parse(readFileSync(poisFile, 'utf8'));
  const poisRecords = Array.isArray(poisDoc) ? poisDoc : poisDoc.records;
  let narrativesDocument = null;
  try {
    narrativesDocument = JSON.parse(readFileSync(narrativesFile, 'utf8'));
  } catch {
    narrativesDocument = null;
  }
  return buildPackCCatalog({ poisRecords, narrativesDocument });
}

function addError(errors, code, field, message) {
  errors.push({ code, field, message });
}

function deduplicateErrors(errors) {
  const seen = new Set();
  return errors.filter((error) => {
    const sig = `${error.code}|${error.field}|${error.message}`;
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
}

function scanPattern(errors, code, fields, combinedText, pattern, message) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  let added = false;
  for (const { field, text } of fields) {
    const matches = [...text.matchAll(new RegExp(pattern.source, flags))].map((match) => match[0]);
    if (matches.length > 0) {
      addError(errors, code, field, `${message}：${[...new Set(matches)].join('、')}`);
      added = true;
    }
  }
  if (!added && fields.length > 1) {
    const matches = [...combinedText.matchAll(new RegExp(pattern.source, flags))].map((match) => match[0]);
    if (matches.length > 0) {
      addError(errors, code, 'combined', `${message}：${[...new Set(matches)].join('、')}`);
    }
  }
}

function gradeMentions(text) {
  const mentions = [];
  const numericPattern = /([1-5一二三四五])[AaＡａ]级?/g;
  const letterPattern = /(?<![A-Za-z])(?:([AaＡａ]{2,5})(?:级)?(?:景区)?|([AaＡａ])(?:级(?:景区)?|景区))(?![A-Za-z])/g;
  const chineseLevels = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5 };

  for (const match of text.matchAll(numericPattern)) {
    const token = match[1];
    mentions.push({
      level: chineseLevels[token] ?? Number(token),
      start: match.index,
      end: match.index + match[0].length,
      text: match[0],
    });
  }
  for (const match of text.matchAll(letterPattern)) {
    const start = match.index;
    const end = start + match[0].length;
    if (mentions.some((item) => start < item.end && end > item.start)) continue;
    const letters = match[1] ?? match[2] ?? '';
    mentions.push({ level: letters.length, start, end, text: match[0] });
  }
  return mentions;
}

function parseGradeLevel(grade) {
  if (grade == null || String(grade).trim() === '') return null;
  const text = String(grade).trim();
  const numeric = text.match(/[1-5]/);
  if (numeric) return Number(numeric[0]);
  const chinese = text.match(/[一二三四五]/);
  if (chinese) return { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5 }[chinese[0]];
  const letters = text.match(/[AaＡａ]{1,5}/);
  return letters ? letters[0].length : null;
}

function scanFactualRedLines(errors, fields, { allowedDistricts = [], allowedGrades = [] }) {
  const combinedText = fields.map((f) => f.text).join(' ');

  scanPattern(errors, 'R2', fields, combinedText,
    /(?<![\d.])(?:11[1-4]|2[7-9])\.\d+|东经|西经|北纬|南纬|WGS84|经纬度|坐标.{0,12}\d/gi,
    '不得包含经纬度或坐标数字');
  scanPattern(errors, 'R3', fields, combinedText,
    /\d+号(?:院|楼|栋)?|(?:路|街|巷|大道)\d+号|地铁\d+号线|公交\d+路|[1-9]号口/g,
    '不得包含门牌号或具体公交地铁口');
  scanPattern(errors, 'R4', fields, combinedText,
    /门票|票价|入园费|收费|免费开放|免门票|免预约|需预约|购票|售票|\d+(?:元|块|RMB|¥)|¥\d+/gi,
    '不得断言票价、预约或收费信息');
  scanPattern(errors, 'R5', fields, combinedText,
    /\d{1,2}[:：]\d{2}|开放时间|营业时间|闭馆|停止入园|全天开放|24小时开放|(?:上午|下午|早|晚)\d+点/g,
    '不得断言开放时间或闭馆时刻');

  const legalGradeLevels = new Set(allowedGrades.map(parseGradeLevel).filter((v) => v != null));
  for (const { field, text } of fields) {
    const mentions = gradeMentions(text);
    const invalid = mentions.filter((m) => !legalGradeLevels.has(m.level));
    if (invalid.length > 0) {
      const reason = legalGradeLevels.size === 0
        ? '输入无 A 级评级记录，不得断言评级'
        : `评级必须属于合法集合（${[...legalGradeLevels].map((l) => `${l}A`).join('、')}）`;
      addError(errors, 'R6', field, `${reason}：${invalid.map((m) => m.text).join('、')}`);
    }
  }

  scanPattern(errors, 'R7', fields, combinedText,
    new RegExp(`(?:${NUMBER_OR_CN}\\s*(?:平方公里|平方千米|平方米|平米|公里|千米|公顷|级台阶|米|亩|㎡|(?:km|m)(?![A-Za-z]))|\\d+\\s*层(?:高|楼)?|[二两三四五六七八九十百千]+\\s*层(?:高|楼|建筑|塔|阁)|海拔|占地|建筑面积|高达\\s*${NUMBER_OR_CN})`, 'gi'),
    '不得包含精确尺寸、面积、海拔或楼层');
  scanPattern(errors, 'R8', fields, combinedText,
    /(?:从|由|经|沿|至|在)(?:东|西|南|北|东南|西南|东北|西北|正|主|侧|后)(?:大?门|入口|出口|检票口|游客中心)|(?:东|西|南|北|正)门(?:进入|入园|开放|通行|可达)|完整还原|1[:：]1(?:还原|复刻)|高度还原|精细建模|实景复刻|步入(?:馆内|展厅|室内|殿内)|进入(?:展厅|内部|室内)参观|场馆内陈列/g,
    '不得断言具体方位入口、完整还原或入内参观');

  const legalDistricts = new Set(allowedDistricts);
  for (const { field, text } of fields) {
    const mentioned = [...text.matchAll(DISTRICT_PATTERN)].map((match) => match[0]);
    const invalid = [...new Set(mentioned.filter((d) => !legalDistricts.has(d)))];
    if (invalid.length > 0) {
      addError(errors, 'R9', field, `行政区不属于合法集合：${invalid.join('、')}`);
    }
  }

  scanPattern(errors, 'R10', fields, combinedText,
    /[\r\n*#`]|https?:\/\/|网红打卡|打卡圣地|必去景点|绝对不容错过|绝美出片|宝藏打卡|天花板/gi,
    '不得包含换行、Markdown、URL 或廉价营销词');
  scanPattern(errors, 'R11', fields, combinedText, COMMERCIAL_BRAND_PATTERN, '不得虚构或植入商业品牌');
  scanPattern(errors, 'R14', fields, combinedText, CLICHE_REGEX, '不得使用高频套话或景区广播腔');
}

export function validatePackCEpisode(item, draft) {
  const errors = [];
  if (!item || typeof item !== 'object') {
    return { ok: false, errors: [{ code: 'R1', field: 'item', message: '电台剧集条目缺失或无效' }] };
  }
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    return { ok: false, errors: [{ code: 'R1', field: 'draft', message: '稿件对象必填且必须是 JSON 对象' }] };
  }

  const fields = [];
  const checkString = (field, value, [min, max], collectForContent = true) => {
    if (typeof value !== 'string' || !value.trim()) {
      addError(errors, 'R1', field, `${field} 必填且必须是非空字符串`);
      return;
    }
    const len = [...value.trim()].length;
    if (len < min || len > max) {
      addError(errors, 'R1', field, `字数为 ${len}，必须在 ${min}–${max} 之间`);
    }
    if (collectForContent) fields.push({ field, text: value });
  };

  checkString('title', draft.title, PACKC_EPISODE_SPECS.titleLimits, true);
  checkString('summary', draft.summary, PACKC_EPISODE_SPECS.summaryLimits, true);
  checkString('ttsInstructions', draft.ttsInstructions, PACKC_EPISODE_SPECS.ttsInstructionsLimits, false);
  if (typeof draft.ttsInstructions === 'string' && /[\r\n*#`]|https?:\/\//i.test(draft.ttsInstructions)) {
    addError(errors, 'R10', 'ttsInstructions', 'ttsInstructions 不得包含换行、Markdown 或 URL');
  }

  const turns = draft.turns;
  if (!Array.isArray(turns)) {
    addError(errors, 'R1', 'turns', 'turns 必填且必须是双主播对谈段落数组');
  } else {
    if (turns.length < PACKC_EPISODE_SPECS.minTurns || turns.length > PACKC_EPISODE_SPECS.maxTurns) {
      addError(
        errors,
        'R1',
        'turns',
        `对谈段数为 ${turns.length}，必须在 ${PACKC_EPISODE_SPECS.minTurns}–${PACKC_EPISODE_SPECS.maxTurns} 段之间`,
      );
    }

    const voicesUsed = new Set();
    let totalSpokenChars = 0;

    turns.forEach((turn, index) => {
      const base = `turns[${index}]`;
      if (!turn || typeof turn !== 'object' || Array.isArray(turn)) {
        addError(errors, 'R1', base, '每段对谈必须是对象');
        return;
      }
      if (!PACKC_HOST_VOICES.includes(turn.voice)) {
        addError(errors, 'R1', `${base}.voice`, `voice 仅允许 ${PACKC_HOST_VOICES.join(' / ')}`);
      } else {
        voicesUsed.add(turn.voice);
      }
      if (typeof turn.speaker !== 'string' || !turn.speaker.trim()) {
        addError(errors, 'R1', `${base}.speaker`, 'speaker 必填且必须是非空字符串');
      } else if (PACKC_HOSTS[turn.voice] && !['marin', 'cedar', PACKC_HOSTS[turn.voice].speaker].includes(turn.speaker.trim())) {
        addError(errors, 'R1', `${base}.speaker`, `speaker 与 voice=${turn.voice} 不匹配，应为 ${PACKC_HOSTS[turn.voice].speaker}`);
      }
      if (typeof turn.text !== 'string' || !turn.text.trim()) {
        addError(errors, 'R1', `${base}.text`, 'text 必填且必须是非空字符串');
      } else {
        const len = [...turn.text.trim()].length;
        totalSpokenChars += len;
        if (len < PACKC_EPISODE_SPECS.turnMinChars || len > PACKC_EPISODE_SPECS.turnMaxChars) {
          addError(
            errors,
            'R1',
            `${base}.text`,
            `单段台词字数为 ${len}，必须在 ${PACKC_EPISODE_SPECS.turnMinChars}–${PACKC_EPISODE_SPECS.turnMaxChars} 之间`,
          );
        }
        fields.push({ field: `${base}.text`, text: turn.text });
      }
      if (turn.ttsInstructions !== undefined && turn.ttsInstructions !== null && turn.ttsInstructions !== '') {
        if (typeof turn.ttsInstructions !== 'string') {
          addError(errors, 'R1', `${base}.ttsInstructions`, '段落 ttsInstructions 必须是字符串');
        } else {
          const instLen = [...turn.ttsInstructions.trim()].length;
          if (instLen < 12 || instLen > 180) {
            addError(errors, 'R1', `${base}.ttsInstructions`, `段落语气指令长度为 ${instLen}，必须在 12–180 之间`);
          }
          if (/[\r\n*#`]|https?:\/\//i.test(turn.ttsInstructions)) {
            addError(errors, 'R10', `${base}.ttsInstructions`, '段落 ttsInstructions 不得包含换行、Markdown 或 URL');
          }
        }
      }
    });

    for (const requiredVoice of PACKC_HOST_VOICES) {
      if (!voicesUsed.has(requiredVoice)) {
        addError(errors, 'R1', 'turns', `双主播对谈必须同时包含 ${PACKC_HOST_VOICES.join(' 与 ')}，缺少 ${requiredVoice}`);
      }
    }

    const minChars = item.minChars ?? PACKC_EPISODE_SPECS.minChars;
    const maxChars = item.maxChars ?? PACKC_EPISODE_SPECS.maxChars;
    if (totalSpokenChars < minChars || totalSpokenChars > maxChars) {
      addError(errors, 'R1', 'turns', `整集台词总字数为 ${totalSpokenChars}，必须在 ${minChars}–${maxChars} 之间`);
    }
  }

  if (fields.length > 0) {
    scanFactualRedLines(errors, fields, {
      allowedDistricts: item.districts ?? [],
      allowedGrades: item.allowedGrades ?? [],
    });
  }

  return { ok: errors.length === 0, errors: deduplicateErrors(errors) };
}

function chronicleFieldValue(draft, fieldPath) {
  if (fieldPath.startsWith('albumCaptions.')) {
    return draft?.albumCaptions?.[fieldPath.slice('albumCaptions.'.length)];
  }
  return draft?.[fieldPath];
}

export function validatePackCChronicle(item, draft) {
  const errors = [];
  if (!item || typeof item !== 'object') {
    return { ok: false, errors: [{ code: 'R1', field: 'item', message: '风物长卷条目缺失或无效' }] };
  }
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    return { ok: false, errors: [{ code: 'R1', field: 'draft', message: '风物长卷稿件必填且必须是 JSON 对象' }] };
  }
  if (!draft.albumCaptions || typeof draft.albumCaptions !== 'object' || Array.isArray(draft.albumCaptions)) {
    addError(errors, 'R1', 'albumCaptions', 'albumCaptions 必填且必须是对象（含 firstVisit / goldenHour / nightShot）');
  }

  const fields = [];
  for (const [fieldPath, [min, max]] of Object.entries(PACKC_CHRONICLE_LIMITS)) {
    const value = chronicleFieldValue(draft, fieldPath);
    if (typeof value !== 'string' || !value.trim()) {
      addError(errors, 'R1', fieldPath, `${fieldPath} 必填且必须是非空字符串`);
      continue;
    }
    const len = [...value.trim()].length;
    if (len < min || len > max) {
      addError(errors, 'R1', fieldPath, `字数为 ${len}，必须在 ${min}–${max} 之间`);
    }
    fields.push({ field: fieldPath, text: value });
  }

  const vignettes = [draft.dayVignette, draft.sunsetVignette, draft.nightVignette]
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => v.trim());
  if (vignettes.length === 3 && new Set(vignettes).size < 3) {
    addError(errors, 'R1', 'vignettes', '晴日/暮色/夜色三时段风物不可雷同重复');
  }

  const captions = [
    draft.albumCaptions?.firstVisit,
    draft.albumCaptions?.goldenHour,
    draft.albumCaptions?.nightShot,
  ]
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => v.trim());
  if (captions.length === 3 && new Set(captions).size < 3) {
    addError(errors, 'R1', 'albumCaptions', '三档相册动态题跋不可雷同重复');
  }

  if (fields.length > 0) {
    const validationPoi = item.validationPoi ?? {
      id: item.sourceId ?? item.poiId ?? 'unknown',
      name: item.name ?? 'unknown',
      grade: item.grade ?? null,
      districts: item.districts ?? [],
      district: item.districts?.[0] ?? null,
    };

    const allowedGrades = validationPoi.grade ? [validationPoi.grade] : [];
    const allowedDistricts = districtsOf(validationPoi);
    scanFactualRedLines(errors, fields, { allowedDistricts, allowedGrades });

    if (item.located === false) {
      const combinedText = fields.map((f) => f.text).join(' ');
      scanPattern(
        errors,
        'R15',
        fields,
        combinedText,
        UNLOCATED_SPATIAL_PATTERN,
        '未定位 POI（located=false）严禁虚构具体街口方位、步行距离、门前入口或实景立面描述',
      );
    }

    // 同时复用核心叙事校验器校验 deepEssay，确保口径 100% 同步
    if (typeof draft.deepEssay === 'string' && draft.deepEssay.trim()) {
      const synthetic = {
        id: validationPoi.id,
        name: validationPoi.name,
        contentScope: NARRATIVE_CONTENT_SCOPE,
        factualSource: NARRATIVE_FACTUAL_SOURCE,
        tagline: draft.deepEssay,
        culturalIntro: draft.deepEssay,
        detail: draft.deepEssay,
        stamp: draft.deepEssay,
        stampNote: draft.deepEssay,
        photoGuide: {
          visualFocus: draft.deepEssay,
          framing: draft.deepEssay,
          suggestedTime: 'day',
          timeReason: draft.deepEssay,
        },
      };
      const inherited = validateNarrativeEntry(synthetic, validationPoi).errors
        .filter((e) => /^R(?:2|3|4|5|6|7|8|9|10)$/.test(e.code))
        .map((e) => ({ ...e, field: 'deepEssay' }));
      errors.push(...inherited);
    }
  }

  return { ok: errors.length === 0, errors: deduplicateErrors(errors) };
}

export function estimatePackCCostUsd(catalog, {
  textModel = PACKC_DEFAULT_TEXT_MODEL,
  ttsModel = PACKC_DEFAULT_TTS_MODEL,
  batch = true,
  secondsPerChar = PACKC_SECONDS_PER_CHAR,
  opusKbps = PACKC_OPUS_KBPS,
} = {}) {
  const episodeCount = catalog?.episodes?.length ?? 0;
  const chronicleCount = catalog?.chronicles?.length ?? 0;

  const radioCharacters = episodeCount * PACKC_EPISODE_SPECS.targetChars;
  const radioMinutes = (radioCharacters * secondsPerChar) / 60;
  const radioTextUsd = estimateCostUsd({
    model: textModel,
    count: episodeCount,
    batch,
    avgInputTokens: PACKC_EPISODE_SPECS.avgInputTokens,
    avgOutputTokens: PACKC_EPISODE_SPECS.avgOutputTokens,
  });
  const radioTtsUsd = estimateTtsCostUsd({
    ttsModel,
    characters: radioCharacters,
    minutes: radioMinutes,
  });
  const radioOpusMb = (radioMinutes * 60 * (opusKbps * 1000)) / 8 / 1_000_000;

  const chroniclesTextUsd = estimateCostUsd({
    model: textModel,
    count: chronicleCount,
    batch,
    avgInputTokens: PACKC_CHRONICLE_SPECS.avgInputTokens,
    avgOutputTokens: PACKC_CHRONICLE_SPECS.avgOutputTokens,
  });

  const totalTextUsd = radioTextUsd + chroniclesTextUsd;
  const totalTtsUsd = radioTtsUsd;

  return {
    textModel,
    ttsModel,
    batch,
    radio: {
      routes: catalog?.counts?.routes ?? PACKC_ROUTE_COUNT,
      count: episodeCount,
      estimatedClips: episodeCount * PACKC_EPISODE_SPECS.targetTurns,
      targetCharsPerEpisode: PACKC_EPISODE_SPECS.targetChars,
      characters: radioCharacters,
      minutes: radioMinutes,
      textUsd: radioTextUsd,
      ttsUsd: radioTtsUsd,
      totalUsd: radioTextUsd + radioTtsUsd,
      opusMb: radioOpusMb,
    },
    chronicles: {
      count: chronicleCount,
      pois: catalog?.counts?.chroniclePois ?? 0,
      scenicStops: catalog?.counts?.chronicleScenicStops ?? 0,
      photoLookouts: catalog?.counts?.chroniclePhotoLookouts ?? 0,
      textUsd: chroniclesTextUsd,
      ttsUsd: 0,
      totalUsd: chroniclesTextUsd,
    },
    total: {
      count: episodeCount + chronicleCount,
      characters: radioCharacters,
      minutes: radioMinutes,
      textUsd: totalTextUsd,
      ttsUsd: totalTtsUsd,
      totalUsd: totalTextUsd + totalTtsUsd,
      opusMb: radioOpusMb,
    },
  };
}

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}
