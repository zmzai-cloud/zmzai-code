import test from 'node:test';
import assert from 'node:assert/strict';
import { createGrowth, growthView, settle, interact } from './electron/yunzai/growth.mjs';

const minute = 60_000;
const clock = (day = 1) => new Date(2026, 0, day, 12).getTime();
function round(id, minutes, more = {}) {
  const time = clock() + id;
  return { valid: true, sessionId: 'S', roundId: String(id), completedAt: time,
    intervals: [[time - minutes * minute, time]], ...more };
}

test('云崽 G1–G10 按日逐轮记账，取消丢弃估算，基础、工作与成果各有依据', () => {
  const pass = { passed: true };
  const cases = [
    [[1, 1, 1, 1, 2].map((m, i) => round(i, m)), [16, 2, 0, 18, 2]],
    [[round(1, 30, { ...pass, delivered: true })], [8, 12, 6, 26, 3]],
    [[round(1, 0, { intervals: [[0, 12 * minute], [32 * minute, 50 * minute]] })], [8, 12, 0, 20, 3]],
    [[round(1, 20, pass), round(2, 15, { ...pass, sessionId: 'B' }), round(3, 10, { sessionId: 'C' })], [12, 16, 12, 30, 4]],
    [[round(1, 3, { steps: 12 })], [8, 4, 0, 12, 1]],
    [[round(1, 0, { delivered: true, intervals: [[10 * minute, 25 * minute], [0, 20 * minute]] })], [8, 10, 6, 24, 3]],
    [[round(1, 20, pass), round(2, 15, { sessionId: 'B' })], [10, 14, 6, 30, 4]],
    [[round(1, 5, { failed: true })], [8, 2, 0, 10, 1]],
    [[round(1, 45, { cancelled: true })], [0, 0, 0, 0, 0]],
    [[round(1, 3), round(2, 2)], [10, 2, 0, 12, 1]],
  ];
  for (const [i, [rounds, expected]] of cases.entries()) {
    const g = createGrowth();
    for (const r of rounds) settle(g, r);
    const { today: d, xp, stars } = growthView(g, clock());
    assert.deepEqual([d.base, d.work, d.bonus, d.xp, d.stars], expected, 'G' + (i + 1));
    assert.equal(d.raw, d.base + d.work + d.bonus);
    assert.deepEqual([xp, stars], expected.slice(3));
    assert.equal(d.entries.reduce((n, r) => n + r.xp, 0), xp);
    assert.equal(d.entries.reduce((n, r) => n + r.stars, 0), stars);
  }
});

test('云崽仅结算已有效结束的主轮，批次不叠加，无效步骤、等待和后台任务不计入', () => {
  const g = createGrowth();
  for (const flag of [{ valid: false }, { valid: undefined }, { retry: true }, { background: true },
    { historical: true }, { mirror: true }, { subagent: true }, { cancelled: true }]) {
    assert.equal(settle(g, round(1, 75, flag)).changed, false);
  }
  const repeated = { batchId: 'one', success: true };
  settle(g, round(2, 0, { steps: [repeated, repeated, { batchId: 'two', success: true },
    { batchId: 'skip', retry: true }, { batchId: 'nothing', executed: false }, {}],
    intervals: [[20, 0], [1, 1], [0, Infinity], [0, minute], [0, minute]] }));
  const d = growthView(g, clock()).today;
  assert.equal(d.minutes, 2);
  assert.equal(d.entries[0].activeMinutes, 1);
  assert.equal(d.rounds, 1);
  assert.equal(d.entries[0].steps, 2);
  const x = createGrowth();
  settle(x, round(1, 0, { intervals: [[0, 5 * minute - 1]] }));
  assert.equal(growthView(x, clock()).today.work, 0);
  settle(x, round(2, 0, { intervals: [[0, 1]] }));
  assert.equal(growthView(x, clock()).today.work, 2);
});

test('云崽跨过封顶时，仅之后的工作分钟进额外星池，凭基础封顶与成果封顶不同', () => {
  for (const [m, stars] of [[0,4],[29,4],[30,5],[59,5],[60,6],[89,6],[90,7],[119,7],[120,8],[600,8]]) {
    const g = createGrowth();
    settle(g, round(1, 24, { passed: true }));
    settle(g, round(2, 0));
    settle(g, round(3, 0));
    settle(g, round(4, 1 + m));
    const d = growthView(g, clock()).today;
    assert.deepEqual([d.extraMinutes, d.xp, d.stars], [m, 30, stars]);
  }
  const g = createGrowth();
  settle(g, round(1, 150, { passed: true }));
  assert.equal(growthView(g).stars, 4);
  const h = createGrowth();
  for (let i = 1; i <= 11; i++) settle(h, round(i, 0));
  settle(h, round(12, 30));
  assert.equal(growthView(h).stars, 5);
});

test('云崽跨午夜用完成日，迟到回执只补原日净差，重启与时区变更不会移动旧账或复发', () => {
  let g = createGrowth();
  const r = round(1, 40, { completedAt: new Date(2026, 0, 1, 0, 15).getTime() });
  r.intervals = [[r.completedAt - 40 * minute, r.completedAt]];
  settle(g, r);
  settle(g, round(2, 60));
  assert.equal(growthView(g, clock(2)).today.xp, 0);
  assert.deepEqual([growthView(g).xp, growthView(g).earned], [26, 3]);
  g = JSON.parse(JSON.stringify(g));
  const late = { ...r, delivered: true, day: '2025-12-31', completedAt: clock(2) };
  const delta = settle(g, late);
  assert.deepEqual([delta.day, delta.xp, delta.stars], ['2026-01-01', 4, 3]);
  const snapshot = structuredClone(g);
  assert.equal(settle(g, late).changed, false);
  assert.deepEqual(g, snapshot);
  assert.deepEqual([growthView(g).days, growthView(g).xp, growthView(g).earned], [1, 30, 6]);
  settle(g, { ...late, passed: true });
  assert.equal(growthView(g).earned, 6);
});

test('云崽同毫秒并行完成以稳定标识重排，区分同轮次号的多个会话，不保留标题、原文和路径', () => {
  const a = round(1, 40, { passed: true, sessionId: 'project-very-private', title: '私有标题' });
  const b = round(1, 60, { sessionId: '__proto__', body: '私有正文' });
  const first = createGrowth(), second = createGrowth();
  for (const r of [a,b]) settle(first, r);
  for (const r of [b,a]) settle(second, r);
  assert.deepEqual(growthView(first, clock()).today, growthView(second, clock()).today);
  assert.equal(growthView(first, clock()).today.rounds, 2);
  assert.doesNotMatch(JSON.stringify(first), /project-very-private|私有|__proto__/);
});

function fullDays(n) {
  const g = createGrowth();
  for (let i = 1; i <= n; i++) {
    settle(g, round(0, 40, { sessionId: 'work-' + i, completedAt: clock(i),
      intervals: [[0, 40 * minute]], passed: true }));
    settle(g, round(1, 120, { sessionId: 'work-' + i, completedAt: clock(i) + 1,
      intervals: [[0, 120 * minute]] }));
  }
  return g;
}

test('云崽成长门槛、形态顺序和独立收藏，切回初见不缩小屋', () => {
  // Production only awards even points. Exercise both sides of each comparison.
  const g = createGrowth();
  for (const [stage, xp] of [0,60,140,300,600].entries()) {
    for (const diff of [-1,0,1]) {
      if (xp + diff < 0) continue;
      assert.equal(growthView({ ...g, xp: xp + diff }).stage, stage - Number(diff < 0));
    }
  }
  for (const [xp, n] of [[600,0],[899,0],[900,1],[1500,3],[3300,9],[6900,9]]) {
    assert.equal(growthView({ ...g, xp }).evolutions, n);
  }
  assert.throws(() => interact(g, { type: 'form', id: 'pilot1' }));
  assert.throws(() => interact(g, { type: 'evolve', id: 'pilot' }));
  const h = fullDays(110);
  for (const id of ['pilot','painter','pilot','crafter','pilot']) interact(h, { type: 'evolve', id });
  assert.equal(growthView(h).form, 'pilot3');
  assert.throws(() => interact(h, { type: 'evolve', id: 'pilot' }));
  assert.equal(growthView(h).evolutions, 4);
  for (const id of ['painter','crafter','painter','crafter']) interact(h, { type: 'evolve', id });
  assert.equal(growthView(h).forms.filter(f => f.unlocked).length, 14);
  interact(h, { type: 'form', id: 'baby' });
  const v = growthView(h);
  assert.deepEqual([v.stage, v.form, v.evolutions, v.xp], [4, 'baby', 0, 3300]);
});

test('云崽喂星跨档后可稍后选礼物，余额不足、重启、双击与重复礼物不会扣星', () => {
  let g = fullDays(10);
  const feed = count => interact(g, { type: 'feed', count, expectedFed: growthView(g).fed });
  assert.throws(() => feed(81));
  assert.throws(() => feed(-1));
  assert.throws(() => feed(1.5));
  assert.throws(() => interact(g, { type: 'feed', count: 2 }));
  assert.throws(() => interact(g, { type: 'play', id: 'rub' }));
  feed(1);
  assert.equal(interact(g, { type: 'play', id: 'rub' }).motion, 'rub');
  feed(2);
  assert.equal(interact(g, { type: 'play', id: 'highfive' }).motion, 'highfive');
  feed(11);
  assert.equal(growthView(g).nextReward, 1);
  assert.equal(feed(32).rewards.length, 3);
  g = JSON.parse(JSON.stringify(g));
  const snapshot = structuredClone(g);
  assert.equal(interact(g, { type: 'feed', count: 32, expectedFed: 14 }).changed, false);
  assert.deepEqual(g, snapshot);
  const v = growthView(g);
  assert.deepEqual([v.fed, v.stars, v.earned, v.giftChoices], [46,34,80,3]);
  interact(g, { type: 'gift', id: 'lamp' });
  assert.throws(() => interact(g, { type: 'gift', id: 'lamp' }));
  interact(g, { type: 'gift', id: 'cap' });
  interact(g, { type: 'outfit', id: 'cap' });
  interact(g, { type: 'gift', id: 'belly' });
  assert.equal(interact(g, { type: 'play', id: 'belly' }).motion, 'belly');
  assert.throws(() => interact(g, { type: 'gift', id: 'hammock' }));
  assert.throws(() => interact(g, { type: 'outfit', id: 'scarf' }));
  assert.equal(growthView(g).stars, 34);
});

test('云崽 90 星独立命名，主题自选、超额暂存、建设中不换目标，900 后可继续互动', () => {
  const g = fullDays(120);
  const feed = count => interact(g, { type: 'feed', count, expectedFed: growthView(g).fed });
  const select = id => interact(g, { type: 'theme', id });
  feed(60);
  assert.equal(growthView(g).giftChoices, 4);
  assert.throws(() => select('cafe'));
  assert.throws(() => interact(g, { type: 'nameStar', name: '银河' }));
  feed(15);
  assert.equal(growthView(g).giftChoices, 5);
  feed(15);
  assert.equal(growthView(g).giftChoices, 6);
  assert.throws(() => interact(g, { type: 'nameStar', name: '   ' }));
  interact(g, { type: 'nameStar', name: '银河' });
  feed(15);
  select('aurora');
  assert.equal(growthView(g).themes.find(t => t.id === 'aurora').progress, 15);
  assert.equal(interact(g, { type: 'play', id: 'aurora' }).motion, 'aurora');
  assert.throws(() => interact(g, { type: 'outfit', id: 'aurora' }));
  assert.throws(() => select('cafe'));
  feed(30);
  interact(g, { type: 'outfit', id: 'aurora' });
  feed(45);
  assert.throws(() => select('aurora'));
  select('cafe');
  feed(720);
  for (const id of ['snow','workshop','ocean','forest','train','library','mail']) select(id);
  const v = growthView(g);
  assert.equal(v.themes.filter(t => t.complete).length, 9);
  assert.deepEqual([v.outfit, v.constellation, v.nextReward], ['aurora','银河',null]);
  feed(2);
  assert.equal(growthView(g).fed, 902);
  assert.equal(growthView(g).stars, 58);
  interact(g, { type: 'outfit', id: '' });
  assert.equal(growthView(g).outfit, '');
});

// Use unique sessions except when deliberately testing remembered work.
function habit(g, day, traits = []) {
  let i = 0;
  function add(s, overrides) {
    settle(g, round(day * 20 + ++i, 0, { sessionId: s + '-' + day,
      completedAt: clock(day) + i, ...overrides }));
  }
  add('A', { delivered: traits.includes('爱献宝'),
    steps: traits.includes('爱钻研') ? 8 : 0, successfulSteps: 8 });
  if (traits.includes('机灵')) {
    add('X', { cancelled: true });
    add('B');
    add('A');
  }
  if (traits.includes('念旧')) add('C', { sessionId: 'remembered' });
}

test('云崽使用日性格只凭成功工具、跨日会话、连续完成和交付，每种每日一次', () => {
  const g = createGrowth();
  const today = clock();
  for (let i = 0; i < 3; i++) {
    settle(g, round(i, 0, { passed: true, delivered: true, completedAt: today + i }));
  }
  const scores = () => growthView(g).personality.scores;
  assert.deepEqual(scores(), { 爱钻研: 1, 念旧: 0, 机灵: 0, 爱献宝: 1 });
  settle(g, round(3, 0, { completedAt: clock(8), steps: 11, successfulSteps: 7 }));
  assert.deepEqual(scores(), { 爱钻研: 1, 念旧: 1, 机灵: 0, 爱献宝: 1 });
  settle(g, round(4, 0, { completedAt: clock(9), steps: Array.from({length: 8},
    (_,i) => ({ batchId: i, success: true })) }));
  assert.deepEqual(scores(), { 爱钻研: 2, 念旧: 2, 机灵: 0, 爱献宝: 1 });
  habit(g, 33, ['机灵']);
  assert.equal(scores().机灵, 1);
  assert.equal(growthView(g).personality.days, 4);
  assert.equal(growthView(g).personality.main, '');
});

test('云崽第 7 与 14 个使用日初选主副，十二种组合互不冲突，休假无惩罚', () => {
  const traits = ['爱钻研', '念旧', '机灵', '爱献宝'];
  for (const main of traits) for (const secondary of traits) {
    if (main === secondary) continue;
    const g = createGrowth();
    for (let d = 1; d <= 7; d++) habit(g, d, [main]);
    assert.equal(growthView(g).personality.main, main);
    assert.equal(growthView(g).personality.secondary, '');
    for (let d = 8; d <= 14; d++) habit(g, d, [main, secondary]);
    const p = growthView(g, clock(800)).personality;
    assert.deepEqual([p.main, p.secondary], [main, secondary]);
  }
});

test('云崽空位补评，同分按首次命中和图鉴顺序，连续两次领先两天才升主', () => {
  const empty = createGrowth();
  for (let d = 1; d <= 14; d++) habit(empty, d);
  assert.equal(growthView(empty).personality.main, '');
  habit(empty, 15, ['爱献宝', '机灵']);
  assert.equal(growthView(empty).personality.main, '机灵');
  assert.equal(growthView(empty).personality.secondary, '爱献宝');
  const g = createGrowth();
  const weeks = ['RR','RN','NN','NN','RRR','N','NN'];
  for (let week = 0; week < weeks.length; week++) {
    for (let i = 0; i < 7; i++) {
      const event = weeks[week][i];
      habit(g, week * 7 + i + 1, event === 'R' ? ['爱钻研'] : event === 'N' ? ['机灵'] : []);
    }
    const p = growthView(g).personality;
    if (week >= 3) {
      assert.equal(p.days, 28);
      assert.equal(p.scores.机灵 - p.scores.爱钻研, [2,1,2,2][week - 3]);
    }
    assert.equal(p.main, week === 6 ? '机灵' : '爱钻研');
    if (week > 0) assert.equal(p.secondary, week === 6 ? '爱钻研' : '机灵');
  }
  const earlier = createGrowth();
  for (let d = 1; d <= 7; d++) habit(earlier, d, d < 4 ? ['爱献宝'] : d <= 6 ? ['爱钻研'] : []);
  assert.equal(growthView(earlier).personality.main, '爱献宝');
});

test('云崽里程碑与默契只认真实事件，纪念卡删除不重建，摸头不发奖励', () => {
  const g = createGrowth();
  const first = round(1, 60, { delivered: true, parallelProjects: 3, parallelSessions: 5 });
  settle(g, first);
  assert.deepEqual(growthView(g).milestones.sort(), ['delivery','projects','sessions']);
  interact(g, { type: 'forgetCard', id: 'delivery' });
  settle(g, { ...first, published: true });
  settle(g, round(2, 61, { delivered: true, fixed: true }));
  assert.ok(!growthView(g).milestones.includes('fix'));
  settle(g, round(2, 61, { passed: true, fixed: true }));
  assert.deepEqual(growthView(g).milestones.sort(), ['delivery','fix','long','projects','publish','sessions']);
  assert.ok(!growthView(g).cards.find(c => c.id === 'delivery'));
  for (let i = 0; i < 5; i++) {
    const m = interact(g, { type: 'pet' }, clock() + i * 1000);
    assert.equal(m.motion, i === 4 ? 'shy' : 'pet');
  }
  const { xp, earned } = growthView(g);
  for (let i = 0; i < 50; i++) interact(g, { type: 'pet' }, clock(2) + i * 1000);
  assert.equal(growthView(g).xp, xp);
  assert.equal(growthView(g).earned, earned);
  assert.equal(growthView(g).bond.approach, false);
  interact(g, { type: 'pet' }, clock(3));
  assert.equal(growthView(g).bond.approach, true);
  for (let i = 3; i <= 5; i++) {
    settle(g, round(i, 0, { completedAt: clock(i), delivered: true }));
    interact(g, { type: 'feed', count: 1, expectedFed: i - 3 }, clock(i) + minute);
  }
  assert.equal(growthView(g).bond.anticipate, true);
  assert.equal(growthView(g).cards.filter(c => c.id === 'feed').length, 1);
  const h = fullDays(100);
  assert.deepEqual(growthView(h).milestones.sort(), ['days','long','rounds','tasks']);
});
