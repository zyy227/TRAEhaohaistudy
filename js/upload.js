// 上传资料：前端校验大小/类型 → Storage 上传 → materials 表存草稿
const SIZE_LIMIT = 20 * 1024 * 1024; // 20MB
const ALLOWED_EXT = ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'jpg', 'png'];

function showError(text) {
  const box = document.getElementById('upload-error');
  box.textContent = text;
  box.classList.add('show');
}

function clearError() {
  const box = document.getElementById('upload-error');
  box.textContent = '';
  box.classList.remove('show');
}

// 从原文件名取最后一段后缀转小写；取不到默认 bin（后面白名单会拦住它）
function fileExt(name) {
  const i = name.lastIndexOf('.');
  return i >= 0 && i < name.length - 1 ? name.slice(i + 1).toLowerCase() : 'bin';
}

let me = null;
let myProfile = null;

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
  loadCourseOptions();
}

// 所属课程下拉：拉过审课程，登录后可选
async function loadCourseOptions() {
  const sel = document.getElementById('up-course');
  const { data, error } = await supabaseClient.from('courses')
    .select('id, name, teacher')
    .eq('status', 'approved')
    .order('name')
    .limit(500);
  if (error) {
    sel.innerHTML = '<option value="">课程加载失败</option>';
    return;
  }
  sel.innerHTML = '<option value="">不关联课程</option>'
    + (data || []).map((c) =>
      '<option value="' + c.id + '">' + escapeHtml(c.name) + (c.teacher ? '（' + escapeHtml(c.teacher) + '）' : '') + '</option>'
    ).join('');
  sel.disabled = false;
}

document.getElementById('upload-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  clearError();
  const msg = document.getElementById('upload-msg');
  msg.textContent = '';
  msg.className = 'form-msg';

  if (!supabaseClient || !me) return;

  const title = document.getElementById('up-title').value.trim();
  const kind = document.getElementById('up-kind').value;
  const courseVal = document.getElementById('up-course').value;
  const fileInput = document.getElementById('up-file');
  const file = fileInput.files && fileInput.files[0];

  if (!title) return showError('请填写资料名称');
  if (!file) return showError('请选择要上传的文件');

  // 大小与类型白名单校验，不合规直接报错、不发起上传
  if (file.size > SIZE_LIMIT) {
    return showError(`文件超过 20MB 限制（这个文件 ${(file.size / 1024 / 1024).toFixed(1)}MB）`);
  }
  const ext = fileExt(file.name);
  if (!ALLOWED_EXT.includes(ext)) {
    return showError(`只支持 ${ALLOWED_EXT.join(' / ')} 格式，收到的是 .${ext === 'bin' ? '无后缀' : ext}`);
  }

  const btn = document.getElementById('upload-btn');
  btn.disabled = true;
  btn.textContent = '上传中…';

  // Storage 的 key 只接受 ASCII，路径用 时间戳.后缀；中文名只写进 file_name，下载时由接口回显
  const path = `${me.id}/${Date.now()}.${ext}`;
  const up = await supabaseClient.storage.from('materials').upload(path, file);
  if (up.error) {
    btn.disabled = false;
    btn.textContent = '保存为草稿';
    return showError('文件上传失败：' + up.error.message + '（若提示 bucket 不存在，先在 Supabase 执行 002_materials.sql）');
  }

  const insert = await supabaseClient.from('materials').insert({
    title,
    kind,
    file_path: path,
    file_name: file.name,
    file_size: file.size,
    course_id: courseVal ? Number(courseVal) : null,
    uploader_id: me.id,
    uploader_nickname: myProfile ? myProfile.nickname : '同学',
    status: 'draft',
  }).select('id').single();

  btn.disabled = false;
  btn.textContent = '保存为草稿';

  if (insert.error) {
    return showError('文件已传上去但记录写入失败：' + insert.error.message);
  }

  msg.textContent = '已保存为草稿，去详情页可预览、发布。';
  msg.className = 'form-msg ok';
  location.href = 'material.html?id=' + insert.data.id;
});

init();
