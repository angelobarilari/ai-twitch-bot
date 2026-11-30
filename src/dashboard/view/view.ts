export const dashboardHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI Twitch Bot · Control room</title><link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script></head>
<body><main><header><div><span class="eyebrow">AI TWITCH BOT</span><h1>Control room</h1><p>Channel health, queue and curated memory.</p></div><span class="badge">Local dashboard</span></header>
<form id="login" class="panel"><label for="token">Operator access token</label><div class="row"><input id="token" type="password" autocomplete="off" required placeholder="Enter your dashboard token"><button>Connect</button></div></form>
<p id="feedback" role="status" aria-live="polite">Connect to load channel state.</p>
<section id="workspace" hidden><div class="toolbar"><label for="channel">Channel</label><select id="channel"></select><button id="refresh" type="button" class="secondary">Refresh</button><button id="logout" type="button" class="secondary">Disconnect</button></div>
<section class="grid" aria-label="Channel state"><article class="panel"><h2>AI</h2><p id="ai" class="metric"></p><p id="provider"></p></article><article class="panel"><h2>Queue</h2><p id="queue" class="metric"></p><button id="clear" type="button" class="secondary">Clear waiting questions</button></article><article class="panel"><h2>Health</h2><dl id="health"></dl><button id="obs" type="button" class="secondary">Read OBS status</button></article></section>
<section class="panel"><div class="toolbar"><div><h2>Channel memory</h2><p id="memory-state"></p></div><button id="enable" type="button" class="secondary">Enable memory</button><button id="disable" type="button" class="danger">Disable and erase</button></div><div id="facts"></div>
<form id="memory-form"><h3>Add or edit a fact</h3><div class="fields"><label>Action<select id="action"><option value="add">Add</option><option value="edit">Edit</option></select></label><label>Key<input id="key" required pattern="[a-z0-9_-]{1,24}" maxlength="24"></label><label>TTL in minutes<input id="ttl" type="number" min="1" max="43200" value="1440" required></label></div><label>Fact<textarea id="text" maxlength="200" required rows="3"></textarea></label><button>Save fact</button></form></section></section>
<footer>Only curated facts appear here. Viewer questions and AI answers stay out of the dashboard.</footer></main></body></html>`;

export const dashboardCss = `:root{font-family:system-ui,sans-serif;color:#e9ecf4;background:#0e1320;color-scheme:dark;font-size:16px}*{box-sizing:border-box}body{margin:0}main{max-width:1120px;margin:auto;padding:48px 24px}header,.toolbar,.row{display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap}header{margin-bottom:32px}h1{font-size:2.5rem;letter-spacing:-.04em;margin:8px 0}h2{font-size:1.125rem;margin:0 0 16px}h3{font-size:1rem}p,footer{color:#aeb9d0;line-height:1.6}.eyebrow{font-size:.875rem;font-weight:700;letter-spacing:.12em;color:#ac9aff}.badge{padding:8px 14px;border:1px solid #394359;border-radius:24px;font-size:.875rem}.panel{padding:24px;border:1px solid #303c53;border-radius:16px;background:#171f30;margin-bottom:20px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}.metric{color:#fff;font-size:1.5rem;margin:8px 0}.toolbar{margin-bottom:24px}.row input{flex:1}input,select,textarea,button{font:inherit;min-height:44px;border-radius:8px;padding:10px 14px}input,select,textarea{background:#0e1524;border:1px solid #526078;color:#fff}textarea{width:100%;resize:vertical}label{display:block;font-size:.875rem;line-height:2}button{cursor:pointer;background:#ae9aff;color:#17112c;border:1px solid transparent;font-weight:600}.secondary{color:#e2e7f3;background:#28344c;border-color:#526078}.danger{background:#452935;color:#ffdce2;border-color:#9b5367}button:disabled{opacity:.6;cursor:wait}:focus-visible{outline:3px solid #b9a9ff;outline-offset:3px}.fields{display:flex;gap:16px;flex-wrap:wrap}.fields input,.fields select{display:block;max-width:100%}dl{display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:.875rem}dd{margin:0;text-align:right}.fact{padding:16px 0;border-top:1px solid #394359;overflow-wrap:anywhere}.fact p{color:#e2e7f3;margin:8px 0}.fact small{color:#aeb9d0;font-size:.875rem}footer{font-size:.875rem;margin-top:24px}#feedback{min-height:26px}#memory-form{margin-top:24px;border-top:1px solid #394359;padding-top:16px}#memory-form button{margin-top:12px}@media(max-width:800px){.grid{grid-template-columns:1fr}.grid .panel{margin:0}.grid{margin-bottom:20px}main{padding:24px 16px}h1{font-size:2rem}.fields{display:block}.fields input,.fields select{width:100%}}`;

export const dashboardJs = `const el = id => document.getElementById(id);
let token = '', states = [], busy = false;
const feedback = message => { el('feedback').textContent = message; };
const api = async (path, body) => {
  const response = await fetch(path, {method: body ? 'POST' : 'GET', headers: {Authorization: 'Bearer ' + token, ...(body ? {'Content-Type': 'application/json'} : {})}, ...(body ? {body: JSON.stringify(body)} : {}), signal: AbortSignal.timeout(7000)});
  if (!response.ok) throw new Error(response.status === 401 ? 'Access denied. Check your token.' : 'Request failed. Check the channel, inputs and integration availability.');
  return response.json();
};
const render = () => {
  const state = states.find(item => item.channel === el('channel').value);
  if (!state) return;
  el('ai').textContent = state.aiEnabled ? 'Enabled' : 'Disabled';
  el('provider').textContent = state.provider + ' · ' + state.mode + ' · ' + state.language;
  el('queue').textContent = (state.queue.active ? '1 active' : 'Idle') + ' · ' + state.queue.waiting + ' waiting';
  el('health').replaceChildren();
  for (const [key, value] of Object.entries({...state.health, ...state.integrations})) { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = key === 'gemini' ? 'AI provider' : key; dd.textContent = value; el('health').append(dt, dd); }
  el('memory-state').textContent = state.memoryEnabled ? state.facts.length + ' active facts · expired facts are hidden' : 'Disabled · no facts retained';
  el('facts').replaceChildren();
  for (const fact of state.facts) {
    const article = document.createElement('article'), title = document.createElement('strong'), text = document.createElement('p'), expiry = document.createElement('small'), remove = document.createElement('button');
    article.className = 'fact'; title.textContent = fact.id; text.textContent = fact.text; expiry.textContent = 'Expires ' + new Date(fact.expiresAt).toLocaleString(); remove.textContent = 'Remove'; remove.className = 'secondary'; remove.type = 'button';
    remove.onclick = () => run(async () => { await api('/api/memory', {channel: state.channel, action: 'remove', id: fact.id}); await refresh(); feedback('Fact removed.'); });
    article.append(title, text, expiry, document.createElement('br'), remove); el('facts').append(article);
  }
};
const refresh = async () => {
  const sessionToken = token;
  const result = await api('/api/state');
  if (!token || token !== sessionToken) return;
  states = result;
  const selected = el('channel').value; el('channel').replaceChildren();
  for (const state of states) { const option = document.createElement('option'); option.value = state.channel; option.textContent = '#' + state.channel; el('channel').append(option); }
  if (states.some(item => item.channel === selected)) el('channel').value = selected;
  el('workspace').hidden = false; render();
};
const run = async task => { if (busy) return; busy = true; try { await task(); } catch { feedback('Request failed. Check your token, inputs and integration availability.'); } finally { busy = false; } };
el('login').onsubmit = event => { event.preventDefault(); token = el('token').value; el('token').value = ''; run(async () => { await refresh(); el('login').hidden = true; feedback('Connected. State refreshes every 5 seconds.'); }); };
el('channel').onchange = render;
el('refresh').onclick = () => run(refresh);
el('logout').onclick = () => { token = ''; states = []; el('workspace').hidden = true; el('login').hidden = false; el('facts').replaceChildren(); feedback('Disconnected.'); };
el('memory-form').onsubmit = event => { event.preventDefault(); const body = {channel: el('channel').value, action: el('action').value, id: el('key').value, text: el('text').value, ttlMinutes: Number(el('ttl').value)}; run(async () => { await api('/api/memory', body); el('text').value = ''; await refresh(); feedback('Fact saved.'); }); };
for (const [id, action] of [['enable','on'],['disable','off']]) el(id).onclick = () => { if (action === 'off' && !confirm('Disable memory and erase all channel facts?')) return; const channel = el('channel').value; run(async () => { await api('/api/memory', {channel, action}); await refresh(); feedback('Memory updated.'); }); };
el('clear').onclick = () => { const channel = el('channel').value; if (!confirm('Clear waiting questions for this channel?')) return; run(async () => { const result = await api('/api/queue/clear', {channel}); await refresh(); feedback(result.count + ' waiting questions cleared.'); }); };
el('obs').onclick = () => run(async () => { const result = await api('/api/obs'); feedback(result.active ? 'OBS is streaming.' : 'OBS is not streaming.'); });
setInterval(() => { if (token && !document.hidden) run(refresh); }, 5000);`;
