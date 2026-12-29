import assert from 'node:assert/strict';
import test from 'node:test';
import { collect, prompts } from './scripts/visual-evaluation.mjs';
import { visualGuidance } from './conversation-options.mjs';

test('固定题单不因请求失败、缺失或中断而缩小分母，拒绝重复采样', async () => {
  const cases = await prompts();
  const attempts = [{id:'A01', started:true}, {id:'A01', status:502}, {id:'A02', started:true}];
  const results = collect(attempts, cases);
  assert.equal(results.length, 20);
  assert.deepEqual(results.slice(0, 3).map(r => r.status), [502, 'incomplete', 'absent']);
  assert.throws(() => collect([...attempts, attempts[0]], cases), /重复尝试/);
  assert.throws(() => collect([...attempts, attempts[1]], cases), /结果无对应/);
});

test('工作台语境下明确目录归属、暂停与采纳边界，其他项目保留自身语义', () => {
  assert.match(visualGuidance, /工作区.*主目录.*附加目录/);
  assert.match(visualGuidance, /失败或中断.*暂停.*手动继续/);
  assert.match(visualGuidance, /建议.*草稿.*手动发送/);
  assert.match(visualGuidance, /其他项目.*项目/);
});
