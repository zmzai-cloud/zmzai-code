const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { handoffDraft, installLightHandoff } = require('./light-handoff.cjs');
const { zmSections, zmIcon, zmMenu, zmNavigate, useZMSettingsNav, registerZMSettings, ZMZAISettings } = require('./zmzai-settings.cjs');
const { buildZMZAITheme } = require('../zmzai-theme.mjs');
const { patchArtifactShareMenu } = require('./artifact-share-menu.cjs');
const { zmWelcome } = require('./welcome.cjs');
const { patchChatCode, patchFenceRenderer, patchCodeFont } = require('./chat-code.cjs');
const { ZMConversationSettings } = require('./conversation-settings.cjs');
const { patchModelRefreshMenu } = require('./model-refresh-menu.cjs');
const { commandSummary } = require('@zmzai/go-bridge/lib/receipt.mjs');
const { patchTaskReceipt } = require('./task-receipt.cjs');
const { patchTaskCenter } = require('./task-center.cjs');
const { patchHistoryFeedback } = require('./history-feedback.cjs');
const { patchSearchHost, patchHistoryJump } = require('./history-jump.cjs');
const { patchNativeQueue } = require('./native-queue.cjs');
const { patchSuggestedReply } = require('./suggested-reply.cjs');
const { lockLiveShare } = require('./liveshare-lockdown.cjs');

function brandWebEntry(dist) {
  const entry = path.join(dist, 'index.html');
  const stylesheet = '<link rel="stylesheet" href="./zmzai-theme.css">';
  const starters = '<script defer src="./zmzai-starters.js"></script>';
  const conversation = '<script defer src="./zm-conversation.js"></script>';
  let html = fs.readFileSync(entry, 'utf8');
  if (!html.includes('</head>')) throw Error('Web 入口缺少 head，无法加载品牌主题');
  if (!html.includes(stylesheet)) html = html.replace('</head>', stylesheet + '\n  </head>');
  if (!html.includes(starters)) html = html.replace('</head>', starters + '\n  </head>');
  if (!html.includes(conversation)) html = html.replace('</head>', conversation + '\n  </head>');
  fs.copyFileSync(path.join(__dirname, 'zm-conversation.js'), path.join(dist, 'zm-conversation.js'));
  const mermaid = path.join(__dirname, '../node_modules/mermaid');
  // Opaque sandbox origins cannot fetch authenticated workbench assets.
  // Bundle both scripts with a hash-only CSP so the frame needs no network access.
  const scripts = [path.join(mermaid, 'dist/mermaid.min.js'), path.join(__dirname, 'zm-render.js')]
    .map(file => fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').replace(/<\/script/gi, '<\\/script'));
  const hashes = scripts.map(s => "'sha256-" + require('node:crypto').createHash('sha256').update(s).digest('base64') + "'");
  const frame = fs.readFileSync(path.join(__dirname, 'zm-render.html'), 'utf8')
    .replace("'self'", hashes.join(' ')) + scripts.map(s => '<script>' + s + '</script>').join('\n');
  fs.writeFileSync(path.join(dist, 'zm-render.html'), frame);
  fs.copyFileSync(path.join(mermaid, 'LICENSE'), path.join(dist, 'zm-mermaid-LICENSE.txt'));
  fs.copyFileSync(path.join(__dirname, 'task-starters.js'), path.join(dist, 'zmzai-starters.js'));
  html = html.replace('<html lang="en">', '<html lang="zh-CN">')
    .replace(/<title>[^<]*<\/title>/, '<title>ZMZAI Code</title>')
    .replace(/(<meta name="apple-mobile-web-app-title" content=")[^"]+/, '$1ZMZAI Code')
    .replace(/(<link rel="apple-touch-icon" href=")[^"]+/, '$1./zmzai-icon.png')
    .replace(/(<link rel="icon") type="image\/svg\+xml" href="\.\/favicon(?:-dark)?\.svg"/g,
      '$1 type="image/png" href="./zmzai-icon.png"');
  fs.writeFileSync(entry, html);
  fs.writeFileSync(path.join(dist, 'zmzai-theme.css'), buildZMZAITheme());
  fs.copyFileSync(path.join(__dirname, '../assets/icon-mac.png'), path.join(dist, 'zmzai-icon.png'));
  const manifestFile = path.join(dist, 'manifest.webmanifest');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.name = manifest.short_name = 'ZMZAI Code';
  manifest.icons = [{ src: './zmzai-icon.png', sizes: '1024x1024', type: 'image/png', purpose: 'any maskable' }];
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
}

const sourceVersion = require('../package.json').version;
const zhLabels = new Map(Object.entries({
  welcomeTitle: '欢迎使用 ZMZAI Code',
  'project.field.foldersHint': '新会话从主目录开始。已有会话保留原工作目录，下一轮会使用更新后的目录列表。',
  'chat.deepDiving': '正在执行',
  'chat.deepDivingFor': '正在执行 · {duration}',
  'message.contextInjection': '载入上下文',
  'message.turnProcess.worked': '本轮结束',
  'message.turnProcess.took': '用时 ',
  'message.turnProcess.failed': '本轮失败，请检查执行记录',
  'message.turnProcess.subagents.one': '{count} 个子任务',
  'message.turnProcess.subagents.other': '{count} 个子任务',
  'message.failure.accountSignedOut': '账号已退出，本轮任务已停止。',
  'message.failure.accountSignInRequired': '请重新登录并确认模型访问权限。',
  'message.failure.auth': '模型认证失败，请检查登录状态或模型密钥。',
  'message.failure.interrupted': '工作台意外关闭，本轮已中断。请先检查文件改动与后台任务，再继续执行。',
  'message.failure.quota': '当前模型额度不足，请检查账号余额或切换模型。',
  'message.retry.scheduled': '等待自动重试',
  'message.retry.status': '{label}（{retry}/{maximum}） · {seconds} 秒',
  'message.stopped': '已停止，可发送新指令继续',
  'message.turnError': '本轮执行失败，请检查下方原因后重试',
  'input.continue': '继续执行',
  'placeholder.default': '继续对话，@ 引用文件，/ 查看命令',
  'placeholder.hero': '描述任务，@ 引用文件，/ 查看命令',
  'menu.effort': '推理强度',
  'menu.aria': '模型与推理强度',
  'trigger.ariaEffort': '选择模型，当前 {model}，推理强度 {effort}',
  'row.inspect': '查看调用详情',
  'stats.dialog.ttft': '平均首字响应时间（TTFT）',
  'stats.dialog.speed': '每秒输出 Token（TPS）',
  'message.unknownSurface': '未识别的界面事件 {type}',
  'shortcut.complementary': '切换排队或插话发送',
}));

// These pure formatters are embedded at build time. They never receive chat
// contents, edit model IDs, or dispatch an action on the user's behalf.
function effortName(id, label, chinese) {
  if (!chinese) return label;
  const names = { off: '关闭', none: '关闭', minimal: '最小', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高' };
  const key = String(id).toLowerCase();
  return Object.hasOwn(names, key) ? names[key] : label;
}

// Injected into the workspace module, where React and the native menu hook live.
// Some desktop gestures deliver button 2 down/up without a contextmenu event.
// Let the normal event win on either side of mouseup, then reuse the row's More button.
function useSessionMenu(useContextMenu) {
  const { getTriggerProps } = useContextMenu();
  const press = react.useRef(null);
  return (target, handlers, opener) => {
    const bindings = getTriggerProps(target, handlers, opener);
    if (!target) return bindings;
    return {
      ...bindings,
      onMouseDown(event) {
        press.current = event.button === 2 ? { x: event.clientX, y: event.clientY } : null;
      },
      onContextMenu(event) {
        if (!event.defaultPrevented) press.current = null;
        bindings.onContextMenu(event);
      },
      onMouseUp(event) {
        const start = press.current;
        if (!start || event.button !== 2 || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
        const row = event.currentTarget;
        setTimeout(() => {
          if (press.current !== start || !row.isConnected || !row.matches(':hover')) return;
          press.current = null;
          row.querySelector('[data-context-menu-trigger]')?.click();
        }, 80);
      },
    };
  };
}

function interactionLabel(pending, paused, zh) {
  if (paused) return zh ? '连接中断，等待恢复' : 'Reconnecting…';
  if (pending === 'approval') return zh ? '等待审批' : 'Waiting for approval';
  if (pending === 'plan-review') return zh ? '等待确认计划' : 'Waiting for plan review';
  if (pending === 'question') return zh ? '等待回答' : 'Waiting for your answer';
}

// Scope every integration point to one component of the pinned client. Fail
// the build on upstream drift rather than silently changing unrelated code.
function customizeWorkbench(name, source, { required = true, appVersion = sourceVersion } = {}) {
  const tag = '/* zmzai-code:workbench */';
  // A delimited block lets prepare-web update the injected code on every run.
  function injectSettings(code, anchor, functions) {
    const start = '/* zmzai-code:settings-start */', end = '/* zmzai-code:settings-end */';
    if (code.includes(start)) {
      const i = code.indexOf(start), j = code.indexOf(end, i);
      if (j < 0) throw Error('设置组件标记不完整');
      code = code.slice(0, i) + code.slice(j + end.length);
    }
    if (required && !code.includes(anchor)) throw Error('工作台设置接口发生变化');
    return code.replace(anchor, () => start + functions.join('\n') + end + anchor);
  }
  if (name === 'dsh-client-ui-settings-general') {
    const field = /t\(`general\.currentVersion`,\{version(?::`[\w.+-]+`)?\}\)/g;
    if (required && source.match(field)?.length !== 1) throw Error('无法确认工作台版本栏');
    let result = source.replace(field, () => 't(`general.currentVersion`,{version:`' + appVersion + '`})');
    // Remove the earlier single-page integration on existing developer installs.
    result = result.replace(/function ZMZAISettings\(\) \{[\s\S]*?;function GeneralSection\(/, 'function GeneralSection(')
      .replace('window.zmzaiSettings&&(0,react_jsx_runtime.jsx)(ZMZAISettings,{}),groups.map(', 'groups.map(');
    const anchor = ',GeneralSection));';
    if (required && !result.includes(anchor)) throw Error('工作台设置接口发生变化');
    if (!result.includes(anchor + 'registerZMSettings(ctx);')) result = result.replace(anchor, anchor + 'registerZMSettings(ctx);');
    // Keep registration order, the native modal focus trap and the original
    // row renderer. Filter the navigation only, never the settings outlets.
    if (!result.includes('const zmNav=useZMSettingsNav(rows,onSelect);')) {
      const hooks = [
        ['function SettingsPanel({rows,renderSlot,renderFactorySlot,activeId,onSelect,onClose}){', 'const zmNav=useZMSettingsNav(rows,onSelect);'],
        ['className:SettingsRoot_module_css_default.options,', '"data-zm-page":active,'],
        ['className:clsx(SettingsRoot_module_css_default.navCell,row.id===active&&SettingsRoot_module_css_default.active),', '"data-zm-section":row.id,'],
      ];
      const nav = 'className:SettingsRoot_module_css_default.navList,children:rows.map(row=>';
      if ([nav, ...hooks.map(([pattern]) => pattern)].every(pattern => result.split(pattern).length === 2)) {
        for (const [from, extra] of hooks) result = result.replace(from, from + extra);
        result = result.replace(nav, nav.replace('rows.map(row=>', 'zmNav((row,onSelect)=>'));
      } else if (required) throw Error('设置导航接口发生变化');
    }
    return injectSettings(result, 'function GeneralSection(', [zmSections, zmIcon, useZMSettingsNav, registerZMSettings, ZMZAISettings, ZMConversationSettings]);
  }
  const userIcon = '(0,react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives_client.IconUserOutlineRegular,{size:14})';
  function accountMenu(code) {
    if (name !== 'dsh-client-ui-settings-account') return code;
    const anchor = 'function AccountMenu(';
    if (required && !code.includes(anchor)) throw Error('工作台菜单接口发生变化');
    if (!code.includes('/* zmzai-code:settings-start */')) {
      // Normalize the previous desktop-specific branches, keeping the original
      // web actions and provider-session sign out intact.
      const before = 'items:[{id:`settings`', after = '...signedIn?[{id:`signout`';
      const contact = '{id:`contact`,label:t(`contactUs`),icon:(0,react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives_client.IconPaperPlaneOutlineRegular,{size:14})}';
      code = code.replace(/,\.\.\.\(window.zmzaiAccount\?\[\]:\[.*?\]\),\.\.\.window.zmzaiAccount\?.*?:signedIn\?\[\{id:`signout`/, ',' + contact + ',' + after)
        .replace(/\.\.\.window.zmzaiAccount\?.*?:signedIn\?\[\{id:`signout`/, after)
        .replace(/else if\((?:id===`usage`|\[`usage`).*?else if\(id===`contact`/, 'else if(id===`contact`')
        .replace(/\(0,react.useEffect\)\(\(\)=>\{const open=\(\)=>openSettings\([^)]*\);window.addEventListener\(`zmzai-open-settings`.*?\},\[openSettings\]\);/, '');
      const hook = '(0,react.useEffect)(()=>{const open=e=>{setOpen(false);zmNavigate(openSettings,e.detail)};window.addEventListener(`zmzai-open-settings`,open);return()=>window.removeEventListener(`zmzai-open-settings`,open)},[openSettings]);';
      const select = 'const selectMenuItem=(0,react.useCallback)(id=>{';
      const list = 'listClassName:signedIn?';
      if (required && ![before, after, select, list, 'const closeMenu='].every(key => code.includes(key))) throw Error('工作台菜单接口发生变化');
      code = code.replace('const closeMenu=', hook + 'const closeMenu=')
        .replace(select, select + 'if(window.zmzaiSettings){setOpen(false);trigger.current?.focus();zmNavigate(openSettings,id);return}')
        .replace(list, 'listClassName:window.zmzaiSettings?`zm-account-menu`:signedIn?')
        .replace(before, 'items:window.zmzaiSettings?zmMenu(trigger,settingsShortcut):[{id:`settings`');
    }
    return injectSettings(code, anchor, [zmSections, zmIcon, zmMenu, zmNavigate]);
  }
  let output = source;
  function edit(from, to) {
    if (!output.includes(from) || output.indexOf(from) !== output.lastIndexOf(from)) {
      if (required) throw Error('工作台接口发生变化，请检查 ' + name + ' 中的 ' + from.slice(0, 42));
      return;
    }
    output = output.replace(from, () => to);
  }
  if (['dsh-client-ui-workspace', 'dsh-client-ui-conversation'].includes(name) && !output.includes('/* zmzai-code:projectless */')) {
    const translations = [
      ['选择工作区', '搜索工作区', '不在项目中工作'],
      ['Choose workspace', 'Search workspaces', 'Work outside a project'],
      ['ワークスペースを選択', 'ワークスペースを検索', 'プロジェクト外で作業'],
      ['Elige espacio de trabajo', 'Buscar espacios de trabajo', 'Trabajar fuera de un proyecto'],
      ['Choisir un espace de travail', 'Rechercher des espaces de travail', 'Travailler hors projet'],
      ['Wählen Sie einen Arbeitsbereich', 'Arbeitsbereiche suchen', 'Außerhalb eines Projekts arbeiten'],
      ['Выбрать рабочее пространство', 'Поиск рабочих пространств', 'Работать вне проекта'],
      ['Escolha o espaço de trabalho', 'Buscar espaços de trabalho', 'Trabalhar fora de um projeto'],
    ];
    const workspace = name === 'dsh-client-ui-workspace';
    for (const [choose, search, label] of translations) {
      const key = workspace ? 'picker.search' : 'hero.chooseWorkspace';
      const entry = '"' + key + '":`' + (workspace ? search : choose) + '`,';
      edit(entry, entry + '"zm.outside":' + JSON.stringify(label) + ',');
    }
    const marker = '/* zmzai-code:projectless */';
    if (workspace) {
      // 只扩展首页，侧栏添加目录和自动化任务仍然使用原来的选择器。
      edit('function surfaceFlow({t,open,', marker + 'function surfaceFlow({zmHero,t,open,');
      edit('return surfaceFlow(props,owner=>renderSlot(`conversation.hero.workspace.directoryFlow`',
        'return surfaceFlow({...props,zmHero:true},owner=>renderSlot(`conversation.hero.workspace.directoryFlow`');
      edit('WorkspacePickFlow,{t,open,anchorRef,useWorkspaces,', 'WorkspacePickFlow,{zmHero,t,open,anchorRef,useWorkspaces,');
      edit('function WorkspacePickFlow({t,open,', 'function WorkspacePickFlow({zmHero,t,open,');
      edit('const workspaces=workspaceSnapshot.items;const showSearch=',
        'const outside=zmHero&&workspaceSnapshot.items.find(w=>w.zmOutside);' +
        'const workspaces=(0,react.useMemo)(()=>outside?workspaceSnapshot.items.filter(w=>w!==outside):workspaceSnapshot.items,[outside,workspaceSnapshot.items]);const showSearch=');
      edit('const showSearch=!addOnly&&workspaces.length>1;', 'const showSearch=!addOnly&&workspaces.length>(zmHero?0:1);');
      edit('open:open&&!addIsTheOnlyEntry&&!menuIsEmpty,anchor:null,', 'open:open&&!addIsTheOnlyEntry&&!menuIsEmpty,minWidthFromAnchor:zmHero,anchor:null,');
      edit('const pinAdd=!addOnly&&workspaces.length>0;',
        'if(zmHero)addEntries.push({id:outside?.workspaceId??"zm:outside",label:t(`zm.outside`),icon:(0,react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives_client.IconCloseOutlineRegular,{size:16}),disabled:flowBusy});' +
        'const pinAdd=!addOnly&&workspaces.length>0;');
      edit('const addIsTheOnlyEntry=!pinAdd&&', 'const addIsTheOnlyEntry=!zmHero&&!pinAdd&&');
      // 默认目录不存在时，在原导航的取消边界内解析，避免慢请求覆盖后选的项目。
      edit('try{sessionId=await this.connectBlank(workspaceId,reuse)}',
        'try{if(workspaceId==="zm:outside"){const prepared=await this.workspaces.initializeDefault(navigation);if(navigation.aborted)return;workspaceId=prepared.workspaceId}sessionId=await this.connectBlank(workspaceId,reuse)}');
      edit('if(target===void 0&&workspaces.items.length===0&&sessions.ids.length===0)', 'if(target===void 0)');
      edit('if(summary!==void 0&&(!summary.blank||workspace===void 0))', 'if(summary!==void 0&&!summary.blank)');
      edit('let target=workspace?.workspaceId??recentWorkspace(workspaces.items,sessions.byId);',
        'let target=workspace?.workspaceId??(summary?void 0:recentWorkspace(workspaces.items,sessions.byId));');
      edit('previous?.release();this.ctx.layout.selectPanel(null)}',
        'previous?.release();this.ctx.layout.selectPanel(null);void this.openWorkspace("zm:outside").catch(()=>{})}');
    }
    if (name === 'dsh-client-ui-conversation') {
      // 移除当前空白会话所属的项目时，原会话仍存在，不能只监听 sessionId 为空。
      edit('const inert=sessionId===void 0||hero&&chipTitle===void 0;',
        'const orphan=props.variant==="main"&&hero&&sessionId!==void 0&&workspaces.phase==="ready"&&!sessionWorkspace&&!pendingWorkspaceId;' +
        '(0,react.useEffect)(()=>{if(orphan)void props.onWorkspaceSelected("zm:outside",moveDraft).catch(()=>{})},[orphan,sessionId]);' +
        'const inert=sessionId===void 0||hero&&chipTitle===void 0;');
      edit('const chipTitle=storedChipTitle===void 0?', marker +
        'const chipTitle=(pendingWorkspace??sessionWorkspace)?.zmOutside?t(`zm.outside`):storedChipTitle===void 0?');
    }
  }
  // Also upgrade an already branded workspace from an earlier prepare-web run.
  if (name === 'dsh-client-ui-workspace' && !output.includes('zmzai-code:light-handoff')) {
    const anchor = 'const forkInjected=()=>({forkSession:';
    edit(anchor, `(${installLightHandoff})(ctx,uiWorkspace,notify,${handoffDraft});` + anchor);
  }
  if (name === 'dsh-client-ui-workspace') output = patchTaskCenter(output, required);
  if (name === 'dsh-client-ui-workspace') output = patchHistoryFeedback(output, required);
  if (name === 'dsh-client-ui-workspace' || name === 'dsh-client-ui-chat') output = patchHistoryJump(name, output, required);
  if (name === 'dsh-client-ui-brand-official' && !output.includes('/* zmzai-code:plain-frame */')) {
    // Unregister the animated canvas at build time. The host still renders the
    // scroll body and any other frame providers, including embedded views.
    edit('ctx.slots.inject(`conversation.hero.frame`,()=>ctx.slots.register({name:`conversation.hero.frame`,id:`pixel-whale`},PixelWhale));',
      '/* zmzai-code:plain-frame */');
  }
  if (name === 'dsh-client-ui-conversation') {
    output = patchNativeQueue(output);
    output = patchSuggestedReply(output, required);
    // Use the native workspace picker as the title. Keep explicit headlines
    // from embedded surfaces and leave the editor and its slot order intact.
    const heading = 'hero&&(props.variant===`embedded`||props.headline!==void 0)&&(0,react_jsx_runtime.jsx)(HeroShell,';
    if (!output.includes(heading)) edit('hero&&(0,react_jsx_runtime.jsx)(HeroShell,', heading);
  }
  if (name === 'dsh-client-ui-model-selection') output = patchModelRefreshMenu(output, required);
  if (name === 'dsh-client-ui-tool') {
    // Refresh the earlier inline summary too on an already prepared install.
    if (source.includes(tag)) {
      const previous = output.match(/\(function commandSummary\([\s\S]*?\n\}\)\(terminal\?\.card,state\)/);
      if (previous) edit(previous[0], '(' + commandSummary + ')(terminal?.card,state)');
      else if (required) throw Error('工作台测试摘要接口发生变化');
    }
    output = patchTaskReceipt(output, required, commandSummary);
  }
  if (name === 'dsh-client-ui-chat') output = patchChatCode(output, required);
  if (name === 'dsh-client-ui-chat' && !output.includes('"data-zm-waiting":')) {
    // Subscribe to the same per-session status as the composer. An approval in
    // a background session must not pause the clock or label in this chat.
    edit('function ChatFlow({entries,', 'function ChatFlow({sessionId,useSessionStatus,entries,');
    edit('const holding=!running&&latestTurnOpen;',
      'const holding=!running&&latestTurnOpen;const pending=useSessionStatus(s=>s.get(sessionId)?.pendingInteraction?.kind);');
    edit('RunningStatus,{startTime:runningStartTime,paused:disconnected,',
      'RunningStatus,{pending,startTime:pending?void 0:runningStartTime,paused:disconnected,');
    edit('function RunningStatus({startTime,paused,holding=false,t}){',
      'function RunningStatus({pending,startTime,paused,holding=false,t}){const waiting=(' + interactionLabel + ')(pending,paused,t(`view.chat`)===`对话`);');
    edit('"data-holding":holding?``:void 0,"aria-hidden":holding||void 0,children:[holding?null:',
      '"data-zm-waiting":pending,"data-holding":holding?``:void 0,"aria-hidden":holding||void 0,children:[holding?null:');
    edit('"aria-atomic":`true`,children:t(`chat.deepDiving`)', '"aria-atomic":`true`,children:waiting??t(`chat.deepDiving`)');
    edit('TextShimmer,{active:!holding,className:ChatView_module_css_default.runningText,',
      'TextShimmer,{active:!holding&&!waiting,className:ChatView_module_css_default.runningText,');
    edit('ChatView_module_css_default.runningText,children:label', 'ChatView_module_css_default.runningText,children:waiting??label');
  }
  if (name === 'dsh-client-ui-settings-models') {
    const header = 'title:t(`welcomeTitle`),focusTitle:true,children:[';
    const guide = 'zmWelcome(react_jsx_runtime,t(`welcomeTitle`)),';
    if (!output.includes(header + guide)) {
      edit(header, header + guide);
      edit('className:WelcomeNotice_module_css_default.copy,', '"data-zm-welcome":true,');
    }
    output = injectSettings(output, 'function WelcomeNotice(', [zmWelcome]);
  }
  if (source.includes(tag)) return accountMenu(output);
  if (name === 'dsh-client-ui-workspace') {
    // Search results originally only exposed an unarchive button. Share the
    // session target and factory so access checks and active-task prompts match.
    edit('const{getTriggerProps}=useContextMenu();const row=node;',
      'const getTriggerProps=useSessionMenu(useContextMenu);const row=node;');
    for (const component of ['SearchResults', 'SearchResultItem']) {
      const props = 'useContextMenu,renderFactorySlot,';
      edit('jsx)(' + component + ',{', 'jsx)(' + component + ',{' + props);
      edit('function ' + component + '({', 'function ' + component + '({' + props);
    }
    edit('const selected=result.id===currentId;',
      'const getTriggerProps=useSessionMenu(useContextMenu),opener=react.useId(),target={kind:`session`,value:{sessionId:result.id,displayTitle:result.title}};const selected=result.id===currentId;');
    edit('onClick:()=>{onOpen(result.id)},children:',
      '...getTriggerProps(target,{onKeyDown:e=>{if(e.target===e.currentTarget&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!e.metaKey&&(e.key===`Enter`||e.key===` `)){e.preventDefault();onOpen(result.id)}}},opener),onClick:()=>{onOpen(result.id)},children:');
    const actions = '(`span`,{className:Rows_module_css_default.rowActions,children:';
    const more = 'renderFactorySlot(`contextMenu.button`,{target,label:t(`actions.session.aria`,{name:result.title||t(`session.untitled`)}),size:`row`,opener})';
    edit('result.archived&&canUnarchive&&(0,react_jsx_runtime.jsx)' + actions,
      '(0,react_jsx_runtime.jsxs)' + actions + '[' + more + ',result.archived&&canUnarchive&&');
    edit('IconUnarchiveOutlineRegular,{size:14})})})})]})',
      'IconUnarchiveOutlineRegular,{size:14})})})]})]})');
    edit('function SearchResultItem(', useSessionMenu.toString() + '\nfunction SearchResultItem(');
  }
  if (name === 'dsh-client-ui-approval') {
    // Keep the permission and its justification separate. The theme handles wrapping.
    edit('const reason=approval.displayReason===void 0?approval.reason:props.resolveReason(approval.displayReason);return props.renderFactorySlot(`conversation.approval.card`,{requestKey:approval.key,title:reason??props.t(`escalation`,{toolName:approval.toolName}),',
      'const reason=approval.displayReason===void 0?approval.reason:props.resolveReason(approval.displayReason);let title=reason??props.t(`escalation`,{toolName:approval.toolName});let description;if(reason!==void 0){const zhColon=reason.indexOf(`：`);const enColon=reason.indexOf(`: `);const colon=zhColon<0?enColon:(enColon<0?zhColon:Math.min(zhColon,enColon));if(colon>0){title=reason.slice(0,colon);description=reason.slice(colon+1).trim()}}return props.renderFactorySlot(`conversation.approval.card`,{requestKey:approval.key,title,description,');
  }
  if (name === 'dsh-client-ui-settings-models') {
    // Relay is provisioned at sign-in. Keep the generic editor for user routes only.
    edit('return rows.toSorted((left,right)=>(left.provider===`deepseek-account`?0:left.provider===`deepseek-official`?1:2)-(right.provider===`deepseek-account`?0:right.provider===`deepseek-official`?1:2))',
      'return rows.toSorted((left,right)=>Number(right.provider===`zmzai-relay`)-Number(left.provider===`zmzai-relay`))');
    edit('if(needsSetup(row,anyUsable)&&', 'const isRelay=row.entry.provider===`zmzai-relay`;if(!isRelay&&needsSetup(row,anyUsable)&&');
    edit('row.entry.declared===true?(0,react_jsx_runtime.jsx)(`span`', 'isRelay||row.entry.declared===true?(0,react_jsx_runtime.jsx)(`span`');
    edit('children:t(`customTag`)', 'children:isRelay?(t(`customTag`)===`自定义`?`内置`:`Built-in`):t(`customTag`)');
    edit('[`rowActions`],children:[row.entry.provider===`deepseek-account`||open?null:', '[`rowActions`],children:isRelay?null:[row.entry.provider===`deepseek-account`||open?null:');
    edit('ctx.slots.inject(`settings.onboarding`,()=>ctx.slots.register({name:`settings.onboarding`,id:`deepseek-official`,children:{"settings.models.sign-in":{kind:`single`,scope:`root`}},order:0,inject:deepSeekOnboardingInjected},DeepSeekOnboardingDialog))', '');
  } else if (name === 'dsh-client-ui-model-selection') {
    // This label is identical in en and zh in the upstream dictionary.
    edit('const effortLabel=currentChoice', 'const isZh=t(`menu.model`)===`模型`;const localEffort=' + effortName.toString() + ';const effortLabel=currentChoice');
    edit('reasoning.efforts.find(level=>level.id===effectiveEffort)?.name??effectiveEffort',
      'localEffort(effectiveEffort,reasoning.efforts.find(level=>level.id===effectiveEffort)?.name??effectiveEffort,isZh)');
    edit('label:effort.name', 'label:localEffort(effort.id,effort.name,isZh)');
    edit('t(`effort.providerDefault`):localEffort', '(isZh?`默认`:t(`effort.providerDefault`)):localEffort');
    edit('label:t(`effort.providerDefault`)', 'label:isZh?`默认`:t(`effort.providerDefault`)');
  } else if (name === 'dsh-client-ui-chat') {
    edit('"data-context-source":true,children:producer.label',
      '"data-context-source":true,children:t(`view.chat`)===`对话`?(new Map([[`runtime-context`,`运行环境`],[`skill-catalog`,`可用技能`],[`time-context`,`当前时间`]]).get(producer.label)??producer.label):producer.label');
    edit('const label=startTime===void 0?', 'const isZh=t(`view.chat`)===`对话`;const label=paused&&isZh?`连接中断，等待恢复`:startTime===void 0?');
    edit('"data-chat-running":true', '"data-chat-running":true,"data-paused":paused||void 0');
    edit('(0,react_jsx_runtime.jsx)(RunningWhaleTail,{})', '(0,react_jsx_runtime.jsx)(`span`,{"data-zmzai-mark":true,"aria-hidden":true})');
    edit('className:ChatView_module_css_default.runningText,children:waiting??label',
      'className:ChatView_module_css_default.runningText,children:waiting??label+(isZh&&!paused&&now-startTime>=60000?` · 可展开步骤查看进度`:``)');
    edit('"data-turn-process":node.data.turn', '"data-turn-process":node.data.turn,"data-end-reason":reason');
    edit('children:part.text},index))]}),canCollapse',
      'children:part.text},index)),node.data.toolCallCount>0&&` · `+t(`message.turnProcess.toolCalls.other`,{count:node.data.toolCallCount}),node.data.subagentCount>0&&` · `+t(`message.turnProcess.subagents.other`,{count:node.data.subagentCount})]}),canCollapse');
  } else if (name === 'dsh-client-ui-conversation') {
    // Keep the native cancel action reachable even with an unsent draft.
    edit('const interruptible=running&&steeringAvailable&&sending',
      'const interruptible=running&&steeringAvailable&&!primaryStops');
    edit('"aria-label":primaryLabel,"aria-busy":sending', '"aria-label":primaryLabel,"data-retry":primaryRetries||void 0,"aria-busy":sending');
    // A todo snapshot survives turn/end, so an `in_progress` row keeps
    // announcing active work after the turn stopped. Only a running turn
    // may claim 进行中; while idle those rows count and render as pending.
    edit('function TodoDock({useProjection,t}){return(0,react_jsx_runtime.jsx)(TodoPanel,{todos:useProjection(`todos`)??[],t})}',
      'function TodoDock({useSession,useProjection,t}){return(0,react_jsx_runtime.jsx)(TodoPanel,{todos:useProjection(`todos`)??[],running:useSession(s=>s.running),t})}');
    edit('function statusDotState(status){switch(status){case`completed`:return`done`;case`in_progress`:return`ongoing`;',
      'function statusDotState(status,running){switch(status){case`completed`:return`done`;case`in_progress`:return running?`ongoing`:`idle`;');
    edit('function statusLabel(status,t){switch(status){case`completed`:return t(`todo.status.completed`);case`in_progress`:return t(`todo.status.inProgress`);',
      'function statusLabel(status,t,running){switch(status){case`completed`:return t(`todo.status.completed`);case`in_progress`:return running?t(`todo.status.inProgress`):t(`todo.status.pending`);');
    edit('function progressLabel(todos,t){const done=todos.filter(item=>item.status===`completed`).length;const active=todos.filter(item=>item.status===`in_progress`).length;',
      'function progressLabel(todos,t,running){const done=todos.filter(item=>item.status===`completed`).length;const active=running?todos.filter(item=>item.status===`in_progress`).length:0;');
    edit('function TodoPanel({todos,t}){const[collapsed,setCollapsed]',
      'function TodoPanel({todos,running,t}){const[collapsed,setCollapsed]');
    edit('children:progressLabel(todos,t)}', 'children:progressLabel(todos,t,running)}');
    edit('"aria-label":statusLabel(item.status,t)', '"aria-label":statusLabel(item.status,t,running)');
    edit('state:statusDotState(item.status)}', 'state:statusDotState(item.status,running)}');
  } else if (name === 'dsh-client-ui-settings-account') {
    // Blog handles sign-in. Preserve the upstream sign-out action if a user
    // already has a separate provider session, and never attach diagnostics.
    edit('children:signedIn?label:t(`more`)', 'children:signedIn?label:t(`settings`)===`设置`?`工作台`:t(`more`)');
    edit('id:`signin`,label:t(`signIn`),icon:' + userIcon,
      'id:`help`,label:t(`settings`)===`设置`?`使用指南`:`User guide`');
    edit('else if(id===`contact`){setOpen(false);contactUs()}else if(id===`signin`)beginSignIn();',
      'else if(id===`contact`||id===`help`){setOpen(false);window.open(`https://github.com/zmzai-cloud/zmzai-code`+(id===`contact`?`/issues`:`#readme`),`_blank`,`noopener,noreferrer`)}');
  } else if (name === 'dsh-client-ui-tool') {
    edit('const exitLabel=terminalExitLabel(terminalModel,t);',
      'const exitLabel=terminalExitLabel(terminalModel,t);const summaryText=t(`row.running`)===`运行中`?(' + commandSummary.toString() + ')(terminal?.card,state):null;');
    edit('children:settlementLine??normalSummary})}),exitLabel!==null',
      'children:settlementLine??normalSummary})}),summaryText&&(0,react_jsx_runtime.jsx)(`span`,{"data-command-summary":true,children:summaryText}),exitLabel!==null');
  }
  output = accountMenu(output);
  return output === source ? source : output + '\n' + tag + '\n';
}

function brandedText(value) {
  if (/^@deepseek-ai\//i.test(value)) return value;
  const chinese = /[\u3400-\u9fff]/.test(value);
  return value
    .replace(/\$DSH_HOME\/\.env/g, chinese ? '应用数据目录中的 .env' : 'the .env file in the application data directory')
    .replace(/\bdsh-doc\b/gi, chinese ? '内置文档指南' : 'the built-in documentation guide')
    .replace(/\bdsh web\b/gi, 'ZMZAI Code Web')
    .replace(/DeepSeek Harness/g, 'ZMZAI Code')
    .replace(/\bDSH\b/g, 'ZMZAI Code');
}
function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const name = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(name, predicate, out);
    else if (entry.isFile() && predicate(name.split(path.sep).join('/'))) out.push(name);
  }
  return out;
}
function stringsIn(source, file, visit) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  function valueStrings(node, key) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) { visit(key, node.text, node); return; }
    if (ts.isPropertyAssignment(node)) return;
    ts.forEachChild(node, child => valueStrings(child, key));
  }
  function walk(node) {
    if (ts.isPropertyAssignment(node)) {
      const key = node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : undefined;
      if (key) valueStrings(node.initializer, key);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'productTitle' && node.initializer && (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))) visit('__productTitle', node.initializer.text, node.initializer);
    ts.forEachChild(node, walk);
  }
  walk(tree);
}
function rebrandClientAssets(root, { requireMarkers = true, appVersion = sourceVersion } = {}) {
  const scope = path.join(root, 'node_modules', '@deepseek-ai');
  if (!fs.existsSync(scope)) throw Error('未找到运行时组件');
  const replacements = new Map();
  const activePackages = new Set();
  const packages = fs.readdirSync(scope).filter(name => name.startsWith('dsh-'));
  if (requireMarkers || packages.includes('dsh-api-session-controller')) {
    const host = path.join(scope, 'dsh-api-session-controller', 'lib', 'index.js');
    const source = fs.readFileSync(host, 'utf8');
    const updated = patchSearchHost(source);
    if (source !== updated) fs.writeFileSync(host, updated);
  }
  for (const [name, file, patch] of [
    ['dsh-client-ui-theme', 'client.js', patchCodeFont],
    ['dsh-client-ui-theme', 'index.js', patchCodeFont],
    ['dsh-client-ui-primitives', 'client.js', patchFenceRenderer],
  ]) {
    if (!packages.includes(name)) continue;
    const target = path.join(scope, name, 'lib', file);
    const source = fs.readFileSync(target, 'utf8');
    const updated = patch(source, requireMarkers);
    if (updated !== source) fs.writeFileSync(target, updated);
  }
  if (packages.includes('dsh-client-ui-file-actions')) activePackages.add('dsh-client-ui-file-actions');
  replacements.set('intro\u0000登录后即可使用 ZMZAI Relay 模型。也可以添加其他提供商，单独配置 API 密钥。', '登录后即可使用 ZMZAI Relay 模型。自定义提供商和 API 密钥按账号保存在本机，换设备需重新配置。');
  // Upgrade assets that were prepared with the 1.2.3 copy.
  replacements.set('message.turnProcess.took\u0000本轮结束 · ', zhLabels.get('message.turnProcess.took'));
  replacements.set('placeholder.hero\u0000描述要完成的任务，输入 @ 引用文件，输入 / 调用指令', zhLabels.get('placeholder.hero'));
  replacements.set('placeholder.default\u0000补充要求，输入 @ 引用文件，输入 / 调用指令', zhLabels.get('placeholder.default'));
  const previewNotice = '执行前请核对工作区和权限，重要改动完成后请检查结果。';
  replacements.set('welcomeBody\u0000ZMZAI Code 当前仍处于测试阶段，功能和插件接口可能调整。', previewNotice);
  replacements.set('welcomeBody\u0000ZMZAI Code 当前仍处于测试阶段，功能和插件接口会持续完善。请根据任务需要选择权限，并留意重要操作的结果。', previewNotice);
  replacements.set('hero.headline\u0000让想法落地', '今天改点什么？');
  replacements.set('__productTitle\u0000DeepSeek Harness', 'ZMZAI Code');
  replacements.set('message\u0000The DSH process exited before this turn finished.', 'The ZMZAI Code process exited before this turn finished.');
  for (const name of ['dsh-client-ui-brand-official', 'dsh-client-ui-layout', 'dsh-client-ui-workspace', 'dsh-client-ui-chat', 'dsh-client-ui-tool', 'dsh-client-ui-conversation', 'dsh-client-ui-model-selection', 'dsh-client-ui-approval', 'dsh-client-ui-settings-general', 'dsh-client-ui-settings-account', 'dsh-client-ui-settings-models']) if (packages.includes(name)) activePackages.add(name);
  for (const name of packages) {
    const src = path.join(scope, name, 'src');
    const locales = walkFiles(src, file => /(?:locale|locales|i18n)[^/]*\.(?:ts|tsx)$/.test(path.basename(file)) || /\/locales?\/[^/]+\.(?:ts|tsx)$/.test(file));
    for (const file of locales) stringsIn(fs.readFileSync(file, 'utf8'), file, (key, value, node) => {
      const dictionary = ts.findAncestor(node, ts.isVariableDeclaration)?.name;
      const isZh = dictionary && ts.isIdentifier(dictionary) && dictionary.text === 'zh';
      let next = isZh && zhLabels.has(key) ? zhLabels.get(key) : brandedText(value);
      if (key === 'intro' && value === '填入各提供商的 API 密钥即可使用其模型。') next = '登录后即可使用 ZMZAI Relay 模型。自定义提供商和 API 密钥按账号保存在本机，换设备需重新配置。';
      if (key === 'menu' && value === '账号菜单') next = '工作台菜单';
      if (key === 'contactUs' && value === '意见反馈') next = '在 GitHub 反馈';
      if (isZh && key === 'welcomeBody' && /DeepSeek Harness/.test(value)) next = previewNotice;
      if (key === 'hero.headline' && ['探索未至之境', '让想法落地'].includes(value)) next = '今天改点什么？';
      if (key === 'hero.preview' && value === '预览版') next = '测试版';
      if (key === 'hero.preview' && value === 'Preview') next = 'Beta';
      if (next !== value) { replacements.set(`${key}\u0000${value}`, next); activePackages.add(name); }
    });
  }
  let count = 0; const markers = new Set();
  for (const name of packages) {
    const files = walkFiles(path.join(scope, name, 'locale'), file => file.endsWith('.json'));
    for (const file of files) {
      let data; try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw Error(`插件本地化文件无效：${file}`); }
      let changed = false;
      function localize(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return;
        for (const [key, entry] of Object.entries(value)) {
          if ((key === 'title' || key === 'description') && typeof entry === 'string') {
            const chinese = /[\u3400-\u9fff]/.test(entry);
            const next = brandedText(entry).replace(/(?:@deepseek-ai\/)?\bdsh-[a-z0-9-]+\b/gi, chinese ? '内置组件' : 'built-in component');
            if (next !== entry) { value[key] = next; changed = true; count++; }
          } else localize(entry);
        }
      }
      localize(data);
      if (changed) fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
    }
  }
  for (const name of activePackages) {
    const files = walkFiles(path.join(scope, name, 'lib'), file => /(?:^|\/)client(?:\.[^/]*)?\.js$/.test(file));
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8'), edits = [];
      stringsIn(content, file, (key, value, node) => {
        if ((key === 'welcomeBody' && (value.startsWith('ZMZAI Code 当前仍处于测试阶段') || value === previewNotice)) || (key === 'hero.preview' && value === '测试版')) markers.add(key);
        const next = replacements.get(`${key}\u0000${value}`);
        if (next === undefined) return;
        edits.push({ start: node.getStart(), end: node.end, text: JSON.stringify(next) }); markers.add(key);
      });

      let output = content;
      for (const edit of edits.sort((a,b) => b.start-a.start)) output = output.slice(0,edit.start)+edit.text+output.slice(edit.end);
      if (path.basename(file) === 'client.js') {
        output = customizeWorkbench(name, output, { required: requireMarkers, appVersion });
        if (name === 'dsh-client-ui-file-actions') output = patchArtifactShareMenu(output, requireMarkers);
      }
      if (content !== output) fs.writeFileSync(file, output);
      count += edits.length;
    }
  }
  if (requireMarkers && (!markers.has('welcomeBody') || !markers.has('hero.preview'))) throw Error('品牌文案校验失败：上游版本或打包内容发生变化');
  if (requireMarkers || packages.includes('dsh-experimental-liveshare')) lockLiveShare(root);
  if (requireMarkers || packages.includes('dsh-web-frontend')) brandWebEntry(path.join(scope, 'dsh-web-frontend', 'dist'));
  return { replacements: count, markers: [...markers] };
}
module.exports = { brandedText, rebrandClientAssets, customizeWorkbench, effortName, commandSummary };
