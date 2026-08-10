// 假的 OpenAI 兼容服务，用于本地验证。真实路径 200，其它路径 404（触发客户端的 /v1 回退逻辑）。
import http from 'http';

const PORT = Number(process.env.MOCK_PORT || 18080);
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      if ((req.headers['authorization'] || '') !== 'Bearer test-key') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
      }
      let userText = '';
      try {
        userText = JSON.parse(body || '{}').messages?.find(m => m.role === 'user')?.content || '';
      } catch { /* ignore */ }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        id: 'mock-1',
        choices: [{ index: 0, message: { role: 'assistant', content: `【译文】${userText}` } }],
      }));
    }
    // 其它路径全部 404 → 触发客户端的 /v1 回退逻辑
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
  });
});
server.listen(PORT, () => console.log(`[mock-llm] listening on :${PORT}`));
