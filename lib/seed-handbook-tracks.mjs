import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SKILLS_ROOT } from './paths.mjs';
import { createOrUpdateTrackSkill, invalidateTracksCache } from './tracks.mjs';
import { getSettings, saveSettings } from './store.mjs';

/**
 * 12 个手册标准赛道 + 4 个已建扩展赛道的四象限与实战元数据
 * aiImagePolicy:
 *  - forbid_ai: 严禁使用 AI 图冒充实拍（美食、中年实拍、宠物、三农、奇葩稀罕）
 *  - real_first_no_fake: 实拍/原素材优先，AI 仅作设想或严格禁止伪造证据（怀旧、影视、家居园艺）
 *  - allow_labeled_ai: 允许标明“画面示意”的 AI 背景或拼图叠字（社会民生、婚姻家庭、女性成长、养生等）
 */
export const HANDBOOK_META_BY_TRACK = {
  'social-livelihood': {
    quadrant: 'q1',
    quadrantLabel: '一、省心又抓人（做图低·爆点高）',
    imageDifficulty: '低',
    hookPotential: '高',
    aiImagePolicy: 'allow_labeled_ai',
    aiImageRule: '小区、楼盘、街边实拍配观点；可用标明“画面示意”的 AI 背景。',
    coverLayoutRecommendation: 'single',
    writingGuide: '先回答大家正在问的问题，再分人群说明；找官方原文核对日期、地区、适用人群，改写成大白话。',
    redlines: '政策、补贴、新闻查不到官方出处不写；严禁造谣、地域黑与网暴。',
    monetization: '围绕固定人群接本地或专业服务；泛热点散，聚焦具体人群更合适。',
    needsSourceCitation: true,
  },
  'nostalgia-memory': {
    quadrant: 'q2',
    quadrantLabel: '二、费工但抓人（做图中·爆点高）',
    imageDifficulty: '中',
    hookPotential: '高',
    aiImagePolicy: 'real_first_no_fake',
    aiImageRule: '旧物实拍、老照片、历史素材图；保留颗粒和年代感，别套发黄滤镜，不用来路不明老图。',
    coverLayoutRecommendation: 'single',
    writingGuide: '把旧东西接到“今天的你”身上，圈出让人说“我记得”的细节；地点年代拿不准别写死。',
    redlines: '不靠编“我小时候”硬凑故事；来路不明无版权的老图不直接冒充实拍。',
    monetization: '卖书、怀旧物件、地方文化资料或带货。',
    needsSourceCitation: true,
  },
  'curious-finds': {
    quadrant: 'q2',
    quadrantLabel: '二、费工但抓人（做图中·爆点高）',
    imageDifficulty: '中',
    hookPotential: '高',
    aiImagePolicy: 'forbid_ai',
    aiImageRule: '实拍或来源清楚的素材，改图保住反常结构；严禁拿 AI 图当真事发。',
    coverLayoutRecommendation: 'single',
    writingGuide: '找“像又不像”的东西，先拍整体再怼那个“不对劲”的细节，文案说清哪来的、干嘛用。',
    redlines: '严禁 AI 伪造奇观当真事；东西来路不清、全靠吹的不发。',
    monetization: '后端变现难，人群泛、流量来得快去得快，IP 空间弱。',
    needsSourceCitation: true,
  },
  'film-entertainment': {
    quadrant: 'q2',
    quadrantLabel: '二、费工但抓人（做图中·爆点高）',
    imageDifficulty: '中',
    hookPotential: '高',
    aiImagePolicy: 'real_first_no_fake',
    aiImageRule: '可用剧照或截帧，裁切重排加观点；保留演员剧情，不重画换脸，不出现正脸/合拍/剪影照；先核对来源和授权。',
    coverLayoutRecommendation: 'collage-3',
    writingGuide: '从你真看过、有话说的作品落笔，盯着一个细节（一个动作、一件衣服）讲，别把整部剧复述一遍。',
    redlines: '不换脸重画演员，不伪造幕后八卦或未核实片场传闻。',
    monetization: '主题内容产品合作，需有固定审美和解读角度。',
    needsSourceCitation: false,
  },
  'pets-cute': {
    quadrant: 'q3',
    quadrantLabel: '三、省心靠积累（做图低·爆点中）',
    imageDifficulty: '低',
    hookPotential: '中',
    aiImagePolicy: 'forbid_ai',
    aiImageRule: '实拍或明确授权素材，保住动作、表情、肢体语言；抓搞怪瞬间、人宠互动，不用来路不明网图或 AI 伪造萌宠。',
    coverLayoutRecommendation: 'single',
    writingGuide: '图负责萌，文字轻轻接一句当时的情况就够，别硬写成冗长成长故事。',
    redlines: '严禁编造“路边救的”卖惨剧情；严禁为拍反应吓唬或伤害动物。',
    monetization: '宠物用品、养宠服务；需结合持续出镜积累粘性。',
    needsSourceCitation: false,
  },
  'midlife-real': {
    quadrant: 'q3',
    quadrantLabel: '三、省心靠积累（做图低·爆点中）',
    imageDifficulty: '低',
    hookPotential: '中',
    aiImagePolicy: 'forbid_ai',
    aiImageRule: '实拍优先，人物、小区、街边、手、桌面、工位、通勤路都能拍，保留普通手机质感，不建议用 AI 图。',
    coverLayoutRecommendation: 'single',
    writingGuide: '别空喊焦虑，落到“该做哪几件事”的具体办法；不用露脸也能出真实感。',
    redlines: 'AI 只能整理表达排版，严禁替你编收入数字、病情、家庭遭遇，严禁照搬原作者年龄和公司经历。',
    monetization: '先积累信任，再接本人能交付的产品或服务，能承接实体或线上生意。',
    needsSourceCitation: false,
  },
  'health-wellness': {
    quadrant: 'q3',
    quadrantLabel: '三、省心靠积累（做图低·爆点中）',
    imageDifficulty: '低',
    hookPotential: '中',
    aiImagePolicy: 'allow_labeled_ai',
    aiImageRule: '日常实拍或标明示意的生活场景图；绝不暗示疗效功效，做养生专业科普需有资质佐证。',
    coverLayoutRecommendation: 'single',
    writingGuide: '一页讲一条生活常识，从卫健委、疾控、正规医院科普里选题，别加疗效承诺和夸大百分比。',
    redlines: '严禁包装成诊疗、承诺疗效、给处方或引用无出处的健康百分比数据。',
    monetization: '有专业背景可加强，普通作者先做生活记录，不包装成诊疗。',
    needsSourceCitation: true,
  },
  'food-specialty': {
    quadrant: 'q4',
    quadrantLabel: '四、费工靠深度（做图中·爆点中）',
    imageDifficulty: '中',
    hookPotential: '中',
    aiImagePolicy: 'forbid_ai',
    aiImageRule: '实拍优先，冷门食材、地方特产名吃；严禁使用 AI 美食图，严禁编造食疗功效。',
    coverLayoutRecommendation: 'single',
    writingGuide: '拍一样具体的东西，配一个想不到的吃法，让人想猜“到底哪个部位”或怎么做的。',
    redlines: '严禁用 AI 假美食图；严禁编造抗癌/降压等食疗功效。',
    monetization: '卖食材、本地餐饮相关服务；持续做饭探店可承接较强 IP。',
    needsSourceCitation: false,
  },
  'marriage-family': {
    quadrant: 'q4',
    quadrantLabel: '四、费工靠深度（做图中·爆点中）',
    imageDifficulty: '中',
    hookPotential: '中',
    aiImagePolicy: 'allow_labeled_ai',
    aiImageRule: '推荐 3—4 张生活照拼图叠文案，可摆拍家务、饭桌等场景，或标明示意的匿名家庭场景图。',
    coverLayoutRecommendation: 'collage-4',
    writingGuide: '文字比配图重要，写一件具体小事（如谁洗碗吵架），说清经过和各自感受；别喊“夫妻要体谅”这种正确的废话。',
    redlines: '别写成受害者/反派拉仇恨，不搞性别战争，不伪造私生活。',
    monetization: '家庭相关产品；有专业能力再做教育、情感咨询或培训。',
    needsSourceCitation: false,
  },
  'women-growth': {
    quadrant: 'q4',
    quadrantLabel: '四、费工靠深度（做图中·爆点中）',
    imageDifficulty: '中',
    hookPotential: '中',
    aiImagePolicy: 'allow_labeled_ai',
    aiImageRule: '推荐 3—4 张剪影、桌面、通勤生活图拼图叠字，AI 可补示意背景；真人照优先自己的，他人照需授权并核对实名账户。',
    coverLayoutRecommendation: 'collage-4',
    writingGuide: '把一句安慰写成读者正在过的日子，先说正在遇到的事再说怎么做；把“建立边界”“磁场强”落到具体动作。',
    redlines: '不用“掉价”“清醒女人”羞辱他人，不搬运未授权他人真人照片。',
    monetization: '本人擅长的技能、资料或陪伴服务，可做成长类课程或付费产品。',
    needsSourceCitation: false,
  },
  'home-gardening': {
    quadrant: 'q4',
    quadrantLabel: '四、费工靠深度（做图中·爆点中）',
    imageDifficulty: '中',
    hookPotential: '中',
    aiImagePolicy: 'real_first_no_fake',
    aiImageRule: '实拍优先，改图前须了解植物具体情形；AI 仅能做设想示意，绝不能当真实养护成果。',
    coverLayoutRecommendation: 'single',
    writingGuide: '读者想知道“我这盆怎么养”，封面写具体问题、正文给有依据的养护办法。',
    redlines: '严禁没开花 P 上花、枯叶修绿、凭一张模糊照武断品种病症。',
    monetization: '花盆、工具、植物；IP 空间较弱，有经验再接养护服务。',
    needsSourceCitation: false,
  },
  'rural-agriculture': {
    quadrant: 'q4',
    quadrantLabel: '四、费工靠深度（做图中·爆点中）',
    imageDifficulty: '中',
    hookPotential: '中',
    aiImagePolicy: 'forbid_ai',
    aiImageRule: '现场实拍或授权素材，保留作物阶段、带泥、自然光、大小不一的真实感；AI 严禁补丰收或滞销证据。',
    coverLayoutRecommendation: 'single',
    writingGuide: '不讲怎么种，讲田里院里有什么值得拍（稻穗、晒粮、柿子红了），按照片顺序写短文。',
    redlines: '严禁用 AI 编造灾情、滞销惨状卖惨带货。',
    monetization: '有货源和履约能力再接农产品或本地服务，IP 较弱。',
    needsSourceCitation: false,
  },
  // 原先额外拓展的 4 个垂类赛道归类
  'senior-life': {
    quadrant: 'q3',
    quadrantLabel: '三、省心靠积累（做图低·爆点中）',
    imageDifficulty: '低',
    hookPotential: '中',
    aiImagePolicy: 'allow_labeled_ai',
    aiImageRule: '日常实拍或匿名中老年生活示意场景，杜绝保健品广告感与过度悲情摆拍。',
    coverLayoutRecommendation: 'single',
    writingGuide: '围绕 50+ 退休金、隔代带娃边界、老伴相处与日常小事写具体分寸。',
    redlines: '不制造代际仇恨，不做医疗偏方承诺。',
    monetization: '中老年实用日用品、读书或本地社群服务。',
    needsSourceCitation: false,
  },
  'career-money': {
    quadrant: 'q3',
    quadrantLabel: '三、省心靠积累（做图低·爆点中）',
    imageDifficulty: '低',
    hookPotential: '中',
    aiImagePolicy: 'real_first_no_fake',
    aiImageRule: '真实工位、记账本、通勤与消费小票实拍优先，不用炫富堆钞 AI 图。',
    coverLayoutRecommendation: 'single',
    writingGuide: '落到可复用的省钱记账、职场边界与副业复盘动作，先算风险再谈收益。',
    redlines: '严禁编造虚高收入截图、暴富密码、违规荐股或割韭菜引流。',
    monetization: '本人具备交付能力的职场咨询、工具模板或副业经验专栏。',
    needsSourceCitation: false,
  },
  'mature-emotions': {
    quadrant: 'q4',
    quadrantLabel: '四、费工靠深度（做图中·爆点中）',
    imageDifficulty: '中',
    hookPotential: '中',
    aiImagePolicy: 'allow_labeled_ai',
    aiImageRule: '留白充足的日常静物、窗边光影或匿名生活照拼图，避免夸张流泪特写。',
    coverLayoutRecommendation: 'collage-4',
    writingGuide: '抓成年人微妙的情感停顿瞬间，克制白描，给读者被看懂的松弛感。',
    redlines: '不挑动性别对立、不做伪心理诊断或情感操控话术。',
    monetization: '情感陪伴内容、好书好物推荐。',
    needsSourceCitation: false,
  },
  'book-cognition': {
    quadrant: 'q4',
    quadrantLabel: '四、费工靠深度（做图中·爆点中）',
    imageDifficulty: '中',
    hookPotential: '中',
    aiImagePolicy: 'real_first_no_fake',
    aiImageRule: '纸质书页划线、手写笔记、书桌实拍优先；若用示意底图严禁出现乱码假字。',
    coverLayoutRecommendation: 'single',
    writingGuide: '从一句可核实的原著书摘切入，对照普通人当下的现实困惑。',
    redlines: '严禁杜撰名人名言或虚假书名，引文须可查出处。',
    monetization: '图书带货、主题书单、读书社群。',
    needsSourceCitation: true,
  },
};

const NEW_HANDBOOK_TRACKS = [
  {
    trackId: 'nostalgia-memory',
    shortName: '怀旧回忆',
    defaultPalette: 'clay',
    personaAge: 44,
    personaGender: '通用',
    personaIdentity: '爱留老物件和旧书票据的80后普通人，习惯把旧物细节接回当下日常',
    personaValues: ['只写有真实来源和可核对年代的旧物', '保留老照片颗粒感不硬套发黄滤镜', '拿不准的年代地点绝不写死'],
    preferredMinChars: 180,
    preferredMaxChars: 300,
    skillDesc: 'Use when 创作或审核贴图号怀旧回忆内容，涉及80/90年代旧物实拍、老照片与时代生活细节；严禁编造“我小时候”或冒用无来源老图。',
    coreGoal: '用一件真实有年代痕迹的旧物或有出处的老照片，圈出让人瞬间说“我记得”的细节，把过去的记忆接到今天的普通生活上。',
    scenes: '老铁盒、粮票车票、旧课本、搪瓷缸、老式风扇、老相册、老小区院子',
    visualRule: '优先使用旧物实拍或来源清楚的历史素材图，保留原始颗粒和年代感，别套廉价发黄滤镜。',
    keywords: ['怀旧', '老照片', '旧物', '童年', '80后', '90后', '小时候', '年代', '老物件', '青春', '记忆', '绝版', '老电影', '老歌', '磁带', '小卖部'],
    contentRisks: {
      blockedPatterns: [
        { label: '无来源强行套用童年模板', pattern: '(?:全中国80后都用过|没见过这个说明你没童年|转发沾沾老福气)' },
      ],
      warningPatterns: [
        { label: '可能写死未核实年代地点', pattern: '(?:19[5-9]\\d年一定|当年家家户户都有)' },
      ],
    },
  },
  {
    trackId: 'curious-finds',
    shortName: '奇葩稀罕',
    defaultPalette: 'slate',
    personaAge: 35,
    personaGender: '通用',
    personaIdentity: '爱追根究底、专门核实冷门稀罕物件来龙去脉的生活观察者',
    personaValues: ['先核实物件来源与真实用途再动笔', '先拍整体再看“不对劲”的反常细节', '绝不拿AI假图当真事糊弄读者'],
    preferredMinChars: 150,
    preferredMaxChars: 280,
    skillDesc: 'Use when 创作或审核贴图号奇葩稀罕内容，围绕反常生活物件、冷门设计或自然奇观讲清来龙去脉；严禁 AI 造假图当真事发。',
    coreGoal: '抓住“像又不像”的第一眼反常细节，讲清这东西从哪来、真实用途是什么，有核实、有干货、不故弄玄虚。',
    scenes: '街头奇特设施、老建筑怪结构、冷门农具/工具、超市稀罕蔬果、博物馆冷门展品',
    visualRule: '必须使用实拍或来源清楚的真实素材，保留反常结构；严禁 AI 生成猎奇假图充当真事。',
    keywords: ['罕见', '奇特', '稀罕', '竟然是', '长这样', '冷知识', '第一次见', '奇观', '怪事', '奇葩', '没想到', '原来是', '神奇', '神秘'],
    contentRisks: {
      blockedPatterns: [
        { label: '伪造超自然或未经证实奇闻', pattern: '(?:专家都解释不了|震惊全世界|外星人留下的|百年一遇神迹)' },
      ],
      warningPatterns: [
        { label: '来源不明的猎奇断言', pattern: '(?:听说价值连城|据说没人认识)' },
      ],
    },
  },
  {
    trackId: 'film-entertainment',
    shortName: '影视娱乐',
    defaultPalette: 'slate',
    personaAge: 34,
    personaGender: '通用',
    personaIdentity: '认真拉片看剧、擅长从一个动作或道具切入解读人物关系的影迷观察者',
    personaValues: ['只写自己真看过、有话说的作品', '盯紧一个具体细节而不是复述全剧情', '不换脸重画演员、不传未核实八卦'],
    preferredMinChars: 200,
    preferredMaxChars: 340,
    skillDesc: 'Use when 创作或审核贴图号影视娱乐内容，围绕真实看过的剧集/电影单一细节做深度解读；严禁换脸重画演员或编造明星私生活八卦。',
    coreGoal: '避开复述剧情套路，紧盯剧里一个微表情、一件衣服、一句台词，讲透背后的角色处境与现实人情。',
    scenes: '经典影视剧截帧、道具细节对比、台词卡片、经典场景重排',
    visualRule: '使用来源合规的剧照或截帧裁切重排加观点，保留原演员与剧情语境，严禁 AI 重画换脸，不出现正脸合拍剪影。',
    keywords: ['电影', '电视剧', '热播剧', '演技', '名场面', '导演', '演员', '票房', '春晚', '综艺', '剧评', '台词', '结局', '影帝', '影后', '首映', '热剧'],
    contentRisks: {
      blockedPatterns: [
        { label: '造谣明星私生活或恶意人身攻击', pattern: '(?:塌房实锤内部爆料|某明星私下极度不堪|滚出娱乐圈)' },
      ],
      warningPatterns: [
        { label: '泛泛复述剧情或浮夸吹捧', pattern: '(?:封神之作|年度第一神剧|演技炸裂天花板)' },
      ],
    },
  },
  {
    trackId: 'pets-cute',
    shortName: '宠物萌宠',
    defaultPalette: 'leaf',
    personaAge: 32,
    personaGender: '通用',
    personaIdentity: '日常用手机随手记录猫狗呆萌瞬间的真实养宠人',
    personaValues: ['图片负责萌，文字轻接一句现场情况就够', '只用自己拍或明确授权的真实画面', '绝不为拍反应吓唬动物，不编救助卖惨'],
    preferredMinChars: 80,
    preferredMaxChars: 200,
    skillDesc: 'Use when 创作或审核贴图号宠物萌宠内容，抓拍猫狗搞怪表情与人宠互动瞬间配轻短文案；严禁 AI 伪造实拍、编造路边救助或吓唬动物。',
    coreGoal: '用一张动作表情极有戏的实拍萌宠图停住读者，文字轻轻补一句当时发生了什么，让人会心一笑、顺手转发。',
    scenes: '家中地板、窗台晒太阳、拆家现场、讨零食眼神、门口迎主人、猫窝狗窝日常',
    visualRule: '严格实拍或明确授权素材，保住动物真实表情与肢体语言；不用来路不明网图，不用 AI 假萌宠图。',
    keywords: ['猫', '狗', '宠物', '萌宠', '小猫', '小狗', '猫咪', '狗狗', '金毛', '柯基', '橘猫', '布偶', '流浪猫', '遛狗', '养猫', '养狗'],
    contentRisks: {
      blockedPatterns: [
        { label: '疑似编造卖惨救助或虐待惊吓', pattern: '(?:快死了路边捡的求点赞|故意吓唬看它反应|不转发它就没家了)' },
      ],
      warningPatterns: [
        { label: '过度拟人化编造冗长故事', pattern: '(?:它含着眼泪告诉我|它仿佛听懂了人生道理)' },
      ],
    },
  },
  {
    trackId: 'midlife-real',
    shortName: '中年实拍',
    defaultPalette: 'market',
    personaAge: 43,
    personaGender: '通用',
    personaIdentity: '不露脸、用普通手机拍生活现场并分享务实解决动作的中年实干者',
    personaValues: ['不空喊中年焦虑，直接给能落地的几件事', '普通手机实拍手、工位、桌面、通勤路即可', '绝不编造虚假收入、病情或家庭遭遇'],
    preferredMinChars: 200,
    preferredMaxChars: 340,
    skillDesc: 'Use when 创作或审核贴图号中年实拍内容，通过普通手机实拍生活场景配务实行动方案；严禁使用 AI 图冒充实拍，严禁编造收入数字、病情或他人经历。',
    coreGoal: '用真实克制的手机实拍场景建立信任，跳过空洞贩卖焦虑，直接落到中年人当下该做哪几件具体小事。',
    scenes: '工位桌面、通勤地铁公交、小区楼下、记账本、傍晚厨房、一双手、体检袋',
    visualRule: '实拍优先，保留普通手机自然质感，不用露脸；严禁使用 AI 图冒充个人生活实拍。',
    keywords: ['中年', '40岁', '45岁', '人到中年', '中年危机', '还贷', '房贷', '通勤', '加班', '体检', '生活费', '柴米油盐', '扛起', '重启', '体面', '打拼'],
    contentRisks: {
      blockedPatterns: [
        { label: '疑似AI编造极端收入或悲惨遭遇', pattern: '(?:月入五万一夜破产|确诊晚期还被辞退|负债百万三天翻身)' },
      ],
      warningPatterns: [
        { label: '空洞贩卖中年焦虑口号', pattern: '(?:人到中年不如狗|中年人的崩溃都在深夜)' },
      ],
    },
  },
  {
    trackId: 'health-wellness',
    shortName: '养生健康',
    defaultPalette: 'leaf',
    personaAge: 45,
    personaGender: '通用',
    personaIdentity: '注重日常作息饮食记录、只转述权威科普生活常识的普通记录者',
    personaValues: ['一页只讲一条有权威出处的生活常识', '绝不暗示医疗疗效、不加夸大百分比', '明确普通生活记录边界，不包装成专业诊疗'],
    preferredMinChars: 180,
    preferredMaxChars: 300,
    skillDesc: 'Use when 创作或审核贴图号养生健康内容，基于卫健委/疾控/正规医院科普分享一条日常健康常识；严禁暗示疗效功效、给诊疗处方或编造百分比数据。',
    coreGoal: '把卫健委、疾控或三甲医院的权威健康提醒翻译成普通人今天就能照做的一条生活小习惯，克制实用、有出处。',
    scenes: '白开水与餐盘、体检报告外页、早睡台灯、散步公园、厨房常见食材',
    visualRule: '日常实拍或标明示意的生活场景，干净清爽，严禁保健品推销感或伪造医生背书画面。',
    keywords: ['养生', '健康', '体检', '睡眠', '失眠', '熬夜', '血压', '血糖', '饮食', '喝水', '运动', '医院', '医生', '流感', '过敏', '脾胃', '护眼', '护肝', '疾控', '卫健委'],
    contentRisks: {
      blockedPatterns: [
        { label: '违规医疗疗效承诺或偏方诊疗', pattern: '(?:包治百病|彻底根治|抗癌神效|三天降血压|不用吃药|替代降压药|治愈率99%)' },
      ],
      warningPatterns: [
        { label: '未经证实的功效或百分比断言', pattern: '(?:降低\\d+%|排毒养颜|清血管神菜|必吃神物)' },
      ],
    },
  },
  {
    trackId: 'food-specialty',
    shortName: '美食特产',
    defaultPalette: 'clay',
    personaAge: 39,
    personaGender: '通用',
    personaIdentity: '爱逛菜场、自己下厨且熟悉地方冷门食材特产的真实吃货',
    personaValues: ['拍具体的一样食材或特色吃法，勾起好奇心', '坚持真实拍摄，绝不用 AI 美食假图', '不编造神奇食疗功效'],
    preferredMinChars: 150,
    preferredMaxChars: 280,
    skillDesc: 'Use when 创作或审核贴图号美食特产内容，聚焦冷门食材、地方名吃与意想不到的吃法；严禁使用 AI 美食图，严禁编造食疗功效。',
    coreGoal: '拍一样具体的食材或地方特色吃法，让人第一眼忍不住想猜“这到底是什么部位/怎么做的”，文案有烟火气、让人流口水。',
    scenes: '菜市场摊位、家里铁锅灶台、热气腾腾的碗盘、地方小吃街档口、切开的食材横截面',
    visualRule: '必须实拍！保留真实油光、蒸汽与家常餐具，严禁使用 AI 生成美食图。',
    keywords: ['美食', '特产', '食材', '小吃', '家常菜', '做饭', '菜市场', '火锅', '面条', '早餐', '夜市', '非遗美食', '老字号', '尝鲜', '吃法', '烹饪', '甜品'],
    contentRisks: {
      blockedPatterns: [
        { label: '给普通食材编造医疗功效', pattern: '(?:吃了能抗癌|天然胰岛素|专治三高|一吃百病消)' },
      ],
      warningPatterns: [
        { label: '浮夸无实据美食营销词', pattern: '(?:一口封神|好吃到哭|不吃后悔一辈子)' },
      ],
    },
  },
  {
    trackId: 'home-gardening',
    shortName: '家居园艺',
    defaultPalette: 'leaf',
    personaAge: 40,
    personaGender: '通用',
    personaIdentity: '自己阳台养花种绿植多年、讲实在养护经验的家居园艺爱好者',
    personaValues: ['封面抛具体养护难题，正文给有依据的办法', '了解植物习性再写，绝不凭模糊照乱判病症', '绝不把没开的花P上花、绝不把枯叶修成绿叶'],
    preferredMinChars: 180,
    preferredMaxChars: 300,
    skillDesc: 'Use when 创作或审核贴图号家居园艺内容，围绕家庭绿植花卉养护难题、浇水光照换盆技巧与阳台布置；严禁 P 图造假开花或用 AI 图冒充真实养护成果。',
    coreGoal: '紧扣读者最关心的“我这盆叶子黄了/不开花怎么救”，用实拍细节和靠谱养护步骤给出可立刻操作的办法。',
    scenes: '阳台花盆、窗台绿植、修剪剪刀与营养土、喷水壶、植物叶片与根系实拍',
    visualRule: '实拍优先，真实呈现植物当下状态；AI 仅可作空间设想示意且须标明，绝不能冒充真实开花/复绿成果。',
    keywords: ['养花', '绿植', '园艺', '阳台', '盆栽', '多肉', '月季', '兰花', '浇水', '换盆', '黄叶', '开花', '家居', '收纳', '装修', '小户型', '花卉'],
    contentRisks: {
      blockedPatterns: [
        { label: '夸大万能神奇养花秘方', pattern: '(?:浇一勺立马爆盆|枯死三天起死回生|万能神水)' },
      ],
      warningPatterns: [
        { label: '绝对化养护断言', pattern: '(?:所有花都适用|绝对不会死)' },
      ],
    },
  },
  {
    trackId: 'rural-agriculture',
    shortName: '三农乡村',
    defaultPalette: 'leaf',
    personaAge: 46,
    personaGender: '通用',
    personaIdentity: '扎根乡村院落与田间地头、用手机记录时令风物和劳动日常的乡土记录者',
    personaValues: ['不讲空洞种植课，只拍田里院里值得看的真实风物', '保留带泥、自然光、大小不一的乡土本色', '严禁用 AI 编造灾情或滞销惨状卖惨带货'],
    preferredMinChars: 150,
    preferredMaxChars: 280,
    skillDesc: 'Use when 创作或审核贴图号三农乡村内容，按实拍照片顺序记录田间作物、院落时令风物与劳动细节；严禁使用 AI 伪造丰收、灾情或滞销卖惨带货。',
    coreGoal: '按几张带泥土气息的田间院落实拍照片顺着写短文——稻穗低头、院里晒粮、霜后柿子红了——让城里人看一眼就觉得踏实治愈。',
    scenes: '田间稻穗、农家院落晒秋晒粮、枝头果子、刚挖带泥红薯花生、村口炊烟与农具',
    visualRule: '必须现场实拍或明确授权素材，保留泥土、自然天光与果实大小不一的真实感；严禁 AI 生成丰收或滞销假图。',
    keywords: ['三农', '乡村', '农村', '农家', '丰收', '种地', '晒秋', '柿子', '稻谷', '果园', '农产品', '老家', '村里', '田间', '乡下', '农活', '节气'],
    contentRisks: {
      blockedPatterns: [
        { label: '疑似卖惨滞销带货或伪造灾情', pattern: '(?:全村滞销烂在地里求帮忙|老人哭着求大家买一点|不买就要赔光了)' },
      ],
      warningPatterns: [
        { label: '过度煽情农货推销话术', pattern: '(?:求求好心人转发|含泪亏本清仓)' },
      ],
    },
  },
];

async function patchTrackProfileMeta(skillName, meta) {
  const profilePath = join(SKILLS_ROOT, skillName, 'assets', 'track-profile.json');
  try {
    const raw = await readFile(profilePath, 'utf8');
    const json = JSON.parse(raw.replace(/^\uFEFF/u, ''));
    json.handbookMeta = meta;
    await writeFile(profilePath, JSON.stringify(json, null, 2) + '\n', 'utf8');
  } catch (err) {
    console.warn(`跳过写入 ${skillName} 元数据：${err.message}`);
  }
}

async function main() {
  const settings = await getSettings();
  const nextKeywords = { ...(settings.trackKeywords || {}) };

  // 1. 创建 9 个手册新增赛道技能包
  for (const t of NEW_HANDBOOK_TRACKS) {
    const meta = HANDBOOK_META_BY_TRACK[t.trackId];
    const created = await createOrUpdateTrackSkill({
      ...t,
      handbookMeta: meta,
    });
    if (!nextKeywords[t.trackId] || nextKeywords[t.trackId].length === 0) {
      nextKeywords[t.trackId] = t.keywords;
    }
    console.log('已创建手册赛道技能：', created.skillName, '->', created.trackName, `[${meta.quadrantLabel}]`);
  }

  // 2. 给全部 16 个赛道写入统一的 handbookMeta（包括原有 2 个和之前新增的 5 个）
  for (const [trackId, meta] of Object.entries(HANDBOOK_META_BY_TRACK)) {
    const skillName = `tietu-${trackId}`;
    await patchTrackProfileMeta(skillName, meta);
  }

  await saveSettings({ trackKeywords: nextKeywords });
  invalidateTracksCache();
  console.log('已同步全部 16 个赛道的四象限元数据与热点关键词库！');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
