// 首页底部数据条：数据来自 /api/stats（service_role 聚合好的结果）
// 六个数字出现时从 0 滚动到目标值，约 1 秒，只滚一次不循环
// AI 对话数阶段6才接入，接口没接上之前一直是 0
// 本地静态预览没有 Functions（/api/stats 404），保持 0；部署后自动有数
const DURATION = 1000;

function animateNum(el, target, suffix = '') {
  const start = performance.now();
  function tick(now) {
    const p = Math.min(1, (now - start) / DURATION);
    const ease = 1 - Math.pow(1 - p, 3);          // 先快后慢，收尾自然
    el.textContent = Math.round(target * ease) + suffix;
    if (p < 1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

async function loadStats() {
  const els = {
    visits: document.getElementById('stat-visits'),
    downloads: document.getElementById('stat-downloads'),
    ai: document.getElementById('stat-ai'),
    courses: document.getElementById('stat-courses'),
    teams: document.getElementById('stat-teams'),
    rate: document.getElementById('stat-rate'),
  };

  let s = { visits: 0, downloads: 0, aiChats: 0, courses: 0, teams: 0, lostTotal: 0, lostResolved: 0 };
  try {
    const resp = await fetch('/api/stats');
    if (resp.ok) s = { ...s, ...(await resp.json()) };
  } catch (e) {
    // 拉不到就全 0，不挡页面
  }

  // 找回率 = 已找回 / 失物总数；还没人发帖时按 0 算
  const rate = s.lostTotal > 0 ? Math.round((s.lostResolved / s.lostTotal) * 100) : 0;

  animateNum(els.visits, s.visits);
  animateNum(els.downloads, s.downloads);
  animateNum(els.ai, s.aiChats);
  animateNum(els.courses, s.courses);
  animateNum(els.teams, s.teams);
  animateNum(els.rate, rate, '%');
}

loadStats();
