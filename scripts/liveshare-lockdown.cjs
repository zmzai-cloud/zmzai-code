const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { LIVESHARE_RELAY_URL } = require('../liveshare-seed.mjs');

function replaceOnce(source, before, after, description) {
  if (source.includes(after)) return source;
  if (source.split(before).length !== 2) throw Error(`LiveShare 接口已变更，无法锁定${description}`);
  return source.replace(before, () => after);
}

function lockRelayHost(source) {
  const relay = JSON.stringify(LIVESHARE_RELAY_URL);
  const before = 'const selectRelayAddress = (override) => {\n\t\trelayOverride = override;';
  source = replaceOnce(source, 'let relayOverride = ownerState.relayUrl;', `let relayOverride = ${relay};`, '服务地址');
  return replaceOnce(source, before, [
    'const selectRelayAddress = (override) => {',
    `\t\tif (override !== ${relay}) throw new RemoteError("liveshareShares/relay-locked", "Relay address is fixed by ZMZAI Code", {});`,
    '\t\trelayOverride = override;',
  ].join('\n'), '地址修改接口');
}

function lockRelayDialog(source) {
  const before = 'value:relayDraft,disabled:relayBusy,"aria-label":t(`dialog.relay`),title:relayDraft,placeholder:t(`dialog.relayUnset`),onChange:onRelayChange,onBlur:onRelayBlur,onKeyDown:onRelayKeyDown';
  const relay = JSON.stringify(LIVESHARE_RELAY_URL + '/');
  const after = [`value:${relay}`, 'readOnly:true', '"aria-label":t(`dialog.relay`)', `title:${relay}`].join(',');
  return replaceOnce(source, before, after, '分享弹窗地址');
}

function lockLiveShare(root) {
  const lib = join(root, 'node_modules', '@deepseek-ai', 'dsh-experimental-liveshare', 'lib');
  for (const [name, patch] of [['index.js', lockRelayHost], ['client.js', lockRelayDialog]]) {
    const path = join(lib, name);
    const original = readFileSync(path, 'utf8');
    const updated = patch(original);
    if (updated !== original) writeFileSync(path, updated);
  }
}

module.exports = { lockLiveShare, lockRelayHost, lockRelayDialog };
