import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// ============================================================
// 這三個值部署前一定要填：
//   SUPABASE_URL / SUPABASE_ANON_KEY → Supabase 專案設定 → API
//   BACKEND_API_URL                  → 後端 (web/backend) 部署後的網址
// anon key 是設計上可以公開的（真正的權限控管在 Supabase 的 RLS 規則），
// 但 service role key 絕對不能放在這裡，那個只能放在後端環境變數。
// ============================================================
const SUPABASE_URL = 'https://xizdfrsvhzqqbfniiokc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_UD7KbmmYA0sj2tD_HCIveQ_b19IJbBF';
const BACKEND_API_URL = 'https://stock-daily-tracker.onrender.com';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const $ = (id) => document.getElementById(id);
const views = {
  auth: $('view-auth'),
  pending: $('view-pending'),
  main: $('view-main'),
  admin: $('view-admin'),
};

function showViews(names) {
  Object.entries(views).forEach(([k, el]) => el.classList.toggle('hidden', !names.includes(k)));
  $('btn-logout').classList.toggle('hidden', names.includes('auth'));
}

// ---------------- Auth ----------------

$('tab-login').onclick = () => {
  $('tab-login').classList.add('active');
  $('tab-register').classList.remove('active');
  $('form-login').classList.remove('hidden');
  $('form-register').classList.add('hidden');
};
$('tab-register').onclick = () => {
  $('tab-register').classList.add('active');
  $('tab-login').classList.remove('active');
  $('form-register').classList.remove('hidden');
  $('form-login').classList.add('hidden');
};

$('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').textContent = '';
  const email = $('login-email').value.trim();
  const password = $('login-password').value;
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) $('login-error').textContent = '登入失敗：' + error.message;
});

$('form-register').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('register-error').textContent = '';
  $('register-success').textContent = '';
  const email = $('reg-email').value.trim();
  const password = $('reg-password').value;
  const display_name = $('reg-name').value.trim();
  const { error } = await supabase.auth.signUp({
    email, password,
    options: { data: { display_name } },
  });
  if (error) {
    $('register-error').textContent = '註冊失敗：' + error.message;
    return;
  }
  $('register-success').textContent = '註冊成功，請等管理者審核通過後即可使用。';
});

$('btn-logout').onclick = () => supabase.auth.signOut();

// ---------------- 依登入狀態切換畫面 ----------------

async function render(session) {
  if (!session) {
    showViews(['auth']);
    return;
  }
  const { data: profile, error } = await supabase
    .from('profiles').select('status,role,display_name').eq('id', session.user.id).single();

  if (error || !profile) {
    showViews(['auth']);
    return;
  }
  if (profile.status !== 'approved') {
    showViews(['pending']);
    return;
  }
  showViews(profile.role === 'admin' ? ['main', 'admin'] : ['main']);
  loadWatchlist();
  loadTodayReport();
  if (profile.role === 'admin') loadPendingUsers();
}

// ---------------- 每日報告 ----------------

async function loadTodayReport() {
  const info = $('report-info');
  const frame = $('report-frame');
  frame.style.display = 'none';
  info.textContent = '讀取中…';

  const { data, error } = await supabase
    .from('reports').select('html,report_date')
    .order('report_date', { ascending: false })
    .limit(1).maybeSingle();

  if (error) {
    info.textContent = '讀取失敗：' + error.message;
    return;
  }
  if (!data) {
    info.textContent = '目前還沒有報告紀錄，排程跑過一次（08:00 或 20:00）後就會出現。';
    return;
  }
  info.textContent = `報告日期：${data.report_date}`;
  frame.srcdoc = data.html;
  frame.style.display = 'block';
}

supabase.auth.onAuthStateChange((_event, session) => render(session));
supabase.auth.getSession().then(({ data: { session } }) => render(session));

// ---------------- 追蹤清單 ----------------

async function loadWatchlist() {
  const { data, error } = await supabase
    .from('watchlist').select('id,code,name,entry_price').order('created_at');
  const ul = $('watchlist');
  ul.innerHTML = '';
  if (error) {
    ul.innerHTML = `<li>讀取失敗：${error.message}</li>`;
    return;
  }
  for (const item of data) {
    ul.appendChild(watchlistItemEl(item));
  }
}

function watchlistItemEl(item) {
  const li = document.createElement('li');
  li.innerHTML = `
    <div class="wl-head">
      <strong>${item.name}（${item.code}）</strong>
      ${item.entry_price ? `<span class="muted">進場 ${item.entry_price}</span>` : ''}
    </div>
    <div class="wl-actions">
      <button class="btn-secondary btn-query">查詢</button>
      <button class="btn-danger btn-remove">刪除</button>
    </div>
    <div class="result-slot"></div>
  `;
  li.querySelector('.btn-remove').onclick = async () => {
    await supabase.from('watchlist').delete().eq('id', item.id);
    loadWatchlist();
  };
  li.querySelector('.btn-query').onclick = async () => {
    const slot = li.querySelector('.result-slot');
    slot.innerHTML = '<p class="muted">查詢中…</p>';
    try {
      const result = await callBackend(`/api/watchlist/${encodeURIComponent(item.code)}/query`, 'POST');
      slot.innerHTML = '';
      slot.appendChild(snapshotEl(result));
    } catch (err) {
      slot.innerHTML = `<p class="error">${err.message}</p>`;
    }
  };
  return li;
}

$('form-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('add-error').textContent = '';
  const code = $('add-code').value.trim();
  const name = $('add-name').value.trim();
  const entryRaw = $('add-entry').value.trim();
  const entry_price = entryRaw === '' ? null : Number(entryRaw);

  const { data: { session } } = await supabase.auth.getSession();
  const { error } = await supabase.from('watchlist').insert({
    user_id: session.user.id, code, name, entry_price,
  });
  if (error) {
    $('add-error').textContent = '新增失敗：' + error.message;
    return;
  }
  $('form-add').reset();
  loadWatchlist();
});

// ---------------- 即時查詢（不加進清單，單純查一下） ----------------

$('form-query').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = $('query-code').value.trim();
  const box = $('query-result');
  box.innerHTML = '<p class="muted">查詢中…</p>';
  try {
    const result = await callBackend(`/api/query/${encodeURIComponent(code)}`, 'GET');
    box.innerHTML = '';
    box.appendChild(snapshotEl(result));
  } catch (err) {
    box.innerHTML = `<p class="error">${err.message}</p>`;
  }
});

// ---------------- 管理者：核准待審核使用者 ----------------

async function loadPendingUsers() {
  const { data, error } = await supabase
    .from('profiles').select('id,email,display_name').eq('status', 'pending');
  const ul = $('pending-users');
  ul.innerHTML = '';
  if (error) {
    ul.innerHTML = `<li>讀取失敗：${error.message}</li>`;
    return;
  }
  if (!data.length) {
    ul.innerHTML = '<li class="muted">目前沒有待審核的人</li>';
    return;
  }
  for (const u of data) {
    const li = document.createElement('li');
    li.innerHTML = `
      <div class="wl-head"><strong>${u.display_name || u.email}</strong></div>
      <p class="muted">${u.email}</p>
      <div class="wl-actions"><button class="btn-approve">核准</button></div>
    `;
    li.querySelector('.btn-approve').onclick = async () => {
      await supabase.from('profiles').update({ status: 'approved' }).eq('id', u.id);
      loadPendingUsers();
    };
    ul.appendChild(li);
  }
}

// ---------------- 共用 ----------------

async function callBackend(path, method) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(BACKEND_API_URL + path, {
    method,
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.detail || '查詢失敗');
  return body;
}

function snapshotEl(r) {
  const div = document.createElement('div');
  const ind = r.ind;
  const changeClass = ind.change_pct > 0 ? 'up' : ind.change_pct < 0 ? 'down' : '';
  const sigLabel = r.signal ? r.signal[0] : '';
  div.className = 'snapshot';
  div.innerHTML = `
    <div class="price ${changeClass}">${ind.today_close}　${ind.change_pct > 0 ? '+' : ''}${ind.change_pct.toFixed(2)}%</div>
    <div class="grid">
      <div>訊號：${sigLabel}</div>
      <div>均線：${ind.ma_trend}</div>
      <div>KD：${ind.k.toFixed(0)} / ${ind.d.toFixed(0)}</div>
      <div>量比：${ind.vol_ratio.toFixed(2)}</div>
      <div>外資：${r.foreign ?? '—'}</div>
      <div>投信：${r.trust ?? '—'}</div>
    </div>
    ${r.plan ? `<p class="muted">參考進場 ${fmtNum(r.plan.entry)}　參考出場 ${fmtNum(r.plan.exit)}</p><p class="muted">${r.plan.stance}</p>` : ''}
    ${r.pnl != null ? `<p class="${r.pnl >= 0 ? 'up' : 'down'}">損益 ${r.pnl.toFixed(1)}%</p>` : ''}
    ${r.alerts && r.alerts.length ? `<ul class="alerts">${r.alerts.map(a => `<li>${a}</li>`).join('')}</ul>` : ''}
  `;
  return div;
}

function fmtNum(v) {
  return v == null ? 'N/A' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 1 });
}
