import { readFileSync } from 'node:fs';

export function buildLecternTheme() {
  const logo = readFileSync(new URL('./assets/zmzai-logo.png', import.meta.url)).toString('base64');
  return `
body { font-family: MiSans, "PingFang SC", "Hiragino Sans GB", system-ui, sans-serif; }
body:not([data-ds-dark-theme]) {
  --dsw-alias-bg-base: #fff;
  --dsw-alias-bg-layer-1: #fff;
  --dsw-alias-bg-module-platform: #f8f8f9;
  --dsw-specific-sidebar-fill: #f8f8fa;
  --dsw-alias-border-l1: #ebebed;
  --dsw-alias-border-l2: #dedee2;
  --dsw-alias-brand-primary: #25262a;
}
body[data-ds-dark-theme] {
  --dsw-alias-bg-base: #171719;
  --dsw-alias-bg-layer-1: #1f1f22;
  --dsw-alias-bg-module-platform: #26262a;
  --dsw-specific-sidebar-fill: #202023;
  --dsw-alias-border-l1: #35353b;
  --dsw-alias-border-l2: #45454b;
  --dsw-alias-brand-primary: #efeff1;
}
[class*="_brandMark"] > * { display: none !important; }
[class*="_brandMark"]::before { content: ""; display: block; width: 23px; height: 23px; background: center / contain no-repeat url("data:image/png;base64,${logo}"); }
body[data-ds-dark-theme] [class*="_brandMark"]::before { filter: invert(1); }
[class*="_brandName"] > * { display: none !important; }
[class*="_brandName"]::after { content: "ZMZAI Code"; font-size: 17px; font-weight: 680; letter-spacing: -.035em; }
[class*="_fishHitbox"] > * { display: none !important; }
[class*="_fishHitbox"]::before { content: ""; display: block; width: 32px; height: 32px; background: center / contain no-repeat url("data:image/png;base64,${logo}"); }
body[data-ds-dark-theme] [class*="_fishHitbox"]::before { filter: invert(1); }
[class*="_newSession"] { border-radius: 5px; }
/* Internal npm identifiers are implementation details; leave the plugin itself usable. */
[data-plugin-detail^="@deepseek-ai/"] [data-plugin-name],
[data-plugin-detail^="@deepseek-ai/"] [data-plugin-source],
[data-market-detail^="@deepseek-ai/"] [class*="_meta"] { display: none !important; }
`;
}
