// Embedded into the settings client by rebrand-client. Keep the original
// modal, focus trap, acknowledgement/version store and error handling.
function zmWelcome({ jsx, jsxs }, title) {
  if (title !== '欢迎使用 ZMZAI Code') return null;
  const steps = [
    ['打开项目', '可以直接对话，也可以在侧栏添加项目文件夹。',
      'M2.5 6A1.5 1.5 0 0 1 4 4.5h5l2.5 2.8H20A1.5 1.5 0 0 1 21.5 9v9a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18ZM3 10.5h18'],
    ['描述任务', jsxs('span', { children: ['输入 ', jsx('kbd', {children: '@'}), ' 引用文件，输入 ', jsx('kbd', {children: '/'}), ' 查看命令。'] }),
      'M6 17.5 3 20V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2ZM7.5 9h9M7.5 12.5H13'],
    ['确认权限', '只想了解代码时选「只读」。批准命令前，先检查执行范围。',
      'M12 2.5 4.5 5.7v5.1q0 7 7.5 10.7 7.5-3.7 7.5-10.7V5.7ZM8.7 11.5l2.3 2.3 4.6-4.6'],
  ];
  return jsx('ol', { className: 'zm-first-run', children: steps.map(([label, detail, d]) =>
    jsxs('li', { children: [
      jsx('svg', { 'aria-hidden': true, viewBox: '0 0 24 24', children: jsx('path', { d }) }),
      jsx('strong', { children: label }),
      jsx('div', { children: detail }),
    ] }, label)) });
}

module.exports = { zmWelcome };
