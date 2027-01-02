import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext, Script } from 'node:vm';
import { readFileSync } from 'node:fs';
import { patchChatCode, patchFenceRenderer, patchCodeFont } from './scripts/chat-code.cjs';

test('代码块只替换会话正文，保留原有 Diff 和其他 Markdown 使用者的渲染器', () => {
  const host = 'function FenceCodeBlock({lang,code,streaming,labels,diff}){return "native"}'
    + 'function seat(lang,node,context){const language=lang,meta=null;return react_jsx_runtime.jsx(MarkdownFenceSeat,{lang,authoredLang:language,meta,code:node.value,streaming:context.streaming})}';
  const compiled = patchFenceRenderer(host, true);
  const seat = runInNewContext(compiled + ';seat', {
    react_jsx_runtime: {jsx: (_,props) => props.streaming}, MarkdownFenceSeat: null,
  });
  const node = { value:'graph LR\nA --> B', position:{start:{line:1},end:{line:3}} };
  assert.equal(seat('mermaid',node,{streaming:false}),true);
  assert.equal(seat('yunzai',node,{streaming:false}),true);
  node.position.end.line++;
  assert.equal(seat('mermaid',node,{streaming:false}),false);
  assert.equal(seat('yunzai',node,{streaming:false}),false);
  assert.equal(patchFenceRenderer(compiled, true), compiled);
  const renderer = runInNewContext(compiled + ';FenceCodeBlock', {
    react_jsx_runtime: {jsx: (component, props) => component(props)},
  });
  const labels = {zmChatCode: ({code,lang,streaming}) => [code,lang,streaming]};
  const code = 'hello\nworld';
  assert.deepEqual(renderer({code, labels, streaming:true}), [code,undefined,true]);
  assert.deepEqual(renderer({code, labels, lang:'js',diff:false}), [code,'js',undefined]);
  assert.equal(renderer({code, labels, diff:true}), 'native');
  assert.equal(renderer({code, labels:{}}), 'native');
  assert.throws(() => patchFenceRenderer(host + host, true), /接口发生变化/);
});

test('新装和反复构建只接入一次会话代码块，宿主和界面使用相同的默认代码字号', () => {
  const root = new URL('./node_modules/@deepseek-ai/', import.meta.url);
  for (const [file, patch, marker] of [
    ['chat/lib/client.js', patchChatCode, 'zmChatCode:ZMChatCode,'],
    ['primitives/lib/client.js', patchFenceRenderer, 'if(labels.zmChatCode&&!diff)'],
    ['theme/lib/client.js', patchCodeFont, 'max:16,default:13'],
    ['theme/lib/index.js', patchCodeFont, 'default: 13'],
  ]) {
    const input = readFileSync(new URL('dsh-client-ui-' + file, root), 'utf8');
    const prepared = patch(input, true);
    assert.ok(prepared.includes(marker), file);
    assert.equal(patch(prepared, true), prepared);
    if (!file.endsWith('index.js')) new Script(prepared);
  }
  const chat = 'function markdownLabels(t){return{code:{copyLabel:t("copy")}}}';
  const first = patchChatCode(chat, true);
  assert.equal(first.split('function ZMChatCode(').length, 2);
  assert.equal(patchChatCode(first, true), first);
  assert.throws(() => patchChatCode('function noLabels(){}', true), /接口发生变化/);
});

test('调整默认字号时保留显式值，拒绝改写其他字号和未识别的上游设置', () => {
  const spec = 'field:"codeFontSize",variable:"--dsh-code-font-size",min:10,max:16,default:11}';
  const other = ';codeFontSize:11;terminal:{default:11}';
  assert.equal(patchCodeFont(spec + other, true), spec.replace('default:11', 'default:13') + other);
  assert.throws(() => patchCodeFont(spec.replace('max:16','max:20'), true), /接口发生变化/);
});
