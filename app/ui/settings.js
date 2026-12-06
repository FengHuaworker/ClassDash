/* ============================================================
   ClassDash · 配置界面逻辑（单页版数据模型）
   ============================================================ */
(() => {
  'use strict';

  const api = (window.classdash && window.classdash.settings) || null;
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const state = { d: null };

  const SECTIONS = [
    { id: 'meta', label: '班级信息' },
    { id: 'schedule', label: '课表' },
    { id: 'notice', label: '公告栏' },
    { id: 'score', label: '班级量化' },
    { id: 'extra', label: '作业 · 值日' },
    { id: 'display', label: '展示行为' }
  ];

  /* ---------------- 路径读写 ---------------- */
  function getPath(obj, path) {
    return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  }
  function setPath(obj, path, val) {
    const keys = path.split('.');
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (o[k] == null) o[k] = /^\d+$/.test(keys[i + 1]) ? [] : {};
      o = o[k];
    }
    o[keys[keys.length - 1]] = val;
  }

  /* ---------------- 组件 ---------------- */
  const F = (label, path, opts = {}) => {
    const { type = 'text', hint = '', rows = 0, ph = '' } = opts;
    const v = getPath(state.d, path);
    const val = v == null ? '' : v;
    const inner = type === 'textarea'
      ? `<textarea data-path="${path}" rows="${rows || 3}" placeholder="${esc(ph)}">${esc(val)}</textarea>`
      : `<input type="${type}" data-path="${path}" value="${esc(val)}" placeholder="${esc(ph)}">`;
    return `<label class="f"><span>${label}</span>${inner}${hint ? `<em style="display:block;font-size:10.5px;color:var(--ink4);font-style:normal;margin-top:4px">${hint}</em>` : ''}</label>`;
  };
  const Num = (label, path) => F(label, path, { type: 'number' });

  const Sw = (label, path, note = '') => {
    const on = getPath(state.d, path) !== false;
    return `<div class="switch"><span>${label}${note ? `<em style="font-style:normal;color:var(--ink4);font-size:11px;margin-left:6px">${note}</em>` : ''}</span>
      <label class="sw"><input type="checkbox" data-path="${path}" data-bool="1" ${on ? 'checked' : ''}><i></i></label></div>`;
  };

  const SEC = (id, title, sub, body) => `
    <section class="sec" id="sec-${id}">
      <div class="sec-h"><h2>${title}</h2><span>${sub}</span></div>
      <div class="panel">${body}</div>
    </section>`;

  /* ---------------- 分区 ---------------- */
  function secMeta() {
    return SEC('meta', '班级信息', 'MASTHEAD', `
      <div class="grid g2">
        ${F('班级名称', 'meta.className')}
        ${F('学校', 'meta.school')}
        ${F('学期名称', 'meta.term')}
        ${F('班号徽章（1–2 字）', 'meta.badge')}
        ${F('班级格言（右下角）', 'meta.motto')}
        ${F('学期开始日期（算周次）', 'meta.termStart', { type: 'date' })}
      </div>
      <div class="grid g4" style="margin-top:12px">
        ${F('倒计时标题', 'settings.countdown.label')}
        ${F('倒计时目标日', 'settings.countdown.date', { type: 'date' })}
        ${Num('应到人数', 'attendance.total')}
        ${Num('实到人数', 'attendance.present')}
      </div>
      <div class="grid g4" style="margin-top:12px">
        ${Num('迟到', 'attendance.late')}
        ${Num('请假', 'attendance.leave')}
        <div></div><div></div>
      </div>
      <p class="hint">出勤率与「到校」显示由 实到 / 应到 自动计算。</p>`);
  }

  function secSchedule() {
    const ps = state.d.schedule.periods || [];
    const table = state.d.schedule.table || {};

    const times = ps.map((p, i) => `
      <div class="tt-time">
        <b>${p.no ?? i + 1}</b>
        <input type="time" data-path="schedule.periods.${i}.start" value="${esc(p.start)}">
        <span style="color:var(--ink3);font-size:11px">—</span>
        <input type="time" data-path="schedule.periods.${i}.end" value="${esc(p.end)}">
        <button class="x" data-act="del-period" data-i="${i}" title="删除该节">✕</button>
      </div>`).join('');

    const head = `<tr><th></th>${ps.map((p, i) => `<th>第 ${p.no ?? i + 1} 节</th>`).join('')}</tr>`;
    const DAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const body = DAYS.map((dn, di) => {
      const key = String(di + 1);
      const arr = table[key] || [];
      return `<tr><td class="dy">${dn}</td>${ps.map((p, i) =>
        `<td><input type="text" data-path="schedule.table.${key}.${i}" value="${esc(arr[i] || '')}"></td>`).join('')}</tr>`;
    }).join('');

    return SEC('schedule', '课表', 'TIMETABLE', `
      <div class="tt-times" style="grid-template-columns:1fr">${times}</div>
      <button class="add" data-act="add-period">＋ 增加一节课</button>
      <div style="overflow-x:auto;margin-top:14px">
        <table class="tt">${head}${body}</table>
      </div>
      <p class="hint">看板会按当前时间自动高亮进行中的一节，并显示剩余时间；空格会显示为「—」。</p>`);
  }

  function secNotice() {
    const arr = state.d.announcements || [];
    const items = arr.map((n, i) => `
      <div class="ann">
        <div class="ann-h"><b>公告 ${i + 1}</b>
          <button class="x" data-act="del-ann" data-i="${i}" title="删除">✕</button></div>
        <div class="grid g2">
          ${F('标签（重要 / 教务 / 活动 / 提醒）', `announcements.${i}.tag`)}
          ${F('时间（如 12/06 08:20）', `announcements.${i}.time`)}
        </div>
        <div style="margin-top:8px">${F('标题', `announcements.${i}.title`)}</div>
        <div style="margin-top:8px">${F('正文（自动截断 4 行）', `announcements.${i}.body`, { type: 'textarea', rows: 3 })}</div>
        <div style="margin-top:8px">${F('底部一句话（可空）', `announcements.${i}.foot`)}</div>
      </div>`).join('');

    return SEC('notice', '公告栏', 'NOTICE BOARD', `
      ${items || '<p class="hint">还没有公告，点下面新增一条。</p>'}
      <button class="add" data-act="add-ann">＋ 新增公告</button>
      <p class="hint">按设定间隔自动轮播，标题逐字浮现；左右滑动看板可手动上一条/下一条。</p>`);
  }

  function secScore() {
    const q = state.d.classScore || {};
    const recs = q.records || [];

    const rows = recs.map((r, i) => `
      <div class="list-row" style="grid-template-columns:64px 92px 1.5fr 62px 24px">
        <input type="text" data-path="classScore.records.${i}.time" value="${esc(r.time || '')}" placeholder="07:45">
        <input type="text" data-path="classScore.records.${i}.item" value="${esc(r.item || '')}" placeholder="卫生">
        <input type="text" data-path="classScore.records.${i}.reason" value="${esc(r.reason || '')}" placeholder="扣分事由">
        <input type="number" data-path="classScore.records.${i}.points" value="${esc(r.points ?? 0)}">
        <button class="x" data-act="del-rec" data-i="${i}">✕</button>
      </div>`).join('');

    return SEC('score', '班级量化', 'CLASS SCORE · 年段扣分', `
      <div class="grid g3">
        ${Num('班级量化分', 'classScore.score')}
        ${F('等级（如 A）', 'classScore.level')}
        ${F('年级排名（如 年级 3 / 12）', 'classScore.rank')}
        ${F('周次标签', 'classScore.week')}
        ${Num('本周累计扣分（负数）', 'classScore.weekDeduct')}
        <div></div>
      </div>
      <div class="grid g2" style="margin-top:12px">
        ${F('明细区块标题', 'classScore.dayLabel')}
        ${F('明细日期（如 12/05）', 'classScore.dayDate')}
      </div>

      <div class="sec-h" style="margin:18px 0 8px">
        <h2 style="font-size:12.5px">扣分明细</h2>
        <span>时间 / 项目 / 事由 / 分值（扣分填负数，如 -3）</span>
      </div>
      ${rows || '<p class="hint">暂无记录</p>'}
      <button class="add" data-act="add-rec">＋ 新增一条</button>

      <div class="clear-row">
        <button class="btn danger" data-act="clear-score">清空本周量化</button>
        <button class="btn ghost sm" data-act="open-backup">查看备份</button>
        <span class="clear-note">清空 ${recs.length} 条明细 + 本周累计归零，量化分/等级/排名保留，清空前自动备份</span>
      </div>

      <div style="margin-top:6px">
        ${Sw('每周自动清零', 'settings.autoClearScoreWeekly', '换周后自动清空上一周的扣分（照样先备份，量化分不动）')}
      </div>

      <p class="hint">
        这里记的是<b>年段对班级整体</b>的扣分，不是学生个人或小组的加减分。<br>
        看板上的「昨日扣分」由明细自动求和；「本周累计」用上面填的值。<br>
        每周一换周时点一次「清空本周量化」即可（周次标签会自动更新到当前周）。
      </p>`);
  }

  function secExtra() {
    const hw = state.d.homework || [];
    const duty = state.d.duty || {};
    const dutyNames = (duty.students || []).join('、');

    const hwRows = hw.map((h, i) => `
      <div class="list-row" style="grid-template-columns:88px 1fr 24px">
        <input type="text" data-path="homework.${i}.subject" value="${esc(h.subject || '')}">
        <input type="text" data-path="homework.${i}.content" value="${esc(h.content || '')}">
        <button class="x" data-act="del-hw" data-i="${i}">✕</button>
      </div>`).join('');

    return SEC('extra', '作业 · 值日', 'SIDE PANEL', `
      <div class="sec-h" style="margin:0 0 8px"><h2 style="font-size:12.5px">今日作业</h2><span>科目 / 内容</span></div>
      ${hwRows || '<p class="hint">暂无作业</p>'}
      <button class="add" data-act="add-hw">＋ 增加作业</button>

      <div class="sec-h" style="margin:20px 0 8px"><h2 style="font-size:12.5px">值日</h2></div>
      <div class="grid g2">
        ${F('周次', 'duty.week')}
        <label class="f"><span>值日生（用、或逗号分隔）</span>
          <input type="text" data-bind="duty-names" value="${esc(dutyNames)}" placeholder="张明轩、王悦然"></label>
      </div>
      <div style="margin-top:10px">${F('区域', 'duty.area')}</div>`);
  }

  function secDisplay() {
    return SEC('display', '展示行为', 'BEHAVIOUR', `
      <div class="grid g2">
        ${Num('桌面闲置多少秒后自动全屏', 'settings.autoShowDelay')}
        ${Num('公告轮播间隔（秒）', 'settings.noticeInterval')}
      </div>
      <div style="margin-top:6px">
        ${Sw('空闲自动全屏', 'settings.autoShow', '关掉后只能通过托盘唤起')}
        ${Sw('全屏时置顶（压住其它窗口）', 'settings.alwaysOnTop')}
      </div>
      <p class="hint">
        触发逻辑：看板收起后，若桌面连续 N 秒没有任何窗口在前台、也没有键鼠操作，自动全屏回来。<br>
        任何时候轻点看板任意位置即可收起；单击托盘图标立即进入；右键托盘图标打开本配置。
      </p>`);
  }

  /* ---------------- 渲染 ---------------- */
  function render() {
    $('#nav').innerHTML = SECTIONS.map((s, i) =>
      `<button class="nav-i ${i === 0 ? 'on' : ''}" data-to="sec-${s.id}"><i></i>${s.label}</button>`).join('');

    $('#scroll').innerHTML =
      secMeta() + secSchedule() + secNotice() + secScore() + secExtra() + secDisplay();

    const bindNames = document.querySelector('[data-bind="duty-names"]');
    if (bindNames) {
      bindNames.addEventListener('input', e => {
        state.d.duty = state.d.duty || {};
        state.d.duty.students = e.target.value.split(/[、,，\s]+/).filter(Boolean);
      });
    }
  }

  /* ---------------- 事件 ---------------- */
  function bind() {
    const scroll = $('#scroll');

    scroll.addEventListener('input', e => {
      const el = e.target;
      const p = el.dataset.path;
      if (!p) return;
      if (el.dataset.bool) { setPath(state.d, p, el.checked); return; }
      let v = el.value;
      if (el.type === 'number') v = v === '' ? 0 : Number(v);
      setPath(state.d, p, v);
    });

    scroll.addEventListener('change', e => {
      const el = e.target;
      if (el && el.dataset && el.dataset.bool) setPath(state.d, el.dataset.path, el.checked);
    });

    scroll.addEventListener('click', e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act, i = Number(b.dataset.i);
      const d = state.d;

      switch (act) {
        case 'add-ann':
          d.announcements = d.announcements || [];
          d.announcements.push({ tag: '通知', time: '', title: '新公告标题', body: '在这里写正文。', foot: '' });
          break;
        case 'del-ann': d.announcements.splice(i, 1); break;

        case 'add-rec':
          d.classScore = d.classScore || {};
          d.classScore.records = d.classScore.records || [];
          d.classScore.records.push({ time: '00:00', item: '卫生', reason: '', points: -1 });
          break;
        case 'del-rec': d.classScore.records.splice(i, 1); break;

        case 'add-hw':
          d.homework = d.homework || [];
          d.homework.push({ subject: '科目', content: '' });
          break;
        case 'del-hw': d.homework.splice(i, 1); break;

        case 'clear-score': {
          // 两步确认：第一下变成「确认清空？」，4 秒内再点才真的清（避免误触）
          if (!b.dataset.armed) {
            b.dataset.armed = '1';
            b.classList.add('armed');
            b.textContent = '再点一次确认清空';
            setTimeout(() => {
              if (!b.isConnected) return;
              delete b.dataset.armed;
              b.classList.remove('armed');
              b.textContent = '清空本周量化';
            }, 4000);
            return;
          }
          doClearScore();
          return;
        }
        case 'open-backup': if (api) api.openBackupFolder(); return;

        case 'add-period': {
          const ps = d.schedule.periods;
          const last = ps[ps.length - 1];
          ps.push({ no: ps.length + 1, start: last ? last.end : '17:00', end: '17:45' });
          Object.keys(d.schedule.table || {}).forEach(k => {
            const arr = d.schedule.table[k];
            while (arr.length < ps.length) arr.push('');
          });
          break;
        }
        case 'del-period': {
          if ((d.schedule.periods || []).length <= 1) return;
          d.schedule.periods.splice(i, 1);
          Object.keys(d.schedule.table || {}).forEach(k => d.schedule.table[k].splice(i, 1));
          d.schedule.periods.forEach((p, k) => { p.no = k + 1; });
          break;
        }
        default: return;
      }
      render();
      toast('已修改，记得保存');
    });

    $('#nav').addEventListener('click', e => {
      const b = e.target.closest('.nav-i');
      if (!b) return;
      document.querySelectorAll('.nav-i').forEach(n => n.classList.toggle('on', n === b));
      const el = document.getElementById(b.dataset.to);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    $('#save').addEventListener('click', async () => {
      if (!api) return;
      const r = await api.save(state.d);
      toast(r && r.ok ? '已保存，看板立即生效' : '保存失败', true);
    });

    $('#reload').addEventListener('click', async () => { await load(); toast('已重新读取文件'); });
    $('#openfile').addEventListener('click', () => api && api.openFile());
    $('#close').addEventListener('click', () => api ? api.close() : window.close());

    $('#exportData').addEventListener('click', async () => {
      if (!api) return toast('需要桌面端才能导出');
      const r = await api.exportData();
      if (r && r.ok) toast('已导出到 ' + r.file, true);
      else if (!r || !r.canceled) toast('导出失败');
    });

    $('#importData').addEventListener('click', async () => {
      if (!api) return toast('需要桌面端才能导入');
      const r = await api.importData();
      if (r && r.ok) { await load(); toast('已导入并刷新，原配置已备份', true); }
      else if (r && r.canceled) toast('');
      else toast('导入失败：' + ((r && r.error) || '未知错误'));
    });

    // 托盘里清空 / 导入之后，主进程会广播新数据，这里跟着刷新表单
    if (api && api.onReload) {
      api.onReload(async d => {
        if (d && typeof d === 'object') { state.d = d; normalize(); render(); }
        else { await load(); }
        toast('数据已更新');
      });
    }
  }

  async function doClearScore() {
    if (!api) return toast('需要桌面端才能清空');
    const r = await api.clearScore();
    if (!r || !r.ok) return toast('清空失败');
    await load();
    toast(`已清空本周量化 → ${r.week}${r.backup ? ' · 已备份' : ''}`, true);
  }

  let tid = null;
  function toast(msg, ok) {
    const el = $('#st');
    el.textContent = msg;
    el.classList.toggle('ok', !!ok);
    clearTimeout(tid);
    tid = setTimeout(() => { el.textContent = ''; }, 2600);
  }

  /* 补齐缺省字段，避免表单在空结构上报错 */
  function normalize() {
    ['meta', 'settings', 'schedule', 'classScore', 'attendance', 'duty'].forEach(k => {
      if (!state.d[k]) state.d[k] = {};
    });
    state.d.schedule.periods = state.d.schedule.periods || [];
    state.d.schedule.table = state.d.schedule.table || {};
    state.d.settings.countdown = state.d.settings.countdown || {};
    state.d.classScore.records = state.d.classScore.records || [];
    ['announcements', 'homework'].forEach(k => { if (!Array.isArray(state.d[k])) state.d[k] = []; });
  }

  async function load() {
    if (api) {
      state.d = await api.get();
      const p = await api.path();
      $('#fp').textContent = p || '';
    } else {
      const res = await fetch('../../data/board.json');
      state.d = await res.json();
    }

    normalize();
    render();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    await load();
    bind();
  });
})();
