/* 车次罗盘 · 「看一座城」（原夜宿火车）
   选一座城市，看一晚上的火车能把你带到哪儿；也可以反过来看谁能睡到这儿。
   与车次罗盘共用 data/app.json，查询全在浏览器里完成。 */
(() => {
  'use strict';

  // 城市浏览与换乘分开建索引。仅修正有证据的站码与站名组合。
  function radarData(data) {
    const stations = {}, cities = {}, aliases = new Map();
    // 12306 station_name_new_v10122 的城市字段。万年是原正式站码，其余为补建站码。
    const fromRail = {
      邯郸: '新坡 临水 新市区 彭城 义井 和村',
      淮北: '淮北西 双堆集',
      宿州: '宿州西',
      蚌埠: '固镇南',
      马鞍山: '含山 郑蒲港 马鞍山南',
      亳州: '利辛 蒙城',
      阜阳: '颍泉北',
      上饶: '万年',
      沧州: '黄骅港 黄骅东 黄骅南 沧州东 泊头东 交河 泊头西',
      衡水: '武邑 阜城南',
      阿拉善: '巴润别立 巴彦浩特',
      济南: '遥墙机场 济阳 商河',
      滨州: '惠民',
      玉林: '容县南',
      梧州: '岑溪东',
    };
    // 12306 未列出的站，用经停线路、站址与行政区划交叉核实。
    const reviewed = {
      呼伦贝尔: '哈达阳 哈力图 朝阳村',
      齐齐哈尔: '恒地营 古城 光明',
      牡丹江: '虎山',
      鸡西: '密山西',
      通辽: '门达 欧里',
      丹东: '石城 铁佛寺 边沟 佟家 庙阳 天桥',
      本溪: '雅河',
      白山: '露水河 砬子河 泉阳 道清 老营 江源',
      承德: '永和',
      长治: '南峧 东阳关',
      呼和浩特: '民族',
      包头: '美岱召 公积坂 东兴',
      巴彦淖尔: '白彦花 明安',
      锡林郭勒: '乌兰花 白银哈尔 巴彦郭勒 德日斯图',
      天水: '元龙',
      怀化: '锦和',
      乐山: '沙湾 轸溪 刘沟 代湾 杨漩 共和 峨边 柏村 金口河 关村坝',
      甘洛: '尼日 苏雄 凉红 埃岱',
      西昌: '铁西 下普雄 拉白',
      攀枝花: '弯坵 米易 枣子林 桐子林',
      毕节: '花土坡 迤那 李子沟',
      彭水: '高谷',
      酉阳: '鱼泉 泔溪',
      秀山: '龙池 梅江',
      遵义: '木竹河 三元坝 蒙渡 太白 九龙塘 大河坝 新场 元田坝 桐梓 红花园 娄山关 汇塘河 松坝 高炉子',
      自贡: '大山铺',
      宜宾: '孔滩 王场 敬梓场 一步滩 横江',
      彝良: '田梁子',
      荣昌: '安富镇 广顺场',
      永川: '双石桥',
      江津: '茨坝 朱杨溪 平等 白沙 金刚沱 油溪 古家沱',
      凯里: '羊坪 青溪 蕉溪 加劳 桐木寨',
      石嘴山: '西大滩',
      海西州: '柯柯',
      格尔木: '达布逊 察尔汗',
      绥化: '姜家',
      保定: '寨西店',
      西安: '新丰镇',
      佳木斯: '双龙山',
      黑河: '弯道',
      兴安: '二龙屯',
      大关: '小关溪 岔河',
    };
    const byName = new Map();
    for (const group of [fromRail,reviewed]) {
      for (const [city,names] of Object.entries(group)) {
        for (const name of names.split(' ')) byName.set(name,city);
      }
    }
    for (const [code,[name,original]] of Object.entries(data.stations)) {
      const known = code==='U:'+name || (code==='WWG' && name==='万年');
      const city = (known && byName.get(name)) || original;
      stations[code] = [name,city];
      (cities[city] ||= []).push(code);
      if (city!==original) {
        if (!aliases.has(original)) aliases.set(original,new Set());
        aliases.get(original).add(city);
      }
    }
    // 原来独立列出的区县仍可搜索；有多种去向时不代选。
    const redirects = new Map();
    for (const [old,targets] of aliases) {
      if (!cities[old] && targets.size===1) redirects.set(old,[...targets][0]);
    }
    const geo = {石柱县:data.geo?.石柱,海西州:[97.3708,37.3747],海北州:[100.9011,36.9594],...data.geo};
    return {...data,stations,cities,geo,redirects};
  }

  // 百站图鉴随页面发布，与每日更新的时刻表分开。键为站码，依次记录站名、查询分组、类别和正文。
  const stationTips = {
    "DXG": ["东乡", "抚州", "地理冷知识", "为什么在抚州这张卡里看到东乡？东乡原来是县，如今是抚州市的一个区。约人接站，记得说清是东乡站。"],
    "CYK": ["磁窑", "泰安", "车站故事", "宁阳县磁窑镇的这座老站，1908年动工，1912年竣工。如今京沪铁路和磁莱铁路在这里相遇。"],
    "AOR": ["阿拉尔", "阿克苏", "地理冷知识", "在阿克苏这组车里看到了阿拉尔？车站就在阿拉尔市，铁路站房还用上了原有的公路客运站房。"],
    "JYN": ["太和北", "阜阳", "车站故事", "太和北站在安徽省太和县旧县镇。翻看漯阜铁路的老资料，你还能在这里找到“旧县集”这个地名。"],
    "THG": ["泰和", "吉安", "车站故事", "老车票上的“井冈山站”可能指的就是这里。泰和站曾用过这个名字，就在泰和县澄江镇。"],
    "JGG": ["井冈山", "吉安", "到站提醒", "在吉安这组车里也能找到井冈山站。这里已经是井冈山市了，去景区还得给接驳留些时间。"],
    "LAG": ["龙市", "吉安", "到站提醒", "井冈山市里还有一座龙市站，就在龙市镇。和朋友约好接站，记得说清是龙市站还是井冈山站。"],
    "DQH": ["东海县", "连云港", "车站故事", "在连云港下辖的东海县，老陇海线遇上了徐连高铁。两条铁路在牛山街道共用一座东海县站。"],
    "YMN": ["云梦", "孝感", "地理冷知识", "“云梦”听起来像个诗意的站名。它也是孝感下辖的县，汉丹铁路上的云梦站就设在这里。"],
    "YZK": ["兖州", "济宁", "车站故事", "旧资料里的“兖州府站”，就是今天的兖州站。《兖州市志》记载，车站于1909年动工，1912年启用。"],
    "EUG": ["兴国", "赣州", "地理冷知识", "车票上的兴国，在赣州市兴国县潋江镇。在小镇的铁路地图上，你会看到兴泉线在这里接上京九线。"],
    "GEH": ["固镇", "蚌埠", "车站故事", "蚌埠市固镇县曾有一座津浦铁路老站。今天的固镇站在谷阳镇，想看老站遗址，可以另搜遗址公园。"],
    "TIE": ["天府机场", "成都", "到站提醒", "天府机场站藏在成都天府国际机场的综合交通中心地下。车站在简阳市，接机时记得和朋友约好楼层。"],
    "ALN": ["安陆", "孝感", "地理冷知识", "孝感这组车里还有一座安陆市。汉丹铁路从这里穿过，安陆站就设在府城街道。"],
    "CIH": ["巢湖", "合肥", "到站提醒", "在合肥这组车里选到巢湖站，列车会把你带到巢湖市凤凰山街道。接站导航可以搜长江路上的巢湖站。"],
    "VIH": ["新沂", "徐州", "地理冷知识", "在徐州分组下找到的新沂站，其实在新沂市新安街道。陇海铁路走到这里，遇上了新长铁路。"],
    "GYH": ["涡阳", "亳州", "地理冷知识", "车票上的涡阳是亳州下辖的县。青阜铁路经过这里，县里的涡阳站建于1971年。"],
    "TXK": ["滕州", "枣庄", "车站故事", "老时刻表里的滕县站，今天叫滕州站。这座京沪线上的百年车站就在枣庄下辖的滕州市。"],
    "JUN": ["界首市", "阜阳", "到站提醒", "站名末尾的“市”也要带上。阜阳分组里的界首市站就在界首市，出门导航时搜全名更好找。"],
    "DKH": ["砀山", "宿州", "车站故事", "陇海线上的砀山站早在1915年就建起来了。它在宿州市砀山县砀城镇，沿中原路走到南头就能找到。"],
    "EOH": ["萧县", "宿州", "到站提醒", "从宿州这组车里选中萧县站，下车是在萧县龙城镇。和接站的人核对一下，站名里有没有“北”字。"],
    "DTK": ["董家口", "青岛", "地理冷知识", "青岛还有一座和港口连着的车站。董家口站坐落在黄岛区，青盐铁路和通往港区的疏港铁路在这里相接。"],
    "IUQ": ["虎门", "东莞", "到站提醒", "虎门站在东莞市虎门镇白沙一带。约好在东莞接站时，记得补上一句“广深港高铁的虎门站”。"],
    "JUG": ["进贤", "南昌", "到站提醒", "南昌分组里有两座容易看混的站。进贤站和进贤南站都在进贤县，接站时记得核对“南”字。"],
    "PIU": ["邳州东", "徐州", "地理冷知识", "在徐州这组车里看到邳州东，落脚点是邳州市东湖街道。这里既有徐连高铁，也有陇海铁路。"],
    "ZIK": ["邹城", "济宁", "车站故事", "老车票上写的“邹县站”，如今叫邹城站。它和兖州站都在京沪线上，也都归在济宁这张卡里。"],
    "FBH": ["霍邱", "六安", "到站提醒", "站名写着霍邱，车站却设在长集镇，距离县城近40公里。去县城的朋友，记得提前安排接驳。"],
    "YVH": ["颍上", "阜阳", "到站提醒", "颍上站在阜阳市颍上县黄桥镇。叫车时看清站名，别让司机把目的地选成了颍上北站。"],
    "BXR": ["北屯市", "阿勒泰", "地理冷知识", "阿勒泰分组里的北屯市站，实际在北屯市。翻到奎北铁路的老资料，你还可能见到它以前的名字“北屯镇站”。"],
    "OHR": ["双河市", "博乐", "地理冷知识", "为什么在博乐分组里？这是铁路查询用的分组。双河市站坐落在双河市，是博州支线沿途的一站。"],
    "RQR": ["若羌", "库尔勒", "地理冷知识", "库尔勒这组车也能带你到若羌县。看一眼铁路地图，格库铁路和一路从和田过来的和若铁路在这里相遇。"],
    "WHR": ["瓦石峡", "巴音郭楞蒙古自治州", "地理冷知识", "一座名字里有“峡”的小镇，藏在新疆若羌县。2022年6月，瓦石峡站随和若铁路一起开通。"],
    "LAR": ["轮台", "库尔勒", "车站故事", "轮台站建好和迎来旅客隔了好些年。这座南疆铁路上的车站建于1998年，直到2015年才开办客运。"],
    "LNR": ["柳园南", "酒泉", "到站提醒", "在酒泉这组车里，柳园南站的“柳园”指瓜州县柳园镇。准备接站，先把地图定位到这个镇。"],
    "LDJ": ["临泽南", "张掖", "地理冷知识", "坐兰新高铁在临泽南站下车，脚下就是张掖市临泽县沙河镇。沿着这条线往西，还能遇见柳园南站。"],
    "HDJ": ["哈达铺", "陇南", "地理冷知识", "陇南这一站用的是镇名。兰渝铁路穿过宕昌县哈达铺镇，2016年冬天，这里迎来了火车站。"],
    "LXJ": ["陇西", "定西", "到站提醒", "找陇西站，记住定西市陇西县文峰镇。陇海铁路上的这座车站，早在1952年就建起来了。"],
    "HSO": ["海石湾", "兰州", "地理冷知识", "站名里有个“海”，车窗外却是甘肃。兰青铁路上的海石湾站，坐落在兰州市红古区海石湾镇。"],
    "QTJ": ["青铜峡", "吴忠", "地理冷知识", "在吴忠这组车里，能找到一个名字连用三次的地方。青铜峡市、青铜峡镇、青铜峡站，都在这里。"],
    "NOJ": ["宁东", "银川", "地理冷知识", "银川分组里的宁东站，落脚点在灵武市宁东镇。这座车站从2016年春天开始办理客运。"],
    "FLV": ["风陵渡", "运城", "地理冷知识", "站名里带着一个“渡”字。沿同蒲铁路来到运城，风陵渡站就在芮城县风陵渡镇。"],
    "HSY": ["孟塬", "渭南", "地理冷知识", "在渭南分组里找到的孟塬站，具体在华阴市孟塬镇。从山西过来的同蒲铁路在这里接上陇海铁路。"],
    "CJY": ["蔡家坡", "宝鸡", "地理冷知识", "“蔡家坡”是宝鸡市岐山县的一个镇。陇海铁路经过这里，镇上的火车站建于1936年。"],
    "SHY": ["蜀河", "安康", "地理冷知识", "看到“蜀”字，你猜车站在哪个省？答案是陕西。蜀河站在安康下辖的旬阳市蜀河镇，走的是襄渝线。"],
    "YAY": ["阳平关", "汉中", "地理冷知识", "阳安铁路名字里的“阳”，指的就是阳平关。这个镇在汉中市宁强县，阳安线从这里接上宝成线。"],
    "ODY": ["绥德", "榆林", "地理冷知识", "选中榆林分组里的绥德站，下车便到了绥德县。南北走向的包西线和东西走向的太中银线在这里交会。"],
    "YQV": ["阳曲", "太原", "到站提醒", "列车还在太原市范围内，却已到了阳曲县黄寨镇。阳曲站是北同蒲线上的老站，始建于1935年。"],
    "PYV": ["平遥", "晋中", "到站提醒", "平遥站在晋中市平遥县古陶镇。约人接站时说清楚，车票上写的是平遥站，还是平遥古城站。"],
    "QXV": ["祁县", "晋中", "车站故事", "把晋中这组车里的祁县站和平遥站放到地图上看看，两座县城的老车站都在南同蒲铁路沿线。"],
    "JXV": ["介休", "晋中", "地理冷知识", "在晋中分组里选到介休站，实际到达的是介休市。这里既能看到同蒲线，也能找到介西铁路的起点。"],
    "YBF": ["月山", "焦作", "地理冷知识", "焦作分组里这个小镇，铁路可不少。到了博爱县月山镇，就能在地图上找到焦柳、新月和太焦三条线。"],
    "YQP": ["杨柳青", "天津", "车站故事", "天津西青区的杨柳青镇，留下了津浦铁路的老站房。如今在京沪线上，依然能找到杨柳青这个站名。"],
    "LAP": ["良乡", "北京", "车站故事", "在北京坐火车，也能遇上一座百年老站。京广铁路上的良乡站就在房山区拱辰街道。"],
    "SCP": ["沙城", "张家口", "车站故事", "沙城站在张家口市怀来县沙城镇。老京张铁路经过这里，今天还能在这座站找到丰沙铁路的另一头。"],
    "CGV": ["柴沟堡", "张家口", "车站故事", "柴沟堡站在怀安县，沙城站在怀来县。两个县名只差一个字，两站也都能在张家口这组车里找到。"],
    "OHD": ["四合永", "承德", "到站提醒", "这趟车在承德分组下停靠的地方叫四合永。它在围场满族蒙古族自治县，去县城还要另看接驳。"],
    "SHD": ["山海关", "秦皇岛", "地理冷知识", "在秦皇岛这一组里，山海关站藏着好几条铁路的线索。沿京哈线到这里，还能遇见津山线和沈山线。"],
    "JAK": ["大明湖", "济南", "车站故事", "翻到旧车票上的“济南东站”，先看看日期。2018年6月1日，原济南东站正式更名为大明湖站。"],
    "HYK": ["徐家店", "烟台", "车站故事", "站名换了，海阳的线索还在。蓝烟线上的徐家店站曾叫海阳站，地址就在烟台下辖的海阳市徐家店镇。"],
    "TCK": ["桃村", "烟台", "地理冷知识", "桃村听着像一个村，其实是烟台栖霞市的一个镇。桃威铁路从这里出发，接上了蓝烟铁路。"],
    "XZK": ["夏格庄", "青岛", "到站提醒", "在青岛分组里选到夏格庄，青荣城际列车会把你带到莱西市夏格庄镇。站址具体到了梁家庄村。"],
    "GTH": ["洋河", "宿迁", "车站故事", "这座车站以前就叫宿迁站。如今在宿淮铁路上找它，得认准新名字“洋河站”。"],
    "KOH": ["黄口", "宿州", "车站故事", "同在宿州分组，黄口站和砀山站还同岁。它们都建于1915年，黄口站在萧县黄口镇。"],
    "U:姜家": ["姜家", "绥化", "车站故事", "镇和站都姓“姜”，这里是黑龙江省肇东市姜家镇。滨洲线上的姜家站始建于1900年。"],
    "YPB": ["一面坡", "哈尔滨", "车站故事", "一面坡站在哈尔滨下辖的尚志市一面坡镇。沿滨绥线从哈尔滨站到这座百年老站，要走约160公里。"],
    "YBB": ["亚布力", "哈尔滨", "到站提醒", "哈尔滨分组里，亚布力站、亚布力西站和亚布力南站都能找到。约好接站前，先看清站名末尾的字。"],
    "MRB": ["帽儿山", "哈尔滨", "地理冷知识", "这顶“帽子”在尚志市帽儿山镇。顺着滨绥线从哈尔滨站出发，大约一百公里就到了。"],
    "HDB": ["横道河子", "牡丹江", "车站故事", "横道河子站在牡丹江下辖的海林市。按滨绥线的铁路里程算，从这儿到哈尔滨和到绥芬河几乎一样远。"],
    "DFB": ["东方红", "鸡西", "地理冷知识", "鸡西这组车能带你到密东铁路的东端。东方红站的名字，也写在虎林市东方红镇的地名里。"],
    "LZA": ["龙镇", "黑河", "地理冷知识", "两个字的站名背后，还藏着一座五大连池市。黑河分组里的龙镇站，是北黑铁路沿途的一站。"],
    "TXX": ["塔河", "加格达奇", "地理冷知识", "加格达奇是查询分组，塔河站在大兴安岭地区塔河县。塔韩铁路在这儿接上了富西铁路。"],
    "XYX": ["小扬气", "加格达奇", "地理冷知识", "地名听着像一句打气的话。加格达奇分组里的小扬气站，在大兴安岭地区松岭区小扬气镇。"],
    "MCL": ["明城", "吉林", "车站故事", "在吉林市这组车里，还能找到一个叫明城的镇。磐石市明城镇的这座沈吉线老站，过去叫小城子站。"],
    "CZL": ["朝阳镇", "通化", "到站提醒", "看到“朝阳”先别急着定位。这里是吉林省通化市辉南县朝阳镇，车站就在沈吉铁路沿线。"],
    "TIT": ["太平川", "松原", "地理冷知识", "松原分组里的太平川站在长岭县。小镇上有两条铁路交会，沿着平齐线能在这里找到通让线。"],
    "XLD": ["新立屯", "锦州", "车站故事", "新立屯的“屯”是镇名的一部分。辽宁省黑山县的这座车站，能在大郑、新义和高新三条铁路上找到。"],
    "BKD": ["保康", "通辽", "地理冷知识", "这座保康站在内蒙古。通辽分组下的保康镇属于科尔沁左翼中旗，平齐线上的车站已有百年历史。"],
    "VXD": ["八仙筒", "通辽", "地理冷知识", "这个像从故事里走出来的名字，属于通辽市奈曼旗的一个镇。京通线上的八仙筒站建于1980年。"],
    "NMD": ["奈曼", "通辽", "地理冷知识", "奈曼站用的是旗名。到了通辽市奈曼旗，车站具体坐落的地方还有个好听的名字，叫大沁他拉镇。"],
    "LRC": ["林东", "赤峰", "地理冷知识", "沿着集通铁路找，巴林左旗有座林东站，巴林右旗有座大板站。它们都能在赤峰这组车里找到。"],
    "BKX": ["博克图", "呼伦贝尔", "地理冷知识", "呼伦贝尔分组里的博克图，在牙克石市博克图镇。滨洲铁路走到这里，还能接上博林铁路。"],
    "DUX": ["大杨树", "呼伦贝尔", "地理冷知识", "站名是一棵树，镇名也是。大杨树站在呼伦贝尔市鄂伦春自治旗大杨树镇，富西铁路从这里经过。"],
    "JAC": ["集宁南", "乌兰察布", "车站故事", "老资料里的平地泉站，是今天集宁南站的旧名。这座始建于1919年的车站就在乌兰察布市集宁区。"],
    "SLC": ["萨拉齐", "包头", "车站故事", "在包头这组车里能找到一座始建于1922年的车站。萨拉齐站就在土默特右旗萨拉齐镇。"],
    "BNN": ["野三关", "恩施", "车站故事", "老车票上的巴东站，如今叫野三关站。它在恩施州巴东县野三关镇，接站时要按现在的站名找。"],
    "GGN": ["高坪", "恩施", "地理冷知识", "在恩施州建始县高坪镇，宜万铁路上有座过节开张的小站。2020年国庆节，高坪站正式启用。"],
    "ZCN": ["枝城", "宜昌", "地理冷知识", "宜昌的这趟车会把你带到宜都市枝城镇。在焦柳线的铁路地图上，1970年建的枝城站就在这里。"],
    "PKQ": ["安化", "益阳", "到站提醒", "站名写着安化，落脚点是益阳市安化县平口镇。去安化县城的朋友，记得提前看看从镇上怎么走。"],
    "MLQ": ["汨罗", "岳阳", "车站故事", "岳阳分组里还有一座汨罗市。沿着通达路找到汨罗站，你就站在了京广线上一座始建于1918年的老站前。"],
    "XTG": ["向塘", "南昌", "地理冷知识", "南昌的这座铁路小镇叫向塘，属于南昌县。除了京九铁路，站里还有联络线能通往沪昆铁路。"],
    "QWH": ["天柱山", "安庆", "到站提醒", "天柱山站在安庆下辖的潜山市。车票上的山名也是站名，到了站还要安排去景区的下一段路。"],
    "CBQ": ["潮汕", "潮州", "地理冷知识", "一个站名连着三座城。潮汕站在潮州市潮安区沙溪镇，也服务汕头和揭阳，接站时最好先说清目的地。"],
    "PSQ": ["坪石", "韶关", "地理冷知识", "韶关分组里的坪石镇，在乐昌市。沿京广铁路找到坪石站，还能看到南岭铁路在这里接入。"],
    "HCZ": ["河唇", "湛江", "地理冷知识", "湛江分组里的河唇站藏在廉江市河唇镇。河茂铁路的“河”就来自这里，它在小镇上接入黎湛线。"],
    "LTZ": ["黎塘", "南宁", "地理冷知识", "南宁这组车里有座黎塘站。宾阳县这个镇给两条铁路贡献了名字里的第一个字，黎湛线和黎钦线。"],
    "TSW": ["土溪", "达州", "到站提醒", "土溪站和渠县站都在达州市渠县。要去土溪镇，可以先看看这趟车停靠的是哪一站。"],
    "WBW": ["草海", "毕节", "地理冷知识", "毕节这座名字里带“海”的车站，坐落在威宁彝族回族苗族自治县。找接站地点时，可以先把地图定位到威宁。"],
    "WSM": ["威舍", "兴义", "地理冷知识", "从兴义市威舍镇上车，脚下就是南昆铁路。这条铁路的名字里，一头是南宁，另一头是昆明。"],
    "GPM": ["广通北", "楚雄", "地理冷知识", "这个“北”字跟着的是镇名。楚雄州禄丰市广通镇里，广通北站把昆楚大铁路和峨广铁路连在一起。"],
    "ADA": ["安江东", "怀化", "地理冷知识", "怀化分组里这座带“江”的车站，落在洪江市境内。2018年冬天，它和怀衡铁路一起迎来了第一批旅客。"]
  };
  const collection = Object.entries(stationTips).map(([code,[name,city,kind,text]])=>({code,name,city,kind,text}));
  const stationNotes = new Map(collection.map(item=>[item.code,item]));
  function matchingNotes(routes, fromMode, city) {
    const seen = new Map();
    for (const route of routes) {
      const code = fromMode ? route.toCode : route.fromCode;
      const name = fromMode ? route.toSt : route.fromSt;
      const item = stationNotes.get(code);
      if (item && item.name===name && item.city===city) seen.set(code,item);
    }
    return [...seen.values()];
  }

  if (typeof window==='undefined' && typeof module!=='undefined') {
    module.exports=Object.assign(radarData,{stationTips,matchingNotes});
    return;
  }

  const $ = (s) => document.querySelector(s);
  const SVGNS = 'http://www.w3.org/2000/svg';
  const MIN_DUR = 4.5 * 60;

  const HOT = ['北京', '上海', '广州', '成都', '西安', '乌鲁木齐', '哈尔滨', '昆明'];

  const R = {
    data: null,
    city: '',
    mode: 'from',
    dep: [18 * 60, 23 * 60 + 59],
    arr: [5 * 60, 10 * 60],
    types: new Set(),
    maxDur: 16,
    day: 0,
    daySel: new Set(), // 选中的日期偏移（0=今天…6=第六天；空 = 不限）
    sort: 'score',
    picked: '',
  };

  const MAP_W = 1600;
  const MAP_H = 1200;
  // 自然资源部标准地图（GS(2016)1614）为双标准纬线等角圆锥投影，参数按图上经纬网拟合
  const LCC = { lat1: 30, lat2: 55, lon0: 108, scale: 1.7505e-4, tx: 807.3, ty: 1225.1 };
  const EARTH_R = 6378137;
  const D2R = Math.PI / 180;
  const lccConst = (() => {
    const p1 = LCC.lat1 * D2R;
    const p2 = LCC.lat2 * D2R;
    const n = Math.log(Math.cos(p1) / Math.cos(p2)) /
      Math.log(Math.tan(Math.PI / 4 + p2 / 2) / Math.tan(Math.PI / 4 + p1 / 2));
    const F = (Math.cos(p1) * Math.pow(Math.tan(Math.PI / 4 + p1 / 2), n)) / n;
    return { n, F };
  })();

  const project = (lon, lat) => {
    const { n, F } = lccConst;
    const rho = F / Math.pow(Math.tan(Math.PI / 4 + (lat * D2R) / 2), n);
    const th = n * (lon - LCC.lon0) * D2R;
    const X = EARTH_R * rho * Math.sin(th);
    const Y = EARTH_R * (F - rho * Math.cos(th));
    return [LCC.scale * X + LCC.tx, -LCC.scale * Y + LCC.ty];
  };

  const hhmm = (m) => {
    const t = ((m % 1440) + 1440) % 1440;
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  };
  const durText = (m) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
  const toMin = (v) => {
    if (!v || !/^\d{1,2}:\d{2}/.test(v)) return null;
    const [h, m] = v.split(':').map(Number);
    return h * 60 + m;
  };
  const inWin = (t, a, b) => (a <= b ? t >= a && t <= b : t >= a || t <= b);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------------- 夜宿指数 ---------------- */
  function scoreOf(depMod, arrMod, dur) {
    let s1;
    if (depMod >= 19 * 60) s1 = 100;
    else if (depMod >= 18 * 60) s1 = 84;
    else if (depMod >= 17 * 60) s1 = 66;
    else if (depMod <= 60) s1 = 62;
    else s1 = 42;

    let s2;
    if (arrMod >= 6 * 60 && arrMod <= 8 * 60 + 30) s2 = 100;
    else if (arrMod > 8 * 60 + 30 && arrMod <= 10 * 60) s2 = 82;
    else if (arrMod >= 5 * 60 && arrMod < 6 * 60) s2 = 74;
    else if (arrMod > 10 * 60 && arrMod <= 11 * 60 + 30) s2 = 58;
    else s2 = 40;

    let s3;
    if (dur >= 7.5 * 60 && dur <= 12.5 * 60) s3 = 100;
    else if (dur >= 6.5 * 60 && dur < 7.5 * 60) s3 = 84;
    else if (dur > 12.5 * 60 && dur <= 15 * 60) s3 = 80;
    else if (dur > 15 * 60) s3 = 56;
    else s3 = 46;

    return Math.round(s1 * 0.34 + s2 * 0.4 + s3 * 0.26);
  }

  const labelOf = (s) => (s >= 90 ? '黄金夜宿' : s >= 78 ? '舒适' : s >= 64 ? '可行' : '将就');

  /* 开行星期判定
   *
   *   t.m  这趟车的开行星期数组（1=周一 … 7=周日），缺省或空 = 每天开。
   *   wd   用户选中的星期（1-7），0 = 不限。
   *   off  上车站相对本趟车「始发日」往后推的天数（跨零点才有）。
   *
   * 选中的星期说的是「上车那天」，而 t.m 描述的是「始发那天」，
   * 跨零点时两者差 off 天，要先折算回去才比得对。
   *
   * （历史数据里的 t.d 是相对基准日的日期偏移，且抓取不完整时恒为 [0]，
   *   用它筛会把整批车误删，所以这里只认 t.m。）
   */
  const runsOn = (t, wd, off) => {
    if (!wd) return true;
    if (!Array.isArray(t.m) || !t.m.length) return true;
    const w = (((wd - 1 - (off || 0)) % 7) + 7) % 7 + 1;
    return t.m.includes(w);
  };

  /* ---------------- 查询 ---------------- */
  function search() {
    const city = R.city;
    const fromMode = R.mode === 'from';
    const sumN = $('#rSumN');
    const sumT = $('#rSumT');
    if (!city || !R.data || !R.data.cities[city]) {
      sumN.textContent = '0';
      sumT.textContent = city ? '没找到这个城市' : '个城市 · 先选一个城市';
      $('#rList').innerHTML = '';
      refreshNotes();
      drawMap([]);
      return;
    }

    const hubCodes = new Set(R.data.cities[city]);
    const st = R.data.stations;
    const byCity = new Map();
    const missed = new Map(); // 这天不开、但其他日子开的车（只用于提示）
    // 选中的日期换成本趟车的「上车日星期」；空选 = 不限
    const wdSel = travelDate ? [new Date(travelDate).getUTCDay()||7] : [...R.daySel].map(i=>dayInfo(i).dow);
    const T = R.data.trains;

    for (let ti = 0; ti < T.length; ti++) {
      const t = T[ti];
      if (!R.types.has(t.t)) continue;
      const stops = t.s;
      for (let i = 0; i < stops.length; i++) {
        const inI = hubCodes.has(stops[i][0]);
        if (!inI && fromMode) continue;
        const di = stops[i][2];
        if (di == null) continue;
        const runsToday = wdSel.length
          ? wdSel.some((wd) => runsOn(t, wd, Math.floor(di / 1440)))
          : true;
        for (let j = i + 1; j < stops.length; j++) {
          const inJ = hubCodes.has(stops[j][0]);
          if (inI === inJ) continue;
          if (fromMode ? !inI : !inJ) continue;
          const aj = stops[j][1];
          if (aj == null) continue;

          const dur = aj - di;
          if (dur < MIN_DUR || dur > R.maxDur * 60) continue;
          const depDay = Math.floor(di / 1440);
          const arrDay = Math.floor(aj / 1440);
          if (depDay >= arrDay) continue;
          const depMod = di % 1440;
          const arrMod = aj % 1440;
          if (!inWin(depMod, R.dep[0], R.dep[1])) continue;
          if (!inWin(arrMod, R.arr[0], R.arr[1])) continue;

          const otherCode = fromMode ? stops[j][0] : stops[i][0];
          const otherCity = st[otherCode] && st[otherCode][1];
          if (!otherCity || otherCity === city) continue;

          if (!runsToday) {
            // 这天不开行：记下来给提示用，别让用户以为把这趟车查漏了
            if (!missed.has(t.c)) missed.set(t.c, t);
            continue;
          }

          const rec = {
            city: otherCity,
            fromSt: st[stops[i][0]][0],
            toSt: st[stops[j][0]][0],
            code: t.bc?.[i] || t.c,
            label: window.RS.boardingCode(t,i),
            trainNo: t.n || t.c,
            type: t.t,
            fromCode: stops[i][0],
            toCode: stops[j][0],
            dep: depMod,
            arr: arrMod,
            dur,
            score: scoreOf(depMod, arrMod, dur),
            // 非全周开行的车要把「星期几」带上，全选日期时才不会像凭空出现
            m: Array.isArray(t.m) && t.m.length && t.m.length < 7 ? t.m.slice() : null,
          };
          // 同一车次按内部编号计一趟，保留符合时间窗的其他区间。
          if (!byCity.has(otherCity)) byCity.set(otherCity, new Map());
          const services = byCity.get(otherCity);
          if (!services.has(rec.trainNo)) services.set(rec.trainNo, []);
          services.get(rec.trainNo).push(rec);
        }
      }
    }

    const groups = [...byCity.entries()].map(([c, services]) => {
      const trains = [...services.values()].map(([first,...others])=>({...first,others}));
      trains.sort((a, b) => b.score - a.score || a.dur - b.dur);
      const routes = trains.flatMap(t=>[t,...t.others]);
      const stations = [...new Set(routes.map(t=>fromMode?t.toSt:t.fromSt))].map(s=>s+'站').join('、');
      const fastest = Math.min(...routes.map(t=>t.dur));
      return { city: c, trains, notes:matchingNotes(routes,fromMode,c), best: trains[0], stations, fastest };
    });

    const cmp = {
      score: (a, b) => b.best.score - a.best.score || a.best.dur - b.best.dur,
      dur: (a, b) => a.fastest - b.fastest || b.best.score - a.best.score,
      dep: (a, b) => a.best.dep - b.best.dep || b.best.score - a.best.score,
      city: (a, b) => a.city.localeCompare(b.city, 'zh-Hans-CN'),
    }[R.sort];
    groups.sort(cmp);

    renderList(groups, fromMode, missed);
    refreshNotes();
    drawMap(groups, fromMode);

    refreshBar(R.city, fromMode ? '出发地' : '目的地');
  }

  /* 这天不开的车：给一句解释，免得用户以为查漏了这趟车 */
  function weekdayHint(missed) {
    const WD = '一二三四五六日';
    const names = (m) => m.map((w) => WD[w - 1]).join('');
    const list = [...missed.values()];
    const show = list
      .slice(0, 3)
      .map((t) => `<b>${esc(window.RS.trainCodes(t).join('/'))}</b> 周${names(t.m)}`)
      .join(' · ');
    const more = list.length > 3 ? ` 等 ${list.length} 趟` : '';
    return `<div class="rhint">另有 ${list.length} 趟车只在本周其他日子开：${show}${more}。换出行日期可见。</div>`;
  }

  // 卡片只展示结果一侧实际命中的站。按站码去重，核对名称和分组，避免调图后误用。
  const bulb = '<svg class="tip-bulb" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17c0-3-4-4-4-9a7 7 0 0 1 14 0c0 5-4 6-4 9zM9.5 20h5M11 23h2M10 8l2 2 2-2M12 10v7"/></svg>';
  function noteBody(item, inBook=false) {
    const where = inBook ? '<span>'+esc(item.city)+' · '+esc(item.kind)+'</span>' : '<span>'+esc(item.kind)+'</span>';
    return '<article class="tip-story" data-note="'+esc(item.code)+'"><h4>'+esc(item.name)+'站'+where+'</h4><p>'+esc(item.text)+'</p></article>';
  }
  function noteButton(notes,i) {
    if (!notes.length) return '';
    const caption = notes.length===1 ? '车站彩蛋' : notes.length+' 个彩蛋';
    const label = notes.map(t=>t.name+'站').join('、')+'的车站彩蛋';
    return '<button type="button" class="tip-toggle" aria-label="'+esc(label)+'" aria-expanded="false" aria-controls="stationNote'+i+'">'+bulb+caption+'<i></i></button>';
  }
  function notePanel(notes,i) {
    return notes.length?'<div id="stationNote'+i+'" class="tip-panel" hidden>'+notes.map(t=>noteBody(t)).join('')+'</div>':'';
  }
  function refreshNotes(){
    const btn=$('#tipJump');
    const count=$('#rList').querySelectorAll('.tip-story').length;
    btn.hidden=!count;
    btn.innerHTML=bulb+'本页 '+count+' 个彩蛋<span aria-hidden="true"> ↓</span>';
  }
  function bindNotes() {
    const book=$('#tipBook'), input=$('#tipQuery'), list=$('#tipIndex');
    function renderBook() {
      const query=input.value.trim().toLowerCase();
      const kind=$('#tipKind').value;
      const matches=collection.filter(t=>(!kind || t.kind===kind) &&
        [t.name+'站',t.city,t.kind,t.text].some(s=>s.toLowerCase().includes(query)));
      $('#tipTotal').textContent=matches.length+' / '+collection.length+' 站';
      list.innerHTML=matches.map(t=>noteBody(t,true)).join('') || '<p class="tip-empty">没有找到相关彩蛋，试试站名或城市名。</p>';
      list.scrollTop=0;
    }
    $('#tipBrowse').addEventListener('click',()=>{
      input.value=''; $('#tipKind').value='';
      renderBook(); book.showModal();
    });
    $('#tipClose').addEventListener('click',()=>book.close());
    input.addEventListener('input',renderBook);
    $('#tipKind').addEventListener('change',renderBook);
    const box=$('#rList');
    box.addEventListener('click',e=>{
      const btn=e.target.closest('.tip-toggle');
      if (!btn) return;
      const panel=document.getElementById(btn.getAttribute('aria-controls'));
      panel.hidden=!panel.hidden;
      btn.setAttribute('aria-expanded',String(!panel.hidden));
    });
    $('#tipJump').addEventListener('click',()=>{
      const buttons=[...box.querySelectorAll('.tip-toggle')];
      const current=buttons.findIndex(b=>b.dataset.lastTip);
      if (!buttons.length) return;
      if (current>=0) delete buttons[current].dataset.lastTip;
      const btn=buttons[(current+1)%buttons.length];
      btn.dataset.lastTip='1';
      if (btn.getAttribute('aria-expanded')!=='true') btn.click();
      btn.focus({preventScroll:true});
      btn.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    });
  }

  /* ---------------- 列表 ---------------- */
  function trainRow(t) {
    return `<div class="rtrain" data-train="${esc(t.code)}" title="点开看经停">
      <span class="rc-code">${esc(t.label).split('/').join('/<wbr>')}</span>
      <span class="rc-stop"><span class="rc-time">${hhmm(t.dep)}</span><span class="rc-from">${esc(t.fromSt)}站</span></span>
      <span class="rc-arrow">→</span>
      <span class="rc-stop"><span class="rc-time">${hhmm(t.arr)}</span><span class="rc-to">${esc(t.toSt)}站</span></span>
      <span class="rc-meta">${durText(t.dur)} · ${esc(prefixName(t.type) || t.type)}${fareBit(t)}</span>
      ${t.m ? `<span class="rc-day" title="这趟车只在以下星期开行">每周${t.m.map((w) => '一二三四五六日'[w - 1]).join('')}</span>` : ''}
    </div>`;
  }

  function renderList(groups, fromMode, missed) {
    const total = groups.reduce((n, g) => n + g.trains.length, 0);
    const hint = missed && missed.size ? weekdayHint(missed) : '';
    $('#rSumN').textContent = groups.length;
    $('#rSumT').textContent = `个城市 · ${total} 趟车 · ${fromMode ? '从' : '到'} ${R.city}`;

    const box = $('#rList');
    if (!groups.length) {
      box.innerHTML = `<div class="empty"><span class="big">🌙</span>这个时段没有能睡一晚的车。<br>把发车或抵达时段放宽一点试试。</div>` + hint;
      return;
    }

    box.innerHTML = hint + groups
      .slice(0, 60)
      .map((g,i) => {
        const rows = g.trains.map(t=>trainRow(t)+(t.others.length
          ? `<details class="rc-more"><summary>${esc(t.label)} 另有 ${t.others.length} 组上下车站</summary>${t.others.map(trainRow).join('')}</details>`
          : ''));
        const extra = rows.length>4 ? `<details class="rc-more"><summary>其余 ${rows.length-4} 趟车</summary>${rows.slice(4).join('')}</details>` : '';
        return `<div class="rcard" data-city="${esc(g.city)}">
          <div class="rc-top">
            <span class="rc-city">${esc(g.city)}</span>
            <span class="rc-stations"><span>${fromMode?'到站':'出发站'}</span> ${esc(g.stations)}</span>
          </div>
          <div class="rc-sub"><span class="rc-n">${g.trains.length} 趟 · 最快 ${durText(g.fastest)}</span>
            ${noteButton(g.notes,i)}
            <span class="rc-wx" data-wx="${esc(g.city)}" hidden></span>
          </div>
          <div class="rc-score">${g.best.score}<small>${labelOf(g.best.score)}</small></div>
          ${notePanel(g.notes,i)}
          <div class="rc-trains">${rows.slice(0,4).join('')}${extra}</div>
        </div>`;
      })
      .join('');
  }

  /* 票价估算：复用 app.js 暴露的同一套里程与费率，保证两处数字一致 */
  function fareBit(t) {
    const f = window.__fareFor && window.__fareFor(t.code, t.fromCode, t.toCode);
    if (!f) return '';
    // 夜宿场景看的是卧铺：普速按硬卧（硬座 ×1.75）显示，动车本来就是二等座
    const sleeper = f.seat === '硬座';
    const seat = sleeper ? '硬卧' : f.seat;
    const price = sleeper ? Math.round((f.price * 1.75) / 0.5) * 0.5 : f.price;
    return `<span class="rc-fare" title="按折线里程 ${f.km} km 估算，误差约 ±30%">${seat} ≈¥${price}</span>`;
  }

  /* ---------------- 地图 ---------------- */
  const el = (tag, attrs) => {
    const n = document.createElementNS(SVGNS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  };

  /* 读 CSS 里的设计令牌，让 JS 拼出来的样式跟样式表走同一套 */
  const cssNum = (name, fallback) => {
    const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
    return Number.isFinite(v) ? v : fallback;
  };

  const cityPoint = (name) => {
    const g = R.data && R.data.geo && R.data.geo[name];
    return g ? project(g[0], g[1]) : null;
  };

  function ensureBase(svg) {
    if (svg.dataset.ready) return;
    svg.appendChild(
      el('image', {
        href: 'assets/china-standard-map.png',
        x: 0, y: 0, width: MAP_W, height: MAP_H,
        preserveAspectRatio: 'none',
      })
    );
    svg.dataset.ready = '1';
  }

  function drawMap(groups, fromMode) {
    const svg = $('#rMap');
    if (!svg || !R.data) return;
    ensureBase(svg);
    const hub = R.city;
    const dp = cityPoint(hub);
    svg.querySelectorAll('.dyn').forEach((n) => n.remove());

    const g = el('g', { class: 'dyn' });
    svg.appendChild(g);

    if (!dp) {
      $('#rMapHint').textContent = hub ? '该城市暂缺地图坐标' : '连线：出发城市 → 目的地';
      return;
    }

    const routes = el('g');
    const dots = el('g');
    let n = 0;
    // 连线宽度不按距离算（距离已经由线长表达了，重复编码反而吵），
    // 改成按「能坐几趟车」分级：车次多的城市连线更粗，范围由样式表令牌给定。
    const wMin = cssNum('--route-w-min', 2);
    const wMax = cssNum('--route-w-max', 7);
    const maxTrains = Math.max(1, ...groups.map((gr) => gr.trains.length));
    for (const gr of groups) {
      const p = cityPoint(gr.city);
      if (!p) continue;
      const dx = dp[0] - p[0];
      const dy = dp[1] - p[1];
      const len = Math.hypot(dx, dy) || 1;
      const off = Math.min(110, len * 0.26);
      let nx = -dy / len;
      let ny = dx / len;
      if (ny > 0) { nx = -nx; ny = -ny; }
      const cx = (p[0] + dp[0]) / 2 + nx * off;
      const cy = (p[1] + dp[1]) / 2 + ny * off;
      const ratio = gr.trains.length / maxTrains;
      const path = el('path', {
        class: 'route',
        d: `M${p[0].toFixed(1)} ${p[1].toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${dp[0].toFixed(1)} ${dp[1].toFixed(1)}`,
        'stroke-width': (wMin + (wMax - wMin) * ratio).toFixed(2),
        'data-city': gr.city,
      });
      path.appendChild(el('title', {})).textContent =
        (fromMode ? `${hub} → ${gr.city}` : `${gr.city} → ${hub}`) + `（${gr.trains.length} 趟）`;
      routes.appendChild(path);
      const hit = el('circle', {
        class: 'dot-hit', cx: p[0], cy: p[1], r: 22,
        'data-city': gr.city, tabindex: '0', role: 'button',
        'aria-label': `${gr.city}，${fromMode?'到站':'出发站'}${gr.stations}，${gr.trains.length} 趟车，点一下看详情`,
      });
      hit.appendChild(el('title', {})).textContent = `${gr.city} · ${gr.stations}（${gr.trains.length} 趟）`;
      const dot = el('circle', { class: 'dot', cx: p[0], cy: p[1], r: 9, 'data-city': gr.city, 'aria-hidden': 'true' });
      dots.appendChild(hit);
      dots.appendChild(dot);
      n++;
    }
    g.appendChild(routes);
    g.appendChild(dots);

    g.appendChild(el('circle', { class: 'dest-halo', cx: dp[0], cy: dp[1], r: 30 }));
    g.appendChild(el('circle', { class: 'dest-core', cx: dp[0], cy: dp[1], r: 13 }));
    const tx = el('text', {
      class: 'dest-txt',
      x: dp[0] + (dp[0] > 1100 ? -20 : 20),
      y: dp[1] + 14,
      'text-anchor': dp[0] > 1100 ? 'end' : 'start',
    });
    tx.textContent = hub;
    g.appendChild(tx);

    const taken = [];
    groups
      .slice(0, 12)
      .forEach(({ city: cname }) => {
        const p = cityPoint(cname);
        if (!p) return;
        const cx = p[0] + (p[0] > dp[0] ? -12 : 12);
        const cy = p[1] - 12;
        if (taken.some(([x, y]) => Math.hypot(x - cx, y - cy) < 50)) return;
        taken.push([cx, cy]);
        const t = el('text', { class: 'lbltxt', x: cx, y: cy, 'text-anchor': p[0] > dp[0] ? 'end' : 'start' });
        t.textContent = cname;
        g.appendChild(t);
      });

    $('#rMapHint').textContent = fromMode ? `${n} 个城市 · 从 ${hub} 出发` : `${n} 个城市 · 连线指向 ${hub}`;
  }

  function highlight(city) {
    const svg = $('#rMap');
    if (!svg) return;
    svg.querySelectorAll('.route').forEach((p) => p.classList.toggle('hot', !!city && p.dataset.city === city));
    svg.querySelectorAll('.dot, .dot-hit').forEach((p) => p.classList.toggle('hot', !!city && p.dataset.city === city));
  }

  /* 选中一个城市：地图高亮 + 列表对应卡片高亮并滚过去 */
  function pickCity(city) {
    if (!city) return;
    R.picked = city;
    const list = $('#rList');
    let card = null;
    if (list) {
      list.querySelectorAll('.rcard').forEach((c) => {
        const on = c.dataset.city === city;
        c.classList.toggle('hot', on);
        if (on) card = c;
      });
    }
    highlight(city);
    if (card) {
      const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      card.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
      paintCardWx(card);
    }
  }

  const WX = { key: 'compass-wx', ttl: 30 * 60 * 1000 };

  const WX_ZH = [
    [/thunder|storm/i, '雷阵雨'],
    [/heavy rain|torrential/i, '大雨'],
    [/moderate rain/i, '中雨'],
    [/light rain|patchy rain|drizzle|shower/i, '小雨'],
    [/snow|sleet|blizzard/i, '雪'],
    [/fog|mist|haze/i, '雾霾'],
    [/overcast/i, '阴'],
    [/cloud/i, '多云'],
    [/sunny|clear/i, '晴'],
    [/wind/i, '大风'],
  ];
  const wxZh = (en) => {
    for (const [re, zh] of WX_ZH) if (re.test(en || '')) return zh;
    return en || '';
  };

  async function getWx(city) {
    // 离线单文件版在页脚声明「不联网」，这里就不再请求天气
    if (document.body.classList.contains('offline')) return null;
    const geo = R.data && R.data.geo && R.data.geo[city];
    if (!geo) return null;
    const ck = `${WX.key}:${city}`;
    try {
      const o = JSON.parse(sessionStorage.getItem(ck) || 'null');
      if (o && Date.now() - o.t < WX.ttl) return o.d;
    } catch (e) {}
    try {
      const r = await fetch(
        `https://wttr.in/${geo[1].toFixed(3)},${geo[0].toFixed(3)}?format=j1&lang=zh-cn`,
        { signal: AbortSignal.timeout(9000) }
      );
      if (!r.ok) throw 0;
      const data = await r.json();
      try {
        sessionStorage.setItem(ck, JSON.stringify({ t: Date.now(), d: data }));
      } catch (e) {}
      return data;
    } catch (e) {
      return null;
    }
  }

  const wxInfo = (data) => {
    const cur = data && data.current_condition && data.current_condition[0];
    if (!cur) return null;
    const rawDesc =
      (cur.lang_zh && cur.lang_zh[0] && cur.lang_zh[0].value) ||
      (cur.weatherDesc && cur.weatherDesc[0].value) ||
      '';
    const desc = /[\u4e00-\u9fa5]/.test(rawDesc) ? rawDesc : wxZh(rawDesc);
    const t = Number(cur.temp_C);
    const ic = t >= 25 ? '☀️' : t <= 5 ? '❄️' : '⛅';
    return { t, desc, ic };
  };

  let barSeq = 0;
  async function refreshBar(city, role) {
    const bar = $('#wxbar');
    if (!bar || !city) return;
    const seq = ++barSeq;
    bar.hidden = false;
    bar.innerHTML = `<span class="wx-ic">🛰️</span>${esc(city)} · ${role} · 正在取天气`;
    const w = wxInfo(await getWx(city));
    if (seq !== barSeq) return;
    bar.innerHTML = w
      ? `<span class="wx-ic">${w.ic}</span>${esc(city)} · ${role} · <b>${esc(w.t)}°</b> ${esc(w.desc)}`
      : `<span class="wx-ic">🌫️</span>${esc(city)} · ${role} · 天气暂时取不到`;
  }

  async function paintCardWx(card) {
    const city = card.dataset.city;
    const slot = card.querySelector('.rc-wx');
    if (!slot) return;
    slot.hidden = false;
    slot.textContent = '取天气…';
    const w = wxInfo(await getWx(city));
    slot.textContent = w ? `${w.ic} ${w.t}° ${w.desc}` : '天气取不到';
  }
  /* ---------------- 城市输入与建议 ---------------- */
  function showSuggest(q) {
    const box = $('#rSuggest');
    const names = Object.keys((R.data && R.data.cities) || {});
    const hits = q ? names.filter(n=>n.includes(q)).slice(0,8) : [];
    const examples = new Map();
    const stationQuery=q.replace(/站$/,'');
    if (stationQuery.length>=2) {
      for (const [station,city] of Object.values(R.data.stations)) {
        if (!station.startsWith(stationQuery) || stationQuery===city) continue;
        if (!examples.has(city) || station===stationQuery) examples.set(city,station);
        if (!hits.includes(city) && hits.length<8) hits.push(city);
      }
    }
    const redirect = R.data.redirects.get(stationQuery);
    if (redirect && !hits.includes(redirect)) hits.unshift(redirect);
    if (!hits.length) {
      box.hidden = true;
      return;
    }
    box.innerHTML = hits.map(n=>{
      const example=examples.get(n);
      const detail=example ? esc(example)+'站 · 全市' : '';
      return `<li data-c="${esc(n)}">${esc(n)}<span class="s-d">${detail}${R.data.cities[n].length} 站</span></li>`;
    }).join('');
    box.hidden = false;
  }

  function setCity(name) {
    R.city = name;
    R.picked = '';
    $('#rCity').value = name;
    $('#rSuggest').hidden = true;
    try {
      const u = new URL(location.href);
      u.searchParams.set('rcity', name);
      history.replaceState(null, '', u);
    } catch (e) {}
    search();
  }

  function resolveCity(v) {
    const names = Object.keys((R.data && R.data.cities) || {});
    if (!v) return '';
    const raw = String(v).trim().replace(/站$/, '');
    const t = raw.replace(/市$/, '');
    if (raw!==t) {
      const exact = Object.values(R.data.stations).find(([name])=>name===raw);
      if (exact) return exact[1];
    }
    if (names.includes(t)) return t;
    if (R.data.redirects.has(t)) return R.data.redirects.get(t);
    const station = Object.values(R.data.stations).find(([name])=>name===t);
    if (station) return station[1];
    const hit = names.find((n) => n.startsWith(t));
    return hit || '';
  }

  /* ---------------- 初始化 ---------------- */

  // 按北京时间从今天排七天。日期只决定上车星期，不代表逐日售票状态。
  function dayInfo(i) {
    const date=new Date(Date.parse(railDate())+i*86400000);
    return {md:(date.getUTCMonth()+1)+'/'+date.getUTCDate(),dow:date.getUTCDay()||7,
      key:date.toISOString().slice(0,10)};
  }
  function renderDayChips() {
    const box=$('#rDayChips');
    const win=R.data.meta.window;
    const all=!travelDate && !R.daySel.size;
    const parts=[`<button class="chip${all?' on':''}" type="button" data-di="all" aria-pressed="${all}">全部</button>`];
    const extra=[];
    let change=false;
    for (let i=0;i<7;i++) {
      const info=dayInfo(i);
      const on=travelDate?info.key===travelDate:R.daySel.has(i);
      const pre=['今天','明天','后天'][i] || '周'+'一二三四五六日'[info.dow-1];
      const outside=win?.from && win?.to && (info.key<win.from || info.key>win.to);
      if (outside && (all||on)) extra.push(info.md);
      if (!editions && info.key>='2026-12-28' && win?.to<'2026-12-28' && (all||on)) change=true;
      parts.push(`<button class="chip day${on?' on':''}${outside?' estimated':''}" type="button"
        data-di="${i}" data-wd="${info.dow}" aria-pressed="${on}"
        aria-label="${pre} ${info.md}${outside?'，超出采样范围，按星期推算':''}"><b>${pre}</b><i>${info.md}</i></button>`);
    }
    box.innerHTML=parts.join('');
    const note=$('#rDateNote');
    if (editions && (travelDate || scheduleFor(dayInfo(0).key)!==scheduleFor(dayInfo(6).key))) {
      note.classList.remove('estimate');
      note.textContent=(travelDate?'已选 '+travelDate+'。':'')+'跨 12 月 28 日会自动切换运行图。带 * 的日期在本图样本之外。';
      return;
    }
    note.classList.toggle('estimate',!!extra.length);
    note.textContent=extra.length
      ? (all?'带 * 的日期':extra.join('、'))+'超出采样范围，按星期推算。'+(change?'12 月 28 日起调图，新车次请查 12306。':'')
      : '按上车星期筛选，实际开行请以 12306 为准。';
  }
  function bind() {
    const names = Object.keys((R.data && R.data.cities) || {});
    const GROUPS = [
      ['高速', ['X', 'G']],
      ['T / K', ['T', 'K']],
      ['动车 D', ['D']],
      ['城际', ['C']],
      ['市郊', ['S']],
      ['普速', ['Z', 'N', 'V']],
      ['旅游', ['Y']],
    ];
    const present = new Set(R.data.trains.map((t) => t.t));
    const groups = GROUPS.map(([name, codes]) => [name, codes.filter((c) => present.has(c))]).filter(([, cs]) => cs.length);
    R.types = new Set([...present]);
    $('#rTypes').innerHTML = groups
      .map(([name, cs]) => `<button class="chip on" type="button" data-g="${cs.join(',')}" aria-pressed="true" title="${cs.join(' / ')}">${name}</button>`)
      .join('');

    $('#rHot').innerHTML = HOT.filter((c) => names.includes(c))
      .map((c) => `<button class="chip" type="button" data-hot="${c}">${c}</button>`)
      .join('');

    $('#rTypes').addEventListener('click', (e) => {
      const b = e.target.closest('[data-g]');
      if (!b) return;
      const cs = b.dataset.g.split(',');
      const on = cs.every((c) => R.types.has(c));
      cs.forEach((c) => (on ? R.types.delete(c) : R.types.add(c)));
      if (!R.types.size) cs.forEach((c) => R.types.add(c));
      b.classList.toggle('on', !on);
      b.setAttribute('aria-pressed', on ? 'false' : 'true');
      search();
    });

    $('#rHot').addEventListener('click', (e) => {
      const b = e.target.closest('[data-hot]');
      if (b) setCity(b.dataset.hot);
    });

    $('#cityMode').addEventListener('click', (e) => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      R.mode = b.dataset.m;
      $('#cityMode').querySelectorAll('.seg').forEach((s) => {
        const on = s === b;
        s.classList.toggle('on', on);
        s.setAttribute('aria-selected', on ? 'true' : 'false');
        s.tabIndex = on ? 0 : -1;
      });
      R.picked = '';
      search();
    });

    const inp = $('#rCity');
    inp.addEventListener('input', () => showSuggest(inp.value.trim()));
    inp.addEventListener('focus', () => showSuggest(inp.value.trim()));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const c = resolveCity(inp.value);
        if (c) setCity(c);
      }
    });
    $('#rSuggest').addEventListener('click', (e) => {
      const li = e.target.closest('li[data-c]');
      if (li) setCity(li.dataset.c);
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#rCity') && !e.target.closest('#rSuggest')) $('#rSuggest').hidden = true;
    });

    $('#rDayChips').addEventListener('click', (e) => {
      const b = e.target.closest('.chip');
      if (!b) return;
      const target=b.dataset.di==='all'?'':dayInfo(Number(b.dataset.di)).key;
      if (editions && (travelDate || (target && scheduleFor(target)!==scheduleFor(railDate())))) {
        changeDate(target===travelDate?'':target);
        return;
      }
      if (b.dataset.di === 'all') {
        R.daySel.clear();
      } else {
        const i = Number(b.dataset.di);
        if (R.daySel.has(i)) R.daySel.delete(i);
        else R.daySel.add(i);
      }
      renderDayChips();
      search();
    });
    $('#rMaxDur').addEventListener('change', (e) => {
      R.maxDur = Number(e.target.value);
      search();
    });
    for (const [id, key, idx] of [
      ['rDepFrom', 'dep', 0],
      ['rDepTo', 'dep', 1],
      ['rArrFrom', 'arr', 0],
      ['rArrTo', 'arr', 1],
    ]) {
      $(`#${id}`).addEventListener('change', (e) => {
        const v = toMin(e.target.value);
        if (v == null) return;
        R[key][idx] = v;
        search();
      });
    }
    $('#rSort').addEventListener('change', (e) => {
      R.sort = e.target.value;
      search();
    });

    $('#rList').addEventListener('click', (e) => {
      if (e.target.closest('summary,.tip-toggle,.tip-panel')) return;
      const card = e.target.closest('.rcard');
      if (!card) return;
      pickCity(card.dataset.city);
    });

    // 地图上的城市点也是入口：点一下等价于点那张卡片
    const map = $('#rMap');
    if (map) {
      map.addEventListener('click', (e) => {
        const dot = e.target.closest('.dot, .dot-hit');
        if (!dot) return;
        pickCity(dot.dataset.city);
      });
      map.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const dot = e.target.closest('.dot-hit');
        if (!dot) return;
        e.preventDefault();
        pickCity(dot.dataset.city);
      });
    }
  }

  function init(d) {
    R.data = radarData(d);
    const count = $('#cityCount');
    count.dataset.radar = String(Object.keys(R.data.cities).length);
    if (!$('#view-city').hidden) count.textContent = count.dataset.radar;
    let shown=railDate();
    window.addEventListener('rail-day-change',()=>{
      const next=railDate();
      const delta=(Date.parse(next)-Date.parse(shown))/86400000;
      shown=next;
      R.daySel=new Set([...R.daySel].map(i=>i-delta).filter(i=>i>=0 && i<7));
      renderDayChips();
      search();
    });
    renderDayChips();
    bindNotes();
    bind();

    const q = new URLSearchParams(location.search).get('rcity');
    const start = q ? resolveCity(q) : '上海';
    if (start) setCity(start);
  }

  window.addEventListener('data-ready', (e) => {
    try {
      init(e.detail);
    } catch (err) {
      console.error('[radar]', err);
    }
  });
})();
