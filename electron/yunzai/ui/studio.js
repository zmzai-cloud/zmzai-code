import { CATALOG, SPECIES, MARKS, PALETTES, preset, describe } from './species.js';
import { maxSpriteBytes } from './sprite.js';
import { prepareSticker } from './sticker.js';
import { preview, pet, updateCharacters } from './character.js';

const modes = { pick: '挑选伙伴', create: '自己创造', import: '导入图片' };
const poses = { idle: '日常', working: '工作', waiting: '等你', sleep: '睡觉' };
const modesEn = { pick: 'Browse', create: 'Create', import: 'Import' };
const posesEn = { idle: 'Idle', working: 'Work', waiting: 'Wait', sleep: 'Sleep' };
const icons = {
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2a17 17 0 0 1 0 20 17 17 0 0 1 0-20Z',
  down: 'm6 9 6 6 6-6',
  pick: 'M4 5h6v6H4zM14 5h6v6h-6zM4 15h6v5H4zM14 15h6v5h-6z',
  create: 'M5 17L17 5Q19 3 21 6L8 19L3 21ZM14 8l3 3M6 3v7M2.5 6.5h7M18 14v7M14.5 17.5h7',
  import: 'M12 15V3M7 8l5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  external: 'M6 18L18 6M6 6h12v12',
  random: 'M3 6h3c5 0 7 12 12 12h3m-3-3 3 3-3 3M3 18h3c2 0 3-2 4-3m4-6c1-2 2-3 4-3h3l-3-3m0 6 3-3',
  check: 'M5 12l5 5L20 7',
  none: 'M4 20L20 4M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
  star: 'M12 2l3 6.5L22 10l-5 5 1 7-6-3-6 3 1-7-5-5 7-1.5Z',
  heart: 'M12 21C8 17 2 14 2 8a5 5 0 0 1 10-1 5 5 0 0 1 10 1c0 6-6 9-10 13Z',
  moon: 'M10 3A9.5 9.5 0 1 0 21 14 9 9 0 0 1 10 3Z',
  leaf: 'M5 18C0 5 16 6 20 3 21 17 14 22 5 18ZM3 22l11-11',
  dots: 'M4 12a1.5 1.5 0 1 1 3 0 1.5 1.5 0 1 1-3 0M11 8a1.5 1.5 0 1 1 3 0 1.5 1.5 0 1 1-3 0M17 13a1.5 1.5 0 1 1 3 0 1.5 1.5 0 1 1-3 0',
};
const icon = (id) =>
  `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[id]}"/></svg>`;
const choose = (rows) => rows[Math.floor(Math.random() * rows.length)];
const bySpecies = (id) => SPECIES.find((s) => s.id === id);
const presets = CATALOG.map((s) => ({ ...s, design: preset(s.id) }));
const editableStyles = { classic: '经典', anime: '日漫' };
const galleryStyles = { studio: '精选', pixel: '像素', wind: '手绘', ink: '插画' };
const galleryStylesEn = { studio: 'Featured', pixel: 'Pixel', wind: 'Sketch', ink: 'Ink' };
const statusText = {
  working: '我在忙，进展随时告诉你。',
  waiting: '有件事，等你点头。',
  sleep: '晚安，明天见。',
  failed: '这里卡住了，来看看吧。',
  passed: '验证通过啦！',
  review: '还有一处需要你核对。',
};
const statusTextEn = { working: 'Working on it.', waiting: 'Ready for your input.', sleep: 'Off duty.' };
const artKindsEn = {
  'pixel-dog': 'Alpine courier',
  'pixel-pilot': 'Airmail pilot',
  'pixel-garden': 'Walking greenhouse',
  'pixel-crane': 'Crane swordsman',
  'wind-dog': 'Country postman',
  'wind-pilot': 'Mapmaker',
  'wind-garden': 'Tea kettle',
  'wind-crane': 'Wandering crane',
  'ink-cat': 'Black cat',
  'ink-fox': 'Red fox',
  'ink-sound': 'Sound recordist',
  'ink-writer': 'Writer',
};
// Local to this window's picker. Names (including user nicknames) are never translated or saved on toggle.
let pickerEnglish = false;
const seriesOf = (item) => item.series || item.design.style || 'classic';

// Only explicit confirmation changes the profile. Incoming work updates can
// repaint the preview but must not replace an open file or partially typed name.
export function mountStudio(container, initial, api, leave, incoming) {
  const { esc } = api;
  const composeInChat = typeof window.yunzai?.composePet === 'function';
  const shortcut = navigator.platform.startsWith('Mac') ? '⌘ V' : 'Ctrl + V';
  let state = initial,
    mode = 'pick',
    pose = 'idle',
    selected = state.adopted ? state.companion?.id || 'cloud' : 'studio-nimbus';
  let draft = { ...preset('cloud') },
    editing = '',
    pausedCreation,
    source,
    disposed = false,
    saving = false,
    revision = 0;
  const entries = () => [...presets, ...(state.creations || [])];
  const chosen = () => entries().find((c) => c.id === selected) || presets[0];
  const adopted = state.adopted;
  let series = seriesOf(chosen());
  let more = Object.hasOwn(editableStyles, series);
  const en = () => mode === 'pick' && pickerEnglish;
  const page = (style) => presets.filter((s) => s.series === style);
  const section = document.createElement('section');
  section.className = 'yz-studio';
  const q = (selector) => section.querySelector(selector);
  const all = (selector) => section.querySelectorAll(selector);
  const buttons = (group, attr, active) =>
    Object.entries(group)
      .map(
        ([id, name]) =>
          `<button data-${attr}="${id}" aria-pressed="${active === id}">${attr === 'mode' ? icon(id) : ''}${name}</button>`,
      )
      .join('');
  section.innerHTML = `
    <div class="ys-head"><h1></h1>
      <div class="ys-switch" role="group" aria-label="伙伴来源">${buttons(modes, 'mode', mode)}</div>
      <button class="ghost" data-language>${icon('globe')}<span></span></button>
    </div>
    <div class="ys-body">
      <div class="ys-preview">
        <div class="ys-stage">
          <svg class="ys-scene" viewBox="0 0 300 284" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
            <g fill="#fff" opacity=".84"><circle cx="81" cy="55" r="3"/><circle cx="256" cy="91" r="2"/><circle cx="226" cy="66" r="3"/><circle cx="50" cy="109" r="2"/></g>
            <path d="M0 236q12-26 45-19q7-28 39-18q35 6 33 33Q135 218 155 226T212 211Q225 169 264 194Q296 174 311 211V284H0Z" fill="#fff" opacity=".35"/>
            <path d="M0 247Q30 211 78 239Q125 208 169 236Q207 222 237 238Q276 194 312 229V284H0Z" fill="#fff" opacity=".47"/>
            <path d="M59 81q2 11 11 12q-9 2-11 12q-3-10-11-12q9-2 11-12M260 76q1 7 8 9q-7 1-8 10q-2-9-8-10q7-2 8-9" fill="#ffe18c" stroke="#d18c37" stroke-width="1.5"/>
          </svg>
          <div class="ys-whisper" aria-live="polite"></div>
          ${pet({ width: 270, status: 'idle' })}
        </div>
        <div class="ys-details"><div class="ys-poses" role="group" aria-label="预览动作">${buttons(poses, 'pose', pose)}</div>
          <div class="ys-name-row"><label for="yz-name">伙伴昵称</label>
            <div class="ys-library-actions"><button class="ghost" data-edit>以它为原型创作</button><button data-remove class="ghost" hidden>删除作品</button></div>
          </div><input id="yz-name" aria-label="给我起个名字" maxlength="24" autocomplete="off" />
        </div>
      </div>
      <div class="ys-choices"></div>
    </div>
    <div class="ys-footer">
      <small></small>
      <div><button data-cancel class="ghost">${adopted ? '取消' : '以后再说'}</button>
        <button data-save data-cmd="${adopted ? 'choose' : 'adopt'}" class="primary">${adopted ? '使用伙伴' : '领养'}</button>
      </div>
    </div>`;
  container.replaceChildren(section);
  container.scrollTop = 0;
  const choices = q('.ys-choices'),
    name = q('#yz-name'),
    main = q('.ys-stage canvas');
  const setName = (label) => {
    name.value = label || '';
  };
  const selectedName = (item) =>
    adopted && item.id === state.companion?.id ? state.settings.name || item.name : item.name;
  setName(selectedName(chosen()));

  function labels() {
    const english = en();
    section.lang = english ? 'en' : 'zh-CN';
    section.toggleAttribute('data-picking', mode === 'pick');
    q('.ys-head h1').textContent = english
      ? adopted
        ? 'My companion'
        : 'Choose a companion'
      : adopted
        ? '我的伙伴'
        : '选择桌面伙伴';
    q('.ys-head .ys-switch').setAttribute('aria-label', english ? 'Source' : '伙伴来源');
    for (const b of all('[data-mode]')) b.lastChild.textContent = (english ? modesEn : modes)[b.dataset.mode];
    if (q('.ys-drawing')) q('[data-mode=import]').lastChild.textContent = '会话作品';
    const language = q('[data-language]');
    language.hidden = mode !== 'pick';
    language.title = english ? 'Picker language · 中文' : '切换挑选页语言 · English';
    language.setAttribute('aria-label', language.title);
    language.querySelector('span').textContent = english ? '中文' : 'EN';
    q('.ys-poses').setAttribute('aria-label', english ? 'Preview activity' : '预览动作');
    for (const b of all('.ys-poses button')) b.textContent = (english ? posesEn : poses)[b.dataset.pose];
    q('.ys-name-row label').textContent = english ? 'Nickname' : '伙伴昵称';
    name.setAttribute('aria-label', english ? 'Nickname' : '给我起个名字');
    q('[data-cancel]').textContent = english ? (adopted ? 'Cancel' : 'Later') : adopted ? '取消' : '以后再说';
  }

  function footerNote(active) {
    if (en()) {
      const note = adopted
        ? 'Keep your progress, stars, home and memories.'
        : 'New tasks are tracked locally after adoption.';
      if (active.original) return note + ' Unique moves, fixed look.';
      return active.art || active.sprite ? note + ' Fixed look.' : note;
    }
    if (mode === 'pick' && (active.original || active.art)) {
      const note = adopted ? '保留成长、星星、小屋和记忆。' : '领养后才在本机记录新任务。';
      return note + (active.original ? '专属动作，外观固定。' : '原画有浮动和状态徽章，不换装。');
    }
    if (!adopted) return '领养后才在本机记录新任务的进度和成果。日常陪伴不消耗模型用量。';
    return active.sprite || mode === 'import'
      ? '保留养成和小屋。图片伙伴使用自己的外观，不显示原生装扮。'
      : '更换外观和昵称，成长值、星星、小屋和工作记忆全部保留。';
  }

  function saveLabel() {
    if (en()) return adopted ? 'Use pet' : 'Adopt';
    if (!adopted) return '领养';
    if (mode === 'pick') return '使用伙伴';
    return editing ? '保存并使用' : '创建并使用';
  }

  function show() {
    const active =
      mode === 'pick' ? chosen().design : mode === 'create' ? draft : source ? {} : chosen().design;
    const spec = active.art || active.original ? chosen() : bySpecies(active.species);
    if (active.art && mode === 'pick') section.dataset.art = spec.series;
    else delete section.dataset.art;
    section.toggleAttribute('data-original', !!active.original && mode === 'pick');
    main.dataset.status = pose;
    main.hidden = mode === 'import' && !source;
    preview(main, active, mode === 'import' ? source?.sprite : null);
    labels();
    section.style.setProperty('--ys-tint', active.body || '#c5d9ff');
    const phrase = statusText[pose] || spec?.line || '今天开始，一起工作吧。';
    q('.ys-whisper').textContent = en()
      ? statusTextEn[pose] || spec?.en || artKindsEn[chosen().id] || chosen().name
      : main.hidden
        ? '选一张自己的图吧'
        : phrase;
    q('[data-save]').disabled = saving || main.hidden;
    q('[data-save]').textContent = saveLabel();
    q('.ys-footer small').textContent = footerNote(active);
    for (const b of all('[data-mode]')) b.setAttribute('aria-pressed', b.dataset.mode === mode);
    for (const b of all('[data-pose]')) b.setAttribute('aria-pressed', b.dataset.pose === pose);
    for (const b of all('[data-partner]')) b.setAttribute('aria-pressed', b.dataset.partner === selected);
    if (mode === 'create' && q('.ys-bases').dataset.series !== (draft.style || 'classic')) renderBases();
    for (const b of all('[data-style]'))
      b.setAttribute('aria-pressed', b.dataset.style === (draft.style || 'classic'));
    for (const b of all('[data-species]'))
      b.setAttribute('aria-pressed', b.dataset.species === draft.species);
    for (const b of all('[data-mark]')) b.title = spec?.chibi ? '发饰印记' : '额头印记';
    for (const b of all('[data-mark]')) b.setAttribute('aria-pressed', b.dataset.mark === draft.mark);
    for (const b of all('[data-palette]')) {
      const [, body, accent] = PALETTES[Number(b.dataset.palette)];
      b.setAttribute('aria-pressed', body === draft.body && accent === draft.accent);
    }
    for (const input of all('[data-color]')) input.value = draft[input.dataset.color];
    q('.ys-library-actions').hidden = mode !== 'pick';
    if (mode === 'pick') {
      q('[data-remove]').hidden = !!chosen().kind;
      q('[data-edit]').hidden = !!(active.sprite || active.art || active.original);
      q('[data-edit]').textContent = en()
        ? chosen().kind
          ? 'Remix'
          : 'Edit'
        : chosen().kind
          ? '以它为原型创作'
          : '编辑作品';
      q('[data-remove]').textContent = en() ? 'Delete' : '删除作品';
      revealChoice();
    }
    updateCharacters(state);
  }

  function card(item) {
    const kind = en() ? artKindsEn[item.id] : item.kind;
    const line = item.original ? (en() ? item.en : item.line) : item.art ? kind : '';
    // Keep each short Chinese clause together.
    const caption = item.original && !en() ? esc(line).replace(/([，？])/, '$1<br>') : esc(line);
    return `<button data-partner="${item.id}" title="${esc(item.name)}${kind ? ' · ' + esc(kind) : ''}">
      ${pet({ width: 112, status: 'idle', still: true, form: 'baby' })}
      <span>${esc(selectedName(item))}</span>${caption ? `<small>${caption}</small>` : ''}<i>${icon('check')}</i></button>`;
  }
  function picker() {
    const custom = state.creations || [];
    const items = page(series);
    const random = en() ? 'Surprise me' : '随机选一只';
    const grid = items[0].original ? 'ys-studio-grid' : items[0].art ? 'ys-art-grid' : '';
    choices.innerHTML = `<div class="ys-line ys-library">
        <div class="ys-switch ys-series" role="group" aria-label="${en() ? 'Collections' : '伙伴画风'}">
          ${buttons(en() ? galleryStylesEn : galleryStyles, 'series', series)}
          <button data-more-series aria-controls="ys-extra" aria-expanded="${more}">${en() ? 'More' : '更多'} ${icon('down')}</button>
        </div>
        <button class="ghost" data-random aria-label="${random}" title="${random}">${icon('random')}</button>
      </div>
      <div id="ys-extra" class="ys-switch" ${more ? '' : 'hidden'}>
        ${buttons(en() ? { classic: 'Classic', anime: 'Anime' } : editableStyles, 'series', series)}
      </div>
      <div class="ys-gallery">
        <div class="ys-grid ${grid}">${items.map(card).join('')}</div>
        ${custom.length ? `<h3>${en() ? 'My creations' : '我的创作'} <small>${custom.length} / 24</small></h3><div class="ys-grid">${custom.map(card).join('')}</div>` : ''}
      </div>`;
    const count = document.createElement('small');
    count.textContent = page('studio').length;
    q('[data-series=studio]').append(count);
    for (const b of all('[data-partner]'))
      preview(b.querySelector('canvas'), entries().find((x) => x.id === b.dataset.partner).design);
  }
  function revealChoice() {
    q('[data-partner][aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }

  function editor() {
    choices.innerHTML = `
      <div class="ys-line ys-compose-line"><h3>本地搭配</h3>
        <button class="ghost" data-random>${icon('random')} 随机搭配</button>
        ${composeInChat ? `<button class="ghost" data-compose-pet title="只带入描述，图片请在会话里粘贴并手动发送">在会话里创作 ${icon('external')}</button>` : ''}
      </div>
      <div class="ys-prompt"><input id="yz-description" aria-label="描述伙伴" autocomplete="off" maxlength="120" placeholder="薄荷绿的小龙，额头有星星"><button data-compose>搭配</button></div>
      <small data-feedback role="status">${composeInChat ? '本地按关键词搭配。会话创作请在聊天框粘图并手动发送。' : '本地匹配画风、角色、配色和印记。'}</small>
      <div class="ys-line ys-prototype"><h3>原型</h3><div class="ys-switch ys-series" role="group" aria-label="伙伴画风">${buttons(editableStyles, 'style', draft.style || 'classic')}</div></div><div class="ys-bases"></div>
      <div class="ys-line ys-paints"><h3>配色</h3>
        <label>主色 <input type="color" data-color="body"></label>
        <label>点缀 <input type="color" data-color="accent"></label></div>
      <div class="ys-colors">${PALETTES.map(([label, a, b], i) => `<button data-palette="${i}" title="${label}" aria-label="${label}" style="--a:${a};--b:${b}"></button>`).join('')}</div>
      <h3>专属印记</h3><div class="ys-marks">${MARKS.map((m) => `<button data-mark="${m.id}">${icon(m.id)}${m.name}</button>`).join('')}</div>`;
    renderBases();
  }

  function renderBases() {
    const style = draft.style || 'classic';
    const bases = q('.ys-bases');
    bases.dataset.series = style;
    bases.innerHTML = page(style)
      .map(
        (s) =>
          `<button data-species="${s.species}" aria-label="${s.kind}" title="${s.kind}">${pet({ width: 65, form: 'baby', status: 'idle', still: true })}</button>`,
      )
      .join('');
    for (const b of all('[data-species]'))
      preview(b.querySelector('canvas'), page(style).find((s) => s.species === b.dataset.species).design);
  }

  function releaseSource() {
    revision++;
    source?.sprite.image.close();
    source = null;
  }

  // Paste, file input, drag and conversation drafts share the same transient
  // source. Replacing it invalidates older reads and disables stale saves.
  function showDrawing() {
    const rows = [
      ['idle', '日常'],
      ['working', '工作中'],
      ['waiting', '等确认'],
      ['failed', '遇到阻塞'],
      ['passed', '验证通过'],
      ['review', '待核对'],
    ];
    choices.innerHTML = `
      <div class="ys-line"><h3>来自会话的伙伴</h3><button class="ghost" data-replace>换一张图片</button></div>
      <div class="ys-drawing">${rows
        .map(
          ([id, title]) =>
            `<button data-pose="${id}">${pet({ width: 120, status: id, still: true })}<span>${title}</span></button>`,
        )
        .join('')}</div>
      <div class="ys-note"><strong>试试工作时的样子</strong><p>点上面的动作切换预览。想改造型，回到原会话继续描述就好。</p>
      <strong>确认后才会保存</strong><p>伙伴与动作图保存在这台电脑上。关闭预览不会更换桌宠。</p></div>`;
    for (const canvas of all('.ys-drawing canvas')) preview(canvas, {}, source.sprite);
  }

  async function loadImage(file, label) {
    if (!file || disposed || saving) return;
    if (mode !== 'import') switchMode('import');
    else if (q('.ys-drawing')) importer();
    releaseSource();
    const current = revision;
    const message = q('[data-feedback]');
    message.textContent = '正在检查图片…';
    const suggested = file.name?.replace(/\.(webp|png|jpe?g)$/i, '').slice(0, 16);
    setName(label || (suggested && suggested !== 'image' ? suggested : '新伙伴'));
    show();
    try {
      if (file.size > maxSpriteBytes) throw Error('请使用 8 MB 以内的图片');
      const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
      if (disposed || current !== revision) return;
      const next = await prepareSticker(bytes);
      if (disposed || current !== revision || !section.isConnected) {
        next.sprite.image.close();
        return;
      }
      source = next;
      if (label && next.sprite.atlas) showDrawing();
      message.textContent = source.sprite.atlas
        ? '已识别动作图，试试切换预览动作。'
        : source.rounded
          ? '已在本机做成圆角贴纸。保留原背景，未使用 AI 抠图。'
          : source.resized
            ? '已等比缩小透明图片，可切换动作预览。'
            : '已识别透明图片，可切换动作预览。';
    } catch (err) {
      if (disposed || current !== revision) return;
      message.textContent = err.message || '图片不可用，请换一张';
    }
    show();
  }

  function onPaste(e) {
    if (!section.isConnected) return dispose();
    if (disposed || saving || e.defaultPrevented || !e.clipboardData) return;
    if (e.target !== document && e.target !== document.body && !container.contains(e.target)) return;
    const image = Array.from(e.clipboardData.files).find((file) => file.type.startsWith('image/'));
    if (!image) return;
    e.preventDefault();
    void loadImage(image);
  }

  function importer() {
    choices.innerHTML = `<h3>从自己的素材开始</h3>
      <div class="ys-drop"><input type="file" hidden accept="image/png,image/webp,image/jpeg,.png,.webp,.jpg,.jpeg">
        ${icon('import')}<strong>拖入图片，或按 <kbd>${shortcut}</kbd> 粘贴</strong>
        <small>PNG、JPG、WebP · 每张最多 8 MB</small>
        <button data-file>选择图片</button>
      </div><p role="status" data-feedback></p>
      <div class="ys-note"><strong>照片与透明图片</strong><p>照片保留背景，本地裁成圆角贴纸。透明图片保留轮廓，过大的素材将等比缩小。</p>
      <strong>Codex 动作图</strong><p>选择自己的 spritesheet.webp 或 PNG。支持 1536 × 2288 和 1536 × 1872 两种尺寸。</p></div>
      <small>确认后仅保存到此账号的本机目录。图片不随备份导出，请保留原图。</small>`;
    const drop = q('.ys-drop'),
      file = q('input[type=file]');
    file.onchange = () => {
      void loadImage(file.files[0]);
      file.value = '';
    };
    drop.ondragover = (e) => {
      e.preventDefault();
      drop.classList.add('dragover');
    };
    drop.ondragleave = () => drop.classList.remove('dragover');
    drop.ondrop = (e) => {
      e.preventDefault();
      drop.classList.remove('dragover');
      void loadImage(e.dataTransfer.files[0]);
    };
  }

  function switchMode(next, edit = false) {
    if (mode === next) return;
    if (mode === 'create' && next === 'import') {
      // Pasting a reference image must not erase a prompt or turn an edit into a new creation.
      pausedCreation = {
        editing,
        name: name.value,
        text: q('#yz-description').value,
        feedback: q('[data-feedback]').textContent,
      };
    }
    releaseSource();
    mode = next;
    if (!Object.hasOwn(poses, pose)) pose = 'idle';
    editing = edit && !chosen().kind ? selected : '';
    if (mode === 'pick') {
      pausedCreation = undefined;
      setName(selectedName(chosen()));
      picker();
    }
    if (mode === 'create') {
      if (pausedCreation) {
        editing = pausedCreation.editing;
        setName(pausedCreation.name);
        editor();
        q('#yz-description').value = pausedCreation.text;
        q('[data-feedback]').textContent = pausedCreation.feedback;
        pausedCreation = undefined;
      } else {
        const design = chosen().design;
        draft = design.sprite || design.art || design.original ? preset('cloud') : { ...design };
        setName(editing ? chosen().name : '');
        editor();
      }
    }
    if (mode === 'import') {
      setName('');
      importer();
    }
    name.placeholder = mode === 'pick' ? selectedName(chosen()) : '给新伙伴起个名字';
    choices.scrollTop = 0;
    container.scrollTop = 0;
    show();
    q('[data-mode=' + mode + ']').focus({ preventScroll: true });
  }
  function pick(item) {
    selected = item.id;
    setName(selectedName(item));
    name.placeholder = selectedName(item);
  }
  function compose() {
    const match = describe(q('#yz-description').value, draft);
    q('[data-feedback]').textContent = match
      ? '已按关键词搭配，可继续调整。'
      : '试试「薄荷绿的小龙，额头有星星」。';
    if (match) draft = match;
    show();
  }
  function dispose() {
    disposed = true;
    document.removeEventListener('paste', onPaste);
    releaseSource();
  }
  function done() {
    if (disposed) return;
    dispose();
    leave();
  }
  async function save() {
    const label = name.value.trim();
    const choice = mode === 'pick' ? { companionId: selected } : mode === 'create' ? { design: draft } : {};
    const action =
      mode === 'pick'
        ? { type: 'choose', id: selected }
        : { type: editing ? 'edit' : 'create', id: editing, design: choice.design };
    const command = adopted
      ? { type: 'companion', action: { ...action, name: label } }
      : { type: 'adopt', ...choice, name: label };
    if (mode === 'import') {
      if (!source) return;
      command.imageBytes = source.bytes;
    }
    saving = true;
    section.inert = true;
    try {
      await api.act(command);
      done();
    } finally {
      saving = false;
      section.inert = false;
    }
  }

  section.oninput = (e) => {
    const key = e.target.dataset.color;
    if (key) {
      draft[key] = e.target.value;
      show();
    }
  };
  section.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter' && e.target.id === 'yz-description') {
      e.preventDefault();
      compose();
    }
    if (e.key === 'Escape' && mode !== 'pick') {
      e.preventDefault();
      if (mode === 'import' && pausedCreation) {
        switchMode('create');
        q('#yz-description').focus({ preventScroll: true });
      } else switchMode('pick');
    }
  };
  section.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b || saving || disposed) return;
    const d = b.dataset;
    try {
      if (d.mode) return switchMode(d.mode);
      if ('language' in d) {
        pickerEnglish = !pickerEnglish;
        picker();
        show();
        return;
      }
      if ('moreSeries' in d) {
        more = !more;
        b.setAttribute('aria-expanded', more);
        q('#ys-extra').hidden = !more;
        revealChoice();
        return;
      }
      if ('cancel' in d) return adopted ? done() : await api.act({ type: 'skip' });
      if ('save' in d) return await save();
      if ('edit' in d) return switchMode('create', true);
      if ('compose' in d) return compose();
      if ('composePet' in d) {
        b.disabled = true;
        try {
          await window.yunzai.composePet(q('#yz-description').value);
        } finally {
          b.disabled = false;
        }
        return;
      }
      if ('replace' in d) {
        releaseSource();
        importer();
        setName('');
        show();
        return;
      }
      if ('file' in d) return q('input[type=file]').click();
      if ('remove' in d) {
        const item = chosen();
        const current = item.id === state.companion.id;
        const message = en()
          ? `Delete “${item.name}”? ${current ? 'Your pet will switch back to Yun. ' : ''}Your progress, stars and home will stay.`
          : `删除「${item.name}」？${current ? '桌宠会换回云崽。' : ''}成长、星星和小屋不变。`;
        if (item.kind || !confirm(message)) return;
        const reply = await api.act({ type: 'companion', action: { type: 'remove', id: item.id } });
        state = reply;
        pick(reply.companion);
        series = seriesOf(chosen());
        more = Object.hasOwn(editableStyles, series);
        picker();
        q('[data-series=' + series + ']').focus({ preventScroll: true });
      }
      if (d.partner) pick(entries().find((c) => c.id === d.partner));
      if (d.pose) pose = d.pose;
      if (d.series && d.series !== series) {
        const before = chosen();
        series = d.series;
        more = Object.hasOwn(editableStyles, series);
        const list = page(series);
        pick(
          (before.kind && before.id !== 'cloud' && list.find((s) => s.species === before.species)) || list[0],
        );
        picker();
        q('[data-series=' + series + ']').focus({ preventScroll: true });
      }
      if (d.style === 'anime') draft.style = 'anime';
      if (d.style === 'classic') {
        if (bySpecies(draft.species).chibi) draft = { ...preset('cloud'), mark: draft.mark };
        delete draft.style;
      }
      if (d.species)
        draft = {
          ...page(draft.style || 'classic').find((s) => s.species === d.species).design,
          mark: draft.mark,
        };
      if (d.mark) draft.mark = d.mark;
      if (d.palette) [draft.body, draft.accent] = PALETTES[Number(d.palette)].slice(1, 3);
      if ('random' in d) {
        if (mode === 'pick') pick(choose(page(series).filter((s) => s.id !== selected)));
        else {
          draft = preset(choose(page(draft.style || 'classic')).id);
          [draft.body, draft.accent] = choose(PALETTES).slice(1, 3);
          draft.mark = choose(MARKS).id;
        }
      }
      show();
    } catch (err) {
      api.toast(err.message);
    }
  };
  document.addEventListener('paste', onPaste);
  if (incoming?.bytes instanceof Uint8Array) {
    const label = incoming.name || incoming.fileName?.replace(/\.(webp|png|jpe?g)$/i, '').slice(0, 16);
    void loadImage(incoming.bytes, label);
  } else if (incoming?.design) {
    switchMode('create');
    draft = { ...incoming.design };
    setName(incoming.name);
    q('[data-feedback]').textContent = '已载入会话草稿，可继续调整。确认后才会保存。';
    show();
  } else {
    picker();
    show();
  }
  return {
    dispose,
    preview(draft) {
      if (saving || disposed) return;
      if (source && !confirm('替换当前未保存的图片预览？')) return;
      return loadImage(draft.bytes, draft.name);
    },
    update(next) {
      state = next;
    },
    cancel() {
      if (!saving) done();
    },
  };
}
