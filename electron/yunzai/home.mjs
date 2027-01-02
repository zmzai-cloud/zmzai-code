// Coordinates are in the 900 x 504 illustration. Floor furniture always has
// an unobstructed approach from the front aisle, reached via the centre lane.
const names = ['窗下小木窝', '圆窗小屋', '双人书房', '云上露台', '星空观测室'];
const themes = {
  mail: '星星信箱',
  workshop: '蒸汽齿轮台',
  aurora: '颜料画架',
  library: '阅读书架',
  cafe: '咖啡机',
  forest: '篝火帐篷',
  ocean: '珊瑚花园',
  snow: '温泉木桶',
  train: '检票钟',
};
const keepsakes = { delivery: '首次交付', publish: '首次发布', tasks: '百次任务', days: '百日陪伴' };
const stages = [
  [
    ['bed', '软垫', 'floor', 300, 410, 140, 80],
    ['light', '星星灯', 'wall', 640, 230, 60, 80],
  ],
  [
    ['leaf', '盆栽', 'floor', 570, 400, 80, 100],
    ['shelf', '小书架', 'wall', 240, 210, 120, 80],
  ],
  [
    ['desk', '书桌', 'floor', 710, 420, 180, 90],
    ['book', '记忆本', 'table', 670, 330, 90, 48],
    ['deskLight', '台灯', 'table', 760, 330, 60, 80],
    ['calendar', '挂历', 'wall', 730, 210, 90, 100],
  ],
  [['list', '工作清单', 'wall', 130, 220, 90, 100]],
  [['scope', '观星镜', 'floor', 130, 400, 150, 170]],
];
const gifts = {
  lamp: ['lamp', '月亮夜灯', 'wall', 330, 220, 80, 80],
  hammock: ['hammock', '云朵吊床', 'floor', 140, 410, 140, 100],
};
const margins = [210, 150, 90, 40, 20];
const styles = { rug: 0, wall: 0, light: 0, shelf: 0 };
export function createHome() {
  return { theme: 'default', layouts: {} };
}

function invalid(item, all, stage) {
  const { x, y, width, height, layer } = item;
  if (![x, y].every((v) => Number.isSafeInteger(v) && v % 10 === 0)) return '请对齐摆放网格';
  const margin = margins[stage];
  if (x - width / 2 < margin || x + width / 2 > 900 - margin) return '这里超出了小屋边界';
  if (layer === 'floor') {
    if (y < 370 || y > 430) return '家具需要放在地面，前方留作走道';
    if (Math.abs(x - 450) < width / 2 + 70) return '中间要留一条路给云崽';
  } else if (layer === 'table') {
    const desk = all.find((i) => i.id === 'desk' && !i.stored);
    if (!desk || y !== desk.y - 90 || Math.abs(x - desk.x) + width / 2 > desk.width / 2)
      return '请放在书桌的桌面范围内';
  } else if (y > 290 || y - height < [160, 130, 90, 60, 40][stage]) return '这里没有足够的墙面';
  const overlap = all.find(
    (other) =>
      !other.stored &&
      other.id !== item.id &&
      other.layer === layer &&
      Math.abs(other.x - x) < (width + other.width) / 2 &&
      (layer !== 'wall' || (y > other.y - other.height && other.y > y - height))
  );
  if (overlap) return '这里已经有' + overlap.name + '了';
}

function place(item, items, stage) {
  if (!invalid(item, items, stage)) {
    item.stored = false;
    return;
  }
  const desk = items.find((i) => i.id === 'desk' && !i.stored);
  const ys =
    item.layer === 'table'
      ? desk
        ? [desk.y - 90]
        : []
      : item.layer === 'floor'
        ? [item.y]
        : Array.from({ length: 22 }, (_, i) => 80 + i * 10);
  let best = null;
  for (const y of ys)
    for (let x = 40; x < 880; x += 10) {
      const distance = (x - item.x) ** 2 + (y - item.y) ** 2;
      if (best && distance >= best.distance) continue;
      if (!invalid({ ...item, x, y }, items, stage)) best = { x, y, distance };
    }
  if (best) Object.assign(item, { x: best.x, y: best.y, stored: false });
  else item.stored = true;
}

// Ownership and dimensions are derived, never deserialised from the renderer.
export function homeView(home, growth) {
  const { stage } = growth;
  const unlocked = (growth.themes || []).filter((t) => Object.hasOwn(themes, t.id) && t.complete);
  const active = unlocked.find((t) => t.id === home.theme);
  const theme = active?.id || 'default';
  const layout = home.layouts[theme];
  const items = [];
  function add([id, name, layer, x, y, width, height], source, at = stage, special) {
    const saved = layout?.positions?.[id];
    const item = {
      id,
      name,
      layer,
      x,
      y,
      width,
      height,
      source,
      stored: false,
      flipped: false,
      canRotate: layer === 'floor' && id !== 'bed',
      theme: special || '',
    };
    if (saved) Object.assign(item, { x: saved.x, y: saved.y, stored: saved.stored, flipped: saved.flipped });
    if (!item.stored) place(item, items, saved ? stage : at);
    items.push(item);
  }
  // Give existing furniture priority over newly earned objects.
  const catalogue = [];
  if (active) catalogue.push([[theme, themes[theme], 'floor', 130, 410, 140, 140], active.name, stage, theme]);
  stages.slice(0, stage + 1).forEach((group, i) => group.forEach((tuple) => catalogue.push([tuple, names[i], i])));
  for (const gift of growth.gifts || [])
    if (gift.owned && Object.hasOwn(gifts, gift.id)) catalogue.push([gifts[gift.id], '自选礼物']);
  for (const [id, title] of Object.entries(keepsakes)) {
    if (growth.milestones?.includes(id)) catalogue.push([[id, title + '纪念画', 'wall', 550, 200, 70, 70], title]);
  }
  catalogue.sort(([a], [b]) => Number(!!layout?.positions?.[b[0]]) - Number(!!layout?.positions?.[a[0]]));
  for (const entry of catalogue) add(...entry);
  return {
    theme,
    stage,
    name: active?.name || names[stage],
    items,
    styles: { ...styles, ...layout?.styles },
    themes: [{ id: 'default', name: names[stage] }, ...unlocked.map(({ id, name }) => ({ id, name }))],
    canUndo: !!layout?.undo?.length,
  };
}

function snapshot({ styles, items }) {
  return {
    styles: { ...styles },
    positions: Object.fromEntries(items.map(({ id, x, y, stored, flipped }) => [id, { x, y, stored, flipped }])),
  };
}

export function decorate(home, action, growth) {
  const v = homeView(home, growth);
  const { type, id } = action;
  if (type === 'theme') {
    if (!v.themes.some((t) => t.id === id)) throw Error('这个主题还没有建好');
    home.theme = id;
    return;
  }
  if (action.theme && action.theme !== v.theme) throw Error('小屋已切换，请重新选择家具');
  const undo = home.layouts[v.theme]?.undo || [];
  if (type === 'undo') {
    if (!undo.length) throw Error('没有可撤销的布置');
    home.layouts[v.theme] = { ...undo.at(-1), undo: undo.slice(0, -1) };
    return;
  }
  const before = snapshot(v);
  if (type === 'style') {
    if (!Object.hasOwn(styles, id) || ![0, 1, 2].includes(action.value)) throw Error('请选择可用的装饰风格');
    v.styles[id] = action.value;
  } else {
    const item = v.items.find((i) => i.id === id);
    if (!item) throw Error('还没有这件家具');
    const children = id === 'desk' ? v.items.filter((i) => i.layer === 'table' && !i.stored) : [];
    if (type === 'restore' && item.stored) {
      if (item.layer === 'table' && !v.items.some((i) => i.id === 'desk' && !i.stored))
        throw Error('请先放回书桌');
      place(item, v.items, v.stage);
      if (item.stored) throw Error('小屋没有足够的空位，试试先收起其他家具');
    } else if (item.stored) throw Error('请先放回家具');
    else if (type === 'store') {
      if (children.length && action.confirm !== true)
        throw Error('桌面上的' + children.map((i) => i.name).join('和') + '也会一起收起');
      for (const i of [item, ...children]) i.stored = true;
    } else if (type === 'rotate' || type === 'move') {
      const oldX = item.x;
      if (type === 'rotate') {
        if (!item.canRotate) throw Error('这件家具固定朝向，不能转向');
        item.flipped = !item.flipped;
      } else {
        item.x = action.x;
        item.y = action.y;
        const error = invalid(item, v.items, v.stage);
        if (error) throw Error(error);
      }
      for (const child of children) {
        child.x = item.x + (child.x - oldX) * (type === 'rotate' ? -1 : 1);
        child.y = item.y - 90;
      }
      for (const child of children) {
        const error = invalid(child, v.items, v.stage);
        if (error) throw Error(error);
      }
    } else throw Error('不支持的家具操作');
  }
  home.layouts[v.theme] = { ...snapshot(v), undo: [...undo.slice(-19), before] };
}
