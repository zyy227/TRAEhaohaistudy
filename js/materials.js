// 资料列表：类型筛选、时间倒序；草稿只有本人能看到
// RLS 保证别人看不到我的草稿，这里再按 status 过滤一遍下架的
const KIND_LABEL = { teacher: '老师课件', student: '学生笔记' };
let myId = null;
let nowKind = 'all';

function formatSize(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function formatTime(ts) {
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

function renderCards(list) {
  const wrap = document.getElementById('material-cards');
  const note = document.getElementById('shelf-note');
  wrap.innerHTML = '';
  note.hidden = true;

  if (!list.length) {
    note.hidden = false;
    note.textContent = '这个类型下还没有资料，点右上角"上传资料"分享第一份。';
    return;
  }

  for (const m of list) {
    const card = document.createElement('a');
    card.className = 'material-card' + (m.status === 'draft' ? ' is-draft' : '');
    card.href = 'material.html?id=' + m.id;
    card.innerHTML =
      '<span class="m-kind">' + KIND_LABEL[m.kind] + '</span>'
      + (m.status === 'draft' ? '<span class="m-state">草稿·仅自己可见</span>' : '')
      + '<h3 class="m-title">' + escapeHtml(m.title) + '</h3>'
      + '<p class="m-meta">' + escapeHtml(m.uploader_nickname) + ' · ' + formatSize(m.file_size)
      + ' · ' + formatTime(m.created_at) + ' · 已下载 ' + m.download_count + ' 次</p>';
    wrap.appendChild(card);
  }
}

async function loadList() {
  let query = supabaseClient.from('materials')
    .select('*')
    .or('status.eq.published,and(uploader_id.eq.' + myId + ',status.eq.draft)')
    .order('created_at', { ascending: false })
    .limit(200);
  if (nowKind !== 'all') query = query.eq('kind', nowKind);

  const { data, error } = await query;
  const note = document.getElementById('shelf-note');
  if (error) {
    note.hidden = false;
    note.textContent = '列表读取失败：' + error.message + '（若提示表不存在，先在 Supabase 执行 002_materials.sql）';
    return;
  }
  renderCards(data || []);
}

document.getElementById('kind-tabs').addEventListener('click', (ev) => {
  const btn = ev.target.closest('.kind-tab');
  if (!btn) return;
  nowKind = btn.dataset.kind;
  document.querySelectorAll('.kind-tab').forEach((b) => b.classList.toggle('tab-now', b === btn));
  loadList();
});

async function init() {
  if (!supabaseClient) {
    document.querySelector('.shelf-body').innerHTML =
      '<p class="empty-note">还没配置 Supabase：请先填 js/app.js 里的 SITE 两个值。</p>';
    return;
  }
  const user = await currentUser();
  if (!user) {
    location.href = 'login.html';
    return;
  }
  myId = user.id;
  loadList();
}

init();
