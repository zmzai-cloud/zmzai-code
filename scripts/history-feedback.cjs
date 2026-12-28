// Use the native search generation and accumulated pages. Retry only the
// current window; the effect cleanup aborts the previous stream and timer.
function historyFeedback(remote, count) {
  if (remote.status==='error' || remote.status==='unavailable' ||
      remote.complete===false && remote.progress && remote.progress.state!=='indexing') {
    return {text:remote.status==='unavailable'?'全文搜索不可用，仍可按标题和目录查找':'历史索引未完成，暂时无法获取全部结果',retry:true};
  }
  if (remote.complete===false) return {text:count?'正在索引，结果可能不完整':'正在整理历史会话'};
  if (remote.status==='ready' && !count) return {text:'未找到匹配的会话'};
  return null;
}

function patchHistoryFeedback(source, required) {
  if (!source.includes('function SearchResults(') && !required) return source;
  function edit(anchor, replacement) {
    if(source.includes(replacement)) return;
    if(source.split(anchor).length!==2) {
      if(required) throw Error('会话搜索接口发生变化 '+anchor.slice(0,48));
      return;
    }
    source=source.replace(anchor,()=>replacement);
  }
  edit('query,remote,resultLimit,showMore,','query,remote,resultLimit,showMore,zmRetry,');
  edit('const{before}=page;const showMore=', 'const{before}=page;const[zmAttempt,zmRefresh]=(0,react.useReducer)(n=>n+1,0);const showMore=');
  edit('remote:remoteSearch,resultLimit:page.limit,showMore,','remote:remoteSearch,resultLimit:page.limit,showMore,zmRetry:zmRefresh,');
  edit('before,searchSessions,searchRetryMs,searchRetryMaxMs]', 'before,searchSessions,zmAttempt,searchRetryMs,searchRetryMaxMs]');
  // A disconnected stream without a terminal frame must not spin forever.
  edit('frame.progress.state!==`indexing`}}return true};let timer=', 'frame.progress.state!==`indexing`}}throw Error("缺少搜索结束帧")};let timer=');
  const start='/* zm-history-status */',end='/* /zm-history-status */';
  const index=source.indexOf(start);
  if(index>=0) {
    const close=source.indexOf(end,index);
    if(close<0) throw Error('搜索状态标记不完整');
    source=source.slice(0,index)+source.slice(close+end.length);
  }
  const anchor='const skeleton=(loading||indexing||results.hasMore)';
  edit(anchor,start+'const zmStatus=('+historyFeedback+')(currentRemote,results.items.length);'+end+anchor);
  const tree='children:[(0,react_jsx_runtime.jsx)(`div`,{className:WorkspaceBrowser_module_css_default.searchTree,';
  edit(tree,'children:[zmStatus&&react.createElement("div",{className:"zm-history-status",role:"status"},zmStatus.text,zmStatus.retry&&react.createElement("button",{type:"button",onClick:zmRetry},"重试")),'+tree.slice(10));
  const empty='!skeleton&&results.items.length===0&&';
  const guarded='!zmStatus&&results.items.length===0&&!skeleton&&';
  if(source.split(empty).length===3) source=source.replaceAll(empty,guarded);
  if(required && source.split(guarded).length!==3) throw Error('会话搜索空状态接口发生变化');
  return source;
}
module.exports={historyFeedback,patchHistoryFeedback};
