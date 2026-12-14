/* ==================================================================
   日程 · 单文件应用脚本（纯日期任务 + 循环重复）
   顺序：工具 → 数据 → 重复规则 → 状态 → 渲染 → 交互 → 编辑器 → 同步 → 启动
   ================================================================== */

/* ---------------------------------------------------------------
   0. 工具
   --------------------------------------------------------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const ico = (id, cls) => `<svg class="i ${cls || ''}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const pad = (n) => String(n).padStart(2, '0');
const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];
const WEEK_FULL = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const uid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID()
  : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10));

const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = (s) => {
  const [y, m, d] = String(s || '').split('-').map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1);
};
const todayISO = () => iso(new Date());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 864e5);
const startOfWeek = (d) => {
  const x = new Date(d); x.setHours(0, 0, 0, 0);
  const wd = x.getDay();
  return addDays(x, -(wd === 0 ? 6 : wd - 1)); // 周一为一周开始
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const relLabel = (dateISO) => {
  const diff = daysBetween(todayISO(), dateISO);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff === -1) return '昨天';
  if (diff === -2) return '前天';
  if (diff > 0 && diff < 7) return `${diff} 天后`;
  if (diff < 0 && diff > -7) return `${-diff} 天前`;
  return '';
};
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

function toast(msg, actionLabel, onAction, ms) {
  const box = $('#toasts');
  // 最多同时留 3 条，多了把最早的挤掉，免得手机上一串挡住日历
  while (box.children.length >= 3) box.firstElementChild.remove();
  const t = el('div', 'toast');
  t.appendChild(el('span', '', msg));
  if (actionLabel) {
    const b = el('button', '', actionLabel);
    b.type = 'button';
    b.onclick = () => { t.remove(); onAction && onAction(); };
    t.appendChild(b);
  }
  box.appendChild(t);
  setTimeout(() => {
    t.style.opacity = '0'; t.style.transition = 'opacity .2s';
    setTimeout(() => t.remove(), 220);
  }, ms || (actionLabel ? 5200 : 2200));
}

/* ---------------------------------------------------------------
   1. 数据
   --------------------------------------------------------------- */
const LS_DATA = 'cal.v2.data';
const LS_SET = 'cal.v2.settings';

const DEFAULT_CATEGORIES = [
  { id: 'work', name: '工作', color: '#2563eb' },
  { id: 'class', name: '课堂学习', color: '#7c3aed' },
  { id: 'self', name: '自习', color: '#0891b2' },
  { id: 'rest', name: '休息', color: '#0d9488' },
  { id: 'exam', name: '考试', color: '#dc2626' }
];

/* 老分类（工作/学习/生活/社交/其他）→ 新分类的对应关系。
   学习拆成「课堂学习」和「自习」；生活、社交合并成「休息」。 */
const CAT_ALIAS = { study: 'class', life: 'rest', social: 'rest', default: 'rest' };
const LEGACY_CAT = /^(study|life|social|default)$/;
const fixCat = (id) => CAT_ALIAS[id] || id || 'rest';

/* ---------------------------------------------------------------
   撤销（Ctrl+Z）：数据真的变了才记一份快照，最多留 10 步。
   连着改的一串（比如刷一排格子、批量勾选）算一步。
   --------------------------------------------------------------- */
const UNDO_MAX = 10;
const UNDO_GAP = 700;   // 相邻两次修改小于这个间隔，算同一个动作
const undo = {
  stack: [],
  cur: '',
  muted: 0,
  batchUntil: 0,
  snap() { return JSON.stringify({ t: store.tasks, c: store.categories }); },
  reset() { this.stack.length = 0; this.cur = this.snap(); this.batchUntil = 0; },
  record() {
    if (this.muted) return;
    const now = this.snap();
    if (now === this.cur) return;          // 没变，不算一步
    const t = Date.now();
    if (t > this.batchUntil) {             // 新动作：把改动前的样子存起来
      if (this.cur) {
        this.stack.push(this.cur);
        while (this.stack.length > UNDO_MAX) this.stack.shift();
      }
      this.batchUntil = t + UNDO_GAP;
    }
    this.cur = now;
  }
};

/** 时间戳字符串 → 毫秒；ISO 的 Z 和 +00:00 两种写法都能比 */
const tsOf = (v) => { const t = Date.parse(String(v || '')); return Number.isFinite(t) ? t : 0; };

/** 撤销上一步。返回有没有真的撤 */
function undoStep() {
  if (!undo.stack.length) { toast('没有可撤销的操作了'); return false; }
  const snap = JSON.parse(undo.stack.pop());
  const before = new Map(store.tasks.map((t) => [t.id, t]));
  const nowIso = new Date().toISOString();
  undo.muted++;                            // 恢复本身不能再记一步
  try {
    if (Array.isArray(snap.c) && snap.c.length) store.categories = snap.c;
    store.tasks = (snap.t || []).map(sanitize);
    // 撤销回来的改成新的时间戳，不然云端的旧记录（或删除标记）会把它盖回去
    for (const t of store.tasks) {
      const old = before.get(t.id);
      if (!old || JSON.stringify(old) !== JSON.stringify(t)) t.updatedAt = nowIso;
    }
    store.save();
  } finally { undo.muted--; }
  undo.cur = undo.snap();
  undo.batchUntil = 0;
  if (sync.base()) {                       // 让撤销结果同步到云端 / 其它设备
    const keep = new Set(store.tasks.map((t) => t.id));
    for (const id of before.keys()) if (!keep.has(id)) sync.pending.add(id + '#del');
    for (const id of keep) sync.pending.add(id);
    if (sync.rememberIds) sync.rememberIds();
    sync.flush();
  }
  render();
  toast(undo.stack.length ? '已撤销，还能再撤 ' + undo.stack.length + ' 步' : '已撤销');
  return true;
}

const store = {
  tasks: [],
  categories: DEFAULT_CATEGORIES.slice(),
  settings: {
    view: 'month', theme: 'auto', showDone: false,
    syncUrl: '', serverId: '', lastSync: '', profileAt: '', knownIds: [],
    cloudUrl: '', cloudKey: '', cloudEmail: '', lastCat: 'self'
  },

  load() {
    try {
      const raw = localStorage.getItem(LS_DATA);
      if (raw) {
        const d = JSON.parse(raw);
        if (Array.isArray(d.tasks)) {
          this.tasks = d.tasks.filter((t) => t && t.id && !t.deleted)
            .map((t) => (CAT_ALIAS[t.category] ? Object.assign({}, t, { category: CAT_ALIAS[t.category] }) : t));
        }
        if (Array.isArray(d.categories) && d.categories.length) {
          this.categories = d.categories.some((c) => c && LEGACY_CAT.test(c.id))
            ? DEFAULT_CATEGORIES.slice()
            : d.categories.map((c) => ({ id: c.id, name: c.name, color: c.color || '#64748b' }));
        }
      }
      const s = localStorage.getItem(LS_SET);
      if (s) Object.assign(this.settings, JSON.parse(s));
    } catch (err) { console.warn('读取本地数据失败', err); }
  },
  save() {
    undo.record();                       // 撤销栈：先记下改动前的样子
    try {
      localStorage.setItem(LS_DATA, JSON.stringify({ tasks: this.tasks, categories: this.categories, savedAt: new Date().toISOString() }));
    } catch (err) {
      toast('本机存储写入失败，可能是空间已满');
      console.warn(err);
    }
  },
  saveSettings() {
    try { localStorage.setItem(LS_SET, JSON.stringify(this.settings)); } catch (_) {}
  },
  get(id) { return this.tasks.find((t) => t.id === id); },
  cat(id) { return this.categories.find((c) => c.id === id) || this.categories[this.categories.length - 1]; },
  upsert(task) {
    task.updatedAt = new Date().toISOString();
    const i = this.tasks.findIndex((t) => t.id === task.id);
    if (i >= 0) this.tasks[i] = task; else this.tasks.push(task);
    this.save();
    if (sync && sync.rememberIds) sync.rememberIds();
    return task;
  },
  remove(id) {
    const i = this.tasks.findIndex((t) => t.id === id);
    if (i >= 0) {
      this.tasks.splice(i, 1);
      this.save();
      if (sync && sync.rememberIds) sync.rememberIds();
      return true;
    }
    return false;
  },
  exportAll() {
    return { app: '日程', version: 2, exportedAt: new Date().toISOString(), categories: this.categories, tasks: this.tasks };
  },
  importAll(data) {
    const incoming = Array.isArray(data) ? data : (data && data.tasks) || [];
    if (!Array.isArray(incoming)) throw new Error('文件里没有任务列表');
    if (Array.isArray(data.categories) && data.categories.length) {
      const byId = new Map(this.categories.map((c) => [c.id, c]));
      for (const c of data.categories) if (c && c.id) byId.set(c.id, { id: c.id, name: c.name || '未命名', color: c.color || '#64748b' });
      this.categories = Array.from(byId.values());
    }
    let added = 0, updated = 0;
    const map = new Map(this.tasks.map((t) => [t.id, t]));
    for (const raw of incoming) {
      if (!raw || !raw.id || !raw.title) continue;
      const cur = map.get(raw.id);
      const next = sanitize(raw);
      if (!cur) { map.set(next.id, next); added++; }
      else if (String(next.updatedAt) > String(cur.updatedAt)) { map.set(next.id, next); updated++; }
    }
    this.tasks = Array.from(map.values());
    this.save();
    return { added, updated };
  }
};

function sanitize(t) {
  const repeat = t.repeat && t.repeat.freq && t.repeat.freq !== 'none'
    ? {
        freq: ['daily', 'weekly', 'monthly', 'yearly'].includes(t.repeat.freq) ? t.repeat.freq : 'none',
        interval: clamp(Number(t.repeat.interval) || 1, 1, 365),
        until: /^\d{4}-\d{2}-\d{2}$/.test(t.repeat.until || '') ? t.repeat.until : ''
      }
    : { freq: 'none', interval: 1, until: '' };
  return {
    id: t.id || uid(),
    kind: t.kind === 'review' ? 'review' : (t.kind === 'daynote' ? 'daynote' : (t.kind === 'vision' ? 'vision' : 'plan')),
    title: String(t.title || '未命名').slice(0, 200),
    notes: String(t.notes || '').slice(0, 5000),
    date: /^\d{4}-\d{2}-\d{2}$/.test(t.date || '') ? t.date : todayISO(),
    time: /^\d{2}:\d{2}$/.test(t.time || '') ? t.time : '',
    slot: /^(am|pm|ev|day)$/.test(t.slot || '') ? t.slot : '',
    end: /^\d{2}:\d{2}$/.test(t.end || '') ? t.end : '',
    endDate: /^\d{4}-\d{2}-\d{2}$/.test(t.endDate || '') ? t.endDate : '',
    deferred: !!t.deferred,
    reopened: Array.isArray(t.reopened) ? t.reopened.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(-500) : [],
    category: fixCat(t.category),
    priority: clamp(Number(t.priority) || 0, 0, 3),
    done: !!t.done,
    doneAt: t.doneAt || '',
    repeat,
    completedDates: Array.isArray(t.completedDates) ? t.completedDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(-500) : [],
    exdates: Array.isArray(t.exdates) ? t.exdates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(-500) : [],
    createdAt: t.createdAt || new Date().toISOString(),
    updatedAt: t.updatedAt || new Date().toISOString()
  };
}

/* ---------------------------------------------------------------
   2. 循环规则
   --------------------------------------------------------------- */
const REPEAT_LABEL = { none: '不重复', daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年' };
const REPEAT_UNIT = { daily: '天', weekly: '周', monthly: '个月', yearly: '年' };

function repeatText(task) {
  const r = task.repeat;
  if (!r || r.freq === 'none') return '';
  const base = r.interval > 1 ? `每 ${r.interval} ${REPEAT_UNIT[r.freq]}` : REPEAT_LABEL[r.freq];
  return r.until ? `${base}，到 ${r.until} 为止` : base;
}
function repeatShort(task) {
  const r = task.repeat;
  if (!r || r.freq === 'none') return '';
  return r.interval > 1 ? `每${r.interval}${REPEAT_UNIT[r.freq]}` : REPEAT_LABEL[r.freq];
}
const isRepeating = (task) => !!(task.repeat && task.repeat.freq !== 'none');

/* 一天分三段：早上 7:30–11:55，下午 13:20–17:55，晚上 18:00–22:30。
   对话框里选了哪一段就放哪一段（点了「晚上」就一定进晚上那一格）；
   没选过才按开始时间猜；都没有算「全天」。 */
const SLOT_CN = { am: '早上', pm: '下午', ev: '晚上', day: '全天' };
function slotOf(task) {
  const s = (task && task.slot) || '';
  if (/^(am|pm|ev|day)$/.test(s)) return s;
  const t = (task && task.time) || '';
  if (/^\d{2}:\d{2}$/.test(t)) {
    const h = Number(t.slice(0, 2)) + Number(t.slice(3)) / 60;
    if (h < 12) return 'am';
    if (h < 18) return 'pm';
    return 'ev';
  }
  return 'day';
}

/* ---- 回顾表：同样分三格，但三格的含义换成回顾的三类 ---- */
const RV_NAME = { am: '实际执行情况', pm: '反思', ev: '结构性调整', day: '未分类' };
const RV_SHORT = { am: '实际执行', pm: '反思', ev: '结构性调整', day: '未分类' };
const RV_COLOR = { am: '#0891b2', pm: '#d97706', ev: '#7c3aed', day: '#64748b' };
const isReview = (t) => !!(t && t.kind === 'review');
const isDayNote = (t) => !!(t && t.kind === 'daynote');
const isVision = (t) => !!(t && t.kind === 'vision');
/** 这条任务归哪一页：回顾 / 远景 / 延后（打了延后记号的计划任务）/ 计划 */
const modeOf = (t) => (isReview(t) ? 'review' : isVision(t) ? 'vision' : (t && t.deferred ? 'defer' : 'plan'));
/** 当前这一页显示哪些条目。延后页是计划里打了延后记号的那些，
    计划页里它们照样在（记号只做标记，日期不动）。 */
const inMode = (t) => {
  const m = state.mode;
  if (m === 'review') return isReview(t);
  if (m === 'vision') return isVision(t);
  if (isReview(t) || isVision(t)) return false;
  return m === 'defer' ? !!t.deferred : true;
};
const slotName = (slot) => (state.mode === 'review' ? RV_NAME[slot] : SLOT_CN[slot]);
function dotColor(t) {
  return isReview(t) ? (RV_COLOR[slotOf(t)] || RV_COLOR.day) : store.cat(t.category).color;
}
const taskStyle = (t) => catStyle({ color: dotColor(t) });
const taskPillName = (t) => (isReview(t) ? RV_SHORT[slotOf(t)] : store.cat(t.category).name);

/* ---- 每天一条「可自由利用的时间」：上午 / 下午 / 晚上 ----
   存成一条 kind=daynote 的隐藏记录，这样能跟着云端同步，也不会出现在任务列表里 */
const FREE_KEYS = [['am', '上午'], ['pm', '下午'], ['ev', '晚上']];
/** 每段的默认起止（只有需要「从几点到几点」时才用得到） */
const SLOT_SPAN = { am: ['07:40', '11:40'], pm: ['13:20', '17:20'], ev: ['18:40', '22:20'] };
function toMin(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
}
function hhmm(min) {
  const c = Math.max(0, Math.min(23 * 60 + 40, Math.round(min / 20) * 20));
  return String(Math.floor(c / 60)).padStart(2, '0') + ':' + String(c % 60).padStart(2, '0');
}
/** 一段「可自由利用的时间」存成 "08:00-11:00"；老数据是纯文字（比如「3 小时」），原样保留 */
function rangeOf(v) {
  const m = /^(\d{1,2}:\d{2})\s*[-–—~至]\s*(\d{1,2}:\d{2})$/.exec(String(v || '').trim());
  if (!m) return null;
  const s = toMin(m[1]);
  const e = toMin(m[2]);
  if (s < 0 || e < 0 || e <= s) return null;
  return { s: m[1], e: m[2], min: e - s };
}
/** 多少人看得懂的时长：3 小时 / 1 小时 20 分 / 40 分钟 */
function durText(mins) {
  if (!(mins > 0)) return '';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return m + ' 分钟';
  return m ? h + ' 小时 ' + m + ' 分' : h + ' 小时';
}
/** 老数据是「3」或「3 小时」这样的纯时长，换成这种写法等于多少分钟 */function legacyMinutes(v) {
  const s = String(v || '').trim();
  if (!s) return 0;
  let m = /^(\d+(?:\.\d+)?)\s*(?:个)?(?:小时|h)$/i.exec(s);
  if (m) return Math.round(Number(m[1]) * 60);
  m = /^(\d+(?:\.\d+)?)$/.exec(s);
  if (m) return Math.round(Number(m[1]) * 60);
  m = /^(\d+)\s*分钟$/.exec(s);
  if (m) return Number(m[1]);
  m = /^(\d+)\s*(?:个)?小时\s*(\d+)\s*分?$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  return 0;
}
/** 这一段显示成什么：有时间段就显示时长，老数据原样显示 */
function freeLabel(v) {
  const r = rangeOf(v);
  if (r) return durText(r.min);
  return String(v || '').trim();
}
/** 一条任务的「计划使用时间」有多长（分钟）；没填或填错算 0 */
function planMinutes(task) {
  if (!task) return 0;
  const a = toMin(task.time);
  const b = toMin(task.end);
  return a >= 0 && b > a ? b - a : 0;
}

/** 列表里一条事项显示用的时间与时长：
    填了「计划使用时间」就用自己的；没填就按那天这一格「可自由利用的时间」算，
    连起止钟点一起显示（和搜索里一致）。返回 { pill, dur, tip }；没有可显示的时间就返回 null。 */
function timeInfoOf(o) {
  const t = o && o.task;
  if (!t || isReview(t) || isVision(t)) return null;
  if (t.time) {
    const mins = planMinutes(t);
    return {
      pill: t.time + (t.end ? '–' + t.end : ''),
      dur: mins ? durText(mins) : '',
      tip: mins ? '计划使用时间 ' + durText(mins) : ''
    };
  }
  const slot = slotOf(t);
  if (slot === 'day') {
    const total = freeMinutesOf(o.date);
    if (!total) return null;
    return {
      pill: '全天',
      dur: durText(total),
      tip: '没填计划使用时间，按这天的可自由利用的时间合计'
    };
  }
  const fr = freeRangeFor(o.date, slot);
  if (!fr) {
    return {
      pill: SLOT_CN[slot],
      dur: '',
      tip: '这天' + SLOT_CN[slot] + '还没填「可自由利用的时间」，填了才会自动算出时长'
    };
  }
  // 没填计划使用时间的，直接用这天这一格空闲的起止时间，和填了的一样显示
  return {
    pill: fr.s + '–' + fr.e,
    dur: durText(fr.min),
    tip: '没填计划使用时间，按这天' + SLOT_CN[slot] + '的可自由利用的时间算（' + fr.s + '–' + fr.e + '）'
  };
}

/* ---- 计划使用时间：对话框里那两个「时:分」下拉 ---- */
const PLAN_HOURS = (() => {
  const a = [];
  for (let h = 6; h <= 23; h++) a.push(String(h).padStart(2, '0'));
  return a;
})();
const PLAN_MINS = ['00', '20', '40'];
function fillPlanSelects() {
  const spec = [['planH1', PLAN_HOURS], ['planM1', PLAN_MINS], ['planH2', PLAN_HOURS], ['planM2', PLAN_MINS]];
  for (const pair of spec) {
    const sel = $('#' + pair[0]);
    if (!sel) continue;
    sel.innerHTML = '';
    sel.appendChild(new Option('--', ''));
    for (const v of pair[1]) sel.appendChild(new Option(v, v));
  }
}
function ensureOpt(sel, val) {
  if (!sel || !val) return;
  for (const o of sel.options) if (o.value === val) return;
  sel.appendChild(new Option(val, val));
}
function planValue() {
  const h1 = $('#planH1').value, m1 = $('#planM1').value;
  const h2 = $('#planH2').value, m2 = $('#planM2').value;
  return {
    start: h1 && m1 ? h1 + ':' + m1 : '',
    end: h2 && m2 ? h2 + ':' + m2 : ''
  };
}
function syncPlanSum() {
  const sum = $('#planSum');
  if (!sum) return;
  const v = planValue();
  if (!v.start) { sum.textContent = ''; return; }
  if (!v.end) { sum.textContent = '到几点？'; return; }
  const d = toMin(v.end) - toMin(v.start);
  sum.textContent = d > 0 ? durText(d) : '结束要晚于开始';
}
function setPlanTime(start, end) {
  const a = String(start || '').split(':');
  const b = String(end || '').split(':');
  const h1 = a[0] || '', m1 = a[1] || '', h2 = b[0] || '', m2 = b[1] || '';
  // 老时间里可能有 :30 这种，先按需补进下拉，再清掉上一条留下的临时项
  const mins = [$('#planM1'), $('#planM2')];
  for (const sel of mins) {
    for (const o of Array.from(sel.options)) {
      if (o.value && PLAN_MINS.indexOf(o.value) < 0 && o.value !== m1 && o.value !== m2) o.remove();
    }
  }
  ensureOpt($('#planH1'), h1); ensureOpt($('#planH2'), h2);
  ensureOpt($('#planM1'), m1); ensureOpt($('#planM2'), m2);
  $('#planH1').value = h1; $('#planM1').value = m1;
  $('#planH2').value = h2; $('#planM2').value = m2;
  syncPlanSum();
}
function planChanged() {
  planTouch = true;          // 自己动过这几个下拉，就不再自动填
  planAutoFill = false;
  // 只选了小时，分钟默认 00
  for (const pair of [['planH1', 'planM1'], ['planH2', 'planM2']]) {
    const h = $('#' + pair[0]), m = $('#' + pair[1]);
    if (h && m && h.value && !m.value) m.value = '00';
  }
  syncPlanSum();
  const v = planValue();
  if (v.start) setSlot(slotOf({ time: v.start }));
  else syncSlotHint();
}
function dayNoteTask(ds) {
  let best = null;
  for (const t of store.tasks) {
    if (!isDayNote(t) || t.date !== ds) continue;
    if (!best || String(t.updatedAt) > String(best.updatedAt)) best = t;
  }
  return best;
}
function dayNoteOf(ds) {
  const t = dayNoteTask(ds);
  if (!t) return {};
  try { return JSON.parse(t.notes || '{}') || {}; } catch (_) { return {}; }
}
function saveDayNote(ds, key, val) {
  const cur = dayNoteOf(ds);
  cur[key] = String(val || '').trim().slice(0, 40);
  if (!cur.am && !cur.pm && !cur.ev) {
    const old = dayNoteTask(ds);
    if (old) { store.remove(old.id); pushDelete(old.id); }
    return;
  }
  let row = dayNoteTask(ds);
  if (!row) {
    row = sanitize({
      id: uid(), kind: 'daynote', title: '空闲时间', date: ds,
      notes: JSON.stringify(cur), category: 'default'
    });
  } else {
    row.notes = JSON.stringify(cur);
  }
  store.upsert(row);
  pushTask(row);
}

/** 这条任务在 dateISO 这天是否发生 */
function occursOn(task, dateISO) {
  const r = task.repeat || { freq: 'none', interval: 1 };
  if (!r.freq || r.freq === 'none') return task.date === dateISO;
  if (dateISO < task.date) return false;
  if (r.until && dateISO > r.until) return false;
  // 被单独改过 / 删过的那几天，从重复里排除
  if ((task.exdates || []).indexOf(dateISO) >= 0) return false;
  const n = Math.max(1, Number(r.interval) || 1);
  const d0 = parseISO(task.date), d1 = parseISO(dateISO);
  switch (r.freq) {
    case 'daily':
      return Math.round((d1 - d0) / 864e5) % n === 0;
    case 'weekly':
      return Math.round((d1 - d0) / 864e5) % (7 * n) === 0;
    case 'monthly': {
      const months = (d1.getFullYear() - d0.getFullYear()) * 12 + (d1.getMonth() - d0.getMonth());
      return months >= 0 && months % n === 0 && d1.getDate() === d0.getDate();
    }
    case 'yearly': {
      const years = d1.getFullYear() - d0.getFullYear();
      return years >= 0 && years % n === 0 && d1.getMonth() === d0.getMonth() && d1.getDate() === d0.getDate();
    }
    default: return false;
  }
}

/** 范围内的发生日期 */
function taskOccurrences(task, fromISO, toISO) {
  if (!isRepeating(task)) return task.date >= fromISO && task.date <= toISO ? [task.date] : [];
  const out = [];
  let d = parseISO(fromISO < task.date ? task.date : fromISO);
  const end = parseISO(toISO);
  let guard = 0;
  while (d <= end && guard++ < 4000) {
    const s = iso(d);
    if (occursOn(task, s)) out.push(s);
    d = addDays(d, 1);
  }
  return out;
}

/** 自动打勾：计划里的条目，过了那一天就算完成（想补做可以手动取消勾选） */
function autoDoneOn(task, dateISO) {
  if (!task || isReview(task) || isDayNote(task) || isVision(task)) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO || '')) return false;
  if (dateISO >= todayISO()) return false;
  return (task.reopened || []).indexOf(dateISO) < 0;
}
function isOccDone(task, dateISO) {
  if (autoDoneOn(task, dateISO)) return true;
  return isRepeating(task) ? (task.completedDates || []).includes(dateISO) : !!task.done;
}
function makeOcc(task, dateISO) {
  return {
    key: task.id + '@' + dateISO,
    task, date: dateISO,
    title: task.title, category: task.category, priority: task.priority,
    notes: task.notes, done: isOccDone(task, dateISO), repeat: task.repeat
  };
}
/** 取某段日期里的所有事项，按 日期 → 完成状态 → 重要性 → 创建时间 排序 */
function occInRange(fromISO, toISO, opts) {
  const o = Object.assign({ includeDone: true, filter: '' }, opts || {});
  const list = [];
  const q = o.filter ? o.filter.toLowerCase() : '';
  for (const t of store.tasks) {
    if (isDayNote(t) || isVision(t) || !inMode(t)) continue;
    if (q && !(t.title + ' ' + t.notes).toLowerCase().includes(q)) continue;
    for (const d of taskOccurrences(t, fromISO, toISO)) {
      const occ = makeOcc(t, d);
      if (!o.includeDone && occ.done) continue;
      list.push(occ);
    }
  }
  list.sort(cmpOcc);
  return list;
}
function cmpOcc(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.done !== b.done) return a.done ? 1 : -1;
  if (a.priority !== b.priority) return b.priority - a.priority;
  return String(a.task.createdAt).localeCompare(String(b.task.createdAt));
}

/* ---------------------------------------------------------------
   3. 状态
   --------------------------------------------------------------- */
const state = {
  view: 'month',
  mode: 'plan',        // plan = 计划表，review = 回顾表，defer = 延后，vision = 远景规划
  cursor: new Date(),
  selected: todayISO(),
  showDone: false,
  search: '',
  searchRange: 'week',    // 搜索结果的范围：week = 本周，month = 本月
  searchAnchor: '',       // 这一周 / 这一个月是哪段；空 = 跟着今天
  searchUpcoming: false,  // 只显示将做任务（隐藏已经打勾的）
  panelOpen: false
};

function updateUrl() {
  const u = new URL(location.href);
  u.searchParams.set('view', state.view);
  u.searchParams.set('d', iso(state.cursor));
  if (state.mode === 'plan') u.searchParams.delete('mode'); else u.searchParams.set('mode', state.mode);
  if (state.search) u.searchParams.set('q', state.search); else u.searchParams.delete('q');
  const next = u.pathname + u.search + u.hash;
  if (location.pathname + location.search + location.hash !== next) history.replaceState(null, '', next);
}
function readUrl() {
  const p = new URLSearchParams(location.search);
  const v = p.get('view');
  if (['month', 'week', 'agenda', 'year'].includes(v)) state.view = v;
  const m = p.get('mode');
  if (['review', 'defer', 'vision'].includes(m)) state.mode = m;
  const d = p.get('d');
  if (/^\d{4}-\d{2}-\d{2}$/.test(d || '')) { state.cursor = parseISO(d); state.selected = d; }
  const q = p.get('q');
  if (q) state.search = q;
  return p.get('new') === '1';
}

/* ---------------------------------------------------------------
   4. 颜色
   --------------------------------------------------------------- */
function hexRgb(hex) {
  const h = String(hex || '#64748b').replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
const tint = (hex, a) => { const [r, g, b] = hexRgb(hex); const m = (c) => Math.round(c + (255 - c) * a); return '#' + [r, g, b].map((c) => m(c).toString(16).padStart(2, '0')).join(''); };
const shade = (hex, a) => { const [r, g, b] = hexRgb(hex); const m = (c) => Math.round(c * (1 - a)); return '#' + [r, g, b].map((c) => m(c).toString(16).padStart(2, '0')).join(''); };
function catStyle(cat) {
  const dark = document.documentElement.dataset.theme === 'dark';
  const bg = dark ? shade(cat.color, 0.80) : tint(cat.color, 0.87);
  const fg = dark ? tint(cat.color, 0.32) : cat.color;
  return `--chip-c:${fg};--chip-bg:${bg};--c:${cat.color};--soft:${bg};`;
}

/* ---------------------------------------------------------------
   5. 渲染
   --------------------------------------------------------------- */
const dom = {};
function cacheDom() {
  Object.assign(dom, {
    stage: $('#stage'), panel: $('#panel'), panelBody: $('#panelBody'),
    monthGrid: $('#monthGrid'), monthHead: $('#monthHead'),
    viewMonth: $('#view-month'), viewWeek: $('#view-week'), viewAgenda: $('#view-agenda'),
    viewYear: $('#view-year'), viewSearch: $('#view-search'), viewVision: $('#view-vision'),
    title: $('#periodTitle'), sub: $('#periodSub')
  });
}

function render() {
  // 重画会把节点全换掉，浏览器会把页面滚回顶部；这里记住滚动位置，画完放回去
  const sx = window.scrollX, sy = window.scrollY;
  $$('.viewtabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === state.view)));
  $$('.modetabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === state.mode)));
  document.body.dataset.mode = state.mode;
  const visionMode = state.mode === 'vision';
  document.body.classList.toggle('vision-mode', visionMode);
  [dom.viewMonth, dom.viewWeek, dom.viewAgenda, dom.viewYear, dom.viewSearch, dom.viewVision].forEach((v) => { v.hidden = true; });
  if (state.search.trim()) {
    dom.viewSearch.hidden = false; renderSearch();
  } else if (visionMode) {
    dom.viewVision.hidden = false; renderVision();
  } else if (state.view === 'week') {
    dom.viewWeek.hidden = false; renderWeek();
  } else if (state.view === 'agenda') {
    dom.viewAgenda.hidden = false; renderAgenda();
  } else if (state.view === 'year') {
    dom.viewYear.hidden = false; renderYear();
  } else {
    dom.viewMonth.hidden = false; renderMonth();
  }
  renderPanel();
  updateHeader();
  updateUrl();
  if (Math.abs(window.scrollY - sy) > 1) window.scrollTo(sx, sy);
  requestAnimationFrame(() => {
    layoutStage();
    if (Math.abs(window.scrollY - sy) > 1) window.scrollTo(sx, sy);
  });
}

function updateHeader() {
  const c = state.cursor;
  const weekStart = startOfWeek(c);
  if (state.search.trim()) {
    const sp = searchSpan();
    const n = occInRange(sp.s, sp.e, { includeDone: !state.searchUpcoming, filter: state.search.trim() }).length;
    dom.title.textContent = '搜索';
    dom.sub.textContent = `${sp.label} · ${n} 项`;
    return;
  }
  if (state.mode === 'vision') {
    const n = store.tasks.filter(isVision).length;
    dom.title.textContent = '远景规划';
    dom.sub.textContent = n ? `${n} 条` : '还没有';
    return;
  }
  if (state.view === 'month') {
    dom.title.textContent = `${c.getFullYear()} 年 ${c.getMonth() + 1} 月`;
    const n = occInRange(iso(new Date(c.getFullYear(), c.getMonth(), 1)), iso(new Date(c.getFullYear(), c.getMonth() + 1, 0)), { includeDone: true }).length;
    dom.sub.textContent = n ? `共 ${n} 件` : '还空着';
  } else if (state.view === 'week') {
    const e = addDays(weekStart, 6);
    dom.title.textContent = `${weekStart.getMonth() + 1}月${weekStart.getDate()}日 – ${e.getMonth() + 1}月${e.getDate()}日`;
    dom.sub.textContent = `${weekStart.getFullYear()} 年`;
  } else if (state.view === 'year') {
    dom.title.textContent = `${c.getFullYear()} 年`;
    dom.sub.textContent = '';
  } else {
    dom.title.textContent = '全部日程';
    dom.sub.textContent = store.tasks.length ? `${store.tasks.length} 条任务` : '';
  }
}

/* ---------- 月 ---------- */
function renderMonth() {
  const first = new Date(state.cursor.getFullYear(), state.cursor.getMonth(), 1);
  const gridStart = startOfWeek(first);
  const today = todayISO();
  dom.monthHead.innerHTML = '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(gridStart, i);
    dom.monthHead.appendChild(el('div', d.getDay() === 0 || d.getDay() === 6 ? 'we' : '', '周' + WEEK_CN[d.getDay()]));
  }
  const fromISO = iso(gridStart), toISO = iso(addDays(gridStart, 41));
  const all = occInRange(fromISO, toISO, { includeDone: true });
  const byDay = new Map();
  for (const o of all) {
    if (!byDay.has(o.date)) byDay.set(o.date, []);
    byDay.get(o.date).push(o);
  }
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 42; i++) {
    const d = addDays(gridStart, i);
    const ds = iso(d);
    const list = byDay.get(ds) || [];
    const cell = el('div', 'mcell');
    if (d.getMonth() !== state.cursor.getMonth()) cell.classList.add('out');
    if (d.getDay() === 0 || d.getDay() === 6) cell.classList.add('we');
    if (ds === today) cell.classList.add('today');
    if (ds === state.selected) cell.classList.add('sel');
    cell.dataset.date = ds;
    cell.setAttribute('role', 'gridcell');
    cell.setAttribute('aria-label', `${d.getMonth() + 1}月${d.getDate()}日，${list.length}件事`);

    const slots = { am: [], pm: [], ev: [], day: [] };
    for (const o of list) (slots[slotOf(o.task)] || slots.day).push(o);
    const mkDot = (o) => {
      const i2 = el('i', o.done ? 'dn' : '');
      i2.style.setProperty('--dc', dotColor(o.task));
      return i2;
    };

    const head = el('div', 'dnum');
    head.appendChild(el('b', '', String(d.getDate())));
    const allday = el('span', 'allday');
    slots.day.slice(0, 3).forEach((o) => allday.appendChild(mkDot(o)));
    head.appendChild(allday);
    cell.appendChild(head);

    // 每根斜线都从一个角出发、落在对边的 4:6 处（比中点更陡）
    const bands = el('div', 'bands');
    bands.innerHTML = '<svg class="slv" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'
      + '<line x1="0" y1="100" x2="100" y2="40"></line>'
      + '<line x1="100" y1="0" x2="0" y2="60"></line>'
      + '</svg>';
    // 圆点：先建好位置留空，等 42 个格子都在页面上之后再按实际尺寸摆
    const groups = { am: [], pm: [], ev: [] };
    const layDots = (arr, band) => {
      arr.slice(0, 3).forEach((o) => {
        const dot = el('i', o.done ? 'dn' : '');
        dot.dataset.band = band;
        dot.style.left = '50%';
        dot.style.top = '50%';
        dot.style.setProperty('--dc', dotColor(o.task));
        bands.appendChild(dot);
        groups[band].push(dot);
      });
    };
    layDots(slots.am, 'am');
    layDots(slots.pm, 'pm');
    layDots(slots.ev, 'ev');
    cell.__dots = groups;
    cell.appendChild(bands);
    // 选中那天：右下角＝整天刷过去；左下角＝只刷「可自由利用的时间」
    if (ds === state.selected) {
      const fh = el('div', 'fillhand');
      fh.title = '按住拖到右边／左边，或上边／下边，把那几格刷成这一天';
      fh.setAttribute('aria-hidden', 'true');
      cell.appendChild(fh);
      const ff = el('div', 'fillhand free');
      ff.title = '按住拖到别的日子，只把这几天「可自由利用的时间」刷成这一天（任务不动）';
      ff.setAttribute('aria-hidden', 'true');
      cell.appendChild(ff);
    }
    if (list.length) {
      cell.title = list.map((o) => (o.task.time ? o.task.time + '　' : '') + o.title).join('\n');
    }
    frag.appendChild(cell);
  }
  dom.monthGrid.replaceChildren(frag);
  placeBandDots();
}

/* ---------- 月历圆点摆位 ----------
   目标：点在各自那一段的正中间，离斜线和日期数字都尽量远。
   按格子实际像素算一次就缓存，同一个尺寸不重复算。 */
const dotPlanCache = new Map();
function planDots(cw, ch, nb, band, n) {
  const key = [Math.round(cw), Math.round(ch), Math.round(nb.r), Math.round(nb.b), band, n].join('|');
  const hit = dotPlanCache.get(key);
  if (hit) return hit;

  const R = cw < 62 ? 2.5 : 3;   // 圆点半径（跟 CSS 里的 5px / 6px 对上）
  const k = 0.6 * ch / cw;       // 斜线斜率（像素空间）
  const norm = Math.sqrt(1 + k * k);
  const lineB = (x) => 0.6 * ch * (1 - x / cw);        // 早上 / 下午 的分界
  const lineA = (x) => ch * (1 - 0.6 * x / cw);        // 下午 / 晚上 的分界
  const dNum = (x, y) => {
    const dx = Math.max(nb.l - x, 0, x - nb.r);
    const dy = Math.max(nb.t - y, 0, y - nb.b);
    return Math.sqrt(dx * dx + dy * dy);
  };
  /* 打分 = 到这个圆点「最近障碍」的距离：分界线、日期数字、格子四边都算 */
  const score = (x, y) => {
    const dEdge = Math.min(x - R, cw - x - R, y - R, ch - y - R);
    if (dEdge <= 0) return -1e9;
    let d;
    if (band === 'am') d = lineB(x) - y;
    else if (band === 'pm') d = Math.min(y - lineB(x), lineA(x) - y);
    else d = y - lineA(x);
    return Math.min(d / norm, dNum(x, y) - R, dEdge);
  };

  const cand = [];
  for (let y = R; y <= ch - R; y += 1) {
    for (let x = R; x <= cw - R; x += 1) {
      const s = score(x, y);
      if (s > 0) cand.push({ x, y, s });
    }
  }
  /* 分数一样时偏向每一段的视觉中心，别贴着格子边跑 */
  const tc = band === 'am' ? { x: 0.48 * cw, y: 0.20 * ch }
    : band === 'pm' ? { x: 0.50 * cw, y: 0.50 * ch }
      : { x: 0.56 * cw, y: 0.82 * ch };
  for (const p of cand) p.s2 = p.s - 0.25 * Math.hypot(p.x - tc.x, p.y - tc.y);
  cand.sort((a, b) => b.s2 - a.s2);

  const anchor = cand[0];
  if (!anchor) {
    // 实在放不下（格子太窄）：退回到这一段的正中附近
    const plan = [{ left: tc.x / cw * 100, top: tc.y / ch * 100 }];
    dotPlanCache.set(key, plan);
    return plan;
  }

  /* 几个点排成一小串，方向沿着分界线，这样每个点离线的距离都一样 */
  const ux = 1 / norm;
  const uy = -k / norm;
  const step = 2 * R + 3;
  const plan = [];
  for (let i = 0; i < n; i++) {
    const off = (i - (n - 1) / 2) * step;
    let px = anchor.x;
    let py = anchor.y;
    for (let t = 1; t > 0.05; t -= 0.1) {
      const x = anchor.x + ux * off * t;
      const y = anchor.y + uy * off * t;
      if (score(x, y) > 0) { px = x; py = y; break; }
    }
    plan.push({ left: px / cw * 100, top: py / ch * 100 });
  }
  dotPlanCache.set(key, plan);
  return plan;
}

function placeBandDots() {
  const cells = dom.monthGrid.querySelectorAll('.mcell');
  for (const cell of cells) {
    const groups = cell.__dots;
    if (!groups || !(groups.am.length + groups.pm.length + groups.ev.length)) continue;
    const cr = cell.getBoundingClientRect();
    if (cr.width < 12 || cr.height < 12) continue;   // 视图还没显示出来
    const numEl = cell.querySelector('.dnum b');
    const nr = numEl.getBoundingClientRect();
    const nb = { l: nr.left - cr.left, t: nr.top - cr.top, r: nr.right - cr.left, b: nr.bottom - cr.top };
    for (const band of ['am', 'pm', 'ev']) {
      const dots = groups[band];
      if (!dots.length) continue;
      const plan = planDots(cr.width, cr.height, nb, band, dots.length);
      dots.forEach((d, i) => {
        const p = plan[i] || plan[plan.length - 1];
        d.style.left = p.left.toFixed(1) + '%';
        d.style.top = p.top.toFixed(1) + '%';
      });
    }
  }
}

/* ---------- 本周清单 ---------- */
function renderWeek() {
  const start = startOfWeek(parseISO(state.selected) || state.cursor);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const fromISO = iso(days[0]), toISO = iso(days[6]);
  const all = occInRange(fromISO, toISO, { includeDone: true });
  const byDay = new Map();
  for (const o of all) {
    if (!byDay.has(o.date)) byDay.set(o.date, []);
    byDay.get(o.date).push(o);
  }
  const root = dom.viewWeek;
  root.innerHTML = '';
  const today = todayISO();
  for (const d of days) {
    const ds = iso(d);
    const list = byDay.get(ds) || [];
    const box = el('div', 'wl-day' + (ds === today ? ' today' : '') + (ds === state.selected ? ' sel' : ''));
    box.dataset.date = ds;
    const h = el('div', 'wl-h' + (ds === today ? ' today' : ''));
    h.innerHTML = `<span class="wd">${WEEK_FULL[d.getDay()]}</span><span class="dt">${d.getMonth() + 1} 月 ${d.getDate()} 日</span>`
      + (relLabel(ds) ? `<span class="rel">${relLabel(ds)}</span>` : '')
      + `<span class="n">${list.length ? list.length + ' 件' : ''}</span>`;
    box.appendChild(h);
    if (list.length) {
      const items = el('div', 'wl-items');
      list.forEach((o) => items.appendChild(rowFor(o)));
      box.appendChild(items);
    } else {
      box.appendChild(el('div', 'wl-empty', '这天没有安排'));
    }
    root.appendChild(box);
  }
}

/** 通用事项行：复选框 + 标题 + 分类/重复 */
function rowFor(o) {
  const row = el('div', 'arow' + (o.done ? ' done' : ''));
  row.dataset.occ = o.key;
  row.style.cssText = taskStyle(o.task);
  const check = el('button', 'check');
  check.type = 'button';
  check.dataset.toggle = o.key;
  check.setAttribute('role', 'checkbox');
  check.setAttribute('aria-checked', String(o.done));
  check.setAttribute('aria-label', o.done ? '标记为未完成' : '标记为完成');
  check.innerHTML = ico('check');
  const main = el('div', 'main');
  const ttl = el('div', 'ttl');
  ttl.appendChild(document.createTextNode(o.title));
  if (o.priority >= 2) {
    const flag = el('span', 'badge-rep');
    flag.style.cssText = `color:${o.priority >= 3 ? 'var(--danger)' : 'var(--warn)'};border-color:currentColor`;
    flag.textContent = o.priority >= 3 ? '紧要' : '重要';
    ttl.appendChild(flag);
  }
  const meta = el('div', 'meta');
  if (!isReview(o.task)) {
    const ti = timeInfoOf(o);
    if (ti) {
      const tp = el('span', 'tpill', ti.pill);
      if (ti.tip) tp.title = ti.tip;
      meta.appendChild(tp);
      if (ti.dur) {
        const dd = el('span', 'dur', ti.dur);
        if (ti.tip) dd.title = ti.tip;
        meta.appendChild(dd);
      }
    }
  }
  const pill = el('span', 'cat-pill', taskPillName(o.task));
  meta.appendChild(pill);
  if (isRepeating(o.task)) {
    const b = el('span', 'badge-rep');
    b.innerHTML = ico('repeat') + ' ' + esc(repeatShort(o.task));
    meta.appendChild(b);
  }
  if (o.task.deferred) {
    const b = el('span', 'badge-defer');
    b.innerHTML = ico('flag') + ' 延后';
    meta.appendChild(b);
  }
  if (o.notes) {
    const n = el('span', '');
    n.innerHTML = ico('note');
    meta.appendChild(n);
  }
  row.appendChild(check);
  row.appendChild(main);
  main.appendChild(ttl);
  main.appendChild(meta);
  return row;
}

/* ---------- 全部日程 ---------- */
function renderAgenda() {
  const today = todayISO();
  const root = dom.viewAgenda;
  root.innerHTML = '';
  const base = parseISO(state.cursor);
  const now = new Date();
  const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const from = base > startMonth ? base : startMonth;
  const fromISO = iso(from);
  const toISO = iso(addDays(from, 180));
  const list = occInRange(fromISO, toISO, { includeDone: true });

  const overdue = occInRange('1970-01-01', iso(addDays(now, -1)), { includeDone: false })
    .sort((a, b) => (a.date > b.date ? -1 : 1));

  if (!list.length && !overdue.length) {
    root.innerHTML = `<div class="empty">${ico('inbox')}<p>还没有任何安排。<br>点右下角「＋」加第一件事。</p></div>`;
    return;
  }
  if (overdue.length) {
    const g = el('div', 'g');
    g.innerHTML = `<div class="ghead"><b style="color:var(--danger)">逾期未完成</b><span class="wk">${overdue.length} 项</span><i class="ln"></i></div>`;
    overdue.slice(0, 15).forEach((o) => g.appendChild(rowFor(o)));
    root.appendChild(g);
  }
  const byDay = new Map();
  for (const o of list) {
    if (!byDay.has(o.date)) byDay.set(o.date, []);
    byDay.get(o.date).push(o);
  }
  for (const [ds, items] of byDay) {
    const d = parseISO(ds);
    const g = el('div', 'g');
    const rel = relLabel(ds);
    g.innerHTML = `<div class="ghead"><b>${d.getMonth() + 1} 月 ${d.getDate()} 日</b>`
      + `<span class="wk">周${WEEK_CN[d.getDay()]}${rel ? ' · ' + rel : ''}</span><i class="ln"></i>`
      + `<span class="wk">${items.length} 件</span></div>`;
    items.forEach((o) => g.appendChild(rowFor(o)));
    root.appendChild(g);
  }
}

/* ---------- 全年 ---------- */
function renderYear() {
  const y = state.cursor.getFullYear();
  const root = dom.viewYear;
  root.innerHTML = '';
  const all = occInRange(`${y}-01-01`, `${y}-12-31`, { includeDone: true });
  const count = new Map();
  for (const o of all) count.set(o.date, (count.get(o.date) || 0) + 1);
  const today = todayISO();
  for (let m = 0; m < 12; m++) {
    const box = el('div', 'mini');
    const monthTotal = all.filter((o) => o.date.startsWith(`${y}-${pad(m + 1)}`)).length;
    const h = el('h3');
    h.innerHTML = `<span>${m + 1} 月</span><span style="color:var(--text-3);font-weight:400">${monthTotal || ''}</span>`;
    h.onclick = () => { state.cursor = new Date(y, m, 1); state.view = 'month'; render(); };
    box.appendChild(h);
    const g = el('div', 'mg');
    ['一', '二', '三', '四', '五', '六', '日'].forEach((w) => g.appendChild(el('div', 'wd', w)));
    const gs = startOfWeek(new Date(y, m, 1));
    for (let i = 0; i < 42; i++) {
      const d = addDays(gs, i);
      const ds = iso(d);
      const b = el('button', '', String(d.getDate()));
      b.type = 'button'; b.dataset.date = ds;
      if (d.getMonth() !== m) b.classList.add('out');
      if (ds === today) b.classList.add('today');
      if (count.has(ds)) b.classList.add('has');
      g.appendChild(b);
    }
    box.appendChild(g);
    root.appendChild(box);
  }
}

/* ---------- 搜索 ---------- */
const fmtMD = (ds) => { const d = parseISO(ds); return (d.getMonth() + 1) + '/' + d.getDate(); };

/** 某天「可自由利用的时间」：上午 / 下午 / 晚上，写成 ['07:40-11:40','13:20-14:20'] */
function freeRangesOf(ds) {
  const note = dayNoteOf(ds);
  const out = [];
  for (const p of FREE_KEYS) {
    const v = String(note[p[0]] || '').trim();
    if (!v) continue;
    const r = rangeOf(v);
    out.push(r ? r.s + '-' + r.e : v);
  }
  return out;
}

/** 某天「可自由利用的时间」一共多少分钟（老数据写成「3 小时」也尽量算出来） */
function freeMinutesOf(ds) {
  const note = dayNoteOf(ds);
  let m = 0;
  for (const p of FREE_KEYS) {
    const v = String(note[p[0]] || '').trim();
    if (!v) continue;
    const r = rangeOf(v);
    m += r ? r.min : legacyMinutes(v);
  }
  return m;
}

/** 某天某一格「可自由利用的时间」换算成计划起止（早上 → 07:40 / 11:40）；没填或是老数据返回 null */
function freeRangeFor(ds, slot) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ds || '')) || slot === 'day') return null;
  return rangeOf(String(dayNoteOf(ds)[slot] || '').trim());
}

/** 搜索的时间范围：本周 / 本月 */
function searchSpan() {
  const a = state.searchAnchor && /^\d{4}-\d{2}-\d{2}$/.test(state.searchAnchor) ? parseISO(state.searchAnchor) : new Date();
  if (state.searchRange === 'month') {
    const s = new Date(a.getFullYear(), a.getMonth(), 1);
    const e = new Date(a.getFullYear(), a.getMonth() + 1, 0);
    return { s: iso(s), e: iso(e), label: `${s.getFullYear()} 年 ${s.getMonth() + 1} 月`, unit: '月' };
  }
  const s = startOfWeek(a);
  const e = addDays(s, 6);
  return { s: iso(s), e: iso(e), label: `${s.getMonth() + 1} 月 ${s.getDate()} 日 – ${e.getMonth() + 1} 月 ${e.getDate()} 日`, unit: '周' };
}
/** 上／下一个：按当前范围是「周」还是「月」来翻 */
function shiftSearch(delta) {
  const a = state.searchAnchor && /^\d{4}-\d{2}-\d{2}$/.test(state.searchAnchor) ? parseISO(state.searchAnchor) : new Date();
  state.searchAnchor = state.searchRange === 'month'
    ? iso(new Date(a.getFullYear(), a.getMonth() + delta, 1))
    : iso(addDays(startOfWeek(a), 7 * delta));
  render();
}

function renderSearch() {
  const q = state.search.trim();
  const root = dom.viewSearch;
  root.innerHTML = '';
  const span = searchSpan();
  const inc = !state.searchUpcoming;

  // —— 范围：本周 / 本月 + 前后箭头 + 只看将做 ——
  const bar = el('div', 'srbar');
  const seg = el('div', 'srseg');
  for (const pair of [['week', '本周'], ['month', '本月']]) {
    const b = el('button', 'srbtn' + (state.searchRange === pair[0] ? ' on' : ''), pair[1]);
    b.type = 'button';
    b.dataset.range = pair[0];
    b.setAttribute('aria-pressed', String(state.searchRange === pair[0]));
    seg.appendChild(b);
  }
  bar.appendChild(seg);
  const nav = el('div', 'srnave');
  const back = el('button', 'srnav', '▲');
  back.type = 'button'; back.dataset.step = '-1';
  back.title = '上一' + span.unit; back.setAttribute('aria-label', '上一' + span.unit);
  const fwd = el('button', 'srnav', '▼');
  fwd.type = 'button'; fwd.dataset.step = '1';
  fwd.title = '下一' + span.unit; fwd.setAttribute('aria-label', '下一' + span.unit);
  nav.appendChild(back);
  nav.appendChild(el('span', 'srlbl', span.label));
  nav.appendChild(fwd);
  bar.appendChild(nav);
  const sw = el('label', 'switch srsw');
  const cb = document.createElement('input');
  cb.type = 'checkbox'; cb.id = 'srUpcoming'; cb.checked = state.searchUpcoming;
  sw.appendChild(cb);
  sw.appendChild(el('span', '', '只显示将做任务'));
  bar.appendChild(sw);
  root.appendChild(bar);

  if (!q) {
    root.appendChild(el('div', 'empty', '输入关键词，搜这一段时间里的任务'));
    return;
  }

  const list = occInRange(span.s, span.e, { includeDone: inc, filter: q });
  // 远景规划里的条目：和这段时间有交集就一起列出来
  const ql = q.toLowerCase();
  const visions = store.tasks.filter((t) => isVision(t)
    && (t.endDate || t.date) >= span.s && t.date <= span.e
    && (t.title + ' ' + t.notes).toLowerCase().includes(ql));

  const total = list.length + visions.length;
  const head = el('div', 'ghead');
  head.style.cssText = 'display:flex;align-items:center;gap:8px;margin:2px 0 4px';
  head.innerHTML = `<b style="font-size:14px">搜索结果</b><span class="wk" style="color:var(--text-3);font-size:11.5px">${total} 项</span><i style="flex:1;height:1px;background:var(--line)"></i>`;
  root.appendChild(head);
  if (!total) {
    const box = el('div', 'empty');
    box.innerHTML = ico('search') + `<p>${esc(span.label)}里没有找到「${esc(q)}」<br>用 ▲▼ 换个范围，或者改改关键词</p>`;
    root.appendChild(box);
    return;
  }
  const shown = list.slice(0, 300);
  let planSum = 0;                        // 真填了计划使用时间的
  let autoSum = 0;                        // 没填的，按那天「可自由利用的时间」估的（同时段只算一次）
  const autoSeen = new Set();
  for (const o of shown) {
    const row = el('div', 'srline' + (o.done ? ' done' : ''));
    row.dataset.occ = o.key;
    const d = parseISO(o.date);
    row.appendChild(el('span', 'dt', `${d.getMonth() + 1}/${d.getDate()} 周${WEEK_CN[d.getDay()]}`));
    const tt = el('span', 'tt');
    const title = o.title, idx = title.toLowerCase().indexOf(ql);
    tt.innerHTML = idx >= 0
      ? esc(title.slice(0, idx)) + '<mark>' + esc(title.slice(idx, idx + q.length)) + '</mark>' + esc(title.slice(idx + q.length))
      : esc(title);
    row.appendChild(tt);
    // 时间：自己填了就显示自己的；没填的就直接用那天「这一时段」的可自由利用的时间，
    // 显示成和填了一样的一段钟点 + 时长
    const mins = planMinutes(o.task);
    if (o.task.time) {
      row.appendChild(el('span', 'tpill', o.task.time + (o.task.end ? '–' + o.task.end : '')));
      if (mins) {
        planSum += mins;
        row.appendChild(el('span', 'dur', durText(mins)));
      }
    } else {
      const slot = slotOf(o.task);
      const fr = slot === 'day' ? null : freeRangeFor(o.date, slot);
      if (fr) {
        const tip = '没填计划使用时间，按这天' + SLOT_CN[slot] + '的可自由利用的时间算';
        const pill = el('span', 'tpill', fr.s + '–' + fr.e);
        const dur = el('span', 'dur', durText(fr.min));
        pill.title = tip;
        dur.title = tip;
        row.appendChild(pill);
        row.appendChild(dur);
        const k = o.date + '|' + fr.s + '|' + fr.e;
        if (!autoSeen.has(k)) { autoSeen.add(k); autoSum += fr.min; }
      }
    }
    const pill = el('span', 'cat-pill', taskPillName(o.task));
    pill.style.cssText = taskStyle(o.task);
    row.appendChild(pill);
    root.appendChild(row);
  }
  for (const t of visions) {
    const row = el('div', 'srline');
    row.dataset.vision = t.id;
    row.appendChild(el('span', 'dt', `${fmtMD(t.date)}–${fmtMD(t.endDate || t.date)}`));
    row.appendChild(el('span', 'tt', t.title));
    row.appendChild(el('span', 'tag', '远景'));
    root.appendChild(row);
  }
  const sumMin = planSum + autoSum;
  if (sumMin > 0) {
    const foot = el('div', 'srtotal');
    foot.appendChild(el('span', 'dt', '合计'));
    let desc = '这些任务的计划使用时间';
    if (planSum && autoSum) desc = '计划 ' + durText(planSum) + ' ＋ 按空闲估 ' + durText(autoSum);
    else if (autoSum) desc = '没填计划使用时间的，按那天的可自由利用的时间算';
    foot.appendChild(el('span', 'tt', desc));
    foot.appendChild(el('span', 'dur', durText(sumMin)));
    if (autoSum) foot.title = '没填计划使用时间的登记项，按它那天的「可自由利用的时间」算进来；同一时段的空闲只算一次。';
    root.appendChild(foot);
  }
}

/* ---------- 远景规划（时间轴） ----------
   以一星期为刻度：竖线每周一根，只标周一那天的日期，
   两个周一之间的日子按比例分布；每条任务画成一条从起始到终止的横条。 */
const VISION_WEEKS = 8;
let visionRO = null;              // 窗口宽窄变了以后重新量一次条的宽度
function renderVision() {
  const root = dom.viewVision;
  root.innerHTML = '';
  const spans = store.tasks.filter(isVision).map((t) => ({
    t,
    s: t.date,
    e: t.endDate && t.endDate > t.date ? t.endDate : t.date
  })).sort((a, b) => (a.s === b.s ? (a.e < b.e ? -1 : 1) : (a.s < b.s ? -1 : 1)));

  const curMon = startOfWeek(state.cursor);
  let loISO = iso(curMon);
  let hiISO = iso(addDays(curMon, VISION_WEEKS * 7 - 1));
  for (const sp of spans) {
    if (sp.s < loISO) loISO = sp.s;
    if (sp.e > hiISO) hiISO = sp.e;
  }
  const startD = startOfWeek(parseISO(loISO));
  const endD = addDays(startOfWeek(parseISO(hiISO)), 6);
  const startISO = iso(startD);
  const endISO = iso(endD);
  const totalDays = daysBetween(startISO, endISO) + 1;
  const weeks = Math.max(1, Math.round(totalDays / 7));
  const x = (ds) => clamp(daysBetween(startISO, ds) / totalDays * 100, 0, 100);
  const today = todayISO();

  // 新建入口：远景页没有右边的清单，这里给一个明显的按钮
  const top = el('div', 'vis-top');
  top.appendChild(el('span', 'vis-tip', '一周一格，只标周一；条的两头是起止日期'));
  const addBtn = el('button', 'btn sm primary', '＋ 新建远景');
  addBtn.type = 'button';
  addBtn.onclick = () => openEditor({ date: todayISO() });
  top.appendChild(addBtn);
  root.appendChild(top);

  if (!spans.length) {
    const box = el('div', 'empty');
    box.innerHTML = ico('flag') + '<p>还没有远景规划<br>点上面的「＋ 新建远景」：写任务名，选起始和终止日期</p>';
    root.appendChild(box);
    return;
  }

  const scroller = el('div', 'vis-scroll');
  const vis = el('div', 'vis');
  vis.style.minWidth = (weeks * 84 + 150) + 'px';

  const head = el('div', 'vis-head');
  const nh = el('div', 'vis-nh');
  nh.appendChild(el('b', '', '任务'));
  nh.appendChild(el('span', '', `${fmtMD(startISO)} – ${fmtMD(endISO)} · 每周一格`));
  head.appendChild(nh);
  const axis = el('div', 'vis-axis');
  for (let i = 0; i < weeks; i++) {
    const d = addDays(startD, 7 * i);
    const tick = el('span', 'vtick' + (i === 0 ? ' first' : ''), `${d.getMonth() + 1}/${d.getDate()}`);
    tick.style.left = ((i * 7) / totalDays * 100) + '%';
    axis.appendChild(tick);
  }
  if (today >= startISO && today <= endISO) {
    const lab = el('span', 'vnowlab', '今天');
    lab.style.left = x(today) + '%';
    axis.appendChild(lab);
  }
  head.appendChild(axis);
  vis.appendChild(head);

  const items = [];
  for (const sp of spans) {
    const row = el('div', 'vis-row');
    row.dataset.vision = sp.t.id;
    const name = el('div', 'vis-name');
    const b = el('b', '', sp.t.title);
    b.title = sp.t.title;
    name.appendChild(b);
    name.appendChild(el('span', '', `${fmtMD(sp.s)} – ${fmtMD(sp.e)} · ${daysBetween(sp.s, sp.e) + 1} 天`));
    const track = el('div', 'vis-track');
    track.style.setProperty('--weeks', String(weeks));
    const bar = el('span', 'vis-bar' + (sp.e < today ? ' past' : (sp.s <= today ? ' live' : '')));
    bar.style.cssText = taskStyle(sp.t);
    bar.style.left = x(sp.s) + '%';
    const w = ((daysBetween(sp.s, sp.e) + 1) / totalDays) * 100;
    bar.style.width = Math.max(0.8, w) + '%';
    bar.title = `${sp.t.title}\n${fmtMD(sp.s)} – ${fmtMD(sp.e)} · ${daysBetween(sp.s, sp.e) + 1} 天`;
    const mini = el('i', 'vis-mini');
    mini.hidden = true;
    track.appendChild(bar);
    track.appendChild(mini);
    if (today >= startISO && today <= endISO) {
      const now = el('i', 'vnow');
      now.style.left = x(today) + '%';
      track.appendChild(now);
    }
    row.appendChild(name);
    row.appendChild(track);
    vis.appendChild(row);
    items.push({ bar, mini, sp, w });
  }
  scroller.appendChild(vis);
  root.appendChild(scroller);

  /* 条够宽的：起止日期写在两头，名字放中间；
     条窄的：日期挪到条外面，条里专心写名字（写不下就省略号），别让条空着。 */
  const paintBars = () => {
    for (const it of items) {
      const bw = it.bar.getBoundingClientRect().width;
      const sTxt = fmtMD(it.sp.s), eTxt = fmtMD(it.sp.e);
      it.bar.innerHTML = '';
      if (bw >= 150) {
        it.bar.appendChild(el('i', 'vb-d s', sTxt));
        it.bar.appendChild(el('span', 'vb-t', it.sp.t.title));
        it.bar.appendChild(el('i', 'vb-d e', eTxt));
        it.mini.hidden = true;
        continue;
      }
      if (bw >= 34) it.bar.appendChild(el('span', 'vb-t', it.sp.t.title));
      it.mini.textContent = sTxt + '–' + eTxt;
      it.mini.hidden = false;
      const rightPct = x(it.sp.s) + Math.max(0.8, it.w);
      if (rightPct > 86) {
        it.mini.classList.add('left');
        it.mini.style.left = '';
        it.mini.style.right = (100 - x(it.sp.s)) + '%';
      } else {
        it.mini.classList.remove('left');
        it.mini.style.right = '';
        it.mini.style.left = rightPct + '%';
      }
    }
  };
  paintBars();
  // 窗口再宽再窄的时候（拖窗口、转屏）重新量一次
  if (visionRO) visionRO.disconnect();
  visionRO = new ResizeObserver(paintBars);
  visionRO.observe(vis);
}

/* ---------- 当日面板 ---------- */
function renderPanel() {
  const ds = state.selected;
  const d = parseISO(ds);
  $('#panelDay').textContent = String(d.getDate());
  $('#panelWeek').textContent = WEEK_FULL[d.getDay()];
  $('#panelMonth').textContent = `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
  const rel = relLabel(ds);
  const relEl = $('#panelRel');
  relEl.hidden = !rel;
  relEl.textContent = rel;

  const body = dom.panelBody;
  const psc = body.scrollTop;
  body.innerHTML = '';
  // 这一栏计划表和回顾表共用同一份数据：在哪边改，另一边看到的都一样
  body.appendChild(panelDayFree(ds));
  const list = occInRange(ds, ds, { includeDone: true });
  const open = list.filter((o) => !o.done);
  const done = list.filter((o) => o.done);

  if (!list.length) {
    const empty = el('div', 'empty');
    empty.innerHTML = state.mode === 'review'
      ? ico('cal') + '<p>这天还没有回顾<br>在下面输入框写一条</p>'
      : ico('cal') + '<p>这天还没有安排<br>在下面输入框加一件事</p>';
    body.appendChild(empty);
  } else {
    open.forEach((o) => body.appendChild(panelRow(o)));
    if (done.length) {
      const head = el('div', 'pitem group-title');
      head.style.display = 'flex';
      head.style.alignItems = 'center';
      head.textContent = `已完成 ${done.length}`;
      if (!state.showDone) {
        const toggle = el('button', 'btn sm', '显示');
        toggle.type = 'button';
        toggle.style.marginLeft = 'auto';
        toggle.onclick = () => { state.showDone = true; store.settings.showDone = true; store.saveSettings(); render(); };
        head.appendChild(toggle);
        body.appendChild(head);
      } else {
        body.appendChild(head);
        done.forEach((o) => body.appendChild(panelRow(o)));
      }
    }
    body.appendChild(el('div', 'pitem group-title', ''));
  }

  // 逾期提示
  const overdue = occInRange('1970-01-01', iso(addDays(new Date(), -1)), { includeDone: false });
  if (overdue.length && ds >= todayISO()) {
    const tip = el('div', 'pitem group-title link', `有 ${overdue.length} 项逾期未完成 · 点这里查看`);
    tip.onclick = () => { state.view = 'agenda'; closePanel(); render(); };
    body.appendChild(tip);
  }
  if (psc) body.scrollTop = psc;
}

/** 这一天「可自由利用的时间」：上午 / 下午 / 晚上，每段用「从几点到几点」选，
    选完自动算出这段有多长，显示在两个时间框后面，最下面再汇总一天 */
function panelDayFree(ds) {
  const note = dayNoteOf(ds);
  const wrap = el('div', 'dayfree');
  wrap.appendChild(el('div', 'dfh', '可自由利用的时间'));
  const getters = [];
  let refreshTotal = () => {};
  for (const pair of FREE_KEYS) {
    const key = pair[0];
    const label = pair[1];
    const raw = String(note[key] || '').trim();
    let r = rangeOf(raw);
    // 以前手打的「3」「3 小时」：按这一段的起点换算成时间段，顺手存回去
    if (!r && raw) {
      const mins = legacyMinutes(raw);
      if (mins > 0) {
        const a = toMin(SLOT_SPAN[key][0]);
        const b = Math.min(toMin(SLOT_SPAN[key][1]), a + mins);
        r = rangeOf(hhmm(a) + '-' + hhmm(b));
        if (r) saveDayNote(ds, key, r.s + '-' + r.e);
      }
    }
    // 分钟只有 00 / 20 / 40 三档；已经存着的其它分钟原样列出来，绝不改数据
    const mins = ['00', '20', '40'];
    for (const v of [r ? r.s : '', r ? r.e : '']) {
      const m = v ? v.slice(3, 5) : '';
      if (m && mins.indexOf(m) < 0) mins.push(m);
    }
    mins.sort();
    // 小时只给 06–23（凌晨那几档用不上）；已经存着的其它钟点照样列出来，不动数据
    const hours = [];
    for (let h = 6; h <= 23; h++) hours.push(String(h).padStart(2, '0'));
    for (const v of [r ? r.s : '', r ? r.e : '']) {
      const hh = v ? v.slice(0, 2) : '';
      if (hh && hours.indexOf(hh) < 0) hours.push(hh);
    }
    hours.sort();

    const row = el('div', 'dfrow');
    row.appendChild(el('span', 'dfl', label));
    const timeBox = el('div', 'dftime');
    const mkHour = (val, aria) => {
      const s = document.createElement('select');
      s.className = 'dfs';
      s.setAttribute('aria-label', label + aria + '的小时');
      s.appendChild(new Option('--', ''));
      for (const v of hours) s.appendChild(new Option(v, v));
      s.value = val ? val.slice(0, 2) : '';
      return s;
    };
    const mkMin = (val, aria) => {
      const s = document.createElement('select');
      s.className = 'dfs dfsm';
      s.setAttribute('aria-label', label + aria + '的分钟');
      s.appendChild(new Option('--', ''));
      for (const v of mins) s.appendChild(new Option(v, v));
      s.value = val ? val.slice(3, 5) : '';
      return s;
    };
    const a1 = mkHour(r ? r.s : '', '可自由利用起始');
    const a2 = mkMin(r ? r.s : '', '可自由利用起始');
    const b1 = mkHour(r ? r.e : '', '可自由利用结束');
    const b2 = mkMin(r ? r.e : '', '可自由利用结束');
    const time = (h, m) => (h.value && m.value ? h.value + ':' + m.value : '');
    timeBox.appendChild(a1);
    timeBox.appendChild(el('span', 'sep', ':'));
    timeBox.appendChild(a2);
    timeBox.appendChild(el('span', 'dash', '–'));
    timeBox.appendChild(b1);
    timeBox.appendChild(el('span', 'sep', ':'));
    timeBox.appendChild(b2);
    row.appendChild(timeBox);
    const sum = el('span', 'dfsum', r ? durText(r.min) : '');
    row.appendChild(sum);

    const commit = () => {
      // 只选了小时，分钟默认 00
      for (const pair of [[a1, a2], [b1, b2]]) if (pair[0].value && !pair[1].value) pair[1].value = '00';
      const a = time(a1, a2);
      const b = time(b1, b2);
      const filled = [a1.value, a2.value, b1.value, b2.value].filter(Boolean).length;
      if (!filled) { sum.textContent = ''; saveDayNote(ds, key, ''); refreshTotal(); return; }
      if (!a || !b) { sum.textContent = '两头都选全'; saveDayNote(ds, key, ''); refreshTotal(); return; }
      if (toMin(b) <= toMin(a)) { sum.textContent = '结束要晚于开始'; saveDayNote(ds, key, ''); refreshTotal(); return; }
      const val = a + '-' + b;
      const rr = rangeOf(val);
      sum.textContent = rr ? durText(rr.min) : '';
      saveDayNote(ds, key, val);
      refreshTotal();
    };
    for (const sel of [a1, a2, b1, b2]) sel.addEventListener('change', commit);
    getters.push(() => {
      const a = time(a1, a2);
      const b = time(b1, b2);
      return a && b && toMin(b) > toMin(a) ? toMin(b) - toMin(a) : 0;
    });
    wrap.appendChild(row);
  }

  // 一天的汇总
  const foot = el('div', 'dfoot');
  foot.appendChild(el('span', 'dfl', '合计'));
  const total = el('span', 'dfsum dfsumall');
  foot.appendChild(total);
  refreshTotal = () => {
    const mins = getters.reduce((n, g) => n + g(), 0);
    total.textContent = mins > 0 ? durText(mins) : '';
    foot.hidden = !(mins > 0);
  };
  refreshTotal();
  wrap.appendChild(foot);
  return wrap;
}

/* ---------------------------------------------------------------
   6b. 拉动填充（像 Excel 的填充柄）
   选中那天右下角的小方块：任务 +「可自由利用的时间」一起复制过去
   选中那天左下角的小方块：只复制「可自由利用的时间」，任务不动
   --------------------------------------------------------------- */
function startFill(fromDs, handle, kind) {
  const cells = Array.from(dom.monthGrid.querySelectorAll('.mcell'));
  const fromIdx = cells.findIndex((c) => c.dataset.date === fromDs);
  if (fromIdx < 0) return;
  const COLS = 7;
  const r0 = Math.floor(fromIdx / COLS);
  const c0 = fromIdx % COLS;
  let picked = [];

  handle.classList.add('drag');
  document.body.classList.add('filling');

  // Excel 那样的走马灯虚线框：只框住「要填进去」那几格，原来的那格不动
  const box = el('div', 'fillbox');
  box.innerHTML = '<svg aria-hidden="true"><rect rx="8"></rect></svg>';
  dom.monthGrid.appendChild(box);
  const rect = box.querySelector('rect');
  const paint = () => {
    if (!picked.length) { box.style.display = 'none'; return; }
    const g = dom.monthGrid.getBoundingClientRect();
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const i of picked) {
      const cr = cells[i].getBoundingClientRect();
      l = Math.min(l, cr.left); t = Math.min(t, cr.top);
      r = Math.max(r, cr.right); b = Math.max(b, cr.bottom);
    }
    box.style.display = 'block';
    box.style.left = (l - g.left) + 'px';
    box.style.top = (t - g.top) + 'px';
    box.style.width = (r - l) + 'px';
    box.style.height = (b - t) + 'px';
    rect.setAttribute('x', '1'); rect.setAttribute('y', '1');
    rect.setAttribute('width', String(Math.max(0, r - l - 2)));
    rect.setAttribute('height', String(Math.max(0, b - t - 2)));
  };
  const setPicked = (idx) => {
    const r = Math.floor(idx / COLS);
    const c = idx % COLS;
    const dr = r - r0;
    const dc = c - c0;
    picked = [];
    if (dr === 0 && dc === 0) { paint(); return; }
    // 只朝一个方向走：左右一整行，或者上下一整列，斜着就按偏得多的那边算
    if (Math.abs(dc) >= Math.abs(dr)) {
      const step = dc > 0 ? 1 : -1;
      for (let cc = c0 + step; cc >= 0 && cc < COLS && cc !== c + step; cc += step) picked.push(r0 * COLS + cc);
    } else {
      const step = dr > 0 ? 1 : -1;
      for (let rr = r0 + step; rr >= 0 && rr < 6 && rr !== r + step; rr += step) picked.push(rr * COLS + c0);
    }
    paint();
  };
  const onMove = (ev) => {
    const el2 = document.elementFromPoint(ev.clientX, ev.clientY);
    const cell = el2 && el2.closest ? el2.closest('.mcell') : null;
    if (!cell) return;
    const idx = cells.indexOf(cell);
    if (idx < 0) return;
    setPicked(idx);
  };
  const stop = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
    handle.classList.remove('drag');
    document.body.classList.remove('filling');
    box.remove();
    const targets = picked.map((i) => cells[i].dataset.date);
    if (targets.length) {
      if (kind === 'free') freeFill(fromDs, targets);
      else brushFill(fromDs, targets);
    }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
}

/* 刷 = 那几天变成和这一天一样：
   原样照抄（任务 + 可自由利用的时间），目标那几天原来的内容先清掉。
   这一天是空的，就等于把那几天清空。
   重复任务落在这天的那一次也算「这天的内容」，刷过去会变成一条一次性任务
   （目标那天本来就有的同一条重复，不重复添加）。 */
function brushFill(fromDs, targets) {
  const src = occInRange(fromDs, fromDs, { includeDone: true })
    .map((o) => ({ task: o.task, rep: isRepeating(o.task) }));
  const note = dayNoteOf(fromDs);
  const hasNote = !!(note.am || note.pm || note.ev);

  const removed = [];    // 被清掉的任务，撤销时放回去
  const noteBefore = []; // 被清掉的自由时间
  const clearDay = (ds) => {
    for (const t of store.tasks.filter((x) => x.date === ds && !isDayNote(x) && !isRepeating(x) && !isVision(x) && inMode(x))) {
      removed.push(Object.assign({}, t));
      store.remove(t.id);
      pushDelete(t.id);
    }
    const prev = dayNoteOf(ds);
    if (prev.am || prev.pm || prev.ev) noteBefore.push({ ds, prev });
    if (prev.am || prev.pm || prev.ev) {
      saveDayNote(ds, 'am', '');
      saveDayNote(ds, 'pm', '');
      saveDayNote(ds, 'ev', '');
    }
  };
  for (const ds of targets) clearDay(ds);

  const made = [];
  if (src.length || hasNote) {
    for (const ds of targets) {
      for (const s of src) {
        // 目标那天本来就有这条重复的那一次，就别再加一条一样的
        if (s.rep && occursOn(s.task, ds)) continue;
        const copy = sanitize(Object.assign({}, s.task, {
          id: uid(), date: ds, done: false, doneAt: '', completedDates: [], reopened: [],
          repeat: { freq: 'none', interval: 1, until: '' }, exdates: [],
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
        }));
        store.upsert(copy);
        pushTask(copy);
        made.push(copy.id);
      }
      if (hasNote) {
        saveDayNote(ds, 'am', note.am || '');
        saveDayNote(ds, 'pm', note.pm || '');
        saveDayNote(ds, 'ev', note.ev || '');
      }
    }
  }
  render();
  const undo = () => {
    for (const id of made) { store.remove(id); pushDelete(id); }
    for (const t of removed) {
      const back = sanitize(Object.assign({}, t, { updatedAt: new Date().toISOString() }));
      store.upsert(back);
      pushTask(back);
    }
    // 先把目标那几天刷上去的空闲时间清掉，再放回原来的
    for (const ds of targets) {
      const cur = dayNoteOf(ds);
      if (cur.am || cur.pm || cur.ev) {
        saveDayNote(ds, 'am', '');
        saveDayNote(ds, 'pm', '');
        saveDayNote(ds, 'ev', '');
      }
    }
    for (const nb of noteBefore) {
      saveDayNote(nb.ds, 'am', nb.prev.am || '');
      saveDayNote(nb.ds, 'pm', nb.prev.pm || '');
      saveDayNote(nb.ds, 'ev', nb.prev.ev || '');
    }
    render();
  };
  const label = !src.length && !hasNote
    ? `已清空 ${targets.length} 天`
    : `已刷到 ${targets.length} 天（${made.length} 条任务）`;
  toast(label, '撤销', undo, 7000);
}

/* 只刷「可自由利用的时间」：把那几天的上午／下午／晚上改成和这一天一样，任务一律不动。
   这一天没填，就等于把那几天的可自由利用时间清掉。 */
function freeFill(fromDs, targets) {
  const note = dayNoteOf(fromDs);
  const before = [];
  for (const ds of targets) {
    const prev = dayNoteOf(ds);
    before.push({ ds, am: prev.am || '', pm: prev.pm || '', ev: prev.ev || '' });
    saveDayNote(ds, 'am', note.am || '');
    saveDayNote(ds, 'pm', note.pm || '');
    saveDayNote(ds, 'ev', note.ev || '');
  }
  render();
  const undo = () => {
    for (const b of before) {
      saveDayNote(b.ds, 'am', b.am);
      saveDayNote(b.ds, 'pm', b.pm);
      saveDayNote(b.ds, 'ev', b.ev);
    }
    render();
  };
  const empty = !note.am && !note.pm && !note.ev;
  toast(empty ? `已清空 ${targets.length} 天的可自由利用时间` : `可自由利用的时间已刷到 ${targets.length} 天`, '撤销', undo, 7000);
}

function panelRow(o) {
  const item = el('div', 'pitem' + (o.done ? ' done' : ''));
  item.style.cssText = taskStyle(o.task);
  const check = el('button', 'check');
  check.type = 'button';
  check.dataset.toggle = o.key;
  check.setAttribute('role', 'checkbox');
  check.setAttribute('aria-checked', String(o.done));
  check.setAttribute('aria-label', o.done ? '标记为未完成' : '标记为完成');
  check.innerHTML = ico('check');
  const body = el('div', 'body');
  body.dataset.occ = o.key;
  body.appendChild(el('div', 'ttl', o.title));
  if (o.notes) {
    const note = el('div', 'meta', o.notes.length > 70 ? o.notes.slice(0, 70) + '…' : o.notes);
    body.appendChild(note);
  }
  const meta = el('div', 'meta');
  if (!isReview(o.task)) {
    const ti = timeInfoOf(o);
    if (ti) {
      const tp = el('span', 'tpill', ti.pill);
      if (ti.tip) tp.title = ti.tip;
      meta.appendChild(tp);
      if (ti.dur) {
        const dd = el('span', 'dur', ti.dur);
        if (ti.tip) dd.title = ti.tip;
        meta.appendChild(dd);
      }
    }
  }
  const pill = el('span', 'cat-pill', taskPillName(o.task));
  meta.appendChild(pill);
  if (isRepeating(o.task)) {
    const b = el('span', 'badge-rep');
    b.innerHTML = ico('repeat') + ' ' + esc(repeatShort(o.task));
    meta.appendChild(b);
  }
  if (o.task.deferred) {
    const b = el('span', 'badge-defer');
    b.innerHTML = ico('flag') + ' 延后';
    meta.appendChild(b);
  }
  body.appendChild(meta);
  const act = el('div', 'act');
  const df = el('button', 'i-btn' + (o.task.deferred ? ' on' : ''));
  df.type = 'button';
  df.dataset.defer = o.key;
  df.title = o.task.deferred ? '取消延后标记' : '标记为延后（只做记号，日期不动）';
  df.setAttribute('aria-label', df.title);
  df.innerHTML = ico('flag');
  if (!isReview(o.task) && !isVision(o.task)) act.appendChild(df);
  const del = el('button', 'i-btn');
  del.type = 'button';
  del.dataset.del = o.key;
  del.title = '删除';
  del.setAttribute('aria-label', '删除');
  del.innerHTML = ico('trash');
  act.appendChild(del);
  item.appendChild(check);
  item.appendChild(body);
  item.appendChild(act);
  return item;
}

/* ---------------------------------------------------------------
   6. 交互
   --------------------------------------------------------------- */
function setView(v) { state.view = v; render(); }
const MODES = ['plan', 'review', 'defer', 'vision'];
function setMode(m) {
  if (MODES.indexOf(m) < 0) m = 'plan';
  if (state.mode === m) return;
  state.mode = m;
  store.settings.mode = m;
  store.saveSettings();
  const d = $('#taskDlg');
  if (d && d.open) d.close();
  if (m === 'vision') closePanel();
  render();
}
function selectDay(ds) {
  state.selected = ds;
  const d = parseISO(ds);
  if (state.view === 'month' && d.getMonth() !== state.cursor.getMonth()) state.cursor = d;
  if (state.view === 'week') state.cursor = d;
  render();
  if (window.matchMedia('(max-width:1039px)').matches) openPanel();
}
function goToday() {
  const t = new Date();
  state.cursor = t; state.selected = iso(t);
  render();
}
function shift(delta) {
  if (state.search.trim()) { shiftSearch(delta); return; }
  const c = state.cursor;
  if (state.mode === 'vision') state.cursor = addDays(c, 28 * delta);
  else if (state.view === 'month') state.cursor = new Date(c.getFullYear(), c.getMonth() + delta, 1);
  else if (state.view === 'week') state.cursor = addDays(c, 7 * delta);
  else if (state.view === 'year') state.cursor = new Date(c.getFullYear() + delta, c.getMonth(), 1);
  else state.cursor = addDays(c, 30 * delta);
  render();
}
function openPanel() {
  state.panelOpen = true;
  dom.panel.classList.add('open');
  $('#scrim').classList.add('show');
  document.body.classList.add('panel-open');
  // 把清单的实际高度告诉 CSS，提示条会落在清单上沿之外
  requestAnimationFrame(() => {
    const h = dom.panel.getBoundingClientRect().height;
    if (h) document.documentElement.style.setProperty('--panel-h', Math.round(h) + 'px');
  });
}
function closePanel() {
  state.panelOpen = false;
  dom.panel.classList.remove('open');
  $('#scrim').classList.remove('show');
  document.body.classList.remove('panel-open');
}

/* 手机上把月历高度算准：可用高度 = 视口 - 顶栏 - 工具栏 - 卡片留白 */
function layoutStage() {
  const mobile = window.matchMedia('(max-width: 700px)').matches;
  const grid = dom.monthGrid;
  if (!mobile || state.mode === 'vision') {
    grid.classList.remove('fill');
    document.documentElement.style.removeProperty('--stage-h');
    document.documentElement.style.removeProperty('--stage-h-panel');
    return;
  }
  grid.classList.add('fill');
  const top = dom.stage.getBoundingClientRect().top;
  const vh = window.innerHeight;
  const head = document.querySelector('.month-head').getBoundingClientRect().height;
  const cardPad = 22;
  const total = Math.max(260, vh - top - head - cardPad - 10);
  // 面板打开时把日历整体往上顶，露出底部抽屉
  const panelH = dom.panel.getBoundingClientRect().height || Math.min(560, vh * 0.62);
  const totalPanel = Math.max(200, vh - top - panelH - head - cardPad);
  document.documentElement.style.setProperty('--stage-h', Math.round(total) + 'px');
  document.documentElement.style.setProperty('--stage-h-panel', Math.round(totalPanel) + 'px');
}

function toggleOcc(key) {
  const [taskId, dateISO] = key.split('@');
  const task = store.get(taskId);
  if (!task) return;
  const before = isOccDone(task, dateISO);
  const autoWas = autoDoneOn(task, dateISO);
  // 过期的那些是「自动打勾」的：手动取消勾选就记下来，别又自动勾回去
  const reo = new Set(task.reopened || []);
  if (before) { if (autoWas) reo.add(dateISO); } else reo.delete(dateISO);
  task.reopened = Array.from(reo).sort().slice(-500);
  if (isRepeating(task)) {
    const set = new Set(task.completedDates || []);
    if (before) set.delete(dateISO); else set.add(dateISO);
    task.completedDates = Array.from(set).sort().slice(-500);
  } else {
    task.done = !before;
    task.doneAt = before ? '' : new Date().toISOString();
  }
  store.upsert(task);
  pushTask(task);
  render();
  if (!before) {
    toast('完成：' + task.title, '撤销', () => toggleOcc(key), 4000);
  }
}

/** 延后记号：只做标记，日期不动；延后页按天列出来 */
function toggleDefer(key) {
  const [taskId] = key.split('@');
  const task = store.get(taskId);
  if (!task || isReview(task) || isVision(task)) return;
  const before = !!task.deferred;
  task.deferred = !before;
  store.upsert(task);
  pushTask(task);
  render();
  toast(task.deferred ? '已标为延后：' + task.title : '已取消延后：' + task.title, '撤销', () => {
    task.deferred = before;
    store.upsert(task);
    pushTask(task);
    render();
  }, 5000);
}

function deleteOcc(key) {
  const [taskId, dateISO] = key.split('@');
  const task = store.get(taskId);
  if (!task) return;
  if (isRepeating(task) && dateISO !== task.date) {
    // 重复里的这一天：只把这一天去掉，其它天照旧
    const before = (task.exdates || []).slice();
    task.exdates = Array.from(new Set(before.concat([dateISO]))).sort();
    task.updatedAt = new Date().toISOString();
    store.upsert(task);
    pushTask(task);
    render();
    toast('已删掉这天，其它重复还在', '撤销', () => {
      task.exdates = before;
      task.updatedAt = new Date().toISOString();
      store.upsert(task);
      pushTask(task);
      render();
    }, 6000);
    return;
  }
  const backup = JSON.parse(JSON.stringify(task));
  store.remove(taskId);
  pushDelete(taskId);
  render();
  toast('已删除「' + backup.title + '」', '撤销', () => {
    store.upsert(backup);
    pushTask(backup);
    render();
  }, 6000);
}

/* ---------------------------------------------------------------
   7. 任务编辑器
   --------------------------------------------------------------- */
let editingId = null;
let editOccDate = null;
let returnFocus = null;
/* 计划使用时间：planTouch = 这次手动动过（就别再自动填了）；planAutoFill = 现在填的是自动算出来的 */
let planTouch = false;
let planAutoFill = false;

function openEditor(prefill) {
  const p = prefill || {};
  const task = p.id ? store.get(p.id) : null;
  editingId = task ? task.id : null;
  returnFocus = document.activeElement;
  // 回顾表里的条目是另一套：只有日期 + 三类（实际执行 / 反思 / 结构性调整）
  const vision = task ? isVision(task) : (state.mode === 'vision');
  const review = !vision && (task ? isReview(task) : (state.mode === 'review'));
  $('#taskDlg').classList.toggle('review', review);
  $('#taskDlg').classList.toggle('vision', vision);
  $('#endDateWrap').hidden = !vision;
  $('#fDateLabel').textContent = vision ? '从哪天开始' : '哪一天';
  $('#fEndDate').value = task ? (task.endDate || task.date) : (p.date || state.selected);
  $('#fDefer').checked = task ? !!task.deferred : (state.mode === 'defer');
  // 从某一天点开一条重复任务：让它能只改这一天
  editOccDate = task && isRepeating(task) && p.date ? p.date : null;
  const scopeWrap = $('#repScopeWrap');
  if (scopeWrap) {
    scopeWrap.hidden = !editOccDate || review;
    const one = $('#scopeOne');
    if (one) one.checked = true;
    const sh = $('#scopeHint');
    if (sh) {
      const d = editOccDate ? parseISO(editOccDate) : null;
      sh.textContent = d
        ? `「只改这一天」= 只动 ${d.getMonth() + 1} 月 ${d.getDate()} 日这一天，其它重复的日子不动。`
        : '「只改这一天」会把这天单独拿出来改，其它重复的日子不动。';
    }
  }
  $('#taskDlgTitle').textContent = (task ? '编辑' : '新建') + (vision ? '远景' : (review ? '回顾' : ''));
  $('#slotLabel').textContent = review ? '类别' : '时间段';
  document.querySelector('label[for="slotAm"]').textContent = review ? '实际执行情况' : '早上';
  document.querySelector('label[for="slotPm"]').textContent = review ? '反思' : '下午';
  document.querySelector('label[for="slotEv"]').textContent = review ? '结构性调整' : '晚上';
  document.querySelector('label[for="slotDay"]').textContent = '全天';
  $('#fTitle').placeholder = review ? '例如：今天数学只做了一半' : '例如：给导师发周报';
  $('#taskDelete').hidden = !task;
  $('#fId').value = task ? task.id : '';
  $('#fTitle').value = task ? task.title : (p.title || '');
  // 编辑重复里的某一天时，这里显示的是「这一天」，不是整条重复的起点
  $('#fDate').value = task ? (editOccDate || task.date) : (p.date || state.selected);
  planTouch = false;
  planAutoFill = false;
  setPlanTime(task ? task.time || '' : (p.time || ''), task ? task.end || '' : (p.end || ''));
  setSlot(task ? slotOf(task) : (p.slot || (p.time ? slotOf({ time: p.time }) : (review ? 'am' : 'day'))));
  const pri = task ? task.priority : 1;
  $$('#fPri input').forEach((r) => { r.checked = Number(r.value) === pri; });
  const rep = (task && task.repeat) || { freq: 'none', interval: 1, until: '' };
  $('#fRepFreq').value = rep.freq || 'none';
  $('#fRepInt').value = rep.interval || 1;
  $('#fRepUntil').value = rep.until || '';
  syncRepeatUi();
  $('#fNote').value = task ? task.notes || '' : '';
  renderCatChooser(task ? task.category : (p.category || store.settings.lastCat || 'self'));
  const dlg = $('#taskDlg');
  if (!dlg.open) dlg.showModal();
  setTimeout(() => { $('#fTitle').focus(); $('#fTitle').select(); }, 60);
}

function syncRepeatUi() {
  const freq = $('#fRepFreq').value;
  const on = freq !== 'none';
  $('#fRepInt').hidden = !on;
  $('#repUntilWrap').hidden = !on;
  $('#repHint').textContent = on
    ? '重复会在日历上自动铺开。改这里会作用于整条重复；只想完成其中一天，在日历上勾那一天即可。'
    : '';
}

function syncSlotHint() {
  const box = $('#slotHint');
  if (!box) return;
  const s = currentSlot();
  if ($('#taskDlg').classList.contains('review')) {
    box.textContent = '会放进月历格子的「' + RV_NAME[s] + '」那一格。';
    syncFreeHint();
    return;
  }
  if (s === 'day') {
    box.textContent = '算全天，圆点显示在日期右边。';
  } else {
    box.textContent = '会放进月历格子的「' + SLOT_CN[s] + '」那一格。';
  }
  syncFreeHint();
}

/** 时间段下面那一行：这一天这一格可自由利用的时间；计划时间空着就自动按它填上 */
function syncFreeHint() {
  const box = $('#freeHint');
  if (!box) return;
  const ds = $('#fDate').value;
  if ($('#taskDlg').classList.contains('review') || !/^\d{4}-\d{2}-\d{2}$/.test(ds)) {
    box.hidden = true;
    return;
  }
  const note = dayNoteOf(ds);
  const val = (k) => String(note[k] || '').trim();
  const s = currentSlot();
  let txt = '';
  if (s === 'day') {
    const parts = FREE_KEYS.filter((p) => val(p[0])).map((p) => p[1] + ' ' + freeLabel(val(p[0])));
    if (parts.length) txt = '这天可自由利用：' + parts.join(' · ');
  } else {
    const v = val(s);
    const r = rangeOf(v);
    txt = v
      ? '这天' + SLOT_CN[s] + '可自由利用：' + (r ? durText(r.min) + '（' + r.s + '–' + r.e + '）' : v)
      : '这天' + SLOT_CN[s] + '还没填可自由利用的时间';
    if (autoPlanFromFree(ds)) txt += ' · 已照它填好计划时间';
  }
  if (!txt) { box.hidden = true; return; }
  box.textContent = txt;
  box.hidden = false;
}

/** 计划使用时间还空着的时候，用「这天这一格可自由利用的时间」当默认值；返回这次是否填了 */
function autoPlanFromFree(ds) {
  if (planTouch) return false;
  if ($('#taskDlg').classList.contains('review') || $('#taskDlg').classList.contains('vision')) return false;
  const s = currentSlot();
  if (s === 'day') return false;             // 全天没有具体起止
  const r = freeRangeFor(ds, s);
  if (!r) return false;
  const v = planValue();
  if (v.start === r.s && v.end === r.e) return false;   // 已经是这一段
  if ((v.start || v.end) && !planAutoFill) return false; // 自己填过的时间不覆盖
  planAutoFill = true;
  setPlanTime(r.s, r.e);
  return true;
}

/** 当前选中的时间段：am / pm / ev / day */
function currentSlot() {
  const r = $('#fSlot input:checked');
  return r ? r.value : 'day';
}
function setSlot(s) {
  const r = document.querySelector('#fSlot input[value="' + (s || 'day') + '"]');
  if (r) r.checked = true;
  syncSlotHint();
}
/* 换了时间段，提示跟着变。点了哪一段就放哪一段：不再拿计划时间把你拽回去 */
function slotPicked() {
  if ($('#taskDlg').classList.contains('review')) { syncSlotHint(); return; }
  if (planAutoFill && !planTouch) {
    // 刚才那几个数是按上一个时段自动填的：换时段就重新算，别把时段又拽回去
    planAutoFill = false;
    setPlanTime('', '');
  }
  if (currentSlot() === 'day') {
    setPlanTime('', '');            // 全天就不需要具体起止
  }
  syncSlotHint();
}

function renderCatChooser(selected) {
  const box = $('#fCat');
  box.innerHTML = '';
  for (const c of store.categories) {
    const label = el('label', 'catopt');
    label.style.cssText = catStyle(c);
    const input = document.createElement('input');
    input.type = 'radio'; input.name = 'fcat'; input.value = c.id;
    input.checked = c.id === selected;
    const span = el('span');
    span.innerHTML = `<i></i>${esc(c.name)}`;
    label.appendChild(input);
    label.appendChild(span);
    box.appendChild(label);
  }
}

function collectForm() {
  const id = $('#fId').value || uid();
  const old = store.get(id);
  const catInput = $('#fCat input:checked');
  const freq = $('#fRepFreq').value;
  const vision = $('#taskDlg').classList.contains('vision');
  const review = !vision && $('#taskDlg').classList.contains('review');
  const date = $('#fDate').value || todayISO();
  // 计划使用时间空着：默认就是上面那行「可自由利用的时间」
  let pv = planValue();
  if (!review && !vision && !pv.start && !pv.end) {
    const fr = freeRangeFor(date, currentSlot());
    if (fr) pv = { start: fr.s, end: fr.e };
  }
  // 远景：起始 + 终止，最少一天
  let endDate = vision ? ($('#fEndDate').value || date) : (old ? old.endDate : '');
  if (vision && endDate < date) endDate = date;
  const task = sanitize({
    id,
    kind: vision ? 'vision' : (review ? 'review' : 'plan'),
    title: $('#fTitle').value.trim() || '未命名',
    notes: $('#fNote').value,
    date,
    endDate,
    time: review || vision ? '' : pv.start,
    slot: vision ? 'day' : currentSlot(),
    end: review || vision ? '' : pv.end,
    deferred: vision || review ? false : $('#fDefer').checked,
    reopened: old ? old.reopened : [],
    category: catInput ? catInput.value : (old ? old.category : (store.settings.lastCat || 'self')),
    priority: review || vision ? 1 : (Number(($('#fPri input:checked') || {}).value) || 0),
    repeat: review || vision ? { freq: 'none', interval: 1, until: '' } : { freq, interval: Number($('#fRepInt').value) || 1, until: freq === 'none' ? '' : ($('#fRepUntil').value || '') },
    done: old ? old.done : false,
    doneAt: old ? old.doneAt : '',
    completedDates: old ? old.completedDates : [],
    exdates: old ? old.exdates : [],
    createdAt: old ? old.createdAt : new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
  if (!review && !vision) {
    store.settings.lastCat = task.category;
    store.saveSettings();
  } else if (review) {
    store.settings.lastReviewSlot = task.slot;
    store.saveSettings();
  }
  return task;
}

function saveEditor() {
  const task = collectForm();
  const base = editingId ? store.get(editingId) : null;
  const scopeWrap = $('#repScopeWrap');
  const scope = scopeWrap && !scopeWrap.hidden ? (($('#fScope input:checked') || {}).value || 'one') : 'all';
  const dlg = $('#taskDlg');

  // 重复任务里只改这一天：把这天从重复里摘出去，单独存一条
  if (base && isRepeating(base) && editOccDate && scope === 'one') {
    const day = editOccDate;
    const before = JSON.parse(JSON.stringify(base));
    base.exdates = Array.from(new Set((base.exdates || []).concat([day]))).sort();
    base.updatedAt = new Date().toISOString();
    store.upsert(base);
    pushTask(base);
    const one = sanitize(Object.assign({}, task, {
      id: uid(),
      date: day,
      repeat: { freq: 'none', interval: 1, until: '' },
      exdates: [], done: false, doneAt: '', completedDates: [],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    }));
    store.upsert(one);
    pushTask(one);
    state.selected = day;
    state.cursor = parseISO(day);
    if (dlg.open) dlg.close();
    render();
    toast('只改了这一天', '撤销', () => {
      store.remove(one.id);
      pushDelete(one.id);
      store.upsert(before);
      pushTask(before);
      state.selected = day;
      render();
    }, 6000);
    return;
  }

  // 整条重复都改：没主动改日期时，重复的起点还是原来那天
  if (base && isRepeating(base) && editOccDate && task.date === editOccDate) task.date = base.date;
  const isNew = !store.get(task.id);
  store.upsert(task);
  pushTask(task);
  // 停在刚才看的那一天，别因为整条重复的起点在别处就跳走
  const keep = editOccDate && task.date === (base ? base.date : task.date) ? editOccDate : task.date;
  state.selected = keep;
  state.cursor = parseISO(keep);
  if (dlg.open) dlg.close();
  render();
  if (isNew) toast('已添加：' + task.title);
}

/* ---------------------------------------------------------------
   8. 同步
      · 云端（Supabase）——默认，电脑关机也能用
      · 局域网（电脑上的 server.js）——备用
   --------------------------------------------------------------- */

/* 把远端返回的一批任务合并进本机。局域网和云端共用这一份逻辑，
   保证两种模式的行为完全一致。返回「有没有发生变化」。 */
function applyRemote(data) {
  let changed = false;
  const byId = new Map(store.tasks.map((t) => [t.id, t]));

  // —— 用户点过「清空本机数据」时：把远端还活着的任务一并删掉，不能"复活" ——
  const wiped = localStorage.getItem('cal.wipedAt');
  const remoteLive = (data.tasks || []).filter((t) => t && t.id && !t.deleted).map((t) => t.id);
  const blocked = new Set();
  if (wiped && !store.tasks.length && remoteLive.length) {
    for (const id of remoteLive) {
      blocked.add(id);
      byId.set(id, { id, title: '', deleted: true, updatedAt: new Date().toISOString() });
      changed = true;
      sync.pending.add(id + '#del');
    }
    localStorage.removeItem('cal.wipedAt');
  }

  for (const raw of data.tasks || []) {
    if (!raw || !raw.id) continue;
    if (blocked.has(raw.id)) continue; // 已被上面判了死刑，别又灌回来
    if (raw.deleted) {
      const cur = byId.get(raw.id);
      // 本机这份比「删除」还新（比如刚 Ctrl+Z 撤销了删除）：留着，下次推上去
      if (cur && tsOf(cur.updatedAt) > tsOf(raw.updatedAt)) {
        sync.pending.add(raw.id);
        continue;
      }
      if (byId.delete(raw.id)) changed = true;
      continue;
    }
    const cur = byId.get(raw.id);
    if (!cur || String(raw.updatedAt || '') > String(cur.updatedAt || '')) {
      byId.set(raw.id, sanitize(raw));
      changed = true;
    }
  }

  if (data.profile && Array.isArray(data.profile.categories) && data.profile.categories.length
      && String(data.profile.updatedAt || '') > String(store.settings.profileAt || '')) {
    store.categories = data.profile.categories.map((c) => ({ id: c.id, name: c.name, color: c.color || '#64748b' }));
    store.settings.profileAt = data.profile.updatedAt;
    changed = true;
  }

  store.tasks = Array.from(byId.values()).filter((t) => t && !t.deleted);
  store.settings.lastSync = new Date().toISOString();
  sync.rememberIds();
  store.saveSettings();
  store.save();
  // 远端合并进来的改动不算「我刚做的操作」，不进撤销栈
  undo.cur = undo.snap();
  return changed;
}

const localSync = {
  online: false,
  busy: false,
  pending: new Set(),
  timer: null,
  base() { return (store.settings.syncUrl || '').replace(/\/+$/, ''); },
  url(p) { return this.base() + p; },
  /* 记录「这台设备曾经和服务器同步过哪些任务」。
     单独存一份，这样即使设置被清空，也能识别出"是这台设备删掉的"，不会被服务器拉回来。 */
  knownIds() {
    try {
      const raw = localStorage.getItem('cal.knownIds');
      if (raw) return JSON.parse(raw) || [];
    } catch (_) {}
    return Array.isArray(store.settings.knownIds) ? store.settings.knownIds : [];
  },
  rememberIds() {
    const ids = store.tasks.map((t) => t.id).slice(0, 4000);
    store.settings.knownIds = ids;
    try { localStorage.setItem('cal.knownIds', JSON.stringify(ids)); } catch (_) {}
  },
  setStatus(kind, text) {
    const dot = $('#syncDot');
    if (dot) dot.className = 'sync-dot' + (kind === 'on' ? ' on' : kind === 'off' ? ' off' : '');
    const lb = $('#syncLabel');
    if (lb) lb.textContent = text;
    const sub = $('#brandSub');
    if (sub) sub.textContent = kind === 'on' ? '已同步' : (this.base() ? '仅本机（未连上）' : '我的待办');
    const st = $('#setSyncState');
    if (st) {
      st.textContent = kind === 'on'
        ? `已连接 ${this.base().replace(/^https?:\/\//, '')} · 自动同步中`
        : (this.base() ? '连不上电脑，数据先存在本机，下次打开会自动重试' : '未设置：数据只存在这台设备上');
    }
  },
  async ping() {
    if (!this.base()) { this.online = false; this.setStatus('', '本地'); return false; }
    try {
      const r = await fetch(this.url('/api/hello'), { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      this.online = true;
      if (j && j.lan && j.lan[0]) window.__LAN_URL__ = j.lan[0];
      this.setStatus('on', '已同步');
      return j;
    } catch (_) {
      this.online = false;
      this.setStatus('off', '离线');
      return false;
    }
  },
  async pull(since) {
    if (!this.base()) return false;
    try {
      const q = since ? '?since=' + encodeURIComponent(since) : '';
      const r = await fetch(this.url('/api/state' + q), { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      const changed = applyRemote(data);
      if (changed) render();
      this.online = true;
      this.setStatus('on', '已同步');
      return changed;
    } catch (_) {
      this.online = false;
      this.setStatus('off', '离线');
      return false;
    }
  },
  async pushTask(task) {
    if (!this.base()) return;
    try {
      const r = await fetch(this.url('/api/tasks/' + encodeURIComponent(task.id)), {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(task), signal: AbortSignal.timeout(10000)
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      store.settings.lastSync = new Date().toISOString();
      store.saveSettings();
    } catch (_) {
      this.pending.add(task.id);
      this.setStatus('off', '待同步');
    }
  },
  async pushDelete(id) {
    if (!this.base()) return;
    try {
      const r = await fetch(this.url('/api/tasks/' + encodeURIComponent(id)), { method: 'DELETE', signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
    } catch (_) {
      this.pending.add(id + '#del');
      this.setStatus('off', '待同步');
    }
  },
  async pushProfile() {
    if (!this.base()) return;
    store.settings.profileAt = new Date().toISOString();
    store.saveSettings();
    try {
      await fetch(this.url('/api/profile'), {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categories: store.categories, updatedAt: store.settings.profileAt }),
        signal: AbortSignal.timeout(8000)
      });
    } catch (_) {}
  },
  async flush() {
    if (!this.pending.size || !this.base()) return;
    for (const it of Array.from(this.pending)) {
      try {
        if (it.endsWith('#del')) {
          await fetch(this.url('/api/tasks/' + encodeURIComponent(it.slice(0, -4))), { method: 'DELETE', signal: AbortSignal.timeout(10000) });
        } else {
          const t = store.get(it);
          if (!t) { this.pending.delete(it); continue; }
          await fetch(this.url('/api/tasks/' + encodeURIComponent(t.id)), {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(t), signal: AbortSignal.timeout(10000)
          });
        }
        this.pending.delete(it);
      } catch (_) { /* 下次再试 */ }
    }
  },
  async fullSync() {
    if (!this.base() || this.busy) return;
    this.busy = true;
    try {
      if (!(await this.ping())) return;
      await this.flush();
      await this.pull(store.settings.lastSync || '');
      if (!this.pending.size) this.setStatus('on', '已同步');
    } finally { this.busy = false; }
  },
  async connect(url, direction) {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    if (clean && !/^https?:\/\//i.test(clean)) return { ok: false, error: '地址要以 http:// 开头' };
    store.settings.syncUrl = clean;
    store.saveSettings();
    this.pending.clear();
    if (!clean) { this.setStatus('', '本地'); return { ok: true, local: true }; }
    const hello = await this.ping();
    if (!hello) return { ok: false, error: '连不上这个地址。确认电脑上的服务开着、手机和电脑在同一 Wi-Fi。' };
    let remoteTasks = [];
    try {
      const r = await fetch(this.url('/api/state'), { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      remoteTasks = ((await r.json()).tasks || []).filter((t) => !t.deleted);
    } catch (_) {}
    if (direction === 'pull') {
      store.tasks = remoteTasks.map(sanitize);
      store.save();
    } else if (direction === 'push') {
      const r = await fetch(this.url('/api/import'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tasks: store.tasks }), signal: AbortSignal.timeout(20000)
      });
      if (!r.ok) return { ok: false, error: '推送失败 HTTP ' + r.status };
    } else {
      await this.pull('');
      await fetch(this.url('/api/import'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tasks: store.tasks }), signal: AbortSignal.timeout(20000)
      });
    }
    await this.pushProfile();
    store.settings.serverId = hello.serverId || '';
    store.settings.lastSync = new Date().toISOString();
    store.saveSettings();
    await this.pull('');
    render();
    return { ok: true, remoteCount: remoteTasks.length, localCount: store.tasks.length };
  }
};

/* ---------- 云端（Supabase）---------- */
const cloudSync = {
  online: false,
  busy: false,
  pending: new Set(),
  base() {
    const s = store.settings;
    return (s.cloudUrl || '').trim().replace(/\/+$/, '');
  },
  url(p) { return this.base() + p; },
  knownIds() { return localSync.knownIds(); },
  rememberIds() { return localSync.rememberIds(); },
  setStatus(kind, text) {
    const dot = $('#syncDot');
    if (dot) dot.className = 'sync-dot' + (kind === 'on' ? ' on' : kind === 'off' ? ' off' : '');
    const lb = $('#syncLabel');
    if (lb) lb.textContent = text;
    const sub = $('#brandSub');
    if (sub) sub.textContent = kind === 'on' ? '已同步' : (this.base() ? '仅本机（未连上）' : '我的待办');
    const st = $('#setSyncState');
    if (st) {
      st.textContent = kind === 'on'
        ? '已连接云端 · 自动同步中'
        : (SB.whoami() ? '云端暂时连不上，数据先在本机，稍后自动重试'
                       : '还没登录云端账号，数据只存在这台设备上');
    }
  },
  async ping() {
    if (!this.base()) { this.online = false; this.setStatus('', '本地'); return false; }
    try {
      if (!(await SB.ready())) { this.online = false; this.setStatus('', '未登录'); return false; }
      await SB.rest('/rest/v1/cal_tasks?select=id&limit=1');
      this.online = true;
      this.setStatus('on', '已同步');
      return true;
    } catch (_) {
      this.online = false;
      this.setStatus('off', '离线');
      return false;
    }
  },
  async pull() {
    if (!this.base()) return false;
    try {
      if (!(await SB.ready())) { this.online = false; this.setStatus('', '未登录'); return false; }
      const rows = await SB.rest('/rest/v1/cal_tasks?select=id,payload,deleted,updated_at&order=updated_at.asc&limit=5000');
      let profile = null;
      try {
        const p = await SB.rest('/rest/v1/cal_profile?select=categories,updated_at&limit=1');
        if (p && p[0]) profile = { categories: p[0].categories, updatedAt: p[0].updated_at };
      } catch (_) {}

      const data = { tasks: [], profile };
      for (const r of rows || []) {
        if (r.deleted) data.tasks.push({ id: r.id, deleted: true, updatedAt: r.updated_at || '' });
        else if (r.payload) data.tasks.push(Object.assign({}, r.payload, { id: r.id }));
      }
      const changed = applyRemote(data);
      if (changed) render();
      this.online = true;
      this.setStatus('on', '已同步');
      return changed;
    } catch (err) {
      this.online = false;
      this.setStatus('off', err && (err.status === 401 || err.status === 403) ? '登录过期' : '离线');
      return false;
    }
  },
  async pushTask(task) {
    if (!this.base()) return;
    try {
      if (!(await SB.ready())) { this.pending.add(task.id); this.setStatus('', '未登录'); return; }
      await SB.rest('/rest/v1/cal_tasks?on_conflict=user_id,id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: [{ id: task.id, payload: task, deleted: false }]
      });
      store.settings.lastSync = new Date().toISOString();
      store.saveSettings();
    } catch (_) {
      this.pending.add(task.id);
      this.setStatus('off', '待同步');
    }
  },
  async pushDelete(id) {
    if (!this.base()) return;
    try {
      if (!(await SB.ready())) { this.pending.add(id + '#del'); this.setStatus('', '未登录'); return; }
      await SB.rest('/rest/v1/cal_tasks?on_conflict=user_id,id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: [{ id, payload: { id, deleted: true }, deleted: true }]
      });
    } catch (_) {
      this.pending.add(id + '#del');
      this.setStatus('off', '待同步');
    }
  },
  async pushProfile() {
    if (!this.base()) return;
    store.settings.profileAt = new Date().toISOString();
    store.saveSettings();
    try {
      if (!(await SB.ready())) return;
      await SB.rest('/rest/v1/cal_profile?on_conflict=user_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: [{ categories: store.categories }]
      });
    } catch (_) {}
  },
  async flush() {
    if (!this.pending.size || !this.base()) return;
    for (const it of Array.from(this.pending)) {
      try {
        if (it.endsWith('#del')) await this.pushDelete(it.slice(0, -4));
        else {
          const t = store.get(it);
          if (!t) { this.pending.delete(it); continue; }
          await this.pushTask(t);
        }
        this.pending.delete(it);
      } catch (_) { /* 下次再试 */ }
    }
  },
  async fullSync() {
    if (!this.base() || this.busy) return;
    this.busy = true;
    try {
      await this.flush();
      await this.pull();
      if (!this.pending.size) this.setStatus('on', '已同步');
    } finally { this.busy = false; }
  },
  /* 首次接通：两边合并且不丢数据 —— 先拉远端，再把本机全推上去 */
  async connect() {
    if (!this.base()) return { ok: false, error: '还没有填写云端地址' };
    if (!(await SB.ready())) return { ok: false, error: '还没有登录云端账号' };
    this.pending.clear();
    await this.pull();
    for (const t of store.tasks.slice()) await this.pushTask(t);
    await this.pushProfile();
    await this.pull();
    render();
    return { ok: true };
  }
};

/* ---------- 统一入口：有云端用云端，否则用局域网 ---------- */
function cloudOn() {
  const s = store.settings;
  return !!(String(s.cloudUrl || '').trim() && String(s.cloudKey || '').trim());
}
function pushSbConfig() {
  const s = store.settings;
  window.SB_CONFIG = {
    url: String(s.cloudUrl || '').trim().replace(/\/+$/, ''),
    key: String(s.cloudKey || '').trim()
  };
  if (window.SB) SB.reloadConfig();
}

const sync = {
  timer: null,
  impl() { return cloudOn() ? cloudSync : localSync; },
  get pending() { return this.impl().pending; },
  get online() { return this.impl().online; },
  get busy() { return this.impl().busy; },
  base() { return this.impl().base(); },
  url(p) { return this.impl().url(p); },
  knownIds() { return this.impl().knownIds(); },
  rememberIds() { return this.impl().rememberIds(); },
  setStatus(k, t) { return this.impl().setStatus(k, t); },
  ping() { return this.impl().ping(); },
  pull(s) { return this.impl().pull(s); },
  pushTask(t) { return this.impl().pushTask(t); },
  pushDelete(i) { return this.impl().pushDelete(i); },
  pushProfile() { return this.impl().pushProfile(); },
  flush() { return this.impl().flush(); },
  fullSync() { return this.impl().fullSync(); },
  connect(a) { return this.impl().connect(a); }
};

function pushTask(task) {
  if (!sync.base()) return;
  sync.pushTask(task).then(() => sync.pull(store.settings.lastSync || '').catch(() => {}));
}
function pushDelete(id) {
  if (!sync.base()) return;
  sync.pushDelete(id);
}
function startSyncLoop() {
  clearInterval(sync.timer);
  sync.timer = setInterval(() => {
    if (!sync.base() || document.hidden) return;
    sync.flush().then(() => sync.pull(store.settings.lastSync || ''));
  }, cloudOn() ? 20000 : 12000);
  window.addEventListener('online', () => sync.fullSync());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync.fullSync(); });
  window.addEventListener('focus', () => sync.fullSync());
}

/* ---------------------------------------------------------------
   9. 主题 / 设置 / 导出
   --------------------------------------------------------------- */
function applyTheme() {
  const mode = store.settings.theme || 'auto';
  const dark = mode === 'dark' || (mode === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const icon = $('#themeIcon');
  if (icon) icon.setAttribute('href', dark ? '#i-sun' : '#i-moon');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0c1017' : '#2563eb');
}
function toggleTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  store.settings.theme = dark ? 'light' : 'dark';
  store.saveSettings();
  applyTheme();
  render();
}
function openSettings() { renderSettings(); const d = $('#setDlg'); if (!d.open) d.showModal(); }

function cloudMsg(t) { const n = $('#cloudMsg'); if (n) n.textContent = t || ''; }

/* 登录/注册正在进行时把按钮锁住：连点会把 Supabase 的限流触发掉，
   之后就一直是失败，看起来像「不能重复登录」。 */
let cloudBusy = false;
async function cloudBusyRun(btn, text, fn) {
  cloudBusy = true;
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = text; }
  try { await fn(); }
  finally {
    cloudBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

/* 把 Supabase 的英文报错翻成能看懂的一句 */
function cloudFail(what, e) {
  if (!e) return what + '失败';
  const msg = e.message || String(e);
  if (e.status === 429 || /rate limit|too many/i.test(msg)) return '试得太频繁了，Supabase 暂时不让试，等 1 分钟再点。';
  if (e.net) return what + '失败：' + msg + '。手机流量有时连不上 supabase.co，换成 Wi-Fi 再试，或点「测试连接」看耗时。';
  if (/invalid login credentials/i.test(msg)) return '邮箱或密码不对。';
  if (/email not confirmed/i.test(msg)) return '这个邮箱还没验证，去邮箱点一下确认链接。';
  if (/already registered|already exists/i.test(msg)) return '这个邮箱已经注册过了，直接点「登录并同步」。';
  return what + '失败：' + msg;
}

function saveCloudFields() {
  const u = $('#cloudUrl'), k = $('#cloudKey');
  store.settings.cloudUrl = ((u && u.value) || '').trim().replace(/\/+$/, '');
  store.settings.cloudKey = ((k && k.value) || '').trim();
  store.saveSettings();
  pushSbConfig();
}

function openCloud() {
  renderSettings();
  const who = SB.whoami();
  cloudMsg(cloudOn() ? (who ? '当前已登录：' + who.email : '已填地址，还没登录账号') : '');
  const d = $('#cloudDlg');
  if (!d.open) d.showModal();
}

async function finishCloudLogin() {
  const e = $('#cloudEmail');
  store.settings.cloudEmail = ((e && e.value) || '').trim();
  store.saveSettings();
  pushSbConfig();
  const p = $('#cloudPwd'); if (p) p.value = '';
  sync.pending.clear();
  await cloudSync.connect();
  render();
  renderSettings();
}

function renderSettings() {
  $('#setSyncUrl').value = store.settings.syncUrl || '';
  sync.setStatus(sync.online ? 'on' : (sync.base() ? 'off' : ''), sync.online ? '已同步' : (sync.base() ? '离线' : '本地'));

  // —— 云端状态 ——
  const who = SB.whoami();
  const cs = $('#cloudState');
  if (cs) {
    cs.textContent = !cloudOn()
      ? '未开启 · 现在就只存在这台设备上'
      : (who ? `已登录 ${who.email}` : '已填地址，但还没登录账号');
  }
  const cbtn = $('#cloudBtn');
  if (cbtn) cbtn.textContent = cloudOn() ? '管理' : '开启';
  const cu = $('#cloudUrl');
  if (cu) cu.value = store.settings.cloudUrl || '';
  const ck = $('#cloudKey');
  if (ck) ck.value = store.settings.cloudKey || '';
  const ce = $('#cloudEmail');
  if (ce) ce.value = store.settings.cloudEmail || who && who.email || '';

  // —— 扫码地址：云端模式下就是在用的这个网址 ——
  const pool = [];
  if (window.__LAN_URL__) pool.push(window.__LAN_URL__);
  if (location.origin && /^https?:/.test(location.origin)) pool.push(location.origin);
  if (!cloudOn() && sync.base()) pool.push(sync.base());
  const seen = new Set();
  const urls = pool.filter((u) => {
    const k = String(u || '').replace(/\/+$/, '');
    if (!k || seen.has(k)) return false;
    seen.add(k); return true;
  }).slice(0, 3);
  if (!urls.length) urls.push(location.origin);
  const lanIdx = urls.findIndex((u) => !/localhost|127\.0\.0\.1/.test(u));
  if (lanIdx > 0) { const [lan] = urls.splice(lanIdx, 1); urls.unshift(lan); }

  $('#qrUrl').textContent = urls[0];
  const alts = urls.slice(1).filter((u) => !/localhost|127\.0\.0\.1/.test(u));
  $('#qrAlt').innerHTML = alts.map((u) => `<div class="url" style="opacity:.7">${esc(u)}</div>`).join('');
  const img = $('#qrImg');
  try {
    img.src = (window.QRLite)
      ? QRLite.toDataUrl(QRLite.matrix(urls[0], 'M'), 8, 2)
      : 'https://api.qrserver.com/v1/create-qr-code/?size=272x272&margin=0&data=' + encodeURIComponent(urls[0]);
  } catch (_) {}
  const isLoopback = /localhost|127\.0\.0\.1/.test(urls[0]);
  $('#qrHint').innerHTML = isLoopback
    ? '当前是电脑本机地址，手机打不开。先把网页放到网上（见「上云设置」），或填电脑的局域网地址。'
    : '手机 Safari 扫码打开 → 点「分享」→「添加到主屏幕」，以后点图标即用。';

  // 云端模式下行得通，就把「局域网同步」这一栏收起来，少点干扰
  const hideLan = cloudOn();
  ['#syncBlock', '#syncField'].forEach((sel) => {
    const n = $(sel);
    if (n) { n.hidden = hideLan; n.style.display = hideLan ? 'none' : ''; }
  });

  $('#aboutVer').textContent = '日程 v1.1 · '
    + (cloudOn() ? (SB.whoami() ? '云端同步中' : '云端未登录') : (store.settings.syncUrl ? '局域网同步' : '仅本机存储'));
}

function exportJson() {
  const data = store.exportAll();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  const d = new Date();
  a.href = URL.createObjectURL(blob);
  a.download = `日程备份-${iso(d)}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  toast('已导出 ' + store.tasks.length + ' 条任务');
}

function openCatManager() { renderCatManager(); const d = $('#catDlg'); if (!d.open) d.showModal(); }
function renderCatManager() {
  const list = $('#catList');
  list.innerHTML = '';
  if (store.categories.length <= 1) { list.innerHTML = '<div class="hint">至少保留一个分类</div>'; return; }
  for (const c of store.categories) {
    const row = el('div', 'setrow');
    row.style.cssText = catStyle(c);
    const txt = el('div', 'txt');
    const inp = document.createElement('input');
    inp.type = 'text'; inp.value = c.name; inp.maxLength = 12;
    inp.style.cssText = 'height:34px;font-size:15px;font-weight:650;max-width:160px;border-color:transparent;background:transparent;padding-left:2px;color:var(--chip-c)';
    inp.onchange = () => { c.name = inp.value.trim() || c.name; store.save(); render(); sync.pushProfile(); };
    txt.appendChild(inp);
    row.appendChild(txt);
    const del = el('button', 'i-btn');
    del.type = 'button'; del.innerHTML = ico('trash'); del.title = '删除分类';
    del.onclick = () => {
      if (!confirm(`删除分类「${c.name}」？里面的任务会回到「其他」。`)) return;
      store.categories = store.categories.filter((x) => x.id !== c.id);
      for (const t of store.tasks) if (t.category === c.id) t.category = 'default';
      store.save(); renderCatManager(); render(); sync.pushProfile();
    };
    row.appendChild(del);
    list.appendChild(row);
  }
}

/* ---------------------------------------------------------------
   10. 事件绑定
   --------------------------------------------------------------- */
function bindEvents() {
  $$('.viewtabs button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $$('.modetabs button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('#btnPrev').onclick = () => shift(-1);
  $('#btnNext').onclick = () => shift(1);
  $('#btnToday').onclick = goToday;
  $('#btnAdd') && ($('#btnAdd').onclick = () => openEditor({ date: state.selected }));
  // 加号直接弹出完整的新建窗口（和点已有任务时的编辑窗口同一个）
  $('#fab').onclick = () => openEditor({ date: state.selected });
  $('#btnTheme').onclick = toggleTheme;
  $('#btnSettings').onclick = openSettings;
  $('#btnSync').onclick = async () => {
    if (!sync.base()) { openSettings(); toast('还没开启同步'); return; }
    if (cloudOn() && !SB.whoami()) { openCloud(); toast('先登录云端账号'); return; }
    await sync.fullSync();
    toast(sync.online ? '已同步' : '暂时连不上，数据都在本机，稍后自动重试');
  };
  $('#search').oninput = debounce((e) => { state.search = e.target.value; render(); }, 150);

  // 月历
  dom.monthGrid.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-occ]');
    if (chip) {
      const [id, ds] = chip.dataset.occ.split('@');
      openEditor({ id, date: ds });
      return;
    }
    const cell = e.target.closest('.mcell');
    if (cell) selectDay(cell.dataset.date);
  });

  // 填充柄：右下角＝整天刷过去，左下角＝只刷可自由利用的时间
  dom.monthGrid.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.fillhand');
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();
    startFill(state.selected, handle, handle.classList.contains('free') ? 'free' : 'tasks');
  });

  // 本周清单
  dom.viewWeek.addEventListener('click', (e) => {
    const tg = e.target.closest('[data-toggle]');
    if (tg) { e.stopPropagation(); toggleOcc(tg.dataset.toggle); return; }
    const row = e.target.closest('[data-occ]');
    if (row) { const [id, ds] = row.dataset.occ.split('@'); openEditor({ id, date: ds }); return; }
    const box = e.target.closest('.wl-day');
    if (box) selectDay(box.dataset.date);
  });

  // 日程 / 搜索（复选框、删除、延后、打开）
  const delegated = (root) => root.addEventListener('click', (e) => {
    const tg = e.target.closest('[data-toggle]');
    if (tg) { e.stopPropagation(); toggleOcc(tg.dataset.toggle); return; }
    const df = e.target.closest('[data-defer]');
    if (df) { e.stopPropagation(); toggleDefer(df.dataset.defer); return; }
    const del = e.target.closest('[data-del]');
    if (del) { e.stopPropagation(); deleteOcc(del.dataset.del); return; }
    const occ = e.target.closest('[data-occ]');
    if (occ) { const [id, ds] = occ.dataset.occ.split('@'); openEditor({ id, date: ds }); }
  });
  delegated(dom.viewAgenda);
  delegated(dom.viewSearch);
  delegated(dom.panelBody);

  // 远景时间轴：点一条打开它
  dom.viewVision.addEventListener('click', (e) => {
    const row = e.target.closest('[data-vision]');
    if (row) openEditor({ id: row.dataset.vision });
  });

  // 搜索：范围（本周/本月）、▲▼ 前后翻、只看将做
  dom.viewSearch.addEventListener('click', (e) => {
    const rg = e.target.closest('[data-range]');
    if (rg) { state.searchRange = rg.dataset.range; render(); return; }
    const st = e.target.closest('[data-step]');
    if (st) { shiftSearch(Number(st.dataset.step)); return; }
    const vs = e.target.closest('[data-vision]');
    if (vs) openEditor({ id: vs.dataset.vision });
  });
  dom.viewSearch.addEventListener('change', (e) => {
    if (e.target.id === 'srUpcoming') { state.searchUpcoming = e.target.checked; render(); }
  });

  // 全年
  dom.viewYear.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-date]');
    if (!b) return;
    state.selected = b.dataset.date;
    state.cursor = parseISO(b.dataset.date);
    state.view = 'month';
    render();
  });

  // 面板里的输入框就是「新建」入口：回车＝快速加一条，右边的加号＝打开完整新建窗口
  $('#quickAdd').addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = $('#quickText').value.trim();
    // 点右边的加号：把已经打好的字带进完整窗口，日期用选中的那天
    if (e.submitter && e.submitter.id === 'quickMore') {
      let text = raw, time = '';
      const mm = raw.match(/^(\d{1,2})[:：](\d{2})\s+/);
      if (mm && raw.length > mm[0].length && Number(mm[1]) <= 23 && Number(mm[2]) <= 59) {
        time = pad(Number(mm[1])) + ':' + mm[2];
        text = raw.slice(mm[0].length).trim();
      }
      $('#quickText').value = '';
      closePanel();
      openEditor({ date: state.selected, title: text, time });
      return;
    }
    if (!raw) { openEditor({ date: state.selected }); return; }
    // 开头写 8:30 或 08：30 时，直接当作开始时间
    let text = raw, time = '';
    const m = raw.match(/^(\d{1,2})[:：](\d{2})\s+/);
    if (m && raw.length > m[0].length && Number(m[1]) <= 23 && Number(m[2]) <= 59) {
      time = pad(Number(m[1])) + ':' + m[2];
      text = raw.slice(m[0].length).trim();
    }
    const task = sanitize({
      id: uid(), title: text, date: state.selected, time,
      kind: state.mode === 'review' ? 'review' : 'plan',
      deferred: state.mode === 'defer',
      slot: state.mode === 'review' ? (store.settings.lastReviewSlot || 'am') : '',      category: store.settings.lastCat || 'self', priority: 1
    });
    task.createdAt = task.updatedAt = new Date().toISOString();
    store.upsert(task);
    pushTask(task);
    $('#quickText').value = '';
    render();
    $('#quickText').focus();
    toast('已添加：' + task.title, '撤销', () => { store.remove(task.id); pushDelete(task.id); render(); }, 5000);
  });
  $('#fSlot').addEventListener('change', slotPicked);
  fillPlanSelects();
  for (const id of ['planH1', 'planM1', 'planH2', 'planM2']) $('#' + id).addEventListener('change', planChanged);
  $('#fDate').addEventListener('input', syncSlotHint);
  $('#fDate').addEventListener('change', syncSlotHint);
  // 远景：结束不能早于开始（最少一天）
  $('#fEndDate').addEventListener('change', () => {
    const s = $('#fDate').value, e = $('#fEndDate').value;
    if (e && s && e < s) $('#fEndDate').value = s;
  });
  $('#fDate').addEventListener('change', () => {
    const s = $('#fDate').value, e = $('#fEndDate').value;
    if (e && s && e < s) $('#fEndDate').value = s;
  });
  $('#panelClose').onclick = closePanel;
  $('#panelGrab').onclick = closePanel;
  $('#scrim').onclick = closePanel;
  // 窗口宽窄变了（比如手机转屏），圆点的摆法要跟着换，所以重画一次
  let lastNarrow = window.innerWidth <= 700;
  const reflow = () => {
    layoutStage();
    const n = window.innerWidth <= 700;
    if (n !== lastNarrow) { lastNarrow = n; render(); }
    else placeBandDots();
  };
  window.addEventListener('resize', debounce(reflow, 120));
  window.addEventListener('orientationchange', () => setTimeout(reflow, 260));

  // 编辑器
  $('#taskForm').addEventListener('submit', (e) => { e.preventDefault(); saveEditor(); });
  $('#taskClose').onclick = () => $('#taskDlg').close();
  $('#taskCancel').onclick = () => $('#taskDlg').close();
  $('#taskDlg').addEventListener('close', () => { if (returnFocus && returnFocus.focus) { try { returnFocus.focus(); } catch (_) {} } });
  $('#taskDelete').onclick = () => {
    const id = $('#fId').value;
    if (!id) return;
    $('#taskDlg').close();
    deleteOcc(id + '@' + ($('#fDate').value || state.selected));
  };
  $('#fRepFreq').onchange = syncRepeatUi;

  // 设置
  $('#setClose').onclick = () => $('#setDlg').close();
  $('#setDone').onclick = () => $('#setDlg').close();

  // —— 云端同步 ——
  $('#cloudBtn').onclick = openCloud;
  $('#cloudClose').onclick = () => $('#cloudDlg').close();
  $('#cloudDone').onclick = () => $('#cloudDlg').close();
  $('#cloudSignUp').onclick = async () => {
    if (cloudBusy) return cloudMsg('正在处理，稍等一下…');
    saveCloudFields();
    const email = ($('#cloudEmail').value || '').trim();
    const pwd = $('#cloudPwd').value;
    if (!cloudOn()) return cloudMsg('先把项目地址和公钥填上');
    if (!email || !pwd) return cloudMsg('填一下邮箱和密码');
    if (pwd.length < 6) return cloudMsg('密码至少 6 位');
    cloudMsg('正在注册…');
    await cloudBusyRun($('#cloudSignUp'), '注册中…', async () => {
      try {
        const r = await SB.signUp(email, pwd);
        if (r.needConfirm) return cloudMsg('注册成功，但要去邮箱点一下确认链接，回来再点「登录并同步」。');
        await finishCloudLogin();
        cloudMsg('注册成功，已登录，数据已对齐');
      } catch (e) {
        cloudMsg(cloudFail('注册', e));
      }
    });
  };
  $('#cloudSignIn').onclick = async () => {
    if (cloudBusy) return cloudMsg('正在登录，稍等一下…');
    saveCloudFields();
    const email = ($('#cloudEmail').value || '').trim();
    const pwd = $('#cloudPwd').value;
    if (!cloudOn()) return cloudMsg('先把项目地址和公钥填上');
    if (!email || !pwd) return cloudMsg('填一下邮箱和密码');
    cloudMsg('正在登录…（网络慢的话最多等 30 秒，会自动重试一次）');
    const t0 = Date.now();
    await cloudBusyRun($('#cloudSignIn'), '登录中…', async () => {
      try {
        await SB.signIn(email, pwd);
        await finishCloudLogin();
        cloudMsg('已登录，数据已对齐（' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒）');
      } catch (e) {
        cloudMsg(cloudFail('登录', e));
      }
    });
  };
  $('#cloudTest').onclick = async () => {
    saveCloudFields();
    if (!cloudOn()) return cloudMsg('先把项目地址和公钥填上');
    cloudMsg('正在测试连接…');
    const r = await SB.probe();
    if (r.ok) cloudMsg('连接正常，耗时 ' + (r.ms / 1000).toFixed(1) + ' 秒。再点「登录并同步」就行。');
    else if (r.net) cloudMsg('连不上：' + r.error + '（等了 ' + (r.ms / 1000).toFixed(0) + ' 秒）。这个网络到 supabase.co 不通，换个网络试试，比如手机连 Wi-Fi。');
    else cloudMsg('地址或公钥不对：' + r.error);
  };
  $('#cloudOut').onclick = () => {
    SB.signOut();
    sync.setStatus('', '本地');
    cloudMsg('已退出登录。本机数据还在，重新登录后会再对齐。');
    renderSettings();
  };
  $('#cloudClear').onclick = () => {
    if (!confirm('清除云端配置？\n\n本机的任务不会删除，只是不再和云端同步。')) return;
    SB.signOut();
    store.settings.cloudUrl = '';
    store.settings.cloudKey = '';
    store.settings.cloudEmail = '';
    store.saveSettings();
    pushSbConfig();
    const u = $('#cloudUrl'); if (u) u.value = '';
    const k = $('#cloudKey'); if (k) k.value = '';
    const p = $('#cloudPwd'); if (p) p.value = '';
    cloudMsg('已清除云端配置');
    sync.setStatus('', '本地');
    renderSettings();
  };
  $('#setSyncUrl').addEventListener('change', () => {
    store.settings.syncUrl = $('#setSyncUrl').value.trim().replace(/\/+$/, '');
    store.saveSettings();
    sync.ping();
    renderSettings();
  });
  $('#setSyncBtn').onclick = async () => {
    const url = ($('#setSyncUrl').value.trim() || '').replace(/\/+$/, '');
    if (!url) { toast('请填写电脑上显示的地址，例如 http://192.168.1.8:8787'); return; }
    store.settings.syncUrl = url;
    store.saveSettings();
    let remoteCount = null;
    try {
      const r = await fetch(url + '/api/hello', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      remoteCount = (await r.json()).taskCount;
    } catch (_) {}
    if (remoteCount == null) { toast('连不上，检查地址和电脑上的服务'); sync.setStatus('off', '离线'); renderSettings(); return; }
    let direction = 'merge';
    if (remoteCount > 0 && store.tasks.length > 0) {
      const ans = prompt(`电脑上已有 ${remoteCount} 条，这台设备上有 ${store.tasks.length} 条。\n\n输入 1 = 合并（推荐）\n输入 2 = 只用电脑上的\n输入 3 = 只用这台设备的`, '1');
      if (ans === '2') direction = 'pull';
      else if (ans === '3') direction = 'push';
    } else if (remoteCount > 0) {
      direction = 'pull';
    } else {
      direction = 'push';
    }
    const res = await sync.connect(url, direction);
    if (res.ok) { toast('已连接，现在共 ' + store.tasks.length + ' 条任务'); render(); renderSettings(); }
    else { toast(res.error || '连接失败'); renderSettings(); }
  };
  $('#setExport').onclick = exportJson;
  $('#setImport').onclick = () => $('#importFile').click();
  $('#importFile').onchange = async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const res = store.importAll(data);
      render(); renderSettings();
      toast(`导入完成：新增 ${res.added} 条，更新 ${res.updated} 条`);
      if (sync.base()) { for (const t of store.tasks) sync.pending.add(t.id); sync.flush(); }
    } catch (err) { toast('导入失败：' + err.message); }
  };
  $('#setCats').onclick = openCatManager;
  $('#setReset').onclick = async () => {
    if (!confirm('清空所有数据？\n\n· 这台设备上的任务全部删除\n· 云端（或电脑上）同步的那份也会一起清空\n\n（建议先「导出」备份）')) return;
    const keep = {
      syncUrl: store.settings.syncUrl || '',
      cloudUrl: store.settings.cloudUrl || '',
      cloudKey: store.settings.cloudKey || '',
      cloudEmail: store.settings.cloudEmail || ''
    };
    const keepSession = localStorage.getItem('cal.sb.session');
    localStorage.setItem('cal.wipedAt', new Date().toISOString());
    localStorage.removeItem(LS_DATA);
    localStorage.removeItem(LS_SET);
    localStorage.removeItem('cal.knownIds');
    // 连接信息留着，才能立刻把「删除」同步出去
    localStorage.setItem(LS_SET, JSON.stringify(keep));
    if (keepSession) localStorage.setItem('cal.sb.session', keepSession);
    Object.assign(store.settings, keep);
    pushSbConfig();
    if (sync.base()) {
      try { await sync.fullSync(); } catch (_) {}
    }
    location.reload();
  };

  // 分类管理
  $('#catClose').onclick = () => $('#catDlg').close();
  $('#catDone').onclick = () => { $('#catDlg').close(); sync.pushProfile(); render(); };
  $('#catAdd').onclick = addCategory;
  $('#catNewName').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCategory(); } });

  // 键盘（桌面）
  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    // Ctrl+Z（Mac 上 ⌘+Z）：撤销上一步，最多 10 步。正在输入框里打字时留给浏览器自己撤
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
      const typing = tag === 'input' || tag === 'textarea' || e.target.isContentEditable;
      if (!typing && !document.querySelector('dialog[open]')) { e.preventDefault(); undoStep(); }
      return;
    }
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) {
      if (e.key === 'Escape' && state.panelOpen) closePanel();
      return;
    }
    if (e.key === 'Escape') { if (state.panelOpen) closePanel(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'n' || k === 'c') { e.preventDefault(); focusQuick(); }
    else if (k === 't') { e.preventDefault(); goToday(); }
    else if (k === 'arrowleft') { e.preventDefault(); shift(-1); }
    else if (k === 'arrowright') { e.preventDefault(); shift(1); }
    else if (k === 'm') setView('month');
    else if (k === 'w') setView('week');
    else if (k === 'a') setView('agenda');
    else if (k === 'y') setView('year');
    else if (k === 'p') setMode('plan');
    else if (k === 'r') setMode('review');
    else if (k === 'd') setMode('defer');
    else if (k === 'v') setMode('vision');
    else if (k === '/') { e.preventDefault(); $('#search').focus(); }
  });

  // 系统深色模式变化
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onScheme = () => { if ((store.settings.theme || 'auto') === 'auto') { applyTheme(); render(); } };
  if (mq.addEventListener) mq.addEventListener('change', onScheme); else if (mq.addListener) mq.addListener(onScheme);

  // 双击面板空白处 = 跳到下面的输入框
  dom.panelBody.addEventListener('dblclick', (e) => {
    if (e.target.closest('[data-occ]') || e.target.closest('button')) return;
    focusQuick();
  });

  // 手机上左右滑动翻页
  attachSwipe(dom.stage, (dir) => { shift(dir); });
  attachSwipe($('#view-week'), (dir) => { shift(dir); });
}

/* 手势：水平滑动翻页。touchmove 里对横向手势 preventDefault，
   否则手机浏览器会把它当成「后退 / 前进」手势，直接把页面翻走。 */
/* 新建统一走面板底下的输入框：选中那天 → 打开面板 → 聚焦输入框 */
function focusQuick() {
  if (!state.selected) state.selected = todayISO();
  selectDay(state.selected);
  setTimeout(() => {
    const t = $('#quickText');
    if (t) { t.focus(); t.select && t.select(); }
  }, 60);
}

function attachSwipe(node, onSwipe) {
  if (!node) return;
  let sx = 0, sy = 0, decided = null, fromItem = false, active = false;
  node.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { active = false; return; }
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY; decided = null; active = true;
    fromItem = !!(e.target.closest('.chip, .arow, .check, button, input, select, textarea'));
  }, { passive: true });
  node.addEventListener('touchmove', (e) => {
    if (!active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (!decided && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
      decided = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'h' : 'v';
    }
    if (decided === 'h' && !fromItem && e.cancelable) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, { passive: false });
  const finish = (e) => {
    if (!active) return;
    active = false;
    if (fromItem || decided !== 'h') { decided = null; return; }
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    decided = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.6) onSwipe(dx < 0 ? 1 : -1);
  };
  node.addEventListener('touchend', finish, { passive: true });
  node.addEventListener('touchcancel', () => { active = false; decided = null; }, { passive: true });
}

function addCategory() {
  const name = $('#catNewName').value.trim();
  if (!name) return;
  const colors = ['#2563eb', '#7c3aed', '#0d9488', '#16a34a', '#ea580c', '#db2777', '#0891b2', '#64748b'];
  store.categories.push({
    id: 'c' + Date.now().toString(36),
    name: name.slice(0, 12),
    color: colors[store.categories.length % colors.length]
  });
  $('#catNewName').value = '';
  store.save(); renderCatManager(); render(); sync.pushProfile();
}

/* ---------------------------------------------------------------
   11. 启动
   --------------------------------------------------------------- */
function firstRunTip() {
  try { if (localStorage.getItem('cal.tipped')) return; } catch (_) { return; }
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  if (isIOS && !standalone) {
    setTimeout(() => toast('小提示：点下方「分享」→「添加到主屏幕」，就能像 App 一样用', null, null, 7000), 2200);
    try { localStorage.setItem('cal.tipped', '1'); } catch (_) {}
  }
}

async function init() {
  store.load();
  state.showDone = !!store.settings.showDone;
  if (['month', 'week', 'agenda', 'year'].includes(store.settings.view)) state.view = store.settings.view;
  if (MODES.indexOf(store.settings.mode) >= 0) state.mode = store.settings.mode;
  const askNew = readUrl();
  applyTheme();
  cacheDom();
  bindEvents();
  $('#search').value = state.search;
  render();

  // config.js 里可以带一份默认的云端地址；设置页里填的优先
  const defCfg = window.SB_CONFIG || {};
  if (!store.settings.cloudUrl && defCfg.url) store.settings.cloudUrl = defCfg.url;
  if (!store.settings.cloudKey && defCfg.key) store.settings.cloudKey = defCfg.key;
  pushSbConfig();

  // 只有在本机 / 局域网地址打开时，才把当前地址当成「电脑端同步」地址
  const lanHost = /^(localhost|127\.0\.0\.1|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)$/.test(location.hostname)
    || location.protocol === 'file:';
  if (!cloudOn() && !store.settings.syncUrl && lanHost && /^https?:$/.test(location.protocol)) {
    store.settings.syncUrl = location.origin;
    store.saveSettings();
  }

  // 先把远端的数据拉下来，再决定要不要放示例任务
  window.__LAN_URL__ = '';
  const hadSync = !!sync.base();
  if (hadSync) {
    sync.setStatus('', '连接中');
    await sync.fullSync();
    if (!cloudOn() && !window.__LAN_URL__) {
      fetch(sync.url('/api/hello'), { cache: 'no-store' }).then((r) => r.json())
        .then((j) => { if (j && j.lan && j.lan[0]) window.__LAN_URL__ = j.lan[0]; }).catch(() => {});
    }
  } else {
    sync.setStatus('', '本地');
  }

  // 第一次打开且完全没有数据（也不连服务器）时，给两条示例
  if (!store.tasks.length && !hadSync && !localStorage.getItem('cal.seeded')) {
    localStorage.setItem('cal.seeded', '1');
    const t = new Date();
    store.upsert(sanitize({ id: uid(), title: '点这里可以改日期、分类和重复', date: iso(t), category: 'work', priority: 1 }));
    store.upsert(sanitize({ id: uid(), title: '这是一条明天的任务，点圆点可以勾掉', date: iso(addDays(t, 1)), category: 'life' }));
    render();
  }
  sync.rememberIds();
  ensureCats();
  undo.reset();                     // 启动时的数据（含示例任务、远端拉下来的）不算撤销步骤

  startSyncLoop();
  firstRunTip();
  layoutStage();
  window.addEventListener('load', () => setTimeout(layoutStage, 60));

  requestAnimationFrame(() => {
    const l = $('#loading');
    if (l) { l.classList.add('hide'); setTimeout(() => l.remove(), 400); }
  });
  if (askNew) setTimeout(() => focusQuick(), 400);

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    // 新版本装好后自动刷一次，省得看到旧页面。
    // 正在编辑（有对话框开着）就先等一等，等他关掉再刷，别把没保存的东西冲掉。
    const reloadWhenIdle = () => {
      if (document.querySelector('dialog[open]')) { setTimeout(reloadWhenIdle, 1500); return; }
      location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      try {
        if (sessionStorage.getItem('sw.reload')) return;
        sessionStorage.setItem('sw.reload', '1');
      } catch (_) {}
      setTimeout(reloadWhenIdle, 600);
    });
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
      // 窗口一直开着也主动查一下有没有新版：五分钟一次，切回来、点回来也查
      const check = () => { try { reg.update(); } catch (_) {} };
      setInterval(check, 5 * 60 * 1000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
      window.addEventListener('focus', check);
    }).catch(() => {});
    setTimeout(() => { try { sessionStorage.removeItem('sw.reload'); } catch (_) {} }, 6000);
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__deferredPrompt = e; });
}

/* 分类改版只迁移一次：先拆「课堂学习/自习」、合并「休息」，
   后来再加「考试」分类，并把导入的考试任务改成考试色。 */
function ensureCats() {
  if (localStorage.getItem('cal.cats.v4')) return;
  localStorage.setItem('cal.cats.v4', '1');
  if (!store.categories.some((c) => c.id === 'exam')) {
    store.categories.push({ id: 'exam', name: '考试', color: '#dc2626' });
  }
  for (const t of store.tasks) {
    if (/^exam-/i.test(t.id) || (t.category === 'class' && /考试|期末|期中|测验/.test(t.title))) {
      t.category = 'exam';
    } else {
      t.category = fixCat(t.category);
    }
  }
  store.save();
  if (!sync.base()) { render(); return; }
  sync.pushProfile();
  for (const t of store.tasks) sync.pending.add(t.id);
  sync.flush();
  render();
}

document.addEventListener('DOMContentLoaded', init);
