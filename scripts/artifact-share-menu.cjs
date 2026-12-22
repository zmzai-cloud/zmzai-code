// Called from the pinned DSH file menu with its existing authorized byte reader.
function artifactShareMenu(ctx, source, available, signal) {
  if (!window.zmzaiArtifactShare) return [];
  return [{
    id: 'shareArtifact',
    label: '创建产物分享链接…',
    separatorBefore: true,
    disabled: !available,
    failureLabel: '无法读取原始产物，请检查文件是否可用。',
    async run() {
      const file = await source.read(signal);
      if (file.size > 8 * 1024 * 1024) {
        ctx.contextMenus.notify('产物超过 8 MiB，无法分享。', false);
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      signal.throwIfAborted();
      const result = await window.zmzaiArtifactShare.create(source.name, bytes);
      if (result.error) ctx.contextMenus.notify(result.error, false);
      else if (result.url) ctx.contextMenus.notify('产物分享链接已复制。', true);
    },
  }];
}

function patchArtifactShareMenu(source, required) {
  const start = '/* zmzai-artifact-share */';
  const end = '/* /zmzai-artifact-share */';
  const entry = `${start}...(${artifactShareMenu.toString()})(ctx, source, available, lifetime.signal),${end}`;
  const existing = source.indexOf(start);
  if (existing !== -1) {
    const limit = source.indexOf(end, existing);
    if (limit === -1) throw Error('产物分享菜单构建标记不完整');
    return source.slice(0, existing) + entry + source.slice(limit + end.length);
  }

  const anchor = 'return[...mediaType.startsWith(`image/`)?';
  if (source.split(anchor).length !== 2) {
    if (required) throw Error('未找到唯一的 DSH 文件菜单接入点');
    return source;
  }
  return source.replace(anchor, 'return[' + entry + anchor.slice('return['.length));
}

module.exports = { patchArtifactShareMenu };
