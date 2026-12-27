const { relayRefreshPath } = require('../relay-model-refresh.mjs');

// This hook is embedded in the pinned model picker. A successful Host write
// is followed by a read from the same directory the normal picker uses.
function useRelayModelRefresh(refreshCatalog, chinese) {
  const [status, setStatus] = (0,react.useState)({ busy: false });
  const pending = (0,react.useRef)(false);
  const refresh = async () => {
    if (pending.current) return;
    pending.current = true;
    setStatus({ busy: true });
    try {
      const response = await fetch(new URL(zmzaiRelayRefreshPath, document.baseURI), {
        method: 'POST', credentials: 'same-origin', redirect: 'error',
        signal: AbortSignal.timeout(25000),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !Number.isSafeInteger(result?.count)) throw Error(chinese ? result?.error : undefined);
      await refreshCatalog();
      setStatus({ busy: false, message: (chinese ? result?.warning : undefined)
        || (chinese ? `已刷新 ${result.count} 个 Relay 模型` : `Refreshed ${result.count} Relay models`) });
    } catch (error) {
      setStatus({ busy: false, failed: true, message: chinese
        ? (error.message || '刷新失败，请稍后重试。')
        : 'Refresh failed. Try again.' });
    } finally {
      pending.current = false;
    }
  };
  return { ...status, refresh };
}

function patchModelRefreshMenu(source, required) {
  const marker = '/* zmzai-code:relay-model-refresh */';
  if (source.includes(marker)) return source;
  // 0.4 adds the team projection. Match just the two known signatures so the
  // refresh action preserves the picker's own hooks and their order.
  const signatures = ['', 'useProjection,'].map(extra =>
    'function ModelSelect({locked,available,directory,load,select,resolveText,t,renderSlot,' + extra + 'useMobile,useDocumentPortal})'
  ).filter(value => source.includes(value));
  const [signature] = signatures;
  const handler = 'const{pending}=state;const busy=pending!==null;';
  const injection = 'return{available,directory:directory.store,load:';
  const keyboard = 'if(!open)return;if(pane.kind===`detail`&&event.key===`Tab`)';
  const menu = 'pane.kind===`effort`&&(0,react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment,';
  const anchors = [signature, handler, injection, keyboard, menu];
  if (signatures.length !== 1 || !anchors.every(anchor => source.split(anchor).length === 2)) {
    if (required) throw Error('模型选择器刷新接口发生变化');
    return source;
  }

  const hook = `${marker}const zmzaiRelayRefreshPath=${JSON.stringify(relayRefreshPath)};${useRelayModelRefresh}\n`;
  const button = '[`127.0.0.1`,`localhost`,`[::1]`].includes(location.hostname)&&(pane.kind===`root`||pane.kind===`model`)&&(0,react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment,{children:['
    + '(0,react_jsx_runtime.jsx)(`button`,{type:`button`,role:`menuitem`,"data-zmzai-refresh-models":true,'
    + 'className:ModelSelect_module_css_default.cell,"aria-disabled":relayRefresh.busy||busy,"aria-busy":relayRefresh.busy,'
    + 'onClick:()=>{if(!busy)relayRefresh.refresh()},children:'
    + 'relayRefresh.busy?(relayRefreshZh?`正在刷新…`:`Refreshing…`):(relayRefreshZh?`刷新模型列表`:`Refresh model list`)}),'
    + 'relayRefresh.message&&(0,react_jsx_runtime.jsx)(`div`,{role:relayRefresh.failed?`alert`:`status`,'
    + 'className:ModelSelect_module_css_default.status,children:relayRefresh.message})]}),';
  return source
    .replace(signature, () => hook + signature.replace('directory,load', 'directory,refreshCatalog,load'))
    .replace(handler, handler + 'const relayRefreshZh=t(`menu.model`)===`模型`;const relayRefresh=useRelayModelRefresh(refreshCatalog,relayRefreshZh);')
    .replace(injection, 'return{available,directory:directory.store,refreshCatalog:async()=>{models.catalog.invalidate();return directory.load()},load:')
    .replace(keyboard, () => 'if(!open)return;if(pane.kind===`model`&&event.target===searchRef.current&&event.key===`Tab`&&event.shiftKey){const action=menuRef.current?.querySelector(`[data-zmzai-refresh-models]`);if(action){event.preventDefault();action.focus();return}}' + keyboard.slice('if(!open)return;'.length))
    .replace(menu, () => button + menu);
}

module.exports = { patchModelRefreshMenu };
