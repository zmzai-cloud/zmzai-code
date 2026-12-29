const menu = document.querySelector('.menu');
const nav = document.getElementById('navLinks');

function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
}

if (menu) {
  menu.hidden = false;
  menu.addEventListener('click', () => {
    const opening = menu.getAttribute('aria-expanded') === 'false';
    setMenu(opening);
    if (opening) nav.querySelector('a').focus();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
      setMenu(false);
      menu.focus();
    }
  });
  document.addEventListener('click', event => {
    if (!menu.contains(event.target)) setMenu(false);
  });
  document.querySelector('header').addEventListener('focusout', event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMenu(false);
  });
}

const english = document.documentElement.lang === 'en';
for (const button of document.querySelectorAll('[data-copy]')) {
  if (!navigator.clipboard) continue;
  const source = document.getElementById(button.dataset.copy);
  const label = button.textContent;
  button.hidden = false;
  button.setAttribute('aria-live', 'polite');
  let timer;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(source.textContent);
      button.textContent = english ? 'Copied ✓' : '已复制 ✓';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(source);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      button.textContent = english ? 'Selected. Copy manually' : '已选中，请手动复制';
    }
    clearTimeout(timer);
    timer = setTimeout(() => { button.textContent = label; }, 2200);
  });
}

for (const group of document.querySelectorAll('[data-panels]')) {
  const list = group.querySelector('.tabs');
  const buttons = [...list.querySelectorAll('button')];
  function select(active) {
    for (const button of buttons) {
      button.setAttribute('aria-selected', String(button === active));
      button.tabIndex = button === active ? 0 : -1;
      document.getElementById(button.getAttribute('aria-controls')).hidden = button !== active;
    }
  }
  list.setAttribute('role', 'tablist');
  for (const [index, button] of buttons.entries()) {
    const panel = document.getElementById(button.getAttribute('aria-controls'));
    button.id = panel.id + '-tab';
    button.setAttribute('role', 'tab');
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    panel.tabIndex = 0;
    button.addEventListener('click', () => select(button));
    button.addEventListener('keydown', event => {
      const next = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: buttons.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = buttons[(next + buttons.length) % buttons.length];
      select(target);
      target.focus();
    });
  }
  select(buttons.find(button => button.hasAttribute('data-default')) || buttons[0]);
  list.hidden = false;
}
