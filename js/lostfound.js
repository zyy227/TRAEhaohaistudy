// 失物招领列表：类型筛选在前端做；
// 排序：进行中在前（同组新的在前），已找回/已下架灰化沉底
const KIND_LABEL = { lost: '丢了东西', found: '捡到东西' };
const STATE_LABEL = { open: '进行中', resolved: '已找回', closed: '已下架', hidden: '已下架' };
const STATE_RANK = { open: 0, resolved: 1, closed: 2, hidden: 2 };
let allItems = [];

// 私有桶图片不暴露真实地址，签 1 小时临时链接给 <img> 用
async function signedUrl(path) {
  const { data } = await supabaseClient.storage.from('lostfound').createSignedUrl(path, 3600);
  return data ? data.signedUrl : '';
}

async function renderCards() {
  const wrap = document.getElementById('lf-cards');
  const note = document.getElementById('lf-note');
  const type = document.querySelector('#type-tabs .tab-now').dataset.type;

  const list = allItems
    .filter((it) => !type || it.kind === type)
    .sort((a, b) => {
      if (STATE_RANK[a.status] !== STATE_RANK[b.status]) return STATE_RANK[a.status] - STATE_RANK[b.status];
      return String(b.created_at).localeCompare(String(a.created_at));
    });

  // 有照片的批量签临时链接；个别签名失败只影响那张缩略图，不挡列表
  const thumbs = await Promise.all(
    list.map(async (it) => (it.image_path ? await signedUrl(it.image_path) : ''))
  );

  wrap.innerHTML = '';
  note.hidden = true;
  if (!list.length) {
    note.hidden = false;
    note.textContent = type
      ? '这个类型还没有帖子，点右上角"发布失物/拾获"发一个。'
      : '还没有失物招领帖，点右上角"发布失物/拾获"发第一个。';
    return;
  }

  list.forEach((it, i) => {
    const card = document.createElement('a');
    card.className = 'lf-card' + (it.status === 'open' ? '' : ' is-done');
    card.href = 'lost.html?id=' + it.id;
    const stateTag = it.status === 'open'
      ? ''
      : '<span class="lf-state ' + it.status + '">' + STATE_LABEL[it.status] + '</span>';
    card.innerHTML =
      '<div class="lf-thumb">' + (thumbs[i] ? '<img src="' + thumbs[i] + '" alt="">' : '无照片') + '</div>'
      + '<p class="c-college"><span class="c-assess">' + KIND_LABEL[it.kind] + '</span>' + stateTag + '</p>'
      + '<h3>' + escapeHtml(it.title) + '</h3>'
      + '<p class="m-meta">' + escapeHtml(it.location) + ' · ' + escapeHtml(it.happen_date) + '</p>';
    wrap.appendChild(card);
  });
}

document.getElementById('type-tabs').addEventListener('click', (ev) => {
  const tab = ev.target.closest('.kind-tab');
  if (!tab) return;
  document.querySelectorAll('#type-tabs .kind-tab').forEach((t) => t.classList.remove('tab-now'));
  tab.classList.add('tab-now');
  renderCards();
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

  const note = document.getElementById('lf-note');
  const { data, error } = await supabaseClient.from('lost_found')
    .select('*').order('created_at', { ascending: false }).limit(200);
  if (error) {
    note.hidden = false;
    note.innerHTML = '失物招领读取失败：' + escapeHtml(error.message)
      + '（若提示表不存在，先在 Supabase 执行 005_lost_found_stats.sql）';
    return;
  }
  allItems = data || [];
  renderCards();
}

init();
