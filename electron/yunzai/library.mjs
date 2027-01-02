// Appearance belongs to this local profile. Switching a companion never touches
// the shared growth ledger, tasks, permissions or the user's chosen outfit.
import { randomUUID } from 'node:crypto';
import { CATALOG, SPECIES, MARKS, preset } from './ui/species.js';

const defaults = new Map(CATALOG.map(({ id, name }) => [id, name]));
const marks = new Set(MARKS.map(({ id }) => id));
const limit = 24;
const color = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

function nickname(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.length > 512) throw Error('请检查伙伴的昵称');
  const clean = value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  const parts = new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(clean);
  return (
    Array.from(parts, (part) => part.segment)
      .slice(0, 16)
      .join('') || fallback
  );
}

export function checkedDesign(value, hasSprite) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === 'sprite') {
      const { sprite } = value;
      if (typeof sprite !== 'string' || !/^[0-9a-f]{64}$/.test(sprite) || hasSprite?.(sprite) !== true)
        throw Error('找不到有效的本机图集，请重新导入');
      return { sprite };
    }
    const { species, body, accent, mark } = value;
    const anime = Object.hasOwn(value, 'style') && value.style === 'anime';
    if (
      keys.length === (anime ? 5 : 4) &&
      ['species', 'body', 'accent', 'mark'].every((k) => Object.hasOwn(value, k)) &&
      SPECIES.some((s) => s.id === species && (anime || !s.chibi)) &&
      marks.has(mark) &&
      color(body) &&
      color(accent)
    )
      return { species, body, accent, mark, ...(anime ? { style: 'anime' } : {}) };
  }
  throw Error('请检查伙伴的外形、颜色和印记');
}

export function spriteIds(profile) {
  return [...new Set((profile.creations ?? []).map((item) => item.design.sprite).filter(Boolean))];
}

export function companionView(profile) {
  const id = profile.companionId ?? 'cloud';
  const item = profile.creations?.find((entry) => entry.id === id);
  if (item) return item;
  const species = defaults.has(id) ? id : 'cloud';
  return { id: species, name: profile.settings.name || defaults.get(species), design: preset(species) };
}

export function renameCompanion(profile, value) {
  const current = companionView(profile);
  const name = nickname(value, defaults.get(current.id) ?? current.name);
  profile.settings.name = name;
  if (!defaults.has(current.id)) current.name = name;
}

export function changeCompanion(profile, action, hasSprite) {
  const creations = profile.creations ?? [];
  const { type, id, name, design } = action ?? {};
  const item = creations.find((entry) => entry.id === id);
  const missing = '找不到这只伙伴，请重新选择';
  function select(target, label) {
    profile.companionId = target;
    profile.settings.name = label;
  }
  switch (type) {
    case 'choose': {
      if (!item && !defaults.has(id)) throw Error(missing);
      if (item?.design.sprite) checkedDesign(item.design, hasSprite);
      const next = nickname(name, item?.name ?? defaults.get(id));
      if (item) item.name = next;
      select(id, next);
      break;
    }
    case 'create': {
      if (creations.length >= limit) throw Error('最多收藏 24 只自创伙伴，请先移除一只');
      const next = checkedDesign(design, hasSprite);
      const entry = {
        id: randomUUID(),
        name: nickname(name, defaults.get(next.species) ?? '新伙伴'),
        design: next,
      };
      creations.push(entry);
      profile.creations = creations;
      select(entry.id, entry.name);
      break;
    }
    case 'edit': {
      if (!item) throw Error(missing);
      const next = design === undefined ? item.design : checkedDesign(design, hasSprite);
      item.name = nickname(name, item.name);
      item.design = next;
      select(item.id, item.name);
      break;
    }
    case 'remove': {
      if (!item) throw Error(missing);
      profile.creations = creations.filter((entry) => entry.id !== id);
      if (id === profile.companionId) select('cloud', defaults.get('cloud'));
      // Do not keep tombstones containing a deleted name or design.
      profile.libraryEpoch = randomUUID();
      break;
    }
    default:
      throw Error('不支持的伙伴操作');
  }
}

export function libraryBackup(profile) {
  // A sprite ID alone cannot recover a local image. Never export orphan links.
  return {
    libraryEpoch: profile.libraryEpoch,
    creations: (profile.creations ?? []).filter((item) => !item.design.sprite),
  };
}

export function restoreLibrary(profile, saved) {
  if (!saved.creations || profile.libraryEpoch !== saved.libraryEpoch) return;
  const creations = profile.creations ?? [];
  // Merge missing designs; preserve the current selection, names and edits.
  for (const item of saved.creations) {
    if (creations.some((entry) => entry.id === item.id)) continue;
    if (creations.length >= limit) throw Error('恢复后自创伙伴会超过 24 只，请先整理收藏');
    creations.push({ id: item.id, name: item.name, design: checkedDesign(item.design) });
  }
  profile.creations = creations;
}
