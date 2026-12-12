import { readFileSync } from 'node:fs';

// The workbench loads this stylesheet from both Electron and the Web bundle.
// Prefer stable data attributes to generated CSS module names. Limit substring
// selectors to their component so plugin dialogs and Markdown stay intact.
export function buildLecternTheme() {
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
  --zm-secondary: #f8f8f9;
  --zm-selected: #e8e9ec;
  --zm-rule: #dedfe3;
  --zm-ink: #212328;
  --zm-muted: #595d66;
  --zm-caption: #6b707b;
  --zm-live: #197346;
  --zm-danger: #b52f3d;
  --zm-wait: #855922;
  --zm-shadow: 0 2px 5px #191c2208;
  --dsw-alias-border-l1: #ebebed;
}
body[data-ds-dark-theme] {
  --zm-paper: #171719;
  --zm-secondary: #202023;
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
[data-composer-seat] [class*="_headline"] { color: var(--zm-ink); font-weight: 620; letter-spacing: .01em; }
[data-composer-seat] [class*="_previewBadge"] {
  background: var(--zm-secondary); border: 1px solid var(--zm-rule); border-radius: 4px;
  font-weight: 500; color: var(--zm-muted); letter-spacing: .02em;
}
body button[class$="_newSession"]:has([class*="_newSessionLabel "]) {
  background: var(--zm-ink); color: var(--zm-paper);
  border: 1px solid transparent; border-radius: 6px; font-weight: 550;
}
body button[class$="_newSession"]:has([class*="_newSessionLabel "]):hover { background: color-mix(in srgb, var(--zm-ink) 88%, var(--zm-paper)); }
body button[class$="_newSession"]:has([class*="_newSessionLabel "]) [class*="_newSessionShortcut"] * { color: var(--zm-paper); }
[data-sidebar-workspace-header] { color: var(--zm-caption); }
[data-sidebar-list-area] [role="treeitem"] { border-radius: 5px; }
[data-sidebar-list-area] [role="treeitem"][aria-selected="true"] {
  background: var(--zm-selected); box-shadow: inset 2px 0 0 var(--zm-ink); font-weight: 550;
}
[data-sidebar-list-area] [data-row-key^="workspace:"] [class$="_title"] { font-weight: 550; }
[data-sidebar-scrollport], [data-conversation-region] { --dsw-alias-state-business-primary: var(--zm-ink); }

/* A compact composer with an always legible, distinct action for each state. */
body [data-composer-card] {
  background: var(--zm-paper); border-radius: 10px;
  box-shadow: 0 0 0 1px var(--zm-rule), var(--zm-shadow);
  transition: box-shadow 130ms ease-out;
}
body [data-composer-card]:focus-within {
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--zm-ink) 50%, var(--zm-rule)), var(--zm-shadow);
}
body [data-composer-placeholder] { color: var(--zm-caption); }
[data-composer-card] [data-slot="conversation.input.model"] button { color: var(--zm-ink); }
[data-composer-card] [class*="_triggerEffort"] { padding-inline-start: 4px; color: var(--zm-muted); }
[data-composer-card] button[class$="_primary"] {
  color: var(--zm-paper); background: var(--zm-ink); border-radius: 7px;
}
[data-composer-card] button[class$="_primary"]:hover:not(:disabled) {
  background: color-mix(in srgb, var(--zm-ink) 84%, var(--zm-paper));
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
[data-diff-line="add"] { background: color-mix(in srgb, var(--zm-live) 10%, transparent); }
[data-diff-line="del"] { background: color-mix(in srgb, var(--zm-danger) 10%, transparent); }

/* Hide internal package identifiers, keeping plugin actions and notices. */
[data-plugin-detail^="@deepseek-ai/"] [data-plugin-name],
[data-plugin-detail^="@deepseek-ai/"] [data-plugin-source],
[data-market-detail^="@deepseek-ai/"] [class*="_meta"] { display: none !important; }
`;
}
