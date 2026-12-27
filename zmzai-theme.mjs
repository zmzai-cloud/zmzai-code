import { readFileSync } from 'node:fs';

// The workbench loads this stylesheet from both Electron and the Web bundle.
// Prefer stable data attributes to generated CSS module names. Limit substring
// selectors to their component so plugin dialogs and Markdown stay intact.
export function buildZMZAITheme() {
  const logo = readFileSync(new URL('./assets/zmzai-logo.png', import.meta.url)).toString('base64');
  return `
body {
  --zm-logo: url("data:image/png;base64,${logo}");
  --dsw-font-family: MiSans, "PingFang SC", "Hiragino Sans GB", sans-serif;
  --zm-code: "SF Mono", Menlo, "PingFang SC", monospace;
  font-family: var(--dsw-font-family);
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
}
body:not([data-ds-dark-theme]) {
  --zm-paper: #fff;
  --zm-secondary: #f1f4fa;
  --zm-action: #284ebc;
  --zm-tint: #e6edff;
  --zm-on-action: #fff;
  --zm-selected: #e8e9ec;
  --zm-rule: #dedfe3;
  --zm-ink: #17243c;
  --zm-muted: #595d66;
  --zm-caption: #6b707b;
  --zm-live: #197346;
  --zm-danger: #b52f3d;
  --zm-wait: #855922;
  --zm-shadow: 0 2px 5px #191c2208;
  --dsw-alias-border-l1: #ebebed;
}
body[data-ds-dark-theme] {
  --zm-paper: #101521;
  --zm-secondary: #161f30;
  --zm-action: #a2bcff;
  --zm-tint: #263455;
  --zm-on-action: #18223d;
  --zm-selected: #34353a;
  --zm-rule: #414249;
  --zm-ink: #f3f3f5;
  --zm-muted: #c6c8ce;
  --zm-caption: #aaadb8;
  --zm-live: #77d49d;
  --zm-danger: #ff929b;
  --zm-wait: #edc385;
  --zm-shadow: 0 2px 5px #0002;
  --zm-invert: invert(1);
  --dsw-alias-border-l1: #34343b;
}
body:not([data-ds-dark-theme]), body[data-ds-dark-theme] {
  --dsw-alias-bg-base: var(--zm-paper);
  --dsw-alias-bg-layer-1: var(--zm-paper);
  --dsw-alias-bg-module-platform: var(--zm-secondary);
  --dsw-specific-sidebar-fill: var(--zm-secondary);
  --dsw-alias-border-l2: var(--zm-rule);
  --dsw-alias-label-primary: var(--zm-ink);
  --dsw-alias-label-secondary: var(--zm-muted);
  --dsw-alias-label-tertiary: var(--zm-caption);
  --dsw-alias-label-caption: var(--zm-caption);
  --dsw-alias-brand-primary: var(--zm-ink);
  --dsw-alias-state-success-primary: var(--zm-live);
  --dsw-alias-state-error-primary: var(--zm-danger);
}

/* Wordmark, collapsed rail, start page and busy state share one mark. */
[class*="_brandMark"] > *, [class*="_brandName"] > *,
[class*="_railMark"] > *, [class*="_fishHitbox"] > * { display: none !important; }
[class*="_brandMark"]::before, [class*="_railMark"]::before,
[class*="_fishHitbox"]::before, [data-zmzai-mark] {
  content: ""; display: block; width: 24px; height: 24px;
  background: center / contain no-repeat var(--zm-logo);
  filter: var(--zm-invert, none);
}
[class*="_brandName"]::after { content: "ZMZAI Code"; font-size: 17px; font-weight: 680; letter-spacing: -.035em; }
[class*="_fishHitbox"]::before { width: 34px; height: 34px; }
body button[class$="_newSession"]:has([class*="_newSessionLabel "]) {
  background: var(--zm-ink); color: var(--zm-paper);
  border: 1px solid transparent; border-radius: 6px; font-weight: 550;
}
body button[class$="_newSession"]:has([class*="_newSessionLabel "]):hover { background: color-mix(in srgb, var(--zm-ink) 88%, var(--zm-paper)); }
body button[class$="_newSession"]:has([class*="_newSessionLabel "]) [class*="_newSessionShortcut"] * { color: var(--zm-paper); }
[data-sidebar-workspace-header] { color: var(--zm-caption); }
[data-sidebar-list-area] [role="treeitem"] { border-radius: 5px; }
[data-sidebar-list-area] [role="treeitem"][aria-selected="true"] {
  background: var(--zm-tint); color: var(--zm-action); box-shadow: inset 2px 0 0 var(--zm-action); font-weight: 550;
}
[data-sidebar-list-area] [data-row-key^="workspace:"] [class$="_title"] { font-weight: 550; }
[data-sidebar-list-area] [class*="_searchResultRow"]:focus-within [class$="_rowActions"],
[data-sidebar-list-area] [class*="_searchResultRow"]:has([data-context-menu-trigger][aria-expanded="true"]) [class$="_rowActions"] {
  display: inline-flex;
}
[data-sidebar-scrollport], [data-conversation-region] { --dsw-alias-state-business-primary: var(--zm-ink); }

/* A compact composer with an always legible, distinct action for each state. */
body [data-composer-card] {
  background: var(--zm-paper); border-radius: 15px;
  box-shadow: 0 0 0 1px var(--zm-rule), var(--zm-shadow);
  transition: box-shadow 130ms ease-out;
}
body [data-composer-card]:focus-within {
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--zm-action) 65%, var(--zm-rule)), 0 0 0 4px color-mix(in srgb,var(--zm-action) 8%,transparent), 0 12px 32px #192d600c;
}
body [data-composer-placeholder] { color: var(--zm-caption); }
[data-composer-card] [data-slot="conversation.input.model"] button { color: var(--zm-ink); }
[data-composer-card] [class*="_triggerEffort"] { padding-inline-start: 4px; color: var(--zm-muted); }
[data-composer-card] button[class$="_primary"] {
  color: var(--zm-on-action); background: var(--zm-action); border-radius: 10px;
}
[data-composer-card] button[class$="_primary"]:hover:not(:disabled) {
  background: color-mix(in srgb, var(--zm-action) 84%, var(--zm-ink));
}
[data-composer-card] button[aria-label="停止生成"] { background: var(--zm-danger); }
[data-composer-card] button[data-retry] { background: var(--zm-live); }
@media (min-width: 960px) {
  [data-composer-card] button:is([aria-label="停止生成"], [data-retry]) {
    display: flex; width: auto; gap: 5px; padding: 0 10px;
  }
  [data-composer-card] button[aria-label="停止生成"]::after { content: "停止"; font-size: 13px; }
  [data-composer-card] button[data-retry]::after { content: attr(aria-label); font-size: 13px; }
}

/* New conversation: align drafts with the composer rather than the sidebar. */
[data-composer-seat] [class*="_composerHero"] { width: min(100%, 760px); }
/* Approval cards and the context meter also have a headline in the composer. */
[class*="_composerHero"] [class$="_headline"]:has(> [class$="_fishHitbox"]) {
  color: var(--zm-ink); font-size: 31px; font-weight: 650; letter-spacing: -.04em;
}
[class*="_composerHero"] [class$="_previewBadge"] {
  background: var(--zm-tint); color: var(--zm-action); border: 0; border-radius: 6px;
  font-weight: 500; letter-spacing: 0;
}
[data-composer-seat] [class*="_heroWorkspaceRow"] { margin-bottom: 4px; }
[data-zmzai-starters] {
  display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 10px;
  padding: 14px 18px 5px; width: 100%; box-sizing: border-box;
}
[data-zmzai-starters] button {
  display: grid; text-align: left; gap: 5px;
  border: 1px solid transparent; background: var(--zm-secondary); color: var(--zm-ink);
  padding: 14px 12px; border-radius: 12px; cursor: pointer; min-width: 0;
}
[data-zmzai-starters] strong { font-size: 14px; font-weight: 600; }
[data-zmzai-starters] span { color: var(--zm-muted); font-size: 12px; line-height: 1.55; }
[data-zmzai-starters] button:is(:hover,:focus-visible) { background: var(--zm-tint); border-color: var(--zm-action); }
[class*="_composerHero"]:has([data-composer-input] [data-lexical-text], [data-composer-input] [contenteditable=false], [data-composer-input][contenteditable=false]) [data-zmzai-starters] { visibility:hidden; }
/* Starters are blank-session drafting aids; leave the composer once a conversation has turns. */
body:has([data-chat-turn], [data-message-bubble]) [data-zmzai-starters] { display:none; }
@media(max-width:900px) {
  [data-zmzai-starters] { gap: 6px; }
  [data-zmzai-starters] button { display: block; text-align: center; padding: 10px 2px; }
  [data-zmzai-starters] span { display:none; }
  [data-zmzai-starters] strong { font-size: 12px; }
}
@media(max-height:540px) { [data-zmzai-starters] { display:none; } }
@media(max-width:520px) { [data-zmzai-starters] { grid-template-columns: repeat(2,minmax(0,1fr)); } }

/* Keep the decision buttons outside the scrollable request details. */
[data-approval-key] [class$="_strip"] { color: var(--zm-wait); }
[data-approval-key] [data-approval-scroll] { gap: 8px; }
[data-approval-scroll] [class$="_headline"] {
  min-width: 0; overflow-wrap: anywhere; font-size: 15px; line-height: 1.6; font-weight: 600;
}
[data-approval-scroll] [class$="_description"] {
  overflow-wrap: anywhere; font-size: 14px; line-height: 1.6;
}
[data-approval-scroll] [class$="_command"] {
  font: 12px/1.65 var(--zm-code); color: var(--zm-muted);
  white-space: pre-wrap; word-break: normal; overflow-wrap: anywhere;
}
[data-approval-scroll] [class$="_command"]:has([data-slot="conversation.approval.detail"]:not(:empty)) {
  padding: 10px 12px; background: var(--zm-secondary); border-radius: 8px;
}

/* Leave all native controls intact, including partial output and errors. */
[data-message-bubble] { background: var(--zm-secondary); color: var(--zm-ink); border-radius: 9px; }
[data-chat-running] [class*="_runningContent"] { color: var(--zm-live); font-size: 13px; gap: 8px; }
[data-chat-running][data-paused] [class*="_runningContent"] { color: var(--zm-wait); }
[data-zmzai-mark] { width: 18px; height: 18px; flex: none; }
@media (prefers-reduced-motion: no-preference) {
  [data-chat-running]:not([data-paused]) [data-zmzai-mark] { animation: zmzai-pulse 1.55s ease-in-out infinite; }
  @keyframes zmzai-pulse { 50% { opacity: .5; transform: translateY(-1px); } }
}
[data-chat-turn] [data-turn-process] { font-size: 13px; font-weight: 500; color: var(--zm-muted); }
[data-turn-process][data-end-reason="error"] { color: var(--zm-danger); }
[data-turn-process]:is([data-end-reason="aborted"], [data-end-reason="interrupted"]) { color: var(--zm-wait); }
[data-chat-flow] [data-process-activity] { color: var(--zm-muted); }
[data-chat-flow] [data-step-process-content] { border-inline-start: 2px solid var(--zm-rule); padding-inline-start: 10px; }
[data-chat-call-id] [data-state="error"] { border-inline-start: 2px solid var(--zm-danger); padding-inline-start: 6px; }
[data-chat-call-id] [data-state="running"] { color: var(--zm-live); }
[data-chat-call-id] [data-command-summary] {
  flex: none; max-width: 52%; text-overflow: ellipsis; white-space: nowrap; overflow: hidden;
  margin-inline-start: 10px; font-size: 12px; font-weight: 550; color: var(--zm-muted);
}
[data-chat-turn] [data-changed-files] {
  border: 1px solid var(--zm-rule); border-radius: 8px; background: var(--zm-paper);
}
[data-changed-files] button[class*="_header"] { background: var(--zm-secondary); }
[data-changed-files] button [class*="_path"], [data-diff-line], [data-command-summary] {
  font-family: var(--zm-code); font-size: 12px;
}
[data-changed-files] button [class*="_path"] { color: var(--zm-muted); }
[data-changed-files] [class*="_added"] { color: var(--zm-live); }
[data-changed-files] [class*="_deleted"] { color: var(--zm-danger); }
[data-diff-line="add"] { background: color-mix(in srgb, var(--zm-live) 13%, transparent); }
[data-diff-line="del"] { background: color-mix(in srgb, var(--zm-danger) 13%, transparent); }

[data-zmzai-receipt] {
  min-width: 0; font-size: 13px; line-height: 1.6; color: var(--zm-muted);
  border-block-start: 1px solid var(--zm-rule); padding-block-start: 10px;
}
[data-zmzai-receipt] summary {
  display: flex; align-items: center; gap: 8px; cursor: pointer;
  list-style: none; min-height: 28px; color: var(--zm-ink);
}
[data-zmzai-receipt] summary::-webkit-details-marker { display: none; }
[data-zmzai-receipt] summary::after {
  content: ""; width: 6px; height: 6px; flex: none; margin: 0 5px 3px;
  border: solid var(--zm-caption); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg);
}
[data-zmzai-receipt] details[open] summary::after { transform: rotate(225deg); margin-block: 4px 0; }
[data-zmzai-receipt] summary strong { font-weight: 570; overflow-wrap: anywhere; }
[data-zmzai-receipt="verified"] summary strong { color: var(--zm-live); }
[data-zmzai-receipt="failed"] summary strong { color: var(--zm-danger); }
[data-zmzai-receipt] summary span { margin-inline-start: auto; color: var(--zm-caption); white-space: nowrap; }
[data-zmzai-receipt] button { color: var(--zm-action); cursor: pointer; font: inherit; text-align: start; border: 0; }
.zm-receipt-files button { padding: 0; background: transparent; overflow-wrap: anywhere; }
[data-zmzai-receipt] button:hover { text-decoration: underline; }
[data-zmzai-receipt] :is(summary,button):focus-visible { outline: 2px solid var(--zm-action); outline-offset: 2px; }
.zm-receipt-body { display: grid; gap: 10px; padding-block: 8px 2px; overflow-wrap: anywhere; }
.zm-receipt-count { color: var(--zm-muted); font-size: 12px; }
.zm-receipt-files { display: grid; gap: 6px; }
.zm-receipt-path { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; min-width: 0; }
.zm-receipt-scope { color: var(--zm-muted); background: var(--zm-secondary); border-radius: 5px; padding: 1px 6px; font-size: 12px; }
.zm-receipt-scope:is([data-file-scope="outside"],[data-file-scope="unknown"]) { color: var(--zm-danger); }
.zm-receipt-metrics {
  display: flex; flex-wrap: wrap; gap: 2px 14px;
}
.zm-receipt-check { display: grid; gap: 2px; border-inline-start: 2px solid var(--zm-rule); padding-inline-start: 10px; }
.zm-receipt-check code { font: 12px/1.6 var(--zm-code); color: var(--zm-ink); white-space: pre-wrap; }
.zm-receipt-metrics { font-size: 12px; color: var(--zm-caption); }
.zm-receipt-retry { margin-block-start: 6px; padding: 4px 10px; background: var(--zm-tint); border-radius: 6px; }

/* Hide internal package identifiers, keeping plugin actions and notices. */
[data-plugin-detail^="@deepseek-ai/"] [data-plugin-name],
[data-plugin-detail^="@deepseek-ai/"] [data-plugin-source],
[data-market-detail^="@deepseek-ai/"] [class*="_meta"] { display: none !important; }
/* Code's drafting surface. Keep conversation history and diffs on solid paper. */
body [class$="_scrollBody"]:has([data-composer-seat] [class*="_composerHero"]) {
  background-image: radial-gradient(color-mix(in srgb,var(--zm-action) 11%,transparent) .8px, transparent 1px);
  background-size: 18px 18px;
}
body [class*="_composerHero"] [data-composer-card]{
  border-radius:18px;
  box-shadow:0 0 0 1px color-mix(in srgb,var(--zm-action) 25%,var(--zm-rule)),0 12px 34px #10296210;
}
body [class*="_composerHero"] [data-composer-card]:focus-within{
  box-shadow:0 0 0 1.5px var(--zm-action),0 0 0 5px color-mix(in srgb,var(--zm-action) 8%,transparent),0 15px 36px #1029620f;
}
body [data-zmzai-starters] button{
  border:1px solid var(--zm-rule);background:var(--zm-paper);box-shadow:0 3px 10px #12234605;gap:6px 10px;
}
body [data-zmzai-starters] button:hover{background:var(--zm-secondary);border-color:var(--zm-action)}
body button[class$="_newSession"]:has([class*="_newSessionLabel "]){background:var(--zm-action);color:var(--zm-on-action);border-radius:10px}
body button[class$="_newSession"]:has([class*="_newSessionLabel "]) [class*="_newSessionShortcut"] *{color:var(--zm-on-action)}
body button[aria-label="工作台菜单"]{font-weight:600;color:var(--zm-ink)}
body button[aria-label="工作台菜单"][data-account-name][data-collapsed="false"][aria-haspopup="menu"] {height:42px;gap:10px;padding-inline:8px;border-radius:10px;display:flex;align-items:center}
body [data-account-name] > :is(span,svg){display:none}
body button[data-account-name]::before{content:attr(data-initial);display:grid;place-items:center;flex:none;width:27px;height:27px;border-radius:50%;background:var(--zm-tint);color:var(--zm-action);font-size:14px}
body button[data-account-name][data-collapsed="false"]::after{content:attr(data-account-name);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
body [role=menu][class*="_signedOutMenu"]{min-width:202px;border-radius:14px;background:var(--zm-paper);box-shadow:0 8px 28px #0f23511a,0 0 0 1px var(--zm-rule)}
body [role=menu][class*="_signedOutMenu"] [role=menuitem]{min-height:37px;border-radius:8px}
body button[data-account-name][data-collapsed="false"]>svg{display:block;order:1;flex:none;margin-left:auto;color:var(--zm-caption);width:17px;height:17px}
body [data-account-name][aria-expanded="true"]{background:var(--zm-selected)}
body .zm-account-menu[role=menu]{width:244px;max-width:calc(100vw - 24px);box-sizing:border-box;padding:6px;border-radius:16px;background:var(--zm-paper);color:var(--zm-ink);box-shadow:0 12px 32px #1024491c,0 0 0 1px var(--zm-rule)}
body .zm-account-menu [role=menuitem]{min-height:36px;font:inherit;font-size:14px;font-weight:500;padding:7px 12px;gap:11px;border-radius:9px}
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
body .zm-settings{display:grid;grid-template-columns:minmax(0,1fr);gap:18px;padding:8px 0;color:var(--zm-ink)}
body .zm-settings h2{font-size:18px;line-height:28px;font-weight:600;margin:0 0 4px}
body .zm-settings-row>div:first-child{min-width:0;overflow-wrap:anywhere}
body .zm-settings .zm-balance{font-size:21px;line-height:30px;font-weight:600;color:var(--zm-ink)}
body .zm-settings button.zm-primary{background:var(--zm-action);border-color:var(--zm-action);color:var(--zm-on-action)}
body .zm-settings button.zm-primary:hover{background:var(--zm-action);filter:brightness(1.1)}
body .zm-settings button:disabled{opacity:.6;cursor:default}
body .zm-settings button[role=switch]{border:none;border-radius:18px;padding:3px;background:var(--zm-caption);width:36px;height:21px}
body .zm-settings button[role=switch]::before{content:"";display:block;width:15px;height:15px;border-radius:50%;background:var(--zm-paper)}
body .zm-settings button[role=switch][aria-checked=true]{background:var(--zm-action)}
body .zm-settings button[role=switch][aria-checked=true]::before{transform:translateX(15px)}
body .zm-settings-card{border:1px solid var(--zm-rule);border-radius:14px;background:var(--zm-paper);padding:0 16px;overflow:hidden}
body .zm-settings-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:15px 0;border-bottom:1px solid var(--zm-rule)}
body .zm-settings-row:last-child{border-bottom:0}body .zm-settings-row strong{font-size:14px;font-weight:600}
body .zm-settings p{margin:4px 0 0;font-size:12px;line-height:1.55;color:var(--zm-muted)}
body .zm-settings button{flex:none;border:1px solid var(--zm-rule);border-radius:8px;background:var(--zm-paper);color:var(--zm-ink);padding:7px 12px;font:inherit;font-size:12px;cursor:pointer}
body .zm-settings button:hover{background:var(--zm-secondary);border-color:var(--zm-action)}body .zm-settings button:focus-visible{outline:2px solid var(--zm-action);outline-offset:2px}
body .zm-settings-buttons,body .zm-settings-inline{display:flex;flex-shrink:0;gap:8px;flex-wrap:wrap}body .zm-settings-inline{padding:0 0 14px}
body .zm-settings-pair{display:flex;gap:18px;align-items:center;padding:18px 0;flex-wrap:wrap}body .zm-settings-pair img{width:192px;height:192px;background:white;border-radius:10px}body .zm-settings-pair code{display:block;font-size:21px;font-weight:700;letter-spacing:.12em;margin-top:9px}
body .zm-settings-report{white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.7 ui-monospace,monospace;color:var(--zm-muted);padding:12px 0}
body .zm-settings-confirm{margin:12px 0;padding:14px;border:1px solid var(--zm-rule);border-radius:12px;background:var(--zm-secondary)}body .zm-settings-confirm p{margin:0 0 12px;font-size:13px;color:var(--zm-ink)}body .zm-settings-notice{position:sticky;bottom:0;padding:12px;border:1px solid var(--zm-rule);border-radius:10px;background:var(--zm-paper);box-shadow:0 4px 16px #10296218;z-index:2}body .zm-settings-error{padding:10px 0;color:var(--zm-danger)!important}
` + readFileSync(new URL('./task-center.css', import.meta.url), 'utf8');
}
