/**
 * 长沙真实各大商圈、标志性商场楼层业态结构与真实 OSM 坐标对齐器（WP-R4）。
 *
 * 诚实工程契约：
 * - 严禁在本模块内硬编码或伪造未测绘 GPS / 世界坐标。
 * - 所有坐标定位均仅来自调用方传入的真实 `pois`（及可选 `worldManifest`），
 *   未命中真实坐标时显式返回 `coordinateSource: 'unmapped'`、`world: null`、`position: null`。
 * - 商场楼层业态结构显式标注 `floorPlanProvenance: 'changsha-mall-typology'`。
 */

const EARTH_METERS_PER_DEG_LAT = 111320;
const DEFAULT_MALL_RADIUS_M = 120;
const DEFAULT_DISTRICT_RADIUS_M = 1500;
const MAX_REPRESENTATIVE_POIS = 12;

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return value;
}

const TRADITIONAL_TO_SIMPLIFIED_MAP = Object.freeze({
  條: '条', 孫: '孙', 長: '长', 廣: '广', 場: '场', 東: '东', 國: '国', 館: '馆',
  園: '园', 橋: '桥', 車: '车', 醫: '医', 銀: '银', 樂: '乐', 華: '华', 門: '门',
  開: '开', 關: '关', 書: '书', 點: '点', 萬: '万', 區: '区', 樓: '楼', 臺: '台',
  灣: '湾', 廟: '庙', 嶽: '岳', 濕: '湿', 漢: '汉', 陽: '阳', 陰: '阴', 風: '风',
  歷: '历', 寶: '宝', 慶: '庆', 興: '兴', 達: '达', 運: '运', 動: '动', 體: '体',
  學: '学', 術: '术', 藝: '艺', 劇: '剧', 視: '视', 電: '电', 腦: '脑', 網: '网',
  絡: '络', 訊: '讯', 號: '号', 碼: '码', 頭: '头', 島: '岛', 閣: '阁', 鐵: '铁',
  線: '线', 環: '环', 邊: '边', 裏: '里', 裡: '里', 麵: '面', 飯: '饭', 飲: '饮',
  鮮: '鲜', 魚: '鱼', 鳥: '鸟', 龍: '龙', 鳳: '凤', 鶴: '鹤', 馬: '马', 龜: '龟',
  舊: '旧', 愛: '爱', 親: '亲', 麗: '丽', 實: '实', 業: '业', 貿: '贸', 買: '买',
  賣: '卖', 價: '价', 錢: '钱', 幣: '币', 庫: '库', 廠: '厂', 廳: '厅', 廚: '厨',
  衛: '卫', 護: '护', 藥: '药', 養: '养', 專: '专', 營: '营', 總: '总', 會: '会',
  議: '议', 聯: '联', 團: '团', 隊: '队', 組: '组', 織: '织', 構: '构', 設: '设',
  計: '计', 劃: '划', 規: '规', 則: '则', 標: '标', 準: '准', 證: '证', 記: '记',
  錄: '录', 檔: '档', 資: '资', 報: '报', 紙: '纸', 雜: '杂', 誌: '志', 郵: '邮',
  遞: '递', 貨: '货', 輸: '输', 飛: '飞', 機: '机', 倉: '仓', 儲: '储', 稅: '税',
  務: '务', 辦: '办', 處: '处', 監: '监', 檢: '检', 驗: '验', 測: '测', 試: '试',
  評: '评', 審: '审', 發: '发', 佈: '布', 頒: '颁', 獎: '奖', 勵: '励', 懲: '惩',
  罰: '罚', 項: '项', 類: '类', 別: '别', 種: '种', 樣: '样', 雙: '双', 單: '单',
  對: '对', 層: '层', 級: '级', 階: '阶', 節: '节', 積: '积', 圓: '圆', 寬: '宽',
  淺: '浅', 遠: '远', 內: '内', 間: '间', 際: '际', 時: '时', 鐘: '钟', 錶: '表',
  歲: '岁', 歡: '欢', 悅: '悦', 暢: '畅', 遊: '游', 戲: '戏', 賞: '赏', 觀: '观',
  覽: '览', 讀: '读', 寫: '写', 畫: '画', 繪: '绘', 鑄: '铸', 鍛: '锻', 煉: '炼',
  燒: '烧', 燉: '炖', 湯: '汤', 餅: '饼', 鹽: '盐', 醬: '酱', 蔥: '葱', 薑: '姜',
  鴨: '鸭', 雞: '鸡', 鵝: '鹅', 豬: '猪', 蝦: '虾', 貝: '贝', 蠔: '蚝', 鮑: '鲍',
  參: '参', 筍: '笋', 蓮: '莲', 棗: '枣', 蘭: '兰', 楓: '枫', 楊: '杨', 櫻: '樱',
  蘋: '苹', 蘆: '芦', 葦: '苇', 藍: '蓝', 綠: '绿', 紅: '红', 黃: '黄', 銅: '铜',
  鋼: '钢', 鋁: '铝', 錫: '锡', 鉛: '铅', 鋅: '锌', 鎂: '镁', 鈣: '钙', 鉀: '钾',
  鈉: '钠', 氫: '氢', 氣: '气', 雲: '云', 霧: '雾', 輝: '辉', 燦: '灿', 爛: '烂',
  壯: '壮', 偉: '伟', 傑: '杰', 聖: '圣', 賢: '贤', 師: '师', 範: '范', 榮: '荣',
  譽: '誉', 勳: '勋', 績: '绩', 農: '农', 軍: '军', 壩: '坝', 溝: '沟', 灘: '滩',
  濱: '滨', 嶼: '屿', 嶺: '岭', 巒: '峦', 峽: '峡', 澗: '涧', 巖: '岩', 壇: '坛',
  銘: '铭', 詩: '诗', 詞: '词', 賦: '赋', 謠: '谣', 調: '调', 韻: '韵', 聲: '声',
  響: '响', 鳴: '鸣', 簫: '箫', 箏: '筝', 紀: '纪', 館: '馆',
});

/**
 * 将中文地名/关键词中的繁体字统一转换为简体展示，同时不丢弃原字符信息。
 */
export function toSimplifiedZh(value) {
  if (typeof value !== 'string' || !value) return '';
  let changed = false;
  let out = '';
  for (const ch of value) {
    const mapped = TRADITIONAL_TO_SIMPLIFIED_MAP[ch];
    if (mapped) {
      changed = true;
      out += mapped;
    } else {
      out += ch;
    }
  }
  return changed ? out : value;
}

function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeLower(value) {
  return toSimplifiedZh(normalizeText(value)).toLowerCase();
}

function isFiniteCoordPair(a, b) {
  return Number.isFinite(a) && Number.isFinite(b);
}

/**
 * 将经纬度按 world-manifest 原点投影为平面米坐标（仅用于调用方提供了真实 lon/lat 与 manifest.origin 时）。
 */
function projectPositionWithManifest(position, worldManifest) {
  if (!position || !worldManifest?.origin) return null;
  const lon = Number(position.lon ?? position.lng);
  const lat = Number(position.lat);
  const originLon = Number(worldManifest.origin.lon ?? worldManifest.origin.lng);
  const originLat = Number(worldManifest.origin.lat);
  if (!isFiniteCoordPair(lon, lat) || !isFiniteCoordPair(originLon, originLat)) {
    return null;
  }
  const cosLat = Math.cos((originLat * Math.PI) / 180);
  const x = (lon - originLon) * EARTH_METERS_PER_DEG_LAT * cosLat;
  const z = -(lat - originLat) * EARTH_METERS_PER_DEG_LAT;
  if (!isFiniteCoordPair(x, z)) return null;
  return { x, z };
}

/**
 * 长沙 8 大真实核心商圈目录（深度冻结，绝不内嵌伪造坐标）。
 */
export const CHANGSHA_COMMERCIAL_DISTRICTS = deepFreeze([
  {
    id: 'wuyi-huangxing',
    name: '五一广场 / 黄兴路核心商圈',
    shortName: '五一黄兴商圈',
    administrativeDistricts: ['芙蓉区', '天心区'],
    districtType: 'cbd-flagship',
    vibe: '长沙城市商业核心，地铁双线地下商业连廊与高层综合体、百年老街并行。',
    operatingHours: '10:00-22:30（沿街小吃与夜宵延续至 02:00）',
    peakHours: ['12:00-14:00', '18:00-22:00'],
    metroLines: ['1号线', '2号线'],
    signatureCategories: ['mall', 'tea', 'dining', 'retail', 'snack', 'cinema'],
    typicalSpendRangeCny: { min: 15, max: 220, unit: 'CNY' },
    mallIds: ['changsha-ifs', 'wangfujing-wuyi', 'heiwado-wuyi', 'yuefang-id-mall'],
    defaultRadiusM: 900,
    anchorMatchKeywords: {
      primary: ['五一广场', '国金中心', 'IFS', '黄兴南路步行街', '王府井', '平和堂', '悦方'],
      secondary: ['芙蓉广场', '米粉一条街', '长沙府城', '中山亭'],
      searchAliases: ['米粉一條街'],
    },
    coordinateSource: 'unmapped',
  },
  {
    id: 'pozi-taiping',
    name: '坡子街 / 太平老街烟火商圈',
    shortName: '坡子太平商圈',
    administrativeDistricts: ['天心区'],
    districtType: 'historic-food-street',
    vibe: '麻石板老街与市井烟火交织，老字号小吃、臭豆腐、糖油粑粑、茶饮与夜宵摊密集。',
    operatingHours: '09:30-24:00（夜宵档口延续至凌晨）',
    peakHours: ['11:30-13:30', '17:30-23:00'],
    metroLines: ['1号线', '2号线'],
    signatureCategories: ['snack', 'dining', 'tea', 'street', 'retail', 'culture'],
    typicalSpendRangeCny: { min: 10, max: 110, unit: 'CNY' },
    mallIds: [],
    defaultRadiusM: 700,
    anchorMatchKeywords: {
      primary: ['坡子街', '太平街', '火宫殿'],
      secondary: ['贾谊故居', '都正街', '辣条博物馆'],
    },
    coordinateSource: 'unmapped',
  },
  {
    id: 'xiangjiang-haixin-dufu',
    name: '湘江中路海信 / 杜甫江阁滨江带',
    shortName: '海信杜甫滨江带',
    administrativeDistricts: ['天心区'],
    districtType: 'riverfront-complex',
    vibe: '湘江东岸滨江商业与江景餐饮带，串联海信广场、临江市井餐饮与江畔步道。',
    operatingHours: '10:00-22:30（江边餐饮与夜间散步延续至 24:00）',
    peakHours: ['17:30-22:00'],
    metroLines: ['1号线', '3号线'],
    signatureCategories: ['mall', 'dining', 'tea', 'retail', 'landmark', 'park'],
    typicalSpendRangeCny: { min: 18, max: 240, unit: 'CNY' },
    mallIds: ['haixin-plaza'],
    defaultRadiusM: 750,
    anchorMatchKeywords: {
      primary: ['海信广场', '海信', '杜甫江阁'],
      secondary: ['湘江风光带', '西文庙坪', '文和友'],
    },
    coordinateSource: 'unmapped',
  },
  {
    id: 'yuelu-lushannan',
    name: '岳麓山 / 大学城麓山南路商圈',
    shortName: '麓山南路大学城',
    administrativeDistricts: ['岳麓区'],
    districtType: 'university-street',
    vibe: '河西高校沿街烟火生活带，平价米粉、炸串、独立书店、咖啡馆与校园集市共生。',
    operatingHours: '07:00-23:00',
    peakHours: ['11:30-13:00', '17:00-21:30'],
    metroLines: ['4号线'],
    signatureCategories: ['snack', 'tea', 'bookstore', 'dining', 'retail', 'culture'],
    typicalSpendRangeCny: { min: 8, max: 65, unit: 'CNY' },
    mallIds: ['yuelu-lushannan-arcade'],
    defaultRadiusM: 1200,
    anchorMatchKeywords: {
      primary: ['麓山南路', '三棵树广场', '湖南师范大学老校门', '岳麓山风景名胜区南门'],
      secondary: ['桃子湖公园', '岳麓书院', '后湖', '岳麓山'],
    },
    coordinateSource: 'unmapped',
  },
  {
    id: 'hexi-fisherman-binjiang',
    name: '河西渔人码头 / 滨江新城商圈',
    shortName: '渔人码头滨江新城',
    administrativeDistricts: ['岳麓区'],
    districtType: 'waterfront-nightlife',
    vibe: '湘江西岸夜宵龙虾、精酿烧烤与滨江金融商务商业体集聚区。',
    operatingHours: '10:00-02:00',
    peakHours: ['18:30-00:30'],
    metroLines: ['4号线'],
    signatureCategories: ['dining', 'snack', 'tea', 'mall', 'park', 'retail'],
    typicalSpendRangeCny: { min: 25, max: 180, unit: 'CNY' },
    mallIds: ['fisherman-wharf-binjiang'],
    defaultRadiusM: 1300,
    anchorMatchKeywords: {
      primary: ['长沙渔人码头旅游景区', '渔人码头', '凯德壹中心', '滨江新城'],
      secondary: ['滨江新城古樟公园', '滨江新城茶山公园', '观沙岭公园', '绿地中央广场'],
    },
    coordinateSource: 'unmapped',
  },
  {
    id: 'meixihu',
    name: '梅溪湖商圈',
    shortName: '梅溪湖商圈',
    administrativeDistricts: ['岳麓区'],
    districtType: 'new-town-lakeside',
    vibe: '环湖新城大型综合体与文化艺术场馆并立，适合周末家庭采购、观演与湖畔漫步。',
    operatingHours: '10:00-22:00',
    peakHours: ['11:30-14:00', '17:30-21:00'],
    metroLines: ['2号线'],
    signatureCategories: ['mall', 'dining', 'cinema', 'bookstore', 'supermarket', 'park'],
    typicalSpendRangeCny: { min: 20, max: 160, unit: 'CNY' },
    mallIds: ['meixihu-lanxiu-bubugao'],
    defaultRadiusM: 1600,
    anchorMatchKeywords: {
      primary: ['梅溪湖国际文化艺术中心', '览秀城', '步步高梅溪新天地', '梅溪湖'],
      secondary: ['梅溪湖公园', '梅溪湖城市岛', '中央绿轴'],
    },
    coordinateSource: 'unmapped',
  },
  {
    id: 'dongtang-houjiatang',
    name: '东塘 / 侯家塘商圈',
    shortName: '东塘侯家塘商圈',
    administrativeDistricts: ['雨花区', '天心区'],
    districtType: 'traditional-hub',
    vibe: '长沙城南老牌成熟百货与日常消费枢纽，地铁换乘便利、社区餐饮与百货并重。',
    operatingHours: '10:00-22:00',
    peakHours: ['12:00-14:00', '18:00-21:00'],
    metroLines: ['1号线', '3号线', '7号线'],
    signatureCategories: ['mall', 'retail', 'supermarket', 'dining', 'tea', 'cinema'],
    typicalSpendRangeCny: { min: 15, max: 140, unit: 'CNY' },
    mallIds: ['dongtang-heiwado-youyi'],
    defaultRadiusM: 1000,
    anchorMatchKeywords: {
      primary: ['东塘', '侯家塘', '友谊商城', '东塘平和堂', '贺龙体育中心'],
      secondary: ['摩天轮', '劳动广场'],
    },
    coordinateSource: 'unmapped',
  },
  {
    id: 'wanjiali',
    name: '万家丽商圈',
    shortName: '万家丽商圈',
    administrativeDistricts: ['芙蓉区'],
    districtType: 'mega-complex',
    vibe: '城东巨型单体综合体叠加双地铁地下美食街与周边夜市烟火，平价小吃与一站式购物齐全。',
    operatingHours: '10:00-22:30（周边夜市延续至 01:00）',
    peakHours: ['12:00-14:00', '18:00-22:30'],
    metroLines: ['2号线', '5号线'],
    signatureCategories: ['mall', 'snack', 'dining', 'supermarket', 'retail', 'cinema'],
    typicalSpendRangeCny: { min: 12, max: 130, unit: 'CNY' },
    mallIds: ['wanjiali-international-mall'],
    defaultRadiusM: 1000,
    anchorMatchKeywords: {
      primary: ['万家丽国际购物广场', '万家丽广场', '万家丽'],
      secondary: ['扬帆夜市', '高桥大市场'],
    },
    coordinateSource: 'unmapped',
  },
]);

/**
 * 长沙标志性大型综合体与商业体楼层业态结构目录（深度冻结）。
 * 显式标注 `floorPlanProvenance: 'changsha-mall-typology'`，静态定义绝不包含伪造坐标。
 */
export const CHANGSHA_MALL_FLOOR_DIRECTORY = deepFreeze([
  {
    id: 'changsha-ifs',
    name: '长沙国金中心（IFS）',
    districtId: 'wuyi-huangxing',
    mallType: 'flagship-super-regional',
    floorPlanProvenance: 'changsha-mall-typology',
    metroConnection: '地铁 1/2 号线五一广场站 B2 直连通道',
    anchorMatchKeywords: ['国金中心', 'IFS', '长沙国金中心'],
    coordinateSource: 'unmapped',
    floors: [
      {
        level: 'B2',
        zoneName: '地铁直连美食与精品超市',
        metroDirect: true,
        categories: ['supermarket', 'snack'],
        highlights: ['地铁换乘通道直达', '精品进口超市', '长沙本地小吃与简餐档口'],
      },
      {
        level: 'B1',
        zoneName: '潮流轻餐 / 茶饮 / 香氛美妆',
        metroDirect: false,
        categories: ['tea', 'snack', 'retail'],
        highlights: ['本土鲜奶茶与烘焙集中区', '香氛个护集合店', '快消潮玩'],
      },
      {
        level: '1F',
        zoneName: '主中庭与国际旗舰店',
        metroDirect: false,
        categories: ['mall', 'retail', 'landmark'],
        highlights: ['挑高主中庭', '双层临街旗舰门头', '礼宾服务台'],
      },
      {
        level: '2F',
        zoneName: '轻奢服饰与配饰廊',
        metroDirect: false,
        categories: ['retail'],
        highlights: ['设计师女装男装', '鞋履皮具', '中庭环廊咖啡'],
      },
      {
        level: '3F',
        zoneName: '潮流运动与生活集合',
        metroDirect: false,
        categories: ['retail', 'bookstore'],
        highlights: ['运动旗舰与户外装备', '数码生活集合店', '文创买手区'],
      },
      {
        level: '4F',
        zoneName: '家居生活与主题书店',
        metroDirect: false,
        categories: ['bookstore', 'retail'],
        highlights: ['大型生活书店', '家居器物', '亲子零售'],
      },
      {
        level: '5F',
        zoneName: '湘菜正餐与风味食集',
        metroDirect: false,
        categories: ['dining'],
        highlights: ['本土口碑湘菜馆', '各地风味正餐', '景观候餐区'],
      },
      {
        level: '6F',
        zoneName: '巨幕影院与室内娱乐',
        metroDirect: false,
        categories: ['cinema', 'dining'],
        highlights: ['多厅巨幕影院', '真冰滑冰场', '聚餐餐厅'],
      },
      {
        level: '7F',
        zoneName: '屋顶雕塑露台与观景轻餐',
        metroDirect: false,
        categories: ['rooftop', 'tea', 'landmark', 'park'],
        highlights: ['开放式屋顶雕塑花园', '城市天际线观景台', '露台咖啡酒吧'],
      },
    ],
  },
  {
    id: 'wangfujing-wuyi',
    name: '王府井百货（五一广场店）',
    districtId: 'wuyi-huangxing',
    mallType: 'department-store',
    floorPlanProvenance: 'changsha-mall-typology',
    metroConnection: '邻近五一广场站与黄兴广场站地下通道',
    anchorMatchKeywords: ['王府井百货', '王府井'],
    coordinateSource: 'unmapped',
    floors: [
      {
        level: 'B1',
        zoneName: '地下超市与茶饮小吃',
        metroDirect: true,
        categories: ['supermarket', 'tea', 'snack'],
        highlights: ['日用生鲜超市', '本土茶饮档口', '快餐粉面'],
      },
      {
        level: '1F',
        zoneName: '美妆珠宝主厅',
        metroDirect: false,
        categories: ['mall', 'retail'],
        highlights: ['美妆护肤专柜', '黄金珠宝', '临街主入口'],
      },
      {
        level: '2F-4F',
        zoneName: '百货服饰 / 运动 / 生活集合',
        metroDirect: false,
        categories: ['retail', 'bookstore'],
        highlights: ['男女装百货区', '运动休闲馆', '生活杂货'],
      },
      {
        level: '5F-7F',
        zoneName: '湘菜聚餐与影院',
        metroDirect: false,
        categories: ['dining', 'cinema'],
        highlights: ['高性价比湘菜与火锅', '院线影厅'],
      },
    ],
  },
  {
    id: 'heiwado-wuyi',
    name: '平和堂（五一广场店）',
    districtId: 'wuyi-huangxing',
    mallType: 'department-store',
    floorPlanProvenance: 'changsha-mall-typology',
    metroConnection: '地铁 1/2 号线五一广场站地下连廊直通',
    anchorMatchKeywords: ['平和堂', '五一平和堂'],
    coordinateSource: 'unmapped',
    floors: [
      {
        level: 'B2',
        zoneName: '地铁直连商业通道',
        metroDirect: true,
        categories: ['snack', 'tea'],
        highlights: ['五一广场地下商业连廊接驳', '随手买茶饮与便当'],
      },
      {
        level: 'B1',
        zoneName: '精品超市与烘焙轻食',
        metroDirect: false,
        categories: ['supermarket', 'snack', 'tea'],
        highlights: ['平和堂精致超市', '现烤烘焙', '熟食档口'],
      },
      {
        level: '1F',
        zoneName: '主中庭与美妆名品',
        metroDirect: false,
        categories: ['mall', 'retail'],
        highlights: ['化妆品与腕表专柜', '经典百货中庭'],
      },
      {
        level: '2F-4F',
        zoneName: '服饰 / 书店 / 家居生活',
        metroDirect: false,
        categories: ['retail', 'bookstore'],
        highlights: ['通勤与休闲服饰', '家居厨具', '文具书屋'],
      },
      {
        level: '5F-7F',
        zoneName: '主题餐饮与屋顶休闲',
        metroDirect: false,
        categories: ['dining', 'cinema', 'rooftop'],
        highlights: ['湘菜与日韩料理', '茶歇聚餐'],
      },
    ],
  },
  {
    id: 'yuefang-id-mall',
    name: '悦方 ID MALL',
    districtId: 'wuyi-huangxing',
    mallType: 'youth-shopping-center',
    floorPlanProvenance: 'changsha-mall-typology',
    metroConnection: '邻近黄兴广场站，紧贴坡子街与步行街',
    anchorMatchKeywords: ['悦方', '悦方ID MALL', '悦方广场'],
    coordinateSource: 'unmapped',
    floors: [
      {
        level: 'B1',
        zoneName: '潮流轻餐与茶饮集市',
        metroDirect: true,
        categories: ['tea', 'snack', 'supermarket'],
        highlights: ['高密度茶饮甜品', '小吃快餐广场', '生活超市'],
      },
      {
        level: '1F',
        zoneName: '临街主中庭与快时尚旗舰',
        metroDirect: false,
        categories: ['mall', 'retail'],
        highlights: ['黄兴南路沿街旗舰店', '年轻潮牌中庭'],
      },
      {
        level: '2F-4F',
        zoneName: '服饰 / 书店 / 冰场生活集合',
        metroDirect: false,
        categories: ['retail', 'bookstore'],
        highlights: ['青年潮流服饰', '设计书店与手办文创', '室内冰场'],
      },
      {
        level: '5F',
        zoneName: '湘菜餐饮与巨幕影院',
        metroDirect: false,
        categories: ['dining', 'cinema'],
        highlights: ['湘菜烤肉人气餐厅', '大型多厅影院'],
      },
    ],
  },
  {
    id: 'haixin-plaza',
    name: '长沙海信广场',
    districtId: 'xiangjiang-haixin-dufu',
    mallType: 'riverfront-shopping-center',
    floorPlanProvenance: 'changsha-mall-typology',
    metroConnection: '邻近地铁 1 号线南门口站 / 黄兴广场站，面向湘江中路',
    anchorMatchKeywords: ['海信广场', '长沙海信广场', '海信'],
    coordinateSource: 'unmapped',
    floors: [
      {
        level: 'B1',
        zoneName: '精品超市与轻餐茶饮',
        metroDirect: false,
        categories: ['supermarket', 'tea', 'snack'],
        highlights: ['精品生活超市', '手作茶饮与地方甜品'],
      },
      {
        level: '1F',
        zoneName: '临江主中庭与轻奢旗舰',
        metroDirect: false,
        categories: ['mall', 'retail', 'landmark'],
        highlights: ['湘江景观外广场', '香氛美妆与轻奢集合'],
      },
      {
        level: '2F-4F',
        zoneName: '服饰 / 书店 / 生活美学',
        metroDirect: false,
        categories: ['retail', 'bookstore'],
        highlights: ['设计师服饰', '临江阅读书店', '家居生活馆'],
      },
      {
        level: '5F-7F',
        zoneName: '江景湘菜餐饮与屋顶露台',
        metroDirect: false,
        categories: ['dining', 'cinema', 'rooftop'],
        highlights: ['正对橘子洲江景餐厅', '老长沙市井主题餐饮衔接', '屋顶观江露台'],
      },
    ],
  },
  {
    id: 'yuelu-lushannan-arcade',
    name: '麓山南路大学城商业街群',
    districtId: 'yuelu-lushannan',
    mallType: 'university-street-arcade',
    floorPlanProvenance: 'changsha-mall-typology',
    metroConnection: '地铁 4 号线湖南师大站 / 湖南大学站沿线步行可达',
    anchorMatchKeywords: ['麓山南路', '三棵树广场', '湖南师范大学老校门'],
    coordinateSource: 'unmapped',
    floors: [
      {
        level: 'B1',
        zoneName: '校园平价美食档口',
        metroDirect: false,
        categories: ['snack', 'supermarket'],
        highlights: ['平价盖码饭与粉面档口', '校园平价日用超市'],
      },
      {
        level: '1F',
        zoneName: '沿街茶饮 / 米粉 / 炸串骑楼',
        metroDirect: false,
        categories: ['tea', 'snack', 'street', 'retail', 'landmark'],
        highlights: ['10-20元现制茶饮与老式炸串', '24小时米粉店', '文印与自行车维修'],
      },
      {
        level: '2F-3F',
        zoneName: '独立书店 / 自习咖啡 / 聚餐湘菜',
        metroDirect: false,
        categories: ['bookstore', 'dining', 'culture', 'park'],
        highlights: ['人文社科书店', '安静自习咖啡馆', '学生聚餐小炒湘菜'],
      },
    ],
  },
  {
    id: 'fisherman-wharf-binjiang',
    name: '河西渔人码头滨江商业群',
    districtId: 'hexi-fisherman-binjiang',
    mallType: 'waterfront-commercial-street',
    floorPlanProvenance: 'changsha-mall-typology',
    metroConnection: '邻近地铁 4 号线茶子山站，临湘江西岸风光带',
    anchorMatchKeywords: ['长沙渔人码头旅游景区', '渔人码头'],
    coordinateSource: 'unmapped',
    floors: [
      {
        level: 'B1',
        zoneName: '滨江地下停车与便民通道',
        metroDirect: false,
        categories: ['supermarket'],
        highlights: ['江岸地下停车库', '24小时便利补给'],
      },
      {
        level: '1F',
        zoneName: '临江小龙虾 / 烧烤 / 精酿外摆',
        metroDirect: false,
        categories: ['dining', 'snack', 'tea', 'street', 'landmark', 'park'],
        highlights: ['夏夜临江外摆大排档', '口味虾与湘西小串', '滨江散步外带饮品'],
      },
      {
        level: '2F-3F',
        zoneName: '江景湘菜包厢与音乐清吧露台',
        metroDirect: false,
        categories: ['dining', 'rooftop', 'retail'],
        highlights: ['江景商务湘菜包厢', '现场民谣清吧', '二层观江露台'],
      },
    ],
  },
  {
    id: 'meixihu-lanxiu-bubugao',
    name: '梅溪湖览秀城 / 步步高梅溪新天地',
    districtId: 'meixihu',
    mallType: 'lakeside-mega-mall',
    floorPlanProvenance: 'changsha-mall-typology',
    metroConnection: '地铁 2 号线文化艺术中心站 / 梅溪湖东站接驳',
    anchorMatchKeywords: ['览秀城', '步步高梅溪新天地', '梅溪湖国际文化艺术中心'],
    coordinateSource: 'unmapped',
    floors: [
      {
        level: 'B2',
        zoneName: '地铁直连美食与大型超市',
        metroDirect: true,
        categories: ['supermarket', 'snack'],
        highlights: ['地铁地下商业衔接', '大型仓储/生鲜超市'],
      },
      {
        level: 'B1',
        zoneName: '湖畔轻餐 / 茶饮 / 文创市集',
        metroDirect: false,
        categories: ['tea', 'snack', 'retail'],
        highlights: ['下沉广场茶饮轻食', '周末手作市集'],
      },
      {
        level: '1F',
        zoneName: '主中庭与新能源 / 运动旗舰',
        metroDirect: false,
        categories: ['mall', 'retail', 'landmark', 'culture'],
        highlights: ['湖景主入口中庭', '新能源汽车展厅', '运动旗舰店'],
      },
      {
        level: '2F-4F',
        zoneName: '服饰 / 亲子书店 / 生活集合',
        metroDirect: false,
        categories: ['retail', 'bookstore'],
        highlights: ['家庭服饰零售', '大型复合书店', '家居与亲子空间'],
      },
      {
        level: '5F-6F',
        zoneName: '湖景湘菜 / 巨幕影院 / 屋顶花园',
        metroDirect: false,
        categories: ['dining', 'cinema', 'rooftop', 'park'],
        highlights: ['望湖湘菜正餐', '多厅巨幕影院', '屋顶花园露台'],
      },
    ],
  },
  {
    id: 'dongtang-heiwado-youyi',
    name: '东塘平和堂 / 友谊商城商业体',
    districtId: 'dongtang-houjiatang',
    mallType: 'traditional-department-hub',
    floorPlanProvenance: 'changsha-mall-typology',
    metroConnection: '地铁 3/7 号线东塘站直连',
    anchorMatchKeywords: ['东塘平和堂', '友谊商城', '东塘'],
    coordinateSource: 'unmapped',
    floors: [
      {
        level: 'B1',
        zoneName: '地铁连廊生鲜超市与茶饮小吃',
        metroDirect: true,
        categories: ['supermarket', 'tea', 'snack'],
        highlights: ['地铁口直入生鲜超市', '上班族快餐茶饮'],
      },
      {
        level: '1F',
        zoneName: '主中庭与美妆黄金珠宝',
        metroDirect: false,
        categories: ['mall', 'retail'],
        highlights: ['老牌百货主厅', '黄金珠宝与美妆专柜'],
      },
      {
        level: '2F-4F',
        zoneName: '男女装服饰 / 家居 / 书店',
        metroDirect: false,
        categories: ['retail', 'bookstore'],
        highlights: ['家庭服饰百货', '床品家电与生活集合'],
      },
      {
        level: '5F-7F',
        zoneName: '老牌湘菜餐饮与社区影院',
        metroDirect: false,
        categories: ['dining', 'cinema'],
        highlights: ['聚餐湘菜酒楼', '社区观影厅'],
      },
    ],
  },
  {
    id: 'wanjiali-international-mall',
    name: '万家丽国际购物广场',
    districtId: 'wanjiali',
    mallType: 'mega-single-building-mall',
    floorPlanProvenance: 'changsha-mall-typology',
    metroConnection: '地铁 2/5 号线万家丽广场站 B2 直连',
    anchorMatchKeywords: ['万家丽国际购物广场', '万家丽广场', '万家丽'],
    coordinateSource: 'unmapped',
    floors: [
      {
        level: 'B2',
        zoneName: '双地铁直连美食城与大型超市',
        metroDirect: true,
        categories: ['supermarket', 'snack', 'tea'],
        highlights: ['2/5号线换乘直入', '平价小吃美食城', '大型生活超市'],
      },
      {
        level: 'B1',
        zoneName: '潮流轻餐 / 茶饮 / 平价零售',
        metroDirect: false,
        categories: ['tea', 'snack', 'retail'],
        highlights: ['高密度本土奶茶与臭豆腐档口', '平价美妆与饰品'],
      },
      {
        level: '1F',
        zoneName: '超大型主中庭与百货旗舰',
        metroDirect: false,
        categories: ['mall', 'retail', 'landmark'],
        highlights: ['超大尺度方正回廊中庭', '黄金珠宝与百货旗舰'],
      },
      {
        level: '2F-5F',
        zoneName: '服饰 / 书店 / 生活集合',
        metroDirect: false,
        categories: ['retail', 'bookstore'],
        highlights: ['大众服饰鞋包', '书店文具与生活家居'],
      },
      {
        level: '6F-8F',
        zoneName: '湘菜餐饮集群与多厅影院',
        metroDirect: false,
        categories: ['dining', 'cinema'],
        highlights: ['全城聚集的平价湘菜与自助餐', '多厅影城'],
      },
      {
        level: '11F',
        zoneName: '屋顶文化观景露台',
        metroDirect: false,
        categories: ['rooftop', 'culture', 'landmark'],
        highlights: ['顶楼城市日落观景平台', '高空停机坪观景视野'],
      },
    ],
  },
]);

const DISTRICT_BY_ID = new Map(CHANGSHA_COMMERCIAL_DISTRICTS.map((d) => [d.id, d]));
const MALL_BY_ID = new Map(CHANGSHA_MALL_FLOOR_DIRECTORY.map((m) => [m.id, m]));

export function getCommercialDistrictById(districtId) {
  return typeof districtId === 'string' ? (DISTRICT_BY_ID.get(districtId) ?? null) : null;
}

export function getMallDirectoryById(mallId) {
  return typeof mallId === 'string' ? (MALL_BY_ID.get(mallId) ?? null) : null;
}

const COMMERCIAL_STORE_CATEGORIES = new Set([
  'dining',
  'tea',
  'snack',
  'retail',
  'supermarket',
  'cinema',
  'bookstore',
  'mall',
  'street',
]);

/**
 * 将真实 OSM / POI 记录归类到商业业态分类，用于门店统计与楼层分布映射。
 */
export function classifyPoiCommercialCategory(poi) {
  if (!poi || typeof poi !== 'object') return 'other';
  const name = normalizeLower(poi.name);
  const category = normalizeLower(poi.category);
  const subcategory = normalizeLower(poi.subcategory ?? poi.type ?? '');
  const amenity = normalizeLower(poi.tags?.amenity ?? poi.amenity ?? '');
  const shop = normalizeLower(poi.tags?.shop ?? poi.shop ?? '');
  const joined = `${name} ${category} ${subcategory} ${amenity} ${shop}`;

  if (/影院|电影院|影城|cinema/.test(joined)) return 'cinema';
  if (/书店|书局|书社|书屋|bookstore|books/.test(joined)) return 'bookstore';
  if (/超市|便利店|生鲜|百货超市|supermarket|convenience/.test(joined)) return 'supermarket';
  if (/奶茶|茶饮|茶颜|咖啡|饮品|糖水|cafe|tea|bubble_tea|coffee/.test(joined)) return 'tea';
  if (/小吃|臭豆腐|糖油|米粉|粉店|炸串|夜市|烧烤|卤味|甜品|烘焙|面包|bakery|fast_food/.test(joined)) return 'snack';
  if (/湘菜|餐厅|饭店|酒楼|火锅|龙虾|餐饮|餐馆|食堂|大排档|restaurant|food/.test(joined)) return 'dining';
  if (/商场|购物中心|购物广场|百货|国金中心|ifs|王府井|平和堂|悦方|海信|览秀城|万家丽|mall|department_store/.test(joined)) {
    return 'mall';
  }
  if (/步行街|商业街|老街|历史街区|坡子街|太平街|都正街|潮宗街/.test(joined)) return 'street';
  if (/服饰|服装|专卖|旗舰|零售|商店|精品|珠宝|美妆|鞋|潮牌|clothes|retail|shop|boutique/.test(joined)) return 'retail';
  if (/博物馆|美术馆|艺术馆|纪念馆|故居|历史文化|历史建筑|文化建筑|文化场馆/.test(joined)) return 'culture';
  if (/公园|湿地|湖泊|江滩|风光带|山岳/.test(joined)) return 'park';
  if (/广场|地标|雕塑|公共空间|城市游览/.test(joined)) return 'landmark';
  return 'other';
}

function extractPoiArray(poisInput) {
  if (Array.isArray(poisInput)) return poisInput;
  if (poisInput && typeof poisInput === 'object' && Array.isArray(poisInput.records)) {
    return poisInput.records;
  }
  return [];
}

function normalizePoiRecord(raw, index, worldManifest) {
  if (!raw || typeof raw !== 'object') return null;
  const rawName = normalizeText(raw.name);
  if (!rawName) return null;
  const name = toSimplifiedZh(rawName);

  const id = normalizeText(raw.id) || `poi-${index}`;
  const aliases = Array.isArray(raw.aliases)
    ? raw.aliases.map(normalizeText).filter(Boolean)
    : [];
  if (rawName !== name && !aliases.includes(rawName)) {
    aliases.push(rawName);
  }
  const category = normalizeText(raw.category);
  const district = toSimplifiedZh(normalizeText(raw.district));

  const rawWorldX = raw.world ? Number(raw.world.x) : Number(raw.x);
  const rawWorldZ = raw.world ? Number(raw.world.z) : Number(raw.z);
  const hasDirectWorld = isFiniteCoordPair(rawWorldX, rawWorldZ);

  const rawLon = raw.position ? Number(raw.position.lon ?? raw.position.lng) : Number(raw.lon ?? raw.lng);
  const rawLat = raw.position ? Number(raw.position.lat) : Number(raw.lat);
  const hasPosition = isFiniteCoordPair(rawLon, rawLat);

  let world = null;
  let coordinateSource = 'unmapped';

  if (hasDirectWorld) {
    world = { x: rawWorldX, z: rawWorldZ };
    coordinateSource = 'poi-world';
  } else if (hasPosition) {
    const projected = projectPositionWithManifest({ lon: rawLon, lat: rawLat }, worldManifest);
    if (projected) {
      world = projected;
      coordinateSource = 'poi-position-projected';
    } else {
      coordinateSource = 'poi-position-only';
    }
  }

  const position = hasPosition ? { lon: rawLon, lat: rawLat } : null;
  const venueCategory = classifyPoiCommercialCategory(raw);

  return {
    id,
    name,
    aliases,
    category,
    district,
    world,
    position,
    coordinateSource,
    venueCategory,
    isCommercialStore: COMMERCIAL_STORE_CATEGORIES.has(venueCategory),
  };
}

function matchesKeyword(poi, keyword) {
  const kw = normalizeLower(keyword);
  if (!kw) return false;
  const nameLower = normalizeLower(poi.name);
  if (nameLower === kw || nameLower.includes(kw)) return true;
  return poi.aliases.some((alias) => {
    const a = normalizeLower(alias);
    return a === kw || a.includes(kw);
  });
}

function scoreKeywordMatch(poi, keyword, tierWeight) {
  const kw = normalizeLower(keyword);
  const nameLower = normalizeLower(poi.name);
  const exact = nameLower === kw || poi.aliases.some((a) => normalizeLower(a) === kw);
  const worldBonus = poi.world ? 1000 : 0;
  const exactBonus = exact ? 200 : 0;
  const lengthPenalty = Math.min(poi.name.length, 40);
  return worldBonus + tierWeight + exactBonus - lengthPenalty;
}

function findAnchorMatch(normalizedPois, primaryKeywords, secondaryKeywords = [], searchAliases = []) {
  let bestMapped = null;
  let bestMappedScore = -Infinity;
  const matchedUnmapped = [];
  const combinedSecondary = [...secondaryKeywords, ...searchAliases];

  for (const poi of normalizedPois) {
    let bestPoiScore = -Infinity;
    let matched = false;

    for (const kw of primaryKeywords) {
      if (matchesKeyword(poi, kw)) {
        matched = true;
        const score = scoreKeywordMatch(poi, kw, 500);
        if (score > bestPoiScore) bestPoiScore = score;
      }
    }
    if (!matched) {
      for (const kw of combinedSecondary) {
        if (matchesKeyword(poi, kw)) {
          matched = true;
          const score = scoreKeywordMatch(poi, kw, 200);
          if (score > bestPoiScore) bestPoiScore = score;
        }
      }
    }

    if (!matched) continue;

    if (poi.world) {
      if (bestPoiScore > bestMappedScore) {
        bestMappedScore = bestPoiScore;
        bestMapped = poi;
      }
    } else {
      matchedUnmapped.push(poi);
    }
  }

  return { anchorPoi: bestMapped, matchedUnmapped };
}

function pickFloorForCategory(mall, venueCategory) {
  if (!mall || !Array.isArray(mall.floors) || mall.floors.length === 0) {
    return null;
  }
  const direct = mall.floors.find(
    (f) => Array.isArray(f.categories) && f.categories.includes(venueCategory),
  );
  if (direct) return direct.level;
  const ground = mall.floors.find((f) => f.level === '1F');
  return ground ? ground.level : mall.floors[0].level;
}

function buildMallFloorDistribution(mall, assignedStores) {
  const buckets = new Map();
  for (const floor of mall.floors) {
    buckets.set(floor.level, {
      level: floor.level,
      zoneName: floor.zoneName,
      metroDirect: floor.metroDirect,
      categories: floor.categories,
      matchedStoreCount: 0,
      stores: [],
    });
  }

  for (const item of assignedStores) {
    const level = pickFloorForCategory(mall, item.poi.venueCategory);
    const bucket = level ? buckets.get(level) : null;
    if (!bucket) continue;
    bucket.matchedStoreCount += 1;
    if (bucket.stores.length < MAX_REPRESENTATIVE_POIS) {
      bucket.stores.push({
        id: item.poi.id,
        name: item.poi.name,
        category: item.poi.category,
        venueCategory: item.poi.venueCategory,
        world: item.poi.world ? { x: item.poi.world.x, z: item.poi.world.z } : null,
        position: item.poi.position ? { lon: item.poi.position.lon, lat: item.poi.position.lat } : null,
        distanceM: item.distanceM,
        coordinateSource: item.poi.coordinateSource,
      });
    }
  }

  return Array.from(buckets.values());
}

function summarizeCategories(items) {
  const counts = {};
  for (const item of items) {
    const key = item.poi.venueCategory;
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function toRepresentativeEntry(item) {
  return {
    id: item.poi.id,
    name: item.poi.name,
    category: item.poi.category,
    venueCategory: item.poi.venueCategory,
    district: item.poi.district,
    world: item.poi.world ? { x: item.poi.world.x, z: item.poi.world.z } : null,
    position: item.poi.position ? { lon: item.poi.position.lon, lat: item.poi.position.lat } : null,
    distanceM: item.distanceM,
    coordinateSource: item.poi.coordinateSource,
  };
}

/**
 * 纯函数：把真实 `pois` 按真实世界坐标 `(x, z)` 对齐归组到所属长沙真实商场与商圈。
 *
 * @param {object} [options]
 * @param {Array<object>|{records: Array<object>}} [options.pois=[]] 真实 POI 列表或 pois.json 对象
 * @param {number} [options.maxMallRadiusM=120] 商场门店空间归组半径（米）
 * @param {number|null} [options.maxDistrictRadiusM=null] 商圈空间归组半径（米；不传时使用各商圈 defaultRadiusM）
 * @param {object|null} [options.worldManifest=null] 可选 world-manifest（仅用于把真实 lon/lat 投影为世界米坐标）
 */
export function alignRealDistrictAndMallPois(options) {
  const safe = options && typeof options === 'object' ? options : {};
  const {
    pois = [],
    maxMallRadiusM = DEFAULT_MALL_RADIUS_M,
    maxDistrictRadiusM = null,
    worldManifest = null,
  } = safe;
  const mallRadiusM = Number.isFinite(maxMallRadiusM) && maxMallRadiusM > 0
    ? maxMallRadiusM
    : DEFAULT_MALL_RADIUS_M;
  const overrideDistrictRadiusM = Number.isFinite(maxDistrictRadiusM) && maxDistrictRadiusM > 0
    ? maxDistrictRadiusM
    : null;

  const rawList = extractPoiArray(pois);
  const normalizedPois = [];
  let invalidInputPois = 0;

  for (let i = 0; i < rawList.length; i += 1) {
    const rec = normalizePoiRecord(rawList[i], i, worldManifest);
    if (rec) {
      normalizedPois.push(rec);
    } else {
      invalidInputPois += 1;
    }
  }

  const mappedPois = normalizedPois.filter((p) => p.world !== null);
  const unmappedPois = normalizedPois.filter((p) => p.world === null);

  // 1. 匹配每座商场的真实锚点 POI（严禁伪造坐标）
  const mallAnchorState = new Map();
  for (const mall of CHANGSHA_MALL_FLOOR_DIRECTORY) {
    const { anchorPoi, matchedUnmapped } = findAnchorMatch(
      normalizedPois,
      mall.anchorMatchKeywords,
    );
    mallAnchorState.set(mall.id, {
      mall,
      anchorPoi,
      matchedUnmapped,
      assignedStores: [],
    });
  }

  // 2. 将有真实世界坐标的 POI 按 <= mallRadiusM 归组到最近已定位商场
  const mappedMallEntries = Array.from(mallAnchorState.values()).filter((s) => s.anchorPoi?.world);
  const poiAssignedMallId = new Map();

  for (const poi of mappedPois) {
    let bestState = null;
    let bestDist = Infinity;

    for (const state of mappedMallEntries) {
      const dist = Math.hypot(
        poi.world.x - state.anchorPoi.world.x,
        poi.world.z - state.anchorPoi.world.z,
      );
      if (dist <= mallRadiusM && dist < bestDist) {
        bestDist = dist;
        bestState = state;
      }
    }

    if (bestState) {
      const roundedDist = Math.round(bestDist * 10) / 10;
      bestState.assignedStores.push({ poi, distanceM: roundedDist });
      poiAssignedMallId.set(poi.id, bestState.mall.id);
    }
  }

  // 3. 匹配每个商圈的真实锚点 POI（优先直接命中，其次继承下属已定位商场的真实锚点）
  const districtAnchorState = new Map();
  for (const district of CHANGSHA_COMMERCIAL_DISTRICTS) {
    let { anchorPoi, matchedUnmapped } = findAnchorMatch(
      normalizedPois,
      district.anchorMatchKeywords.primary,
      district.anchorMatchKeywords.secondary,
      district.anchorMatchKeywords.searchAliases ?? [],
    );

    if (!anchorPoi) {
      for (const mallId of district.mallIds) {
        const ms = mallAnchorState.get(mallId);
        if (ms?.anchorPoi?.world) {
          anchorPoi = ms.anchorPoi;
          break;
        }
      }
    }

    districtAnchorState.set(district.id, {
      district,
      anchorPoi,
      matchedUnmapped,
      radiusM: overrideDistrictRadiusM ?? district.defaultRadiusM ?? DEFAULT_DISTRICT_RADIUS_M,
      assignedPois: [],
    });
  }

  // 4. 将有真实世界坐标的 POI 按真实坐标归组到最近已定位商圈
  const mappedDistrictEntries = Array.from(districtAnchorState.values()).filter((s) => s.anchorPoi?.world);
  let unassignedMappedPois = 0;

  for (const poi of mappedPois) {
    // 若已归属某座已定位商场，直接归入其所属商圈
    const assignedMallId = poiAssignedMallId.get(poi.id);
    if (assignedMallId) {
      const mall = MALL_BY_ID.get(assignedMallId);
      const dState = mall ? districtAnchorState.get(mall.districtId) : null;
      if (dState?.anchorPoi?.world) {
        const dist = Math.hypot(
          poi.world.x - dState.anchorPoi.world.x,
          poi.world.z - dState.anchorPoi.world.z,
        );
        dState.assignedPois.push({ poi, distanceM: Math.round(dist * 10) / 10 });
        continue;
      }
    }

    let bestState = null;
    let bestDist = Infinity;

    for (const state of mappedDistrictEntries) {
      const dist = Math.hypot(
        poi.world.x - state.anchorPoi.world.x,
        poi.world.z - state.anchorPoi.world.z,
      );
      if (dist <= state.radiusM && dist < bestDist) {
        bestDist = dist;
        bestState = state;
      }
    }

    if (bestState) {
      bestState.assignedPois.push({ poi, distanceM: Math.round(bestDist * 10) / 10 });
    } else {
      unassignedMappedPois += 1;
    }
  }

  // 5. 组装商场视图
  const malls = CHANGSHA_MALL_FLOOR_DIRECTORY.map((mall) => {
    const state = mallAnchorState.get(mall.id);
    state.assignedStores.sort((a, b) => a.distanceM - b.distanceM || a.poi.id.localeCompare(b.poi.id));

    const anchor = state.anchorPoi;
    const storeOnly = state.assignedStores.filter((item) => item.poi.isCommercialStore);
    const coordinateSource = anchor?.world ? anchor.coordinateSource : 'unmapped';

    return {
      id: mall.id,
      name: mall.name,
      districtId: mall.districtId,
      mallType: mall.mallType,
      floorPlanProvenance: mall.floorPlanProvenance,
      metroConnection: mall.metroConnection,
      coordinateSource,
      world: anchor?.world ? { x: anchor.world.x, z: anchor.world.z } : null,
      position: anchor?.position ? { lon: anchor.position.lon, lat: anchor.position.lat } : null,
      anchorPoi: anchor
        ? {
            id: anchor.id,
            name: anchor.name,
            category: anchor.category,
            world: { x: anchor.world.x, z: anchor.world.z },
            position: anchor.position ? { lon: anchor.position.lon, lat: anchor.position.lat } : null,
            coordinateSource: anchor.coordinateSource,
          }
        : null,
      matchedUnmappedPois: state.matchedUnmapped.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        coordinateSource: p.coordinateSource,
      })),
      alignedRadiusM: mallRadiusM,
      matchedPoiCount: state.assignedStores.length,
      matchedStoreCount: storeOnly.length,
      categoryBreakdown: summarizeCategories(state.assignedStores),
      representativeStores: state.assignedStores
        .slice(0, MAX_REPRESENTATIVE_POIS)
        .map(toRepresentativeEntry),
      floorDistribution: buildMallFloorDistribution(mall, state.assignedStores),
    };
  });

  const mallResultById = new Map(malls.map((m) => [m.id, m]));

  // 6. 组装商圈视图
  const districts = CHANGSHA_COMMERCIAL_DISTRICTS.map((district) => {
    const state = districtAnchorState.get(district.id);
    state.assignedPois.sort((a, b) => a.distanceM - b.distanceM || a.poi.id.localeCompare(b.poi.id));

    const anchor = state.anchorPoi;
    const storeOnly = state.assignedPois.filter((item) => item.poi.isCommercialStore);
    const coordinateSource = anchor?.world ? anchor.coordinateSource : 'unmapped';
    const districtMalls = district.mallIds
      .map((id) => mallResultById.get(id))
      .filter(Boolean);

    const floorDistribution = districtMalls.map((m) => ({
      mallId: m.id,
      mallName: m.name,
      floorPlanProvenance: m.floorPlanProvenance,
      coordinateSource: m.coordinateSource,
      floors: m.floorDistribution,
    }));

    return {
      id: district.id,
      name: district.name,
      shortName: district.shortName,
      administrativeDistricts: district.administrativeDistricts,
      districtType: district.districtType,
      metroLines: district.metroLines,
      typicalSpendRangeCny: district.typicalSpendRangeCny,
      coordinateSource,
      world: anchor?.world ? { x: anchor.world.x, z: anchor.world.z } : null,
      position: anchor?.position ? { lon: anchor.position.lon, lat: anchor.position.lat } : null,
      anchorPoi: anchor
        ? {
            id: anchor.id,
            name: anchor.name,
            category: anchor.category,
            world: { x: anchor.world.x, z: anchor.world.z },
            position: anchor.position ? { lon: anchor.position.lon, lat: anchor.position.lat } : null,
            coordinateSource: anchor.coordinateSource,
          }
        : null,
      matchedUnmappedPois: state.matchedUnmapped.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        coordinateSource: p.coordinateSource,
      })),
      alignedRadiusM: state.radiusM,
      matchedPoiCount: state.assignedPois.length,
      matchedStoreCount: storeOnly.length,
      categoryBreakdown: summarizeCategories(state.assignedPois),
      representativePois: state.assignedPois
        .slice(0, MAX_REPRESENTATIVE_POIS)
        .map(toRepresentativeEntry),
      mallIds: district.mallIds,
      floorDistribution,
    };
  });

  const mappedDistricts = districts.filter((d) => d.coordinateSource !== 'unmapped').length;
  const mappedMalls = malls.filter((m) => m.coordinateSource !== 'unmapped').length;
  const totalAlignedDistrictPois = districts.reduce((sum, d) => sum + d.matchedPoiCount, 0);
  const totalAlignedMallStores = malls.reduce((sum, m) => sum + m.matchedPoiCount, 0);

  return {
    coordinatePolicy: 'real-poi-only-no-fabrication',
    maxMallRadiusM: mallRadiusM,
    districts,
    malls,
    summary: {
      totalInputPois: rawList.length,
      validInputPois: normalizedPois.length,
      invalidInputPois,
      mappedInputPois: mappedPois.length,
      unmappedInputPois: unmappedPois.length,
      totalDistricts: districts.length,
      mappedDistricts,
      unmappedDistricts: districts.length - mappedDistricts,
      totalMalls: malls.length,
      mappedMalls,
      unmappedMalls: malls.length - mappedMalls,
      totalAlignedDistrictPois,
      totalAlignedMallStores,
      unassignedMappedPois,
    },
  };
}
