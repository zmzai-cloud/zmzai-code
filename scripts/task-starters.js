// Only assist with drafting in a blank, editable new session. Never send a turn.
(() => {
  const starters = [
    ['熟悉项目', '结构、入口与启动方式', '请只读检查当前项目，解释目录结构、关键入口和本地运行方式。列出依据的文件路径，并说明哪些步骤尚未验证。'],
    ['审查改动', '风险、回归与遗漏', '请审查当前未提交的改动，按严重程度说明潜在回归、边界情况和遗漏的测试，附文件路径和行号。先不要修改文件。'],
    ['验证测试', '运行、定位与复现', '请确定本项目适用的测试命令，在现有权限内运行相关测试。分别列出通过、失败、跳过和未运行的项目，并给出失败项的复现步骤。'],
    ['修复失败测试', '复现、修复与复验', '请先复现一条失败测试，未复现就停。已知路径时，首轮一起请求跑测试和读取相关代码。只修实现，不改测试，再跑原命令。两次都单独执行，不用管道。最后用两句说清改动、结果和未验证项。'],
  ];
  const hero = '[data-composer-seat] [class*="_composerHero"]';
  function mount(container) {
    const editor = container.querySelector('[data-composer-input]');
    if (!editor || container.querySelector('[data-zmzai-starters]')) return;
    const bar = document.createElement('div');
    bar.dataset.zmzaiStarters = '';
    bar.setAttribute('role','group');
    bar.setAttribute('aria-label','任务草稿');
    for (const [title,detail,draft] of starters) {
      const action = document.createElement('button');
      action.type = 'button';
      action.title = '填入草稿，确认后再发送';
      for (const [tag,text] of [['strong',title],['span',detail]]) {
        const item = document.createElement(tag);
        item.textContent = text;
        action.append(item);
      }
      action.addEventListener('click', () => {
        const input = container.querySelector('[data-composer-input]');
        if (!input?.isContentEditable || input.textContent.trim() || input.querySelector('[contenteditable="false"]')) return;
        input.focus();
        // Use the editor's paste handler, including its undo history. No system clipboard access.
        const data = new DataTransfer();
        data.setData('text/plain', draft);
        input.dispatchEvent(new ClipboardEvent('paste', {bubbles:true,cancelable:true,clipboardData:data}));
      });
      bar.append(action);
    }
    container.append(bar);
  }
  // The same composer survives the first send and switching sessions.
  // Only its stack changes class when the empty conversation ends or returns.
  const watched = new WeakSet();
  function refresh() {
    document.querySelectorAll('[data-composer-seat] [class*="_composerStack"]').forEach(container => {
      function sync() {
        if (container.matches(hero)) mount(container);
        else container.querySelector('[data-zmzai-starters]')?.remove();
      }
      if (!watched.has(container)) {
        watched.add(container);
        new MutationObserver(sync).observe(container, {attributeFilter:['class']});
      }
      sync();
    });
  }
  refresh();
  new MutationObserver(records => {
    for (const change of records) {
      for (const node of change.addedNodes) {
        if (node.nodeType === 1 && (node.matches('[data-composer-input]') || node.querySelector('[data-composer-input]'))) {
          refresh();
          return;
        }
      }
    }
  }).observe(document.body, {subtree:true,childList:true});
})();
