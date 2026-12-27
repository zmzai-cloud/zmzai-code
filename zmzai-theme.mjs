import { readFileSync } from 'node:fs';

// The workbench loads this stylesheet from both Electron and the Web bundle.
// Prefer stable data attributes to generated CSS module names. Limit substring
// selectors to their component so plugin dialogs and Markdown stay intact.
function symbol(viewBox, artwork) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${artwork}</svg>`;
  return `url("data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}")`;
}

export function buildZMZAITheme() {
  const logo = readFileSync(new URL('./assets/zmzai-logo.png', import.meta.url)).toString('base64');
  const compose = symbol('0 0 20 20', `
    <path fill="none" stroke="black" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.6"
      d="M10 3.5H5A2.5 2.5 0 0 0 2.5 6v9A2.5 2.5 0 0 0 5 17.5h9a2.5 2.5 0 0 0 2.5-2.5v-5M8 12l.6-2.9L15 2.7a1.6 1.6 0 0 1 2.3 2.3l-6.4 6.4Z"/>`);
  const project = symbol('0 0 32 28', `
    <defs><linearGradient id="face" x2="0" y2="1">
      <stop stop-color="#9797fa"/><stop offset="1" stop-color="#6865d7"/>
    </linearGradient></defs>
    <path fill="#504cb2" d="M1 6a4 4 0 0 1 4-4h6q1 0 2 1l2 2h12a4 4 0 0 1 4 4v13a4 4 0 0 1-4 4H5a4 4 0 0 1-4-4z"/>
    <rect x="3.5" y="7" width="25" height="15" rx="2" fill="#f5f5ff"/>
    <rect x="1" y="9" width="30" height="17" rx="3.5" fill="url(#face)"/>`);
  return `
html body {
  --zm-logo: url("data:image/png;base64,${logo}");
  --dsw-font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI Variable", "Microsoft YaHei UI", sans-serif;
  --zm-code: "SF Mono", Menlo, "PingFang SC", monospace;
  font-family: var(--dsw-font-family);
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
}
body:not([data-ds-dark-theme]) {
  --zm-paper: #fff;
  --zm-surface: #fff;
  --zm-secondary: #f6f6f7;
  --zm-action: #5454c7;
  --zm-tint: #eeeefa;
  --zm-on-action: #fff;
  --zm-selected: #e7e7ea;
  --zm-rule: #e4e4e7;
  --zm-ink: #202126;
  --zm-muted: #53545d;
  --zm-caption: #696a73;
  --zm-live: #197346;
  --zm-danger: #b52f3d;
  --zm-wait: #855922;
  --zm-shadow: 0 1px 3px #191c2214, 0 0 0 1px #191c2208;
  --dsw-alias-border-l1: #ebebed;
}
body[data-ds-dark-theme] {
  --zm-paper: #1b1c1f;
  --zm-surface: #26272b;
  --zm-secondary: #232427;
  --zm-action: #b0adff;
  --zm-tint: #33324b;
  --zm-on-action: #18162e;
  --zm-selected: #36373c;
  --zm-rule: #38393f;
  --zm-ink: #f0f0f2;
  --zm-muted: #c3c4cc;
  --zm-caption: #9fa0ac;
  --zm-live: #77d49d;
  --zm-danger: #ff929b;
  --zm-wait: #edc385;
  --zm-shadow: 0 2px 5px #0002;
  --zm-invert: invert(1);
  --dsw-alias-border-l1: #34343b;
}
html body:not([data-ds-dark-theme]), html body[data-ds-dark-theme] {
  --dsw-alias-bg-base: var(--zm-paper);
  --dsw-alias-bg-layer-1: var(--zm-paper);
  --dsw-alias-bg-module-platform: var(--zm-secondary);
  --dsw-specific-sidebar-fill: var(--zm-secondary);
  --dsw-alias-border-l2: var(--zm-rule);
  --dsw-alias-border-l3: var(--zm-rule);
  --dsw-alias-interactive-bg-hover: color-mix(in srgb, var(--zm-ink) 6%, transparent);
  --dsw-alias-state-business-primary: var(--zm-action);
  --dsw-focus-ring-color: var(--zm-action);
  --dsw-alias-label-primary: var(--zm-ink);
  --dsw-alias-label-secondary: var(--zm-muted);
  --dsw-alias-label-tertiary: var(--zm-caption);
  --dsw-alias-label-caption: var(--zm-caption);
  --dsw-alias-brand-primary: var(--zm-ink);
  --dsw-alias-state-success-primary: var(--zm-live);
  --dsw-alias-state-error-primary: var(--zm-danger);
}

/* Keep one wordmark in the sidebar, including its collapsed rail. */
[data-slot="sidebar"] [class*="_brandMark"] > *,
[data-slot="sidebar"] [class*="_brandName"] > *,
[data-slot="sidebar"] [class*="_railMark"] > *, [class*="_fishHitbox"] > * { display: none !important; }
[data-slot="sidebar"] [class*="_brandMark"]::before,
[data-slot="sidebar"] [class*="_railMark"]::before,
[class*="_fishHitbox"]::before, [data-zmzai-mark] {
  content: ""; display: block; width: 23px; height: 23px;
  background: center / contain no-repeat var(--zm-logo);
  filter: var(--zm-invert, none);
}
[data-slot="sidebar"] [class$="_brandName"]::after {
  content: "ZMZAI Code"; font-size: 15px; line-height: 20px; font-weight: 640; letter-spacing: -.04em; white-space: nowrap;
}
[data-slot="sidebar"] [class$="_brandIdentity"] { gap: 7px; }
[data-slot="sidebar"] > [class*="_root"] { --dsh-sidebar-label-gap: 9px; }
html:not([data-windows-titlebar]) [data-slot="sidebar"] [class$="_logoRow"]:has([class$="_brandIdentity"]) {
  height: 48px; padding-inline-start: 10px;
}
[data-slot="sidebar"] [class$="_newSessionRow"]:has([class*="_newSessionLabel "]) {
  margin: 4px 3px 0;
}
[data-slot="sidebar.session.action"] button[class$="_newSession"]:has([class*="_newSessionLabel "]) {
  height: 33px; padding-inline: 9px; border: 0; border-radius: 7px;
  background: var(--zm-surface); color: var(--zm-ink); font-size: 13px; font-weight: 500;
  box-shadow: 0 0 0 1px var(--zm-rule), 0 1px 3px #1011190a;
}
[data-slot="sidebar.session.action"] button[class$="_newSession"]:has([class*="_newSessionLabel "]):hover {
  background: var(--zm-surface); box-shadow: 0 0 0 1px var(--zm-caption);
}
[data-slot="sidebar.session.action"] [class$="_newSessionContent"]:has([class*="_newSessionLabel "]) {
  width: auto; justify-content: start; gap: 9px;
}
[data-slot="sidebar.session.action"] [class$="_newSessionContent"]:has(> svg)::before {
  content: ""; width: 16px; height: 16px; flex: none;
  background: currentColor; mask: center / contain no-repeat ${compose};
}
[data-slot="sidebar.session.action"] [class$="_newSessionContent"] > svg { display: none; }
[data-slot="sidebar.session.action"] [class$="_newSessionShortcut"] { opacity: 1; }
[data-slot="sidebar.session.action"] [class$="_newSessionShortcut"] kbd { font-size: 12px; color: var(--zm-caption); }
[data-sidebar-scrollport] [class*="_panelTitle"] { font-size: 13px; font-weight: 460; }
[data-sidebar-scrollport] [class$="_panelGlyph"] { color: var(--zm-muted); }
[data-sidebar-workspace-header] [class*="_sectionLabel"] { font-size: 12px; color: var(--zm-caption); font-weight: 500; }
[data-sidebar-list-area] [role="treeitem"] { border-radius: 8px; }
[data-sidebar-list-area] [role="treeitem"][aria-selected="true"] {
  background-color: var(--zm-selected); color: var(--zm-ink); font-weight: 550;
}
[data-sidebar-list-area] [data-row-key] [class$="_title"] { font-size: 13px; }
[data-sidebar-list-area] [data-row-key^="workspace:"] [class$="_title"] { font-weight: 560; }
[data-sidebar-list-area] [data-row-key^="session:"][aria-selected="false"] { color: var(--zm-muted); }
[data-sidebar-list-area] [data-row-key^="session:"][aria-selected="false"]:hover { color: var(--zm-ink); }
[data-sidebar-list-area] [class*="_searchResultRow"]:focus-within [class$="_rowActions"],
[data-sidebar-list-area] [class*="_searchResultRow"]:has([data-context-menu-trigger][aria-expanded="true"]) [class$="_rowActions"] {
  display: inline-flex;
}

/* Keep the editor's native overlay geometry and disabled/stop/retry states. */
body [data-composer-card] {
  background: var(--zm-surface); border-radius: 14px;
  box-shadow: 0 0 0 1px var(--zm-rule), 0 2px 5px #11122008, 0 8px 24px #11122006;
}
body [data-composer-card]:focus-within {
  box-shadow: 0 0 0 1px color-mix(in srgb,var(--zm-ink) 30%,var(--zm-rule)), 0 3px 6px #1112200a, 0 10px 28px #1112200a;
}
[data-content-phase="hero"] [data-composer-card] { padding-top: 12px; }
[data-content-phase="hero"] [data-composer-input] { padding-inline-start: 16px; min-height: 56px; }
[data-content-phase="hero"] [data-composer-placeholder] { inset-inline-start: 16px; }
body [data-composer-placeholder] { color: var(--zm-caption); }
[data-composer-card] [data-composer-input] { caret-color: var(--zm-action); }
[data-composer-card] [data-slot="conversation.input.model"] button { color: var(--zm-ink); }
[data-composer-card] > [class$="_row"] { padding: 4px 10px 10px; }
[data-composer-card] button[class$="_add"] { background: transparent; border-radius: 7px; }
[data-composer-card] button[class$="_add"]:hover { background: var(--zm-secondary); }
[data-composer-card] [class$="_tools"] { gap: 4px; }
[data-composer-card] [class$="_triggerLabel"] { font-weight: 450; }
@media (prefers-reduced-motion: no-preference) {
  body [data-composer-card] { transition: box-shadow 140ms ease-out; }
}
[data-composer-card] [class*="_triggerEffort"] { padding-inline-start: 4px; color: var(--zm-muted); }
[data-composer-card] button[class$="_primary"] {
  color: var(--zm-paper); background: var(--zm-ink); border-radius: 9px;
}
[data-composer-card] button[class$="_primary"]:hover:not(:disabled) { filter: brightness(1.2); }
[data-composer-card] button[aria-label="停止生成"] { background: var(--zm-danger); }
[data-composer-card] button[data-retry] { background: var(--zm-live); }
@media (min-width: 960px) {
  [data-composer-card] button:is([aria-label="停止生成"], [data-retry]) {
    display: flex; width: auto; gap: 5px; padding: 0 10px;
  }
  [data-composer-card] button[aria-label="停止生成"]::after { content: "停止"; font-size: 13px; }
  [data-composer-card] button[data-retry]::after { content: attr(aria-label); font-size: 13px; }
}

/* Project picker, editor and quick drafts share a single leading edge.
   Limit changes to the standalone home. A tool may supply its own headline. */
[data-conversation-variant="main"] [data-composer-seat] [class*="_composerHero"] {
  width: min(100%, 720px); gap: 12px; padding-bottom: 36px;
}
[data-conversation-variant="main"] [class$="_heroWorkspaceRow"] {
  padding-inline: calc(var(--dsh-composer-side-clearance) - 6px);
  gap: 6px; margin: 0 0 4px;
}
[data-conversation-variant="main"] [class$="_heroWorkspaceRow"] > button {
  min-width: 0; min-height: 36px; max-width: 75%; padding: 2px 6px; gap: 9px;
  margin-inline-end: auto; border-radius: 7px; font-size: 23px; font-weight: 600;
  line-height: 30px; letter-spacing: -.035em;
}
[data-conversation-variant="main"] [class$="_heroWorkspaceRow"] > button:has(> [data-icon="dsw-icon-folder-open-regular"])::before {
  content: ""; flex: none; width: 27px; height: 26px; background: center / contain no-repeat ${project};
}
[data-conversation-variant="main"] [class$="_heroWorkspaceRow"] > button > [data-icon="dsw-icon-folder-open-regular"] { display: none; }
[data-conversation-variant="main"] [class$="_heroWorkspaceRow"] [class$="_chevron"] { width: 15px; height: 15px; }
[data-conversation-variant="main"] [class$="_heroWorkspaceRow"] [class$="_heroOptions"] { margin-left: 0; }
[data-slot="conversation.hero.agentPreset"] button[class$="_seat"] { color: var(--zm-muted); font-weight: 450; }
[data-zmzai-starters] {
  padding: 18px var(--dsh-composer-side-clearance) 0;
  box-sizing: border-box; width: 100%; color: var(--zm-caption);
}
[data-zmzai-starters] > div { margin: 0 0 7px 8px; font-size: 12px; font-weight: 500; line-height: 18px; }
[data-zmzai-starters] button {
  display: flex; align-items: center; width: 100%; min-width: 0; gap: 12px;
  padding: 0 10px; height: 40px; text-align: start; cursor: pointer; font: inherit;
  border-radius: 7px; border: 0; background: transparent; color: var(--zm-muted);
}
[data-zmzai-starters] svg {
  flex: none; width: 17px; height: 17px; fill: none; stroke: currentColor;
  stroke-width: 1.55; stroke-linejoin: round; stroke-linecap: round;
}
[data-zmzai-starters] strong { min-width: 6em; font-size: 13px; color: var(--zm-ink); font-weight: 500; }
[data-zmzai-starters] span { font-size: 12px; color: var(--zm-caption); }
[data-zmzai-starters] svg:last-child { width: 15px; height: 15px; margin-inline-start: auto; color: var(--zm-caption); opacity: 0; }
[data-zmzai-starters] button:is(:hover,:focus-visible) { background: var(--zm-secondary); }
[data-zmzai-starters] button:is(:hover,:focus-visible) svg { color: var(--zm-action); opacity: 1; }
[data-zmzai-starters] button:focus-visible { outline: 2px solid var(--zm-action); outline-offset: -2px; }
[class*="_composerHero"]:has([data-composer-input] [data-lexical-text], [data-composer-input] [contenteditable=false], [data-composer-input][contenteditable=false]) [data-zmzai-starters] { visibility:hidden; }
body:has([data-chat-turn], [data-message-bubble]) [data-zmzai-starters] { display:none; }
@media(max-width:520px) {
  [data-zmzai-starters] span { display:none; }
  [data-conversation-variant="main"] [class$="_heroWorkspaceRow"] > button { font-size: 18px; gap: 5px; }
}
@media(max-height:660px) {
  [data-zmzai-starters] { padding-top: 4px; }
  [data-zmzai-starters] button { height: 34px; }
  [data-conversation-variant="main"] [data-composer-seat] [class*="_composerHero"] { padding-bottom: 8px; }
}
@media(max-height:540px) { [data-zmzai-starters] { display:none; } }

/* A single title bar when both controls fit. Let the tabs wrap under the
   title when the inspector narrows the conversation pane. */
[data-slot="conversation.header"] header:has([data-conversation-tabs]) {
  container: zm-header / inline-size;
  display: flex; align-items: center; flex-wrap: wrap;
  min-height: 52px; padding: 10px 16px; gap: 6px 0;
  border-bottom: 1px solid var(--zm-rule);
}
[data-slot="conversation.header"] header:has([data-conversation-tabs]) [class$="_titleRow"] {
  flex: 1 1 360px; min-width: 0;
}
[data-slot="conversation.header"] header:has([data-conversation-tabs]) [data-conversation-header-corner] { margin-right: 0; }
[data-slot="conversation.header"] [class$="_crumbCurrent"] { font-weight: 560; }
[data-slot="conversation.header"] [class$="_tabs"]:has([data-conversation-tabs]) {
  /* The native tab observer reserves 48px plus 120px per pinned view. */
  flex: 1 0 min(288px, 100%); width: auto; gap: 6px; padding: 0; margin: 0;
  align-items: center; justify-content: flex-start;
}
@container zm-header (min-width: 680px) {
  [data-slot="conversation.session.header"] > [class$="_titleRow"] { display: contents; }
  [data-slot="conversation.session.header"] [class$="_titleCluster"] { flex: 1 1 250px; }
  [data-slot="conversation.session.header"] :is([class$="_headerUtilities"], [data-conversation-header-corner]) { order: 1; }
  [data-slot="conversation.header"] [class$="_tabs"]:has([data-conversation-tabs]) { justify-content: flex-end; }
}
[data-conversation-tabs][role="tablist"] { gap: 1px; padding: 2px; background: var(--zm-secondary); border-radius: 8px; }
[data-conversation-tabs] button[role="tab"] {
  padding: 4px 10px; margin: 0; min-height: 25px; border-radius: 6px;
  font-size: 12px; color: var(--zm-muted);
}
[data-conversation-tabs] button[role="tab"]::after { display: none; }
[data-conversation-tabs] button[role="tab"]:hover { color: var(--zm-ink); background: var(--zm-selected); }
[data-conversation-tabs] button[aria-selected="true"][role="tab"] {
  color: var(--zm-ink); background: var(--zm-surface); box-shadow: var(--zm-shadow);
}
[data-slot="conversation.header"] button[class*="_viewsMore"] { margin: 0; width: 26px; height: 26px; }

/* Keep file browsing, terminal selection and plug-in tools in one list. */
body [data-sidebar-right-guide] { --dsl-guide-entry-radius: 7px; gap: 3px; }
[data-sidebar-right-guide] > [class$="_hero"] { display: none; }
[data-sidebar-right-guide] [class$="_entry"] {
  gap: 10px; min-height: 42px; padding: 8px 12px; border-color: transparent;
}
[data-sidebar-right-guide] [class$="_entry"]:is(:hover,:focus-within) { background-color: var(--zm-secondary); }
[data-sidebar-right-guide] :is([class$="_entryTitle"], [class$="_title"]) { font-size: 13px; font-weight: 500; }
[data-sidebar-right-guide] :is([class$="_entryDescription"], [class$="_description"]) { font-size: 12px; }
[data-sidebar-right-guide] :is([class$="_entryIcon"], [class$="_icon"]) > svg { width: 21px; height: 21px; }
[data-sidebar-right-guide] :is([class$="_entryIcon"], [class$="_icon"]) > svg path[fill]:not([fill="none"]) { fill: var(--zm-muted); }
[data-sidebar-right-guide] > [class$="_moreAnchor"] { padding-top: 4px; border-top: 1px solid var(--zm-rule); }

/* Hide internal package identifiers, keeping plugin actions and notices. */
[data-plugin-detail^="@deepseek-ai/"] [data-plugin-name],
[data-plugin-detail^="@deepseek-ai/"] [data-plugin-source],
[data-market-detail^="@deepseek-ai/"] [class*="_meta"] { display: none !important; }
body button[aria-label="工作台菜单"]{font-weight:600;color:var(--zm-ink)}
body button[aria-label="工作台菜单"][data-account-name][data-collapsed="false"][aria-haspopup="menu"] {height:42px;gap:10px;padding-inline:8px;border-radius:10px;display:flex;align-items:center}
body [data-account-name] > :is(span,svg){display:none}
body button[data-account-name]::before{content:attr(data-initial);display:grid;place-items:center;flex:none;width:27px;height:27px;border-radius:50%;background:var(--zm-selected);color:var(--zm-ink);font-size:13px}
body button[data-account-name][data-collapsed="false"]::after{content:attr(data-account-name);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
body [role=menu][class*="_signedOutMenu"]{min-width:202px;border-radius:11px;background:var(--zm-surface);box-shadow:0 10px 26px #14151f1c,0 0 0 1px var(--zm-rule)}
body [role=menu][class*="_signedOutMenu"] [role=menuitem]{min-height:31px;border-radius:6px}
body button[data-account-name][data-collapsed="false"]>svg{display:block;order:1;flex:none;margin-left:auto;color:var(--zm-caption);width:17px;height:17px}
body [data-account-name][aria-expanded="true"]{background:var(--zm-selected)}
body .zm-account-menu[role=menu]{width:244px;max-width:calc(100vw - 24px);box-sizing:border-box;padding:6px;border-radius:11px;background:var(--zm-surface);color:var(--zm-ink);box-shadow:0 10px 26px #14151f1c,0 0 0 1px var(--zm-rule)}
body .zm-account-menu [role=menuitem]{min-height:31px;font:inherit;font-size:13px;font-weight:450;padding:5px 9px;gap:9px;border-radius:6px}
body .zm-account-menu [role=menuitem] svg{width:16px;height:16px}
body .zm-account-menu [role=menuitem]:is(:hover,:focus-visible){background:var(--zm-secondary)}
body .zm-account-menu [role=separator]{margin:5px 10px;background:var(--zm-rule)}
body .zm-account-menu [role=presentation]:has(>.zm-profile){padding:7px 10px;max-width:100%;height:auto}
body .zm-profile{display:flex;gap:11px;align-items:center;text-transform:none;letter-spacing:normal;line-height:20px}
body .zm-profile>span:first-child{display:grid;place-items:center;flex:none;width:34px;height:34px;border-radius:50%;background:var(--zm-tint);color:var(--zm-action);font-size:16px;font-weight:600}
body .zm-profile>span:last-child{min-width:0;max-width:150px}
body .zm-profile strong,body .zm-profile small{display:block;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
body .zm-profile strong{font-size:14px;font-weight:600;color:var(--zm-ink)}
body .zm-profile small{font-size:12px;line-height:17px;font-weight:400;color:var(--zm-caption)}
` + ['task-center.css', 'settings.css', 'execution.css', 'model-picker.css',
  'conversation.css', 'code-blocks.css', 'file-diff.css', 'commands.css',
  'plugin-market.css', 'automation.css', 'file-browser.css', 'welcome.css']
    .map(name => readFileSync(new URL(name, import.meta.url), 'utf8')).join('\n');
}
