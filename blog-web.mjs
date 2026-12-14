import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
const logo = readFileSync(new URL('./assets/zmzai-logo.png', import.meta.url)).toString('base64');
const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>用户登录 · ZMZAI Code</title><style>
:root{color-scheme:light dark;font-family:MiSans,"PingFang SC","Hiragino Sans GB",system-ui,sans-serif;color:#26272c;background:#fff}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px}.shell{width:min(100%,340px)}.brand{display:flex;justify-content:center;align-items:center;gap:10px;margin-bottom:34px}.brand img{width:29px;height:29px;object-fit:contain}.wordmark{font-size:20px;font-weight:680;letter-spacing:-.04em}.sub{font-size:11px;letter-spacing:.05em;color:#858994;margin-left:4px}.card{background:#fafafa;border:1px solid #e4e4e7;border-radius:5px;padding:25px}.card h1{font-size:16px;font-weight:650;margin:0 0 6px}.note{font-size:13px;line-height:1.6;color:#767b85;margin:0 0 22px}label{display:block;font-size:12px;font-weight:600;margin:14px 0 7px}input{font:inherit;font-size:14px;width:100%;padding:11px 12px;border:1px solid #dedfe2;border-radius:4px;background:#fff;color:inherit}input:focus{outline:2px solid #52545a;outline-offset:2px}button{width:100%;margin-top:21px;border:1px solid #1b1c20;border-radius:4px;background:#24252a;color:white;font:inherit;font-size:14px;font-weight:600;padding:11px;cursor:pointer}button:disabled{opacity:.6;cursor:wait}.error{color:#c62828;min-height:20px;font-size:12px;margin-top:12px}.foot{margin:20px 0 0;text-align:center;color:#969aa2;font-size:12px;line-height:1.6}@media(prefers-color-scheme:dark){:root{background:#171719;color:#f4f4f5}.brand img{filter:invert(1)}.sub,.note,.foot{color:#a1a1aa}.card{background:#222225;border-color:#3c3c42}input{background:#1a1a1d;border-color:#49494f}button{background:#efeff1;color:#1a1a1d;border-color:#efeff1}.error{color:#fb8d8d}}
</style></head><body><main class="shell"><div class="brand"><img alt="zmzai" src="data:image/png;base64,${logo}"><div><span class="wordmark">ZMZAI Code</span><span class="sub">编程工作台</span></div></div><div class="card"><h1>用户登录</h1><p class="note">使用 ZMZAI 账号登录，继续你的工作。</p><form id="login"><label for="email">邮箱</label><input id="email" name="email" type="email" autocomplete="username" required autofocus><label for="password">密码</label><input id="password" name="password" type="password" autocomplete="current-password" required><button id="submit" type="submit">登录并进入</button><div class="error" id="error" role="alert" aria-live="polite"></div></form></div><p class="foot">你的模型调用将使用当前账号。</p></main><script>
const ticket=location.hash.slice(1)||sessionStorage.getItem('ticket');if(ticket)sessionStorage.setItem('ticket',ticket);history.replaceState(null,'',location.pathname);document.querySelector('#login').addEventListener('submit',async event=>{event.preventDefault();const button=document.querySelector('#submit'),error=document.querySelector('#error');button.disabled=true;button.textContent='正在登录…';error.textContent='';try{const response=await fetch('/login',{method:'POST',headers:{'content-type':'application/json','x-login-token':ticket},body:JSON.stringify({email:document.querySelector('#email').value,password:document.querySelector('#password').value})});const result=await response.json();if(!response.ok)throw Error(result.error||'登录失败');document.querySelector('#password').value='';sessionStorage.removeItem('ticket');if(result.nextUrl)location.replace(result.nextUrl)}catch(e){error.textContent=e instanceof TypeError||e instanceof SyntaxError?'无法连接登录服务，请重新打开登录窗口。':e.message;button.disabled=false;button.textContent='登录并进入'}});
</script></body></html>`;

export function createLoginHandler({ token, start, unavailable = () => false }) {
  let used = false, busy = false;
  const handler = async (req, res, services) => {
    const host = new URL(services.url).host;
    if (req.headers.host !== host) { res.writeHead(403).end(); return true; }
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" });
      res.end(unavailable() ? page.replace('使用 ZMZAI 账号登录，继续你的工作。', '暂时无法恢复登录。请检查网络或钥匙串权限，恢复后可直接重新登录。') : page);
      return true;
    }
    if (req.method !== 'POST' || req.url !== '/login') return false;
    if (req.headers.origin !== services.url || req.headers['x-login-token'] !== token || used || busy || !req.headers['content-type']?.startsWith('application/json')) { res.writeHead(403).end(); return true; }
    busy = true;
    try {
      let data = ''; for await (const chunk of req) { data += chunk; if (data.length > 16384) throw new Error('请求过大'); }
      const input = JSON.parse(data);
      if (typeof input.email !== 'string' || typeof input.password !== 'string' || !input.email || !input.password) throw new Error('请输入邮箱和密码');
      const result = await services.login(input.email, input.password);
      if (!result.ok) { res.writeHead(401, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ error: '登录失败，请检查账号和密码' })); return true; }
      const catalog = await services.models();
      const nextUrl = await start(catalog);
      used = true;
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(JSON.stringify({ nextUrl }));
    } catch {
      res.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ error: '登录或启动失败，请稍后重试' }));
    } finally { busy = false; }
    return true;
  };
  handler.renew = () => {
    if (busy) throw Error('正在登录');
    used = false;
    token = randomBytes(24).toString('hex');
    return token;
  };
  return handler;
}
