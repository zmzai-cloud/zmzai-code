import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
const logo = readFileSync(new URL('./assets/zmzai-logo.png', import.meta.url)).toString('base64');
const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>用户登录 · ZMZAI Code</title><style>
:root{color-scheme:light dark;--bg:#fff;--ink:#14213b;--muted:#5d6b83;--accent:#294fc0;--line:#d5dbe6;--hover:#f4f7fc;--dot:#e1e7f2;--on-accent:white;font:14px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:var(--ink);background:var(--bg)}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:32px 24px}
body:before{content:"";position:fixed;inset:0;z-index:-1;background:radial-gradient(var(--dot) .8px,transparent 1px) center/18px 18px;mask-image:radial-gradient(ellipse 56% 68% at center,transparent 35%,black)}
main{width:min(100%,344px);text-align:center;padding-bottom:4vh}
h1{display:flex;align-items:center;justify-content:center;gap:12px;font:650 31px/1.3 -apple-system,"Segoe UI",sans-serif;letter-spacing:-.045em;margin:0}
h1 img{width:46px}
p{font-size:14px;line-height:1.65;margin:12px 0 30px;color:var(--muted)}
button,input{width:100%;height:45px;font:inherit;color:inherit;border-radius:10px;border:1px solid var(--line);background:var(--bg);padding:0 14px}
button{cursor:pointer;display:flex;align-items:center;justify-content:center;gap:9px;font-weight:550}
button svg{width:17px;height:17px;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;fill:none}
button:hover{background:var(--hover)}
button:disabled{opacity:.6;cursor:wait}
.primary{background:var(--accent);color:var(--on-accent);border:0}
.primary:hover{background:var(--accent);filter:brightness(.93)}
:focus-visible{outline:3px solid #799aff70;outline-offset:2px}
#use-email{margin-top:12px}
label{display:block;text-align:left;margin:16px 0 7px;font-size:13px;font-weight:550}
#submit{margin-top:22px}
#back{margin:12px auto 0;border:0;background:none;width:auto;height:32px;color:var(--accent)}
.error{color:#b3312b;margin-top:14px;line-height:1.6}
.error:empty{display:none}
.foot{font-size:13px;margin:26px 0 0}
a{color:var(--accent);text-decoration:none;font-weight:550}
a:hover,#back:hover{text-decoration:underline}
@media(prefers-color-scheme:dark){:root{--bg:#121722;--ink:#f4f7ff;--muted:#acb7cc;--line:#38445b;--accent:#abc4ff;--on-accent:#142647;--dot:#283249;--hover:#20293b}h1 img{filter:invert(1)}.error{color:#ffaca5}}
</style></head><body><main>
<h1><img alt="" src="data:image/png;base64,${logo}">ZMZAI Code</h1>
<p id="note" aria-live="polite">使用 ZMZAI 账号登录</p>
<div id="choices" hidden>
<button id="browser" class="primary" type="button">通过浏览器登录<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5M10 14 21 3m-8 0h8v8"/></svg></button>
<button id="use-email" type="button"><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="2" y="4.5" width="20" height="15" rx="3"/><path d="m3 6 9 7 9-7"/></svg>使用邮箱登录</button>
</div>
<form id="login"><label for="email">邮箱</label><input id="email" type="email" autocomplete="username" placeholder="you@example.com" required>
<label for="password">密码</label><input id="password" type="password" autocomplete="current-password" placeholder="输入密码" required>
<button id="submit" class="primary" type="submit">登录</button>
<button id="back" type="button" hidden>返回登录方式</button></form>
<div class="error" id="error" role="alert"></div>
<p class="foot">还没有账号？ <a href="https://auth.zmzai.cloud/register" target="_blank" rel="noreferrer">注册 ZMZAI 账号</a></p></main><script>
const ticket=location.hash.slice(1)||sessionStorage.getItem('ticket');
if(ticket)sessionStorage.setItem('ticket',ticket);
history.replaceState(null,'',location.pathname);
const $=id=>document.getElementById(id);
const initialNote=$('note').textContent;
function chooseEmail(email){
  $('choices').hidden=email;
  $('login').hidden=!email;
  $('error').textContent='';
  $('note').textContent=initialNote;
  $('password').value='';
  $(email?'email':'browser').focus();
}
$('use-email').onclick=()=>chooseEmail(true);
$('back').onclick=()=>chooseEmail(false);
async function enter(event){
  event.preventDefault();
  const sso=event.currentTarget.id==='browser';
  $('submit').disabled=$('browser').disabled=true;
  $('error').textContent='';
  try{
    const response=await fetch(sso?'/browser':'/login',{method:'POST',headers:{'content-type':'application/json','x-login-token':ticket},body:JSON.stringify(sso?{}:{email:$('email').value,password:$('password').value})});
    const result=await response.json();
    if(!response.ok)throw Error(result.error||'登录失败');
    if(sso){$('note').textContent='等待浏览器确认，完成后将自动进入工作台';$('browser').textContent='重新打开浏览器 ↗';return}
    $('password').value='';sessionStorage.removeItem('ticket');
    if(result.nextUrl)location.replace(result.nextUrl);
  }catch(e){$('error').textContent=e instanceof TypeError||e instanceof SyntaxError?'无法连接登录服务，请重试。':e.message}
  finally{$('submit').disabled=$('browser').disabled=false}
}
$('login').addEventListener('submit',enter);
$('browser').addEventListener('click',enter);
</script></body></html>`;
export function createLoginHandler({ token, start, openBrowser, unavailable = () => false }) {
  let used = false, busy = false, pending;
  const handler = async (req, res, services) => {
    const host = new URL(services.url).host;
    if (req.headers.host !== host) { res.writeHead(403).end(); return true; }
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" });
      const view = openBrowser ? page.replace('<div id="choices" hidden>', '<div id="choices">')
        .replace('<form id="login">', '<form id="login" hidden>')
        .replace('id="back" type="button" hidden','id="back" type="button"') : page;
      res.end(unavailable() ? view.replace('使用 ZMZAI 账号登录', '暂时无法恢复登录。请检查网络或钥匙串权限，恢复后可直接重新登录。') : view);
      return true;
    }
    if (req.method === 'GET' && req.url.startsWith('/desktop/callback?')) {
      const code = new URL(req.url, services.url).searchParams.get('code');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Type','text/html; charset=utf-8');
      const finish = (status,text) => res.writeHead(status).end('<!doctype html><title>ZMZAI Code</title><main style="margin:18vh auto;max-width:380px;font:16px system-ui;color:#112047"><strong style="color:#274fc3">ZMZAI Code</strong><h2>'+text+'</h2>请返回桌面客户端。可以关闭此页面。</main>');
      if (!pending || used || busy || pending.until < Date.now() || !/^[A-Za-z0-9_-]{43}$/.test(code || '')) {
        finish(400,'登录请求已失效'); return true;
      }
      busy=true;
      try {
        const result=await services.exchange(code,pending.verifier);
        if (!result.ok) { finish(401,'授权已失效，请重新登录'); return true; }
        pending=undefined;
        await start(await services.models());
        used=true;
        finish(200,'已登录工作台');
      } catch { finish(502,'启动失败，请重新登录'); }
      finally { busy=false; }
      return true;
    }
    if (req.method !== 'POST' || !['/login','/browser'].includes(req.url)) return false;
    if (req.headers.origin !== services.url || req.headers['x-login-token'] !== token || used || busy || !req.headers['content-type']?.startsWith('application/json')) { res.writeHead(403).end(); return true; }
    busy = true;
    try {
      if (req.url === '/browser') {
        if (!openBrowser) { res.writeHead(404).end(); return true; }
        const verifier=randomBytes(32).toString('base64url');
        pending={ verifier, until:Date.now()+600000 };
        const challenge=createHash('sha256').update(verifier).digest('base64url');
        openBrowser('/desktop?port='+new URL(services.url).port+'&challenge='+challenge);
        res.writeHead(200,{'content-type':'application/json'}).end('{}');return true;
      }
      let data = ''; for await (const chunk of req) { data += chunk; if (data.length > 16384) throw new Error('请求过大'); }
      const input = JSON.parse(data);
      if (typeof input.email !== 'string' || typeof input.password !== 'string' || !input.email || !input.password) throw new Error('请输入邮箱和密码');
      const result = await services.login(input.email, input.password);
      if (!result.ok) { res.writeHead(401, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ error: result.error || '登录失败，请检查账号和密码' })); return true; }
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
    pending = undefined;
    used = false;
    token = randomBytes(24).toString('hex');
    return token;
  };
  return handler;
}
