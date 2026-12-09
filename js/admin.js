// 管理后台：权限守卫 + 三标签页表格 + 下架/恢复
// 入口只允许 role='admin' 的账号访问，否则提示并跳回首页

(function () {
  if (!supabaseClient) {
    document.body.innerHTML = '<p style="padding:40px;text-align:center">Supabase 未配置，管理后台不可用。</p>';
    return;
  }

  const PAGE_SIZE = 50;
  // 每张表维护当前 offset + 总条数（简单缓存，避免同一标签切换重复拉）
  const tableState = {
    materials:   { offset: 0, total: null, cached: false },
    teams:       { offset: 0, total: null, cached: false },
    lost_found:  { offset: 0, total: null, cached: false },
  };

  // ---------- 1. 权限守卫 ----------
  async function gate() {
    const user = await currentUser();
    if (!user) {
      alert('未登录，请先登录。');
      location.href = 'login.html';
      return false;
    }
    const { data: profile } = await supabaseClient
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    if (!profile || profile.role !== 'admin') {
      document.body.innerHTML = `
        <div style="padding:60px 20px;text-align:center;color:#666">
          <h2>无权访问</h2>
          <p>此页面仅对管理员开放。2 秒后返回首页…</p>
        </div>`;
      setTimeout(() => { location.href = 'index.html'; }, 2000);
      return false;
    }
    return true;
  }

  // ---------- 2. 顶部统计（复用 /api/stats） ----------
  async function loadStats() {
    try {
      const res = await fetch('/api/stats').then(r => r.json());
      if (!res) return;
      document.getElementById('st-downloads').textContent   = res.downloads ?? '-';
      document.getElementById('st-teams').textContent       = res.teams ?? '-';
      document.getElementById('st-courses').textContent     = res.courses ?? '-';
      document.getElementById('st-lost-total').textContent  = res.lost_total ?? '-';
      document.getElementById('st-lost-resolved').textContent = res.lost_resolved ?? '-';
      document.getElementById('st-views').textContent       = res.total_views ?? '-';
    } catch { /* 静默，离线时数字保留 - */ }
  }

  // ---------- 3. 标签切换 ----------
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.hidden = true);
      btn.classList.add('active');
      const key = btn.dataset.tab;
      const panel = document.querySelector(`.tab-panel[data-panel="${key}"]`);
      panel.hidden = false;
      if (!tableState[key].cached) await loadTable(key);
    });
  });

  // 加载更多
  document.querySelectorAll('.load-more').forEach(btn => {
    btn.addEventListener('click', () => loadTable(btn.dataset.table, true));
  });

  // ---------- 4. 表格加载 ----------
  async function loadTable(table, append = false) {
    const state = tableState[table];
    const from = state.offset;
    const to = from + PAGE_SIZE - 1;

    // select 字段：三张表各自不同
    let selectStr, orderCol, orderDir, normalStatus, hiddenStatus;
    if (table === 'materials') {
      selectStr = 'id,title,uploader_nickname,status,created_at';
      orderCol = 'created_at'; orderDir = 'desc';
      normalStatus = 'published'; hiddenStatus = 'hidden';
    } else if (table === 'teams') {
      selectStr = 'id,title,captain_nickname,status,created_at';
      orderCol = 'created_at'; orderDir = 'desc';
      normalStatus = 'open'; hiddenStatus = 'hidden';
    } else if (table === 'lost_found') {
      selectStr = 'id,title,publisher_nickname,status,created_at';
      orderCol = 'created_at'; orderDir = 'desc';
      normalStatus = 'open'; hiddenStatus = 'hidden';
    }

    const { data, error, count } = await supabaseClient
      .from(table)
      .select(selectStr, { count: 'exact' })
      .order(orderCol, { ascending: false })
      .range(from, to);

    if (error) { console.error('[admin] load', table, error); return; }
    state.total = count;
    state.offset = from + (data ? data.length : 0);
    state.cached = true;

    const tbody = document.getElementById(`${table}-tbody`);
    if (!append) tbody.innerHTML = '';

    if (!data || data.length === 0) {
      if (!append) tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:#999;padding:20px">暂无记录</td></tr>';
    } else {
      for (const row of data) {
        const tr = document.createElement('tr');
        const statusChip = renderStatusChip(row.status, table);
        const action = renderActionBtn(table, row.id, row.status, normalStatus, hiddenStatus);
        tr.innerHTML = `
          <td>${escapeHtml(row.title)}</td>
          <td>${escapeHtml(row.uploader_nickname || row.captain_nickname || row.publisher_nickname)}</td>
          <td>${statusChip}</td>
          <td>${formatDate(row.created_at)}</td>
          <td>${action}</td>`;
        tbody.appendChild(tr);
      }
    }

    // 加载更多按钮显示逻辑
    const moreBtn = document.querySelector(`.load-more[data-table="${table}"]`);
    if (state.offset < (state.total || 0)) {
      moreBtn.hidden = false;
      moreBtn.textContent = `加载更多（还剩 ${state.total - state.offset} 条）`;
    } else {
      moreBtn.hidden = true;
    }
  }

  // ---------- 5. 按钮渲染 ----------
  function renderStatusChip(status, table) {
    const colorMap = {
      draft: '#aaa', published: '#4caf50', hidden: '#e08544',
      open: '#4caf50', closed: '#888',
      resolved: '#4caf50',
    };
    const color = colorMap[status] || '#888';
    return `<span class="status-chip" style="background:${color}">${escapeZh(status)}</span>`;
  }

  function renderActionBtn(table, id, curStatus, normalStatus, hiddenStatus) {
    if (curStatus === normalStatus) {
      return `<button type="button" class="action-btn hide-btn" data-table="${table}" data-id="${id}" data-target="${hiddenStatus}">下架</button>`;
    } else if (curStatus === 'hidden') {
      return `<button type="button" class="action-btn restore-btn" data-table="${table}" data-id="${id}" data-target="${normalStatus}">恢复</button>`;
    } else {
      return `<span class="text-muted">不可操作</span>`;
    }
  }

  // ---------- 6. 按钮事件委托（tbody 级别） ----------
  document.getElementById('materials-tbody').addEventListener('click', onActionClick);
  document.getElementById('teams-tbody').addEventListener('click', onActionClick);
  document.getElementById('lost_found-tbody').addEventListener('click', onActionClick);

  async function onActionClick(e) {
    const btn = e.target.closest('.action-btn');
    if (!btn) return;
    const table = btn.dataset.table;
    const id = parseInt(btn.dataset.id, 10);
    const targetStatus = btn.dataset.target;
    const action = btn.classList.contains('hide-btn') ? '下架' : '恢复';

    btn.disabled = true;
    btn.textContent = '处理中…';
    const { error } = await supabaseClient
      .from(table)
      .update({ status: targetStatus })
      .eq('id', id);

    if (error) {
      alert(`${action}失败：${error.message}`);
      btn.disabled = false;
      btn.textContent = action === '下架' ? '下架' : '恢复';
      return;
    }

    // 原地刷新这一行：找到 tr，重渲染状态 + 按钮
    const tr = btn.closest('tr');
    const row = { status: targetStatus };
    // 重新从 DOM 提取正常/恢复状态映射
    const normalMap = { materials: 'published', teams: 'open', lost_found: 'open' };
    const hiddenMap = { materials: 'hidden', teams: 'hidden', lost_found: 'hidden' };
    tr.querySelector('td:nth-child(3)').innerHTML = renderStatusChip(targetStatus, table);
    tr.querySelector('td:nth-child(5)').innerHTML =
      renderActionBtn(table, id, targetStatus, normalMap[table], hiddenMap[table]);
  }

  // ---------- 7. 辅助 ----------
  function escapeZh(s) {
    const m = { draft: '草稿', published: '已发布', hidden: '已下架',
                open: '进行中', closed: '已关闭', resolved: '已找回' };
    return m[s] || s;
  }

  function formatDate(ts) {
    if (!ts) return '-';
    const d = new Date(ts);
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // ---------- 启动 ----------
  (async () => {
    const ok = await gate();
    if (!ok) return;
    loadStats();
    await loadTable('materials');   // 默认先加载资料
  })();
})();
