// AI 助手：浏览器直连硅基流动，流式 SSE 手写解析（原生 fetch + ReadableStream）
// Key 只存本机 localStorage（haoai_ai_key），不写进任何代码文件，不上传服务器
// 直连被 CORS 拦时自动改走 /api/ai-proxy 中转（Key 放请求头传过去，函数原样转发）
// 对话只存在页面内存里，刷新即清，不做历史持久化

const AI_API = 'https://api.siliconflow.cn/v1/chat/completions';
const AI_PROXY = '/api/ai-proxy';
const KEY_STORE = 'haoai_ai_key';
const MODEL_STORE = 'haoai_ai_model';
const DEFAULT_MODEL = 'Qwen/Qwen2.5-7B-Instruct';

// 四个预设场景：点击只把提示词填进输入框，不直接发送
const PRESETS = {
  summarize: '请帮我总结以下资料的要点，分条列出，每条不超过 20 字：',
  explain: '请用大一学生能听懂的话解释这个概念，举一个生活中的例子：',
  contest: '我是计算机专业大一学生，请推荐 5 个适合我参加的竞赛，说明报名时间和备赛重点：',
  note: '请把下面的内容整理成一份结构化笔记，用 # 标题、## 小标题、- 列表的 Markdown 格式：',
};

const msgsBox = document.getElementById('ai-msgs');
const inputBox = document.getElementById('ai-input');
const sendBtn = document.getElementById('ai-send');
const statusLine = document.getElementById('ai-status');
const mask = document.getElementById('ai-mask');
const settingsForm = document.getElementById('ai-settings-form');
const keyInput = document.getElementById('ai-key-input');
const modelSelect = document.getElementById('ai-model-select');
const settingsMsg = document.getElementById('ai-settings-msg');

let chatLog = [];      // [{ role, content }]，页面内存
let generating = false;
let controller = null;

// ---------- 设置面板 ----------
function getKey() {
  return localStorage.getItem(KEY_STORE) || '';
}

function getModel() {
  return localStorage.getItem(MODEL_STORE) || DEFAULT_MODEL;
}

function openSettings() {
  keyInput.value = getKey();
  modelSelect.value = getModel();
  if (!modelSelect.value) {           // 存的值不在选项里时回默认
    modelSelect.value = DEFAULT_MODEL;
    localStorage.setItem(MODEL_STORE, DEFAULT_MODEL);
  }
  settingsMsg.textContent = '';
  settingsMsg.className = 'form-msg';
  mask.hidden = false;
  keyInput.focus();
}

function closeSettings() {
  mask.hidden = true;
}

settingsForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const key = keyInput.value.trim();
  if (!key) {
    settingsMsg.textContent = 'Key 不能为空';
    settingsMsg.className = 'form-msg bad';
    return;
  }
  localStorage.setItem(KEY_STORE, key);
  localStorage.setItem(MODEL_STORE, modelSelect.value || DEFAULT_MODEL);
  settingsMsg.textContent = '已保存';
  settingsMsg.className = 'form-msg ok';
  closeSettings();
  showStatus('API 设置已保存，开始提问吧', 'ok');
});

document.getElementById('ai-settings-close').addEventListener('click', closeSettings);
document.getElementById('ai-open-settings').addEventListener('click', openSettings);
mask.addEventListener('click', (ev) => { if (ev.target === mask) closeSettings(); });

// ---------- 消息渲染 ----------
function scrollBottom() {
  msgsBox.scrollTop = msgsBox.scrollHeight;
}

function clearEmptyNote() {
  const note = msgsBox.querySelector('.ai-empty-note');
  if (note) note.remove();
}

// 用户气泡靠右，AI 气泡靠左；AI 气泡下面带一个「存为笔记草稿」按钮（生成完才出现）
function addMsg(role, text) {
  clearEmptyNote();
  const row = document.createElement('div');
  row.className = 'ai-row ' + role;
  const wrap = document.createElement('div');
  wrap.className = 'bubble-wrap';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  wrap.appendChild(bubble);

  let saveBtn = null;
  if (role === 'ai') {
    saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'mini-btn note-save-btn';
    saveBtn.textContent = '存为笔记草稿';
    saveBtn.hidden = true;
    wrap.appendChild(saveBtn);
  }
  row.appendChild(wrap);
  msgsBox.appendChild(row);
  scrollBottom();
  return { row, bubble, saveBtn };
}

function showStatus(text, cls) {
  statusLine.textContent = text;
  statusLine.className = 'form-msg ai-status' + (cls ? ' ' + cls : '');
}

// 按 HTTP 状态码翻译成人话
function friendlyError(status) {
  if (status === 401) return 'API Key 无效或已过期，去设置里换一个';
  if (status === 429) return '免费额度用完了，明天再来';
  return '出了点问题：' + status;
}

// ---------- SSE 流式解析 ----------
// 一个事件里逐行找 data: 开头的行；[DONE] 结束；取 delta.content 交出去
// 返回 true 表示流已结束（收到 [DONE]）
function handleSseEvent(event, onDelta) {
  for (const rawLine of event.split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') return true;
    try {
      const obj = JSON.parse(payload);
      const delta = obj.choices && obj.choices[0] && obj.choices[0].delta && obj.choices[0].delta.content;
      if (delta) onDelta(delta);
    } catch (e) {
      // 单条坏数据跳过，不中断整条流
    }
  }
  return false;
}

async function readSse(resp, onDelta) {
  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  let finished = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    // stream: true 处理跨 chunk 的半个多字节字符；收尾时再 decode 一次补齐
    buf += decoder.decode(value, { stream: true });

    // SSE 事件以空行（\n\n）分隔；最后一段可能是半条事件，留在缓冲区等下一块拼，
    // 不能每收到一块就当完整 JSON 解析，否则会偶发 JSON 解析报错
    const parts = buf.split('\n\n');
    buf = parts.pop();
    for (const part of parts) {
      if (handleSseEvent(part, onDelta)) { finished = true; break; }
    }
    if (finished) break;
  }

  // 正常结束但缓冲区还剩最后一个没带空行结尾的事件
  if (!finished) {
    buf += decoder.decode();
    if (buf.trim()) handleSseEvent(buf, onDelta);
  }
  try { reader.releaseLock(); } catch (e) { /* 流已断开时忽略 */ }
}

// ---------- 发送 / 停止 ----------
function setGenerating(on) {
  generating = on;
  sendBtn.textContent = on ? '停止' : '发送';
}

async function streamChat(onDelta) {
  const body = JSON.stringify({ model: getModel(), messages: chatLog, stream: true });
  let resp;
  try {
    resp = await fetch(AI_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getKey() },
      body,
      signal: controller.signal,
    });
  } catch (e) {
    // 网络层失败（多半是 CORS / 网络），改走自己的中转：Key 放请求头，函数原样转发
    resp = await fetch(AI_PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AI-Key': getKey() },
      body,
      signal: controller.signal,
    });
  }
  if (!resp.ok) {
    throw Object.assign(new Error('HTTP ' + resp.status), { status: resp.status });
  }
  await readSse(resp, onDelta);
}

async function send() {
  if (generating) {
    controller.abort();      // 生成中点击 = 停止
    return;
  }
  const text = inputBox.value.trim();
  if (!text) return;
  if (!getKey()) {
    openSettings();
    showStatus('先在设置里填好硅基流动的 API Key', 'bad');
    return;
  }

  showStatus('', '');
  chatLog.push({ role: 'user', content: text });
  addMsg('me', text);
  inputBox.value = '';
  const { row, bubble, saveBtn } = addMsg('ai', '');

  let reply = '';
  setGenerating(true);
  controller = new AbortController();

  try {
    await streamChat((delta) => {
      reply += delta;
      bubble.textContent = reply;
      scrollBottom();
    });
    chatLog.push({ role: 'assistant', content: reply });   // 完整一轮，进上下文
    if (saveBtn && reply) saveBtn.hidden = false;
    saveBtn.addEventListener('click', () => saveDraft(reply, saveBtn));
    countAiChat();                                          // 完成一轮才计数
  } catch (err) {
    if (err.name === 'AbortError') {
      bubble.textContent += (bubble.textContent ? '\n' : '') + '（已停止）';
      if (reply) {
        chatLog.push({ role: 'assistant', content: reply });
        saveBtn.hidden = false;
        saveBtn.addEventListener('click', () => saveDraft(reply, saveBtn));
      } else {
        row.remove();
      }
    } else if (err.status) {
      if (bubble.textContent) bubble.textContent += '\n（生成失败）';
      else row.remove();
      showStatus(friendlyError(err.status), 'bad');
      chatLog.pop();          // 这轮没成功，把用户消息从上下文里拿掉
    } else {
      if (bubble.textContent) bubble.textContent += '\n（生成失败）';
      else row.remove();
      showStatus('出了点问题：' + (err.message || '网络异常'), 'bad');
      chatLog.pop();
    }
  } finally {
    setGenerating(false);
    controller = null;
    scrollBottom();
  }
}

sendBtn.addEventListener('click', send);
inputBox.addEventListener('keydown', (ev) => {
  if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
    ev.preventDefault();
    send();
  }
});

// ---------- 预设：只填输入框，不发送 ----------
document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    inputBox.value = PRESETS[btn.dataset.preset] || '';
    inputBox.focus();
    inputBox.selectionStart = inputBox.selectionEnd = inputBox.value.length;
  });
});

// ---------- 计数：完成一轮成功对话调一次，失败静默 ----------
async function countAiChat() {
  try {
    await fetch('/api/ai-count', { method: 'POST' });
  } catch (e) {
    // 计数失败不影响对话
  }
}

// ---------- 存为笔记草稿 ----------
async function saveDraft(content, btn) {
  if (!supabaseClient) {
    showStatus('还没配置 Supabase，无法保存笔记', 'bad');
    return;
  }
  btn.disabled = true;
  const user = await currentUser();
  if (!user) {
    btn.disabled = false;
    statusLine.innerHTML = '请先 <a href="login.html">登录</a>，再保存笔记草稿';
    statusLine.className = 'form-msg ai-status bad';
    return;
  }

  // title 取回复第一行前 20 字（去掉行首的 Markdown # 号）
  const firstLine = content.split('\n').map((s) => s.trim()).find((s) => s) || 'AI 笔记';
  const title = firstLine.replace(/^#+\s*/, '').slice(0, 20);

  const profile = await currentProfile(user.id);
  const nickname = (profile && profile.nickname) || user.email.split('@')[0];

  const { error } = await supabaseClient.from('materials').insert({
    kind: 'student',
    title,
    note_body: content,
    file_path: null,
    file_name: null,
    file_size: 0,
    status: 'draft',
    uploader_id: user.id,
    uploader_nickname: nickname,
  });

  if (error) {
    btn.disabled = false;
    showStatus('保存失败：' + error.message, 'bad');
    return;
  }
  btn.textContent = '已存入草稿箱';
  showStatus('已存为笔记草稿，去「我的 → 我的草稿箱」查看', 'ok');
}

// ---------- 初始化 ----------
if (!getKey()) openSettings();
