// 失物招领详情：发布者看认领留言、逐条确认/拒绝、可下架；别人点"这是我的"留言认领。
// 确认某条认领后：物品自动变 resolved、其余认领自动 rejected（数据库触发器联动，
// 前端只改认领状态，不碰物品状态和计数器，和阶段4人数联动同思路）
const KIND_LABEL = { lost: '丢了东西', found: '捡到东西' };
const STATE_LABEL = { open: '进行中', resolved: '已找回', closed: '已下架', hidden: '已下架' };
const CLAIM_LABEL = { pending: '待确认', accepted: '已确认', rejected: '已拒绝' };

let itemId = null;
let item = null;
let myId = null;

// 私有桶大图：签 1 小时临时链接
async function signedUrl(path) {
  const { data } = await supabaseClient.storage.from('lostfound').createSignedUrl(path, 3600);
  return data ? data.signedUrl : '';
}

function fillInfo() {
  document.getElementById('ld-kind').textContent =
    KIND_LABEL[item.kind] + ' · ' + STATE_LABEL[item.status];
  document.getElementById('ld-title').textContent = item.title;
  document.getElementById('ld-meta').textContent =
    '发布者 ' + item.publisher_nickname
    + (item.publisher_college ? ' · ' + item.publisher_college : '')
    + ' · 发生于 ' + item.happen_date + ' · ' + item.location
    + ' · 发布于 ' + new Date(item.created_at).toLocaleString('zh-CN', { hour12: false });

  const descCard = document.getElementById('desc-card');
  descCard.hidden = !item.description;
  document.getElementById('ld-desc').textContent = item.description;

  document.title = item.title + ' · 浩海 study';
}

async function fillImage() {
  if (!item.image_path) return;
  const url = await signedUrl(item.image_path);
  if (!url) return;
  document.getElementById('img-card').hidden = false;
  document.getElementById('ld-img').src = url;
}

// 下架按钮：只有发布者且物品还在进行中时显示；非进行中给一句状态说明
function renderAction() {
  const closeBtn = document.getElementById('close-btn');
  const note = document.getElementById('ld-note');
  closeBtn.hidden = !(item.publisher_id === myId && item.status === 'open');
  if (item.status !== 'open') {
    note.hidden = false;
    note.textContent = item.status === 'resolved'
      ? '物品已找回，不能继续认领。'
      : '物品已下架，不能继续认领。';
  } else {
    note.hidden = true;
  }
}

// 认领入口：非发布者才显示；物品进行中才能留言
async function renderClaim() {
  const block = document.getElementById('claim-block');
  const note = document.getElementById('claim-note');
  const form = document.getElementById('claim-form');

  if (item.publisher_id === myId) {
    block.hidden = true;
    return;
  }
  block.hidden = false;

  if (item.status === 'resolved') {
    form.hidden = true;
    note.hidden = false;
    note.textContent = '该物品已找回，不能认领了。';
    return;
  }
  if (item.status === 'closed') {
    form.hidden = true;
    note.hidden = false;
    note.textContent = '该物品已下架，不能认领了。';
    return;
  }

  // 查自己有没有认领过（RLS 保证只能看到自己的）
  const { data } = await supabaseClient.from('lost_found_claims')
    .select('*').eq('item_id', itemId).eq('claimant_id', myId).maybeSingle();
  if (data) {
    form.hidden = true;
    note.hidden = false;
    note.textContent = '你已留言认领（' + CLAIM_LABEL[data.status] + '），等发布者确认。';
    return;
  }
  note.hidden = true;
  form.hidden = false;
}

document.getElementById('claim-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const err = document.getElementById('claim-error');
  err.classList.remove('show');
  const message = document.getElementById('claim-message').value.trim();
  if (!message) {
    err.textContent = '请写一句认领留言，说清物品特征';
    err.classList.add('show');
    return;
  }

  const btn = document.getElementById('claim-btn');
  btn.disabled = true;
  const { error } = await supabaseClient.from('lost_found_claims').insert({
    item_id: itemId,
    claimant_id: myId,
    claimant_nickname: (await currentProfile(myId) || {}).nickname || '同学',
    message,
  });
  btn.disabled = false;

  if (error) {
    // 唯一索引拦重复认领；RLS 拦已找回/已下架/认领自己的，统一翻译成人话
    if (error.code === '23505') err.textContent = '你已经认领过这件物品了。';
    else if (error.code === '42501') err.textContent = '这件物品现在不能认领（可能已被找回或下架）。';
    else err.textContent = '认领失败：' + error.message;
    err.classList.add('show');
    return;
  }
  renderClaim();
});

// 发布者：认领留言列表 + 确认/拒绝
async function renderClaims() {
  const block = document.getElementById('claims-block');
  const note = document.getElementById('claims-note');
  const box = document.getElementById('claims-list');

  if (item.publisher_id !== myId) return;
  block.hidden = false;

  const { data, error } = await supabaseClient.from('lost_found_claims')
    .select('*').eq('item_id', itemId).order('created_at');
  if (error) {
    box.innerHTML = '<p class="empty-note">认领读取失败：' + escapeHtml(error.message) + '</p>';
    return;
  }

  box.innerHTML = '';
  if (!(data || []).length) {
    note.hidden = false;
    note.textContent = '还没有人认领。';
    return;
  }
  note.hidden = true;
  for (const c of data) {
    const row = document.createElement('div');
    row.className = 'app-row';
    const ops = c.status === 'pending'
      ? '<button type="button" class="mini-btn solid" data-act="accept" data-id="' + c.id + '">确认是他/她的</button>'
        + '<button type="button" class="mini-btn" data-act="reject" data-id="' + c.id + '">拒绝</button>'
      : '<span class="app-tag ' + c.status + '">' + CLAIM_LABEL[c.status] + '</span>';
    row.innerHTML =
      '<p class="review-head">' + escapeHtml(c.claimant_nickname)
      + '<span class="row-meta">' + new Date(c.created_at).toLocaleString('zh-CN', { hour12: false }) + '</span></p>'
      + '<p class="review-body">' + escapeHtml(c.message) + '</p>'
      + '<div class="app-ops">' + ops + '</div>';
    box.appendChild(row);
  }
}

// 确认/拒绝走事件委托，按钮随重渲染换新；确认后由触发器联动物品状态和其余认领
document.getElementById('claims-list').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button[data-act]');
  if (!btn || btn.disabled) return;
  const msg = document.getElementById('ld-msg');
  const accept = btn.dataset.act === 'accept';

  btn.disabled = true;
  const { error } = await supabaseClient.from('lost_found_claims')
    .update({ status: accept ? 'accepted' : 'rejected' }).eq('id', btn.dataset.id);

  if (error) {
    btn.disabled = false;
    msg.textContent = (accept ? '确认失败：' : '拒绝失败：') + error.message;
    msg.className = 'form-msg bad';
    return;
  }
  msg.textContent = accept
    ? '已确认认领，物品标记为已找回，其余认领自动拒绝。'
    : '已拒绝该认领。';
  msg.className = 'form-msg ok';
  await reloadItem();
  renderClaims();
});

document.getElementById('close-btn').addEventListener('click', async () => {
  const btn = document.getElementById('close-btn');
  const msg = document.getElementById('ld-msg');
  btn.disabled = true;
  const { error } = await supabaseClient.from('lost_found')
    .update({ status: 'closed' }).eq('id', itemId);
  btn.disabled = false;
  if (error) {
    msg.textContent = '下架失败：' + error.message;
    msg.className = 'form-msg bad';
    return;
  }
  msg.textContent = '已下架，列表里沉底，别人不能再认领。';
  msg.className = 'form-msg ok';
  await reloadItem();
  renderClaims();
});

async function reloadItem() {
  const { data } = await supabaseClient.from('lost_found')
    .select('*').eq('id', itemId).maybeSingle();
  if (data) {
    item = data;
    fillInfo();
    renderAction();
    renderClaim();
  }
}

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

  const id = Number(new URLSearchParams(location.search).get('id'));
  const note = document.getElementById('ld-note');
  if (!id) {
    note.hidden = false;
    note.textContent = '链接里没有物品 id';
    return;
  }
  itemId = id;

  const { data, error } = await supabaseClient.from('lost_found')
    .select('*').eq('id', itemId).maybeSingle();
  if (error || !data) {
    document.getElementById('ld-title').textContent = '失物招领';
    note.hidden = false;
    note.textContent = '物品不存在，或已被删除。';
    return;
  }
  item = data;
  fillInfo();
  fillImage();
  renderAction();
  renderClaim();
  renderClaims();
}

init();
