// These IDs persist across releases. Names and descriptive copy are display-only.
export const SPECIES = [
  [
    'cloud',
    '云崽',
    '云朵猫',
    '#fffdf5',
    '#445591',
    '尾巴尖上的星星，借你许个愿。',
    /云崽|猫咪|小猫|云朵猫|猫猫/,
  ],
  ['shiba', '麦麦', '小柴犬', '#efa759', '#9c5738', '键盘一响，耳朵就竖起来了。', /柴犬|柴狗|小柴|狗狗|小狗/],
  ['bunny', '糯米', '长耳兔', '#fff1f4', '#e596aa', '两只长耳朵，专门听好消息。', /兔/],
  ['panda', '团团', '大熊猫', '#fffdf7', '#34405b', '黑眼圈是天生的，没熬夜。', /熊猫/],
  ['fox', '柿子', '赤狐', '#f39557', '#b84d34', '把今天的灵感藏在尾巴里。', /狐狸|小狐|赤狐|白狐/],
  ['otter', '栗子', '小水獭', '#b78768', '#704b45', '最喜欢收集闪闪发光的小石头。', /水獭|小獭/],
  ['penguin', '冰豆', '小企鹅', '#608ace', '#2f487b', '跑起来有点晃，但从不掉队。', /企鹅/],
  ['dragon', '青团', '幼龙', '#90d9b6', '#418b7b', '打个小喷嚏，会冒出一颗星。', /龙/],
  ['axolotl', '泡芙', '六角螈', '#ffc2cf', '#e36788', '把烦心事吹成一串小气泡。', /六角|蝾螈|钝口螈/],
  ['owl', '晚晚', '猫头鹰', '#c3a2da', '#73528e', '夜深了，留一盏灯陪你。', /猫头鹰|小鹰|鸮/],
  ['robot', '小栈', '机器人', '#dae6ff', '#416bca', '满格电量，随时准备开工。', /机器人|机甲|机械/],
  ['frog', '芽芽', '小青蛙', '#a4da83', '#4a905c', '每往前一步，都值得跳一下。', /青蛙|小蛙|蛙蛙/],
  ['sakura', '樱铃', '猫耳巫女', '#ffa9bd', '#cc355a', '铃铛响了，有好事要发生。', /猫耳|巫女|樱铃/, true],
  ['luna', '月白', '月见魔法师', '#c5c0ff', '#5b51a9', '今晚，把灵感变成星星。', /魔法|魔女|月白/, true],
  ['ren', '砚青', '竹林剑客', '#3c506c', '#1eac9e', '交给我吧，守住这片竹林。', /剑客|剑士|忍者|砚青/, true],
  ['sora', '晴羽', '天空飞行员', '#ffce78', '#df6938', '风向刚好，我们出发吧！', /飞行员|飞行家|晴羽/, true],
].map(([id, name, kind, body, accent, line, pattern, chibi = false]) => ({
  id,
  name,
  kind,
  body,
  accent,
  line,
  pattern,
  chibi,
}));

const classic = SPECIES.filter((s) => !s.chibi);
// These frame coordinates refer to bundled, transparent 2172 × 724 sheets.
// Only a stable catalog ID is stored. Filenames and crop data never come from a profile.
const travelers = [
  ['pixel', 'dog', '霜信', '雪岭信使', '雪停了，山口的信到了。', [94, 55, 434, 636]],
  ['pixel', 'pilot', '北辰', '航邮飞行员', '航线画好了，等风。', [619, 18, 393, 685]],
  ['pixel', 'garden', '苔灯', '行走的温室', '灯还亮着。今天开了两朵花。', [1110, 17, 455, 686]],
  ['pixel', 'crane', '听潮', '鹤剑客', '潮声近了。', [1697, 20, 442, 687]],
  ['wind', 'dog', '麦风', '山野邮差', '有风从麦田那边过来。', [62, 121, 421, 565]],
  // The scarf extends over the next frame's boot. Follow the gutter between
  // the two figures instead of drawing a stray tuft of scarf beside the tree.
  ['wind', 'pilot', '南枝', '绘图师', '地图上还差一条小路。', [514, 11, 528, 700],
    [[514, 11, 528, 209], [514, 220, 519, 491]]],
  ['wind', 'garden', '松壶', '松间茶炉', '水开了，歇一会儿吧。', [1034, 61, 441, 639],
    [[1042, 61, 433, 159], [1034, 220, 441, 480]]],
  ['wind', 'crane', '远浦', '云游的鹤', '今天沿着河走。', [1643, 17, 513, 695]],
  ['ink', 'cat', '夜巡', '黑猫', '窗外好像有动静。', [97, 40, 356, 650]],
  ['ink', 'fox', '赤杉', '林间赤狐', '听到了吗？树叶在响。', [597, 13, 398, 684]],
  ['ink', 'sound', '凛', '录音师', '我在收集这座城的声音。', [1253, 10, 231, 696]],
  ['ink', 'writer', '朔', '随笔作家', '这一页，留给今天。', [1732, 5, 361, 705]],
].map(([series, species, name, kind, line, crop, tiles]) => ({
  id: series + '-' + species, series, species, name, kind, line, crop, tiles, art: true,
}));

// Studio companions share a stable name in both languages. Their pixel layers
// and animations are built in, never copied into a profile or a cloud backup.
const studio = [
  ['Nimbus', '耳机云', '戴上耳机，世界只剩一行代码。', 'Headphones on. One line at a time.'],
  ['Flick', '信使狐', '专送好消息，尤其是测试全绿。', 'Best news to deliver? All tests passed.'],
  ['Orbit', '环星', '等构建的工夫，再绕一圈。', 'One more lap while the build runs.'],
  ['Scout', '目录猫', '再深的目录也要钻进去看看。', 'No folder is too deep to explore.'],
  ['Moss', '苔原龟', '大重构，一次只走一小步。', 'Big refactors, one small step at a time.'],
  ['Echo', '声呐鲸', '终端安静下来，才听见它的歌。', 'Sings when the terminal goes quiet.'],
  ['Patch', '修补蟹', '偏爱一行就能修好的 bug。', 'Has a soft spot for one-line fixes.'],
  ['Tempo', '黄铜闹钟', '写了两个小时？它以为才五分钟。', 'Five minutes in the zone. Or was it two hours?'],
  ['Lumen', '守夜灯', '最后一次提交，给你留盏灯。', 'Keeps a light on for the last commit.'],
].map(([name, kind, line, en]) => ({
  id: 'studio-' + name.toLowerCase(), series: 'studio', species: name.toLowerCase(),
  name, kind, line, en, original: true,
}));

export const CATALOG = [
  ...classic.map((s) => ({ ...s, series: 'classic', species: s.id })),
  ...[...SPECIES.filter((s) => s.chibi), ...classic].map((s) => ({
    ...s,
    id: s.chibi ? s.id : 'anime-' + s.id,
    series: 'anime',
    species: s.id,
  })),
  ...travelers,
  ...studio,
];

export const MARKS = [
  ['none', '无', /不要图案|无印记|无花纹/],
  ['star', '星星', /星/],
  ['heart', '爱心', /爱心|桃心|心形/],
  ['leaf', '叶子', /叶|嫩芽/],
  ['moon', '月亮', /月/],
  ['dots', '雀斑', /雀斑|斑点|点点/],
].map(([id, name, pattern]) => ({ id, name, pattern }));

export const PALETTES = [
  ['奶油', '#fff1cf', '#b98151', /奶油|米黄|米色/],
  ['蜜桃', '#ffc9bb', '#dc796c', /蜜桃|珊瑚/],
  ['樱花', '#ffd7e8', '#d179a1', /粉|樱/],
  ['香芋', '#d9c6ff', '#8c6bc7', /紫|香芋/],
  ['天空', '#b8ddff', '#4a7acc', /蓝|天空/],
  ['薄荷', '#a5e5ca', '#348770', /薄荷|薄菏/],
  ['青柠', '#c8e987', '#6d993c', /青柠|绿/],
  ['柑橘', '#ffb46a', '#bf562d', /橘|橙|黄/],
  ['霜雪', '#fffdf5', '#7393bf', /白|雪/],
  ['午夜', '#647293', '#283458', /深色|午夜|黑色|灰色/],
];

export function preset(id) {
  const item = CATALOG.find((s) => s.id === id) ?? CATALOG[0];
  if (item.original) return { original: item.id };
  if (item.art) return { art: item.id };
  const { species, body, accent, series } = item;
  return { species, body, accent, mark: 'none', ...(series === 'anime' ? { style: 'anime' } : {}) };
}

export function describe(text, current) {
  const species =
    SPECIES.find((s) => s.chibi && s.pattern.test(text)) ||
    SPECIES.find((s) => s.pattern.test(text) || text.includes(s.name));
  // Don't interpret characters in a nickname (e.g. 月白) as color or mark requests.
  const details = species ? text.replaceAll(species.name, '') : text;
  const colors = PALETTES.find((row) => row[3].test(details));
  const mark = MARKS.find((m) => m.pattern.test(details));
  const style = /经典|原画风/.test(text) ? 'classic' : /日漫|动漫|二次元|动画风/.test(text) ? 'anime' : '';
  if (!species && !colors && !mark && !style) return null;
  const draft = species ? preset(species.id) : { ...current };
  if (style === 'classic' && !SPECIES.find((s) => s.id === draft.species)?.chibi) delete draft.style;
  else if (style === 'anime' || current.style === 'anime') draft.style = 'anime';
  if (colors) [draft.body, draft.accent] = colors.slice(1, 3);
  if (mark) draft.mark = mark.id;
  return draft;
}
