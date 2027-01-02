// The desktop host owns access checks and commits the whole profile atomically.
// All timestamps are milliseconds. Only explicitly observed completed user turns
// enter this ledger. No text, project path, raw identifiers or model usage.
import { createHash } from 'node:crypto';

const minute = 60_000;
const hash = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('base64url');
const id = value => (typeof value === 'string' && value.trim()) || Number.isSafeInteger(value);
const count = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
export const roundKey = ({ sessionId, roundId }) => hash(String(sessionId), String(roundId));

function localDay(ms) {
  const date = new Date(ms);
  const pad = value => String(value).padStart(2, '0');
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

export function createGrowth() {
  return { xp: 0, earned: 0, fed: 0, days: {}, roundDays: {},
    firstDays: {}, signals: {}, tasks: [], rounds: 0, milestones: [], cards: [],
    touch: { streak: 0, last: 0, days: 0 }, sharing: { days: 0 },
    levels: { crafter: 0, painter: 0, pilot: 0 }, gifts: [], themes: [], form: '', outfit: '', constellation: '' };
}

// Input contains only effective intervals. Nested calls, parallel tools and
// child agents can overlap, but a millisecond belongs to this turn only once.
function union(intervals, end) {
  if (!Array.isArray(intervals)) return 0;
  const sorted = intervals.filter(r => Array.isArray(r) && Number.isFinite(r[0])
    && Number.isFinite(r[1]) && r[0] >= 0 && r[1] > r[0]).sort((a, b) => a[0] - b[0]);
  let duration = 0, until = 0;
  for (const [start, stop] of sorted) {
    const right = Math.min(end, stop);
    duration += Math.max(0, right - Math.max(start, until));
    until = Math.max(until, right);
  }
  return duration;
}

function measureSteps({ steps, successfulSteps }) {
  if (!Array.isArray(steps)) {
    const attempts = count(steps);
    return { steps: attempts, success: Math.min(attempts, count(successfulSteps)) };
  }
  const batches = new Set(), succeeded = new Set();
  for (const row of steps) {
    if (!id(row?.batchId) || row.executed === false || row.retry || row.cancelled) continue;
    const batch = String(row.batchId);
    batches.add(batch);
    if (row.success === true) succeeded.add(batch);
  }
  return { steps: batches.size, success: succeeded.size };
}

// Replay in completion order for the affected day only. Crossing the cap at
// the base, the kth work tick, or the final receipt credits different minutes.
export function dailyLedger(g, day) {
  let base = 0, work = 0, bonus = 0, ms = 0, extra = 0, xp = 0, stars = 0;
  const entries = [];
  for (const row of g.days[day] ?? []) {
    const duration = Math.max(row.active, Math.min(row.steps, 10) * minute);
    const points = entries.length ? 2 : 8;
    const result = row.passed || row.delivered ? 6 : 0;
    const prevXP = xp, prevStars = stars, prevWork = work, prevExtra = extra;
    base += points;
    ms += duration;
    work = Math.min(16, 2 * Math.floor(ms / (5 * minute)));
    if (base + prevWork + bonus >= 30) {
      extra += duration;
    } else if (base + work + bonus >= 30) {
      const capAt = Math.ceil((30 - base - bonus) / 2) * 5 * minute;
      extra += ms - capAt;
    }
    bonus += result;
    xp = Math.min(30, base + work + bonus);
    stars = [8,14,20,30].filter(n => xp >= n).length + Math.min(4, Math.floor(extra / (30 * minute)));
    entries.push({ key: row.key, completedAt: row.at, minutes: duration / minute,
      activeMinutes: row.active / minute, steps: row.steps, base: points, work: work - prevWork,
      bonus: result, passed: row.passed, delivered: row.delivered, extraMinutes: (extra - prevExtra) / minute,
      xp: xp - prevXP, stars: stars - prevStars });
  }
  return { day, rounds: entries.length, minutes: ms / minute, achievements: bonus / 6,
    base, work, bonus, raw: base + work + bonus, xp, stars, extraMinutes: extra / minute, entries };
}

export function settle(g, round) {
  const unchanged = { changed: false, xp: 0, stars: 0 };
  if (round?.valid !== true || round.cancelled || round.historical || round.background ||
      round.mirror || round.retry || round.subagent || !id(round.sessionId) || !id(round.roundId)) return unchanged;
  const key = roundKey(round), at = round.completedAt;
  const known = g.roundDays[key];
  if (!known && (!Number.isSafeInteger(at) || at < 0 || at > 8640000000000000)) return unchanged;
  const day = known ?? round.day ?? localDay(at);
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return unchanged;
  const before = dailyLedger(g, day);
  const list = g.days[day] ??= [];
  let row = known && list.find(item => item.key === key);
  const passed = round.passed === true && !round.failed && !round.conflict;
  const delivered = round.delivered === true && !round.conflict;
  if (row) {
    if ((!passed || row.passed) && (!delivered || row.delivered)) {
      const changed = recordMilestones(g, row, day, round);
      return { ...unchanged, key, day, changed };
    }
    // Receipt corrections can add evidence, never retime or re-credit a turn.
    row.passed ||= passed;
    row.delivered ||= delivered;
  } else {
    row = { key, at, session: hash(String(round.sessionId)), active: union(round.intervals, at),
      ...measureSteps(round), passed, delivered };
    g.roundDays[key] = day;
    g.rounds++;
    if (g.tasks.length < 100) {
      const task = id(round.taskId) ? hash('task', String(round.taskId)) : row.session;
      if (!g.tasks.includes(task)) g.tasks.push(task);
    }
    const previous = g.firstDays[row.session];
    if (!previous || day < previous) {
      g.firstDays[row.session] = day;
      // A first-ever session day inserted later can make its former first
      // day count as a returning visit.
      if (previous) g.signals[previous] = dailyTraits(g, previous);
    }
    list.push(row);
    list.sort((a,b) => a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }
  const after = dailyLedger(g, day);
  const xp = after.xp - before.xp, stars = after.stars - before.stars;
  g.xp += xp;
  g.earned += stars;
  g.signals[day] = dailyTraits(g, day);
  g.personality = assess(g.signals);
  if (row.delivered) g.lastDelivery = Math.max(g.lastDelivery ?? 0, row.at);
  recordMilestones(g, row, day, round);
  return { changed: true, key, day, xp, stars };
}

export function growthView(g, now = Date.now()) {
  const days = Object.keys(g.days).sort();
  return { ...collections(g), xp: g.xp, earned: g.earned, fed: g.fed, stars: g.earned - g.fed,
    personality: g.personality ? structuredClone(g.personality) : assess({}),
    milestones: [...g.milestones], cards: structuredClone(g.cards),
    bond: { approach: g.touch.days >= 3, anticipate: g.sharing.days >= 3 },
    days: days.length, today: dailyLedger(g, localDay(now)),
    history: days.slice(-28).reverse().map(day => {
      const { entries, ...summary } = dailyLedger(g, day);
      return summary;
    }) };
}


const stages = [
  { id: 'baby', name: '初见', xp: 0 }, { id: 'walk', name: '学步', xp: 60 },
  { id: 'partner', name: '搭档', xp: 140 }, { id: 'fly', name: '试飞', xp: 300 },
  { id: 'traveler', name: '星旅家', xp: 600 },
];
const branches = [
  ['crafter', '工匠', ['齿轮尾', '双机械臂', '云朵机甲']],
  ['painter', '画师', ['画笔尾', '三色尾', '彩虹云翼']],
  ['pilot', '领航员', ['小星环', '月牙船', '星鲸同行']],
];
const gifts = [
  ['belly', '翻肚皮', 'action'], ['light', '追逐光点', 'action'],
  ['cap', '星星睡帽', 'outfit'], ['scarf', '围巾换色', 'outfit'],
  ['lamp', '月亮夜灯', 'decor'], ['hammock', '云朵吊床', 'decor'],
];
const themes = [
  ['mail', '月面邮局', '翻身接信', '邮差挎包'],
  ['workshop', '云端工坊', '敲出小火花', '工程师围裙'],
  ['aurora', '极光画室', '踩颜料脚印', '画家帽'],
  ['library', '星空书屋', '翻书、打哈欠', '圆框眼镜'],
  ['cafe', '深夜咖啡馆', '磨豆、拉花', '咖啡师制服'],
  ['forest', '森林营地', '烤棉花糖', '探险背包'],
  ['ocean', '海底世界', '吐泡泡', '潜水镜'],
  ['snow', '雪山温泉', '泡温泉', '毛绒围巾'],
  ['train', '银河车站', '检票、挥旗', '列车长帽'],
];

const stageOf = g => stages.findLastIndex(s => g.xp >= s.xp);
const formOf = g => g.form || stages[stageOf(g)].id;

// The order is the only theme ownership state needed. Excess stars remain
// available when selection is deferred. A preview never mutates this order.
function thresholds(g) {
  const list = [[1, '蹭蹭鼠标'], [3, '双爪击掌']];
  for (let i = 1; i <= gifts.length; i++) list.push([i * 15, '第' + i + '份自选礼物']);
  list.push([90, '星座命名'], [90, '选择首套主题']);
  for (let i = 0; i < themes.length; i++) {
    const offset = 90 * (1 + i);
    const theme = themes.find(([id]) => id === g.themes[i]);
    list.push([offset + 15, theme?.[2] ?? '第' + (i + 1) + '套主题动作'],
      [offset + 45, theme?.[3] ?? '第' + (i + 1) + '套主题装扮'],
      [offset + 90, theme?.[1] ?? '第' + (i + 1) + '套完整小屋']);
  }
  return list;
}

function collections(g) {
  const stage = stageOf(g);
  const nextStage = stages[stage + 1] ?? (g.xp < 3300
    ? { name: '分支进化', xp: 300 * (Math.floor(g.xp / 300) + 1) } : null);
  const forms = stages.map(s => ({ ...s, unlocked: g.xp >= s.xp }));
  const routes = branches.map(([id, name, names]) => {
    const level = g.levels[id];
    names.forEach((title, i) => forms.push({ id: id + (i + 1), name: title, unlocked: i < level }));
    return { id, name, level };
  });
  const choices = Math.min(9, Math.max(0, Math.floor((g.xp - 600) / 300)));
  const actions = [], outfits = [];
  if (g.fed >= 1) actions.push({ id: 'rub', name: '蹭蹭鼠标' });
  if (g.fed >= 3) actions.push({ id: 'highfive', name: '双爪击掌' });
  const giftList = gifts.map(([id, name, kind]) => {
    const owned = g.gifts.includes(id);
    if (owned && kind === 'action') actions.push({ id, name });
    if (owned && kind === 'outfit') outfits.push({ id, name });
    return { id, name, kind, owned };
  });
  const themeList = themes.map(([id, name, action, outfit]) => {
    const index = g.themes.indexOf(id);
    const selected = index !== -1, canSelect = !selected && g.fed >= 90 * (g.themes.length + 1);
    const progress = selected ? Math.min(90, g.fed - 90 * (index + 1)) : 0;
    if (progress >= 15) actions.push({ id, name: action });
    if (progress >= 45) outfits.push({ id, name: outfit });
    return { id, name, action, outfit, progress, selected, complete: progress === 90, canSelect };
  });
  const next = thresholds(g).find(([n]) => n > g.fed);
  return { stage, stageName: stages[stage].name, nextStage: nextStage && { ...nextStage },
    forms, form: formOf(g), routes, evolutions: choices - routes.reduce((sum, r) => sum + r.level, 0),
    gifts: giftList, giftChoices: Math.min(6, Math.floor(g.fed / 15)) - g.gifts.length,
    themes: themeList, actions, outfits, outfit: g.outfit, constellation: g.constellation,
    nextReward: next ? next[0] - g.fed : null, nextRewardName: next?.[1] ?? '' };
}

function ensure(ok, message) {
  if (!ok) throw new Error(message);
}

export function interact(g, action, now = Date.now()) {
  const { type, id } = action ?? {};
  const view = collections(g);
  const done = { changed: true };
  switch (type) {
    case 'feed': {
      ensure(Number.isSafeInteger(action.expectedFed), '请刷新口袋后再喂星');
      if (action.expectedFed !== g.fed) return { changed: false };
      ensure(count(action.count), '请选择正整数颗星星');
      ensure(action.count <= g.earned - g.fed, '口袋里的星星不够了');
      const total = g.fed + action.count;
      const rewards = thresholds(g).filter(([n]) => n > g.fed && n <= total).map(([,name]) => name);
      g.fed = total;
      const day = localDay(now);
      mark(g, 'feed', day);
      if (g.lastDelivery && now >= g.lastDelivery && now - g.lastDelivery <= 30 * minute) {
        learn(g.sharing, day);
      }
      return { ...done, motion: 'feed', rewards };
    }
    case 'gift':
      ensure(view.giftChoices && view.gifts.some(item => item.id === id && !item.owned), '暂时不能领取这份礼物');
      g.gifts.push(id);
      return done;
    case 'theme': {
      ensure(view.themes.some(item => item.id === id && item.canSelect), '先完成当前主题或积攒更多星星');
      g.themes.push(id);
      const offset = 90 * g.themes.length;
      const rewards = thresholds(g).filter(([n]) => n > offset && n <= offset + 90 && n <= g.fed);
      return { ...done, rewards: rewards.map(([,name]) => name) };
    }
    case 'evolve': {
      const route = view.routes.find(r => r.id === id);
      ensure(view.evolutions > 0 && route && route.level < 3, '暂时无法沿这条路线进化');
      if (action.expectedLevel !== undefined && action.expectedLevel !== route.level) return { changed: false };
      g.levels[id]++;
      g.form = id + g.levels[id];
      return done;
    }
    case 'form':
      ensure(view.forms.some(f => f.id === id && f.unlocked), '尚未解锁该形态');
      g.form = id === stages[view.stage].id ? '' : id;
      return done;
    case 'outfit':
      ensure(id === '' || view.outfits.some(o => o.id === id), '尚未解锁该装扮');
      g.outfit = id;
      return done;
    case 'nameStar': {
      ensure(g.fed >= 90, '累计喂食 90 颗星星后可以命名星座');
      const name = typeof action.name === 'string' && action.name.trim();
      ensure(name && name.length <= 96 && !/[\p{Cc}<>]/u.test(name) &&
        [...new Intl.Segmenter('zh').segment(name)].length <= 12, '请填写 1 至 12 个字的星座名');
      g.constellation = name;
      return done;
    }
    case 'pet': {
      const touch = g.touch;
      learn(touch, localDay(now));
      touch.streak = now >= touch.last && now - touch.last <= 4000 ? touch.streak + 1 : 1;
      touch.last = now;
      if (touch.streak === 5) touch.streak = 0;
      return { ...done, motion: touch.streak === 0 ? 'shy' : 'pet' };
    }
    case 'forgetCard': {
      const index = g.cards.findIndex(card => card.id === id);
      if (index < 0) return { changed: false };
      g.cards.splice(index, 1);
      return done;
    }
    case 'play':
      ensure(view.actions.some(a => a.id === id), '尚未解锁该动作');
      return { changed: false, motion: id };
    default: throw new Error('未知的云崽互动');
  }
}

const traits = ['爱钻研', '念旧', '机灵', '爱献宝'];

function dailyTraits(g, day) {
  const hits = new Set(), counts = new Map();
  const rows = g.days[day];
  for (const [i, row] of rows.entries()) {
    const n = (counts.get(row.session) ?? 0) + 1;
    counts.set(row.session, n);
    if (n >= 3 || row.success >= 8) hits.add('爱钻研');
    if (g.firstDays[row.session] < day) hits.add('念旧');
    if (i >= 2 && rows[i-2].session === row.session && rows[i-1].session !== row.session) hits.add('机灵');
    if (row.delivered) hits.add('爱献宝');
  }
  return [...hits];
}

// Re-evaluate from day-level signals, not one vote per turn. Multiple turns
// on the assessment day can never count as consecutive weekly wins.
function assess(signals) {
  const days = Object.keys(signals).sort();
  const scores = Object.fromEntries(traits.map(trait => [trait, 0]));
  let main = '', secondary = '', challenger = '', runnerUp = '';
  for (let i = 0; i < days.length; i++) {
    for (const trait of signals[days[i]]) scores[trait]++;
    if (i >= 28) for (const trait of signals[days[i - 28]]) scores[trait]--;
    const n = i + 1, weekly = n >= 28 && n % 7 === 0;
    if (!weekly && (n < 7 || (main && (n < 14 || secondary)))) continue;
    const window = days.slice(Math.max(n - 28, 0), n);
    const first = trait => window.findIndex(day => signals[day].includes(trait));
    const ranked = traits.filter(t => scores[t]).sort((a,b) => scores[b] - scores[a] || first(a) - first(b));
    main ||= ranked[0] ?? '';
    if (n >= 14) secondary ||= ranked.find(t => t !== main) ?? '';
    if (!weekly) continue;
    const lead = ranked.find(t => scores[t] >= scores[main] + 2);
    if (lead && lead === challenger) {
      if (lead === secondary) secondary = main;
      main = lead;
      challenger = runnerUp = '';
      continue;
    }
    challenger = lead;
    const next = ranked.find(t => t !== main && scores[t] >= scores[secondary] + 2);
    if (next && next === runnerUp) {
      secondary = next;
      runnerUp = '';
    } else runnerUp = next;
  }
  return { main, secondary, scores, days: Math.min(28, days.length) };
}

const memories = {
  feed: '第一次喂星', delivery: '第一次交付', fix: '第一次修好失败的测试', publish: '第一次发布版本',
  long: '共同工作超过一小时', projects: '三个项目并行', sessions: '五个会话并行',
  rounds: '一百轮对话', tasks: '一百个任务', days: '相伴一百天',
};

function mark(g, id, day) {
  if (g.milestones.includes(id)) return;
  g.milestones.push(id);
  g.cards.unshift({ id, name: memories[id], day, form: formOf(g), outfit: g.outfit });
}

function recordMilestones(g, row, day, round) {
  const previous = g.milestones.length;
  if (row.delivered) mark(g, 'delivery', day);
  if (row.passed && round.fixed === true && !round.conflict) mark(g, 'fix', day);
  if (round.published === true && !round.conflict) mark(g, 'publish', day);
  if (row.active > 60 * minute) mark(g, 'long', day);
  if (count(round.parallelProjects) >= 3) mark(g, 'projects', day);
  if (count(round.parallelSessions) >= 5) mark(g, 'sessions', day);
  if (g.rounds >= 100) mark(g, 'rounds', day);
  if (g.tasks.length >= 100) mark(g, 'tasks', day);
  if (Object.keys(g.days).length >= 100) mark(g, 'days', day);
  return previous !== g.milestones.length;
}

// Three distinct interactions days, not a counter users can farm in one sitting.
function learn(habit, day) {
  if (habit.days < 3 && (!habit.day || day > habit.day)) {
    habit.days++;
    habit.day = day;
  }
}
