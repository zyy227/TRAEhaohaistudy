// 发布失物招领：照片可选，上传前 canvas 等比压缩到 1MB 内（最长边 1600）
// Storage 的 key 只收 ASCII：路径统一 ${uid}/${时间戳}.jpg，原始文件名（含中文）绝不进路径
const MAX_SIDE = 1600;           // 最长边
const MAX_BYTES = 1024 * 1024;   // 1MB

let me = null;
let myProfile = null;
let photoObjUrl = '';            // 压缩直接读这个预览源，避免重复解码

function showError(text) {
  const box = document.getElementById('lf-error');
  box.textContent = text;
  box.classList.add('show');
}

function clearError() {
  const box = document.getElementById('lf-error');
  box.textContent = '';
  box.classList.remove('show');
}

async function init() {
  if (!supabaseClient) {
    showError('还没配置 Supabase：请先填 js/app.js 里的 SITE 两个值');
    return;
  }
  me = await currentUser();
  if (!me) {
    location.href = 'login.html';
    return;
  }
  myProfile = await currentProfile(me.id);
  const dateInput = document.getElementById('lp-date');
  dateInput.value = todayStr();
  dateInput.max = todayStr();   // 发生日期不能是未来
}

// 选完照片先做本地预览；真正压缩放提交时做，选择时不卡
document.getElementById('lp-file').addEventListener('change', (ev) => {
  const preview = document.getElementById('lp-preview');
  const input = ev.target;
  if (photoObjUrl) {
    URL.revokeObjectURL(photoObjUrl);
    photoObjUrl = '';
  }
  const file = input.files && input.files[0];
  if (!file) {
    preview.hidden = true;
    clearError();
    return;
  }
  if (!file.type.startsWith('image/')) {
    showError('照片要是图片文件（jpg / png 等）');
    input.value = '';
    preview.hidden = true;
    return;
  }
  clearError();
  photoObjUrl = URL.createObjectURL(file);
  preview.src = photoObjUrl;
  preview.hidden = false;
});

// canvas 等比压缩：先按最长边 1600 缩；压出来还超 1MB 就边长、质量一起往下调；
// 调到底还超就返回 null，提示用户换一张
async function compressImage() {
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('图片读取失败'));
    el.src = photoObjUrl;
  });
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  let scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  let quality = 0.85;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  for (let round = 0; round < 10; round++) {
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= MAX_BYTES) return blob;
    scale *= 0.8;
    quality = Math.max(0.4, quality - 0.1);
  }
  return null;
}

document.getElementById('lf-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  clearError();
  if (!supabaseClient || !me) return;

  const kind = document.querySelector('input[name="lf-kind"]:checked').value;
  const title = document.getElementById('lp-title').value.trim();
  const desc = document.getElementById('lp-desc').value.trim();
  const place = document.getElementById('lp-place').value.trim();
  const date = document.getElementById('lp-date').value;
  const fileInput = document.getElementById('lp-file');
  const file = fileInput.files && fileInput.files[0];

  if (!title) return showError('请填写标题');
  if (!place) return showError('请填写地点');
  if (!date) return showError('请选择发生日期');
  if (date > todayStr()) return showError('发生日期不能是未来的日子');

  const btn = document.getElementById('lf-btn');
  btn.disabled = true;

  let imagePath = '';
  if (file) {
    btn.textContent = '压缩照片…';
    let blob = null;
    try {
      blob = await compressImage();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '发布';
      return showError('照片读不出来，请换一张');
    }
    if (!blob) {
      btn.disabled = false;
      btn.textContent = '发布';
      return showError('这张照片压缩后还是超过 1MB，请换一张小一点的');
    }
    btn.textContent = '上传照片…';
    // 纯 ASCII 路径，中文文件名只影响 Storage key，不进路径
    const path = `${me.id}/${Date.now()}.jpg`;
    const up = await supabaseClient.storage.from('lostfound').upload(path, blob, { contentType: 'image/jpeg' });
    if (up.error) {
      btn.disabled = false;
      btn.textContent = '发布';
      return showError('照片上传失败：' + up.error.message + '（若提示 bucket 不存在，先在 Supabase 执行 005_lost_found_stats.sql）');
    }
    imagePath = path;
  }

  btn.textContent = '写入记录…';
  const { error } = await supabaseClient.from('lost_found').insert({
    kind,
    title,
    description: desc,
    location: place,
    happen_date: date,
    image_path: imagePath,
    publisher_id: me.id,
    publisher_nickname: myProfile ? myProfile.nickname : '同学',
    publisher_college: myProfile ? (myProfile.college || '') : '',
    status: 'open',
  });
  btn.disabled = false;
  btn.textContent = '发布';

  if (error) {
    return showError('发布失败：' + error.message + '（若提示表不存在，先在 Supabase 执行 005_lost_found_stats.sql）');
  }
  location.href = 'lostfound.html';
});

init();
