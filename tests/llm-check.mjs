// lib/llm.js 验证脚本。用法：
//   node tests/llm-check.mjs                             # 未配置路径
//   AI_BASE_URL=http://127.0.0.1:18080 AI_API_KEY=test-key  AI_MODEL_ID=test-model node tests/llm-check.mjs  # 成功路径（/v1 回退）
//   AI_BASE_URL=http://127.0.0.1:18080 AI_API_KEY=wrong-key AI_MODEL_ID=test-model node tests/llm-check.mjs  # 鉴权失败路径
import { aiConfigured, looksChinese, chunkText, translateText } from '../lib/llm.js';

function assert(cond, msg) {
  if (!cond) { console.error('FAIL: ' + msg); process.exit(1); }
  console.log('PASS: ' + msg);
}

if (!aiConfigured()) {
  assert(looksChinese('这是一个中文测试') === true, 'looksChinese 识别中文');
  assert(looksChinese('Hello world') === false, 'looksChinese 排除英文');
  try {
    await translateText('x');
    assert(false, '未配置时应抛出 AI_NOT_CONFIGURED');
  } catch (e) {
    assert(e.code === 'AI_NOT_CONFIGURED', '未配置时抛出 AI_NOT_CONFIGURED');
  }
} else {
  if (process.env.AI_API_KEY !== 'wrong-key') {
    const t = await translateText('Hello world');
    assert(t === '【译文】Hello world', `translateText 返回译文: ${t}`);
  } else {
    try {
      await translateText('test text');
      assert(false, '错误 key 应抛出 AUTH');
    } catch (e) {
      assert(e.code === 'AUTH', '错误 key 抛出 AUTH');
    }
  }
}

const big = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
const chunks = chunkText(big, 50);
assert(chunks.length > 1, `chunkText 分块 (${chunks.length} 块)`);
assert(chunks.every(c => c.length <= 50), 'chunkText 每块不超过 maxLen');
assert(chunks.join('\n') === big, 'chunkText 拼接还原原文');

console.log('\nALL PASS');
