// 资料详情：信息展示 + 浏览器内预览 + 下载（走 /api/download 签临时链接）
// 预览与下载都拿临时链接，前端不接触 Storage 真实地址
const PREVIEWABLE = ['pdf', 'jpg', 'png'];
const OFFICE_NOTE = '该格式浏览器不支持内嵌预览，下载后用 WPS / Office 打开即可。';

let material = null;
let myId = null;

function ext(name) {
  return (name.split('.').pop() || '').toLowerCase();
}

function isNote(m) {
  return !!(m && m.note_body && m.note_body.trim());
}

function fillInfo() {
  const note = isNote(material);
  const kindLabel = note ? '笔记' : (material.kind === 'teacher' ? '老师课件' : '学生笔记');
  document.getElementById('dt-kind').textContent = kindLabel;
  document.getElementById('dt-title').textContent = material.title;
  let meta;
  if (note) {
    // AI 笔记：没有文件，只有正文
    meta = '上传者 ' + material.uploader_nickname
      + ' · 保存于 ' + new Date(material.created_at).toLocaleString('zh-CN', { hour12: false })
      + ' · AI 生成的文字笔记';
  } else {
    const size = material.file_size < 1024 * 1024
      ? Math.max(1, Math.round(material.file_size / 1024)) + ' KB'
      : (material.file_size / 1024 / 1024).toFixed(1) + ' MB';
    meta = '上传者 ' + material.uploader_nickname
      + ' · ' + size
      + ' · 上传于 ' + new Date(material.created_at).toLocaleString('zh-CN', { hour12: false })
      + ' · 已下载 ' + material.download_count + ' 次 · ' + material.file_name;
  }
  document.getElementById('dt-meta').textContent = meta;

  const state = document.getElementById('dt-state');
  const publishBtn = document.getElementById('publish-btn');
  if (material.status === 'draft') {
    state.hidden = false;
    state.textContent = '草稿 · 仅自己可见，发布后大家才能看到';
    publishBtn.hidden = false;
    document.getElementById('download-btn').hidden = false;
  } else if (material.status === 'offline') {
    state.hidden = false;
    state.textContent = '已下架 · 暂不能预览和下载';
    document.getElementById('download-btn').hidden = true;
    document.getElementById('preview-box').innerHTML = '<p class="empty-note">该资料已下架。</p>';
    return false; // 不生成预览
  }
  return true;
}

async function showPreview() {
  const box = document.getElementById('preview-box');
  // AI 笔记：正文直接渲染（保留换行），没有文件预览和下载
  if (isNote(material)) {
    box.innerHTML = '';
    const body = document.createElement('div');
    body.className = 'note-body';
    body.textContent = material.note_body;
    box.appendChild(body);
    document.getElementById('download-btn').hidden = true;
    return;
  }
  const e = ext(material.file_name);
  if (!PREVIEWABLE.includes(e)) {
    box.innerHTML = '<p class="empty-note">' + OFFICE_NOTE + '</p>';
    return;
  }
  const resp = await requestFile(true);
  if (!resp) return;
  box.innerHTML = '';
  if (e === 'pdf') {
    const frame = document.createElement('iframe');
    frame.src = resp.url;
    frame.className = 'preview-frame';
    box.appendChild(frame);
  } else {
    const img = document.createElement('img');
    img.src = resp.url;
    img.className = 'preview-img';
    img.alt = material.title;
    box.appendChild(img);
  }
}

async function requestFile(preview) {
  const msg = document.getElementById('detail-msg');
  const session = (await supabaseClient.auth.getSession()).data.session;
  const resp = await fetch('/api/download', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + (session ? session.access_token : ''),
    },
    body: JSON.stringify({ id: material.id, preview }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    msg.textContent = data.error || '操作失败';
    msg.className = 'form-msg bad';
    return null;
  }
  msg.textContent = '';
  return data;
}

document.getElementById('download-btn').addEventListener('click', async () => {
  const btn = document.getElementById('download-btn');
  btn.disabled = true;
  const data = await requestFile(false);
  btn.disabled = false;
  if (!data) return;
  // 临时链接带了 download 文件名参数，跳转即触发保存
  location.href = data.url;
  // 界面计数先 +1，下次进列表就是真实值
  material.download_count += 1;
  document.getElementById('download-btn').disabled = false;
  fillInfo();
});

document.getElementById('publish-btn').addEventListener('click', async () => {
  const { error } = await supabaseClient.from('materials')
    .update({ status: 'published' }).eq('id', material.id);
  const msg = document.getElementById('detail-msg');
  if (error) {
    msg.textContent = '发布失败：' + error.message;
    msg.className = 'form-msg bad';
    return;
  }
  material.status = 'published';
  document.getElementById('publish-btn').hidden = true;
  const state = document.getElementById('dt-state');
  state.hidden = true;
  msg.textContent = '已发布，现在列表里所有人可见。';
  msg.className = 'form-msg ok';
});

async function init() {
  if (!supabaseClient) {
    document.querySelector('.detail-body').innerHTML =
      '<p class="empty-note">还没配置 Supabase：请先填 js/app.js 里的 SITE 两个值。</p>';
    return;
  }
  const user = await currentUser();
  if (!user) {
    location.href = 'login.html';
    return;
  }
  myId = user.id;

  const id = new URLSearchParams(location.search).get('id');
  if (!id) {
    document.getElementById('detail-msg').textContent = '链接里没有资料 id';
    return;
  }
  const { data, error } = await supabaseClient.from('materials')
    .select('*').eq('id', id).maybeSingle();
  if (error || !data) {
    document.getElementById('preview-box').innerHTML =
      '<p class="empty-note">资料不存在，或作者还没发布（草稿只有本人可见）。</p>';
    document.getElementById('download-btn').hidden = true;
    return;
  }
  material = data;
  const canPreview = fillInfo();
  if (canPreview) showPreview();
}

init();
