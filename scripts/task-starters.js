// Only assist with drafting in a blank, editable new session. Never send a turn.
(() => {
  const starters = [
    ['熟悉项目', '梳理入口和启动方式', 'M3 4.5Q7 3 10 5Q13 3 17 4.5V16Q13 14.5 10 16.5Q7 14.5 3 16ZM10 5V16.5', '请只读检查当前项目，解释目录结构、关键入口和本地运行方式。列出依据的文件路径，并说明哪些步骤尚未验证。'],
    ['审查改动', '检查未提交的代码', 'M8.5 12.5a5 5 0 1 0 0-10 5 5 0 1 0 0 10ZM12 11l5 5M6.5 7.5l1.4 1.4 2.7-3', '请审查当前未提交的改动，按严重程度说明潜在回归、边界情况和遗漏的测试，附文件路径和行号。先不要修改文件。'],
    ['运行测试', '定位失败用例', 'M7 2.5h6M8 2.5v5l-5 8a1.3 1.3 0 0 0 1.1 2h11.8a1.3 1.3 0 0 0 1.1-2l-5-8v-5M6 11h8', '请确定本项目适用的测试命令，在现有权限内运行相关测试。分别列出通过、失败、跳过和未运行的项目，并给出失败项的复现步骤。'],
    ['修复失败测试', '复现问题并重新验证', 'M17 6a5 5 0 0 1-6.5 6.2l-4.6 4.6a2 2 0 0 1-2.8-2.8l4.6-4.6A5 5 0 0 1 14 3L11 6l.4 2.6 2.6.4z', '请先复现一条失败测试，未复现就停。已知路径时，首轮一起请求跑测试和读取相关代码。只修实现，不改测试，再跑原命令。两次都单独执行，不用管道。最后用两句说清改动、结果和未验证项。'],
  ];
  const hero = '[data-composer-seat] [class*="_composerHero"]';
  function icon(path) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('viewBox', '0 0 20 20');
    const line = document.createElementNS(svg.namespaceURI, 'path');
    line.setAttribute('d', path);
    svg.append(line);
    return svg;
  }
  function mount(container) {
    const editor = container.querySelector('[data-composer-input]');
    if (!editor || container.querySelector('[data-zmzai-starters]')) return;
    const bar = document.createElement('div');
    bar.dataset.zmzaiStarters = '';
    bar.setAttribute('role','group');
    bar.setAttribute('aria-label','快捷草稿');
    const heading = document.createElement('div');
    heading.textContent = '快捷草稿';
    bar.append(heading);
    for (const [title, detail, path, draft] of starters) {
      const action = document.createElement('button');
      action.type = 'button';
      action.title = '填入草稿，确认后再发送';
      action.append(icon(path));
      for (const [tag,text] of [['strong',title],['span',detail]]) {
        const item = document.createElement(tag);
        item.textContent = text;
        action.append(item);
      }
      action.append(icon('M5 5h10M5 5v10M5 5l10 10'));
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
    // Only handle navigation inside this group. The editor owns arrow keys
    // while typing, navigating suggestions or using an input method.
    bar.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const buttons = [...bar.querySelectorAll('button')];
      const index = buttons.indexOf(event.target);
      if (index < 0) return;
      event.preventDefault();
      event.stopPropagation();
      const offset = event.key === 'ArrowDown' ? 1 : -1;
      buttons[(index + offset + buttons.length) % buttons.length].focus();
    });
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
