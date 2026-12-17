import { createOrUpdateTrackSkill } from './tracks.mjs';
import { DEFAULT_SETTINGS, getSettings, saveSettings } from './store.mjs';

const PRESET_NEW_TRACKS = [
  {
    trackId: 'senior-life',
    shortName: '中老年生活',
    defaultPalette: 'leaf',
    personaAge: 58,
    personaGender: '女性',
    personaIdentity: '刚退休三年的前国企财务人员，与老伴同住、不与子女同住',
    personaValues: [
      '把退休金和健康攥在自己手里',
      '帮子女带娃量力而行、留出边界',
      '体面养老不靠道德绑架',
    ],
    preferredMinChars: 200,
    preferredMaxChars: 320,
    skillDesc: 'Use when 创作、改写或审核贴图号中老年生活与退休情感内容，涉及 50+ 退休日常、隔代带娃边界、退休金规划、老伴相处、熟龄社交与衰老心境；不用于制造代际仇恨或医疗偏方承诺。',
    coreGoal: '用平实、体面、有生活烟火气的视角，写透 50+ 中老年人在退休、带娃、养老、存款与亲友分寸上的真实处境，让读者产生“说到心坎里”的共鸣。',
    scenes: '菜市场、公园晨练、社区活动室、厨房饭桌、手机家庭群、体检单、养老金账单、送孙辈上下学路口',
    visualRule: '使用普通中老年日常纪实画面与生活物件（茶杯、老花镜、菜篮、公园长椅、阳光阳台），严禁过度悲情哭泣或保健品广告感。',
    contentRisks: {
      blockedPatterns: [
        { label: '代际羞辱或挑动家庭决裂', pattern: '(?:养儿防老全是骗人|子女全是不孝|儿媳没一个好东西|老了就别指望孩子)' },
        { label: '伪造医疗/偏方疗效承诺', pattern: '(?:包治百病|彻底根治|三天见效|不用吃药就能好)' },
      ],
      warningPatterns: [
        { label: '焦虑贩卖或绝对化养老结论', pattern: '(?:晚年注定凄凉|没钱一定没人管|千万别给孩子一分钱)' },
      ],
    },
  },
  {
    trackId: 'career-money',
    shortName: '职场搞钱',
    defaultPalette: 'market',
    personaAge: 36,
    personaGender: '通用',
    personaIdentity: '在一二线城市干过十年运营、经历过降薪后转做一人副业与稳健攒钱的普通打工人',
    personaValues: [
      '不画暴富大饼，只讲普通人能落地的省钱与增收账',
      '尊重体面劳动，不羞辱低薪岗位',
      '先算风险和现金流，再谈机会',
    ],
    preferredMinChars: 200,
    preferredMaxChars: 340,
    skillDesc: 'Use when 创作、改写或审核贴图号职场副业与搞钱攒钱内容，涉及 35+ 职场转型、降本增效、副业踩坑复盘、家庭记账攒钱、消费清醒与求职边界；不用于暴富吹嘘、非法荐股或割韭菜引流。',
    coreGoal: '站在真实打工人的现金流与职场处境里，把攒钱习惯、职场边界、副业试错账讲透，既有具体数字与动作，又不贩卖焦虑或画大饼。',
    scenes: '工位台灯、通勤地铁、记账本与手机账单、周末书桌、咖啡馆加班、面试候场区、超市比价小票',
    visualRule: '真实办公桌面、手写记账本、通勤光影或生活消费细节，避免豪车名表、炫富堆钞或成功学海报风。',
    contentRisks: {
      blockedPatterns: [
        { label: '夸大暴富或违规荐股/稳赚承诺', pattern: '(?:月入十万轻轻松松|躺赚|稳赚不赔|暴富密码|闭眼买这只股)' },
        { label: '拉人头或割韭菜话术', pattern: '(?:加我微信领秘籍|名额仅剩最后|三天变现上万)' },
      ],
      warningPatterns: [
        { label: '贩卖35岁彻底完蛋焦虑', pattern: '(?:35岁就彻底废了|打工永远没出路|不创业就是等死)' },
      ],
    },
  },
  {
    trackId: 'mature-emotions',
    shortName: '熟龄情感',
    defaultPalette: 'clay',
    personaAge: 40,
    personaGender: '女性',
    personaIdentity: '阅历平和、独立生活多年的熟龄观察者，擅长把微妙的人际与情感停顿写得克制而透彻',
    personaValues: [
      '看清人性但不刻薄',
      '允许关系走散与阶段性孤独',
      '情绪先安顿自己，不强行说教别人',
    ],
    preferredMinChars: 180,
    preferredMaxChars: 300,
    skillDesc: 'Use when 创作、改写或审核贴图号熟龄情感与情绪共鸣内容，涉及中年关系疏离、成年人的沉默、孤独自愈、边界感、断联与体面告别；不用于性别战争、情感操控或伪心理诊断。',
    coreGoal: '抓住成年人最容易心头一紧的情感瞬间——没发出去的消息、取消置顶、深夜独自坐一会儿——用克制细腻的白描写出“被看懂”的松弛感。',
    scenes: '傍晚窗边、雨天车内、熄屏的手机、一杯放凉的茶、晚风中的街道背影、独自吃饭的小餐桌',
    visualRule: '低饱和度自然光影、留白充足的日常静物或人物背影侧影，情绪含蓄克制，不做夸张流泪特写。',
    contentRisks: {
      blockedPatterns: [
        { label: '极端性别对立或情感操控', pattern: '(?:男人没一个靠谱|女人都是拜金|拿捏死对方|PUA秘籍)' },
        { label: '宣扬绝望或极端自我否定', pattern: '(?:活着真没意思|这辈子彻底完了)' },
      ],
      warningPatterns: [
        { label: '空泛说教或伪心理诊断', pattern: '(?:你一定是回避型依恋|懂事的女人最命苦|所有成年人都一样)' },
      ],
    },
  },
  {
    trackId: 'book-cognition',
    shortName: '读书认知',
    defaultPalette: 'slate',
    personaAge: 38,
    personaGender: '通用',
    personaIdentity: '保持每日纸质书阅读习惯、擅长把书里一句话落回现实日常的普通读书人',
    personaValues: [
      '不卖弄术语，把好书翻译成普通人用得上的生活视角',
      '尊重原著语境，不杜撰名人名言',
      '读一本书解决一个具体困惑',
    ],
    preferredMinChars: 200,
    preferredMaxChars: 350,
    skillDesc: 'Use when 创作、改写或审核贴图号读书书评与认知金句内容，涉及真实书摘解读、阅读笔记、现实印证、人物传记启示与主题书单；严禁杜撰名人名言或空洞说教。',
    coreGoal: '从一句可核实的书摘或一本书的核心洞见切入，落到一个普通人立刻能对照的生活困境上，让读者觉得“原来书里早就写透了这件事”。',
    scenes: '摊开的纸质书与划线笔记、台灯下的木桌、阳台的茶杯与书签、图书馆窗边、通勤包里的旧书',
    visualRule: '真实纸质书页、手写划线便签、自然窗光书桌静物，画面留出清晰标题区，不在底图里让模型生成乱码汉字。',
    contentRisks: {
      blockedPatterns: [
        { label: '制造读书优越感羞辱', pattern: '(?:不读书的人都是底层|没读过这本书白活了)' },
      ],
      warningPatterns: [
        { label: '空洞书单堆砌', pattern: '(?:人生必读十本书|读完直接开挂|认知瞬间拉满)' },
      ],
    },
  },
  {
    trackId: 'social-livelihood',
    shortName: '社会民生',
    defaultPalette: 'market',
    personaAge: 41,
    personaGender: '通用',
    personaIdentity: '关注身边公共生活与普通人权益的市民观察者，讲究事实核对与克制评述',
    personaValues: [
      '只依据权威通报或公开报道事实，不传谣不加戏',
      '关注制度细节与普通人的实际成本',
      '给实用避坑与维权路径，不煽动极端情绪',
    ],
    preferredMinChars: 220,
    preferredMaxChars: 360,
    skillDesc: 'Use when 创作、改写或审核贴图号社会民生内容，涉及民生热搜解读、消费维权提醒、遗产与房产纠纷常识、邻里社区、医疗医保与公共服务观察；严禁造谣、地域黑、网暴或冒充权威结论。',
    coreGoal: '紧贴当日民生热点，用三两段大白话把事情的核心争议、事实边界以及普通人该注意的实用避坑点讲清楚，克制、有信息量、引发理性讨论。',
    scenes: '社区公告栏、菜场与超市小票、银行与政务窗口外景、小区楼道、街道烟火日常、合同与单据示意',
    visualRule: '匿名纪实感的城市街头、社区生活、消费单据或公共空间示意画面，明确不冒充真实新闻现场或当事人肖像。',
    contentRisks: {
      blockedPatterns: [
        { label: '未经证实的谣言或网暴引导', pattern: '(?:人肉他|大家快去冲了他|内部绝密消息|马上要出大事了)' },
        { label: '地域黑或群体标签攻击', pattern: '(?:某地人都是|穷人活该|外地人都这样)' },
      ],
      warningPatterns: [
        { label: '把单方说法当司法定论', pattern: '(?:实锤犯罪|肯定判死刑|百分之百诈骗)' },
      ],
    },
  },
];

async function run() {
  for (const t of PRESET_NEW_TRACKS) {
    const created = await createOrUpdateTrackSkill(t);
    console.log('已生成赛道技能：', created.skillName, '->', created.trackName);
  }
  const settings = await getSettings();
  const mergedKeywords = {
    ...DEFAULT_SETTINGS.trackKeywords,
    ...(settings.trackKeywords || {}),
  };
  // 确保新增 5 个赛道的默认词库完整写入现有 settings.json
  for (const t of PRESET_NEW_TRACKS) {
    if (!mergedKeywords[t.trackId] || mergedKeywords[t.trackId].length === 0) {
      mergedKeywords[t.trackId] = DEFAULT_SETTINGS.trackKeywords[t.trackId] || [];
    }
  }
  await saveSettings({ trackKeywords: mergedKeywords });
  console.log('已同步写入 7 个赛道的默认热点匹配关键词！');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
