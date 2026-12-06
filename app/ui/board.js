/* ============================================================
   ClassDash · 看板逻辑
   焦点页 + 左侧缩略页栏 / 轻点空白退出 / 右下角退出按钮
   ============================================================ */
(() => {
  'use strict';

  const $  = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const pad2 = n => String(n).padStart(2, '0');

  const PAGES = [
    { id: 'clock',  no: '01', name: '时间' },
    { id: 'notice', no: '02', name: '公告' },
    { id: 'score',  no: '03', name: '量化' },
    { id: 'sched',  no: '04', name: '课表' },
    { id: 'homework', no: '05', name: '作业' },
    { id: 'side',   no: '06', name: '值日' }
  ];

  const state = {
    data: null,
    focus: 'clock',
    layout: 'gallery',        // gallery = 焦点页 + 页栏；grid = 常规栅格
    noticeIdx: 0,
    noticeTimer: null,
    minuteStamp: '',
    exiting: false,
    exitTimer: null,
    flipTimer: null,
    api: window.classdash || null
  };

  const QS = new URLSearchParams(location.search);
  const PREVIEW_AT = QS.get('at');
  const PREVIEW_PAGE = QS.get('page');
  const PREVIEW_LAYOUT = QS.get('layout');
  const nowD = () => (PREVIEW_AT ? new Date(PREVIEW_AT) : new Date());

  /* ---------------- 工具 ---------------- */
  const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
  const nowMin = d => d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  const fmtLeft = sec => {
    sec = Math.max(0, Math.round(sec));
    if (sec >= 3600) return `${Math.floor(sec / 3600)} 小时 ${pad2(Math.floor((sec % 3600) / 60))} 分`;
    return `${pad2(Math.floor(sec / 60))}:${pad2(sec % 60)}`;
  };
  const WEEK_CN = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const num = v => (v == null || v === '' ? '—' : v);

  async function loadData() {
    if (state.api && state.api.getData) return await state.api.getData();
    const res = await fetch('../../data/board.json', { cache: 'no-store' });
    return await res.json();
  }

  /* ============================================================
     刊头
     ============================================================ */
  function renderMasthead(d) {
    const m = d.meta || {};
    $('#className').textContent = m.className || '班级看板';
    $('#schoolName').textContent = [m.school, m.term].filter(Boolean).join(' · ');
    $('#badgeMark').textContent = m.badge || (m.className || '').replace(/[^\d]/g, '').slice(-1) || 'C';
    $('#motto').textContent = m.motto || '';

    const now = nowD();
    $('#dateText').textContent = `${now.getMonth() + 1}月${now.getDate()}日`;
    const w = m.termStart ? termWeek(m.termStart, now) : null;
    $('#weekText').textContent = [w ? `第 ${w} 周` : '', WEEK_CN[now.getDay()]].filter(Boolean).join(' · ');
    $('#p1day').textContent = WEEK_CN[now.getDay()];

    const cd = (d.settings && d.settings.countdown) || {};
    let daysLeft = null;
    if (cd.date) {
      daysLeft = Math.max(0, Math.ceil((new Date(cd.date + 'T00:00:00') - new Date(now.toDateString())) / 86400000));
      $('#cdLabel').textContent = cd.label || '距';
      $('#cdNum').textContent = daysLeft;
    } else {
      $('#cdPill').style.display = 'none';
    }

    if ($('#p1week')) {
      $('#p1week').textContent = [
        w ? `第 ${w} 周` : '',
        daysLeft != null ? `距离${cd.label || '期末'} ${daysLeft} 天` : ''
      ].filter(Boolean).join(' · ');
    }

    const att = d.attendance || {};
    $('#attVal').textContent = `${att.present ?? '-'}/${att.total ?? '-'}`;
    if ($('#aPresent')) {
      $('#aPresent').textContent = att.present ?? 0;
      $('#aLate').textContent = att.late ?? 0;
      $('#aLeave').textContent = att.leave ?? 0;
    }
  }

  function termWeek(start, now) {
    const s = new Date(start + 'T00:00:00');
    const diff = Math.floor((new Date(now.toDateString()) - s) / 86400000);
    return diff < 0 ? 0 : Math.floor(diff / 7) + 1;
  }

  /* ============================================================
     时钟 / 节次
     ============================================================ */
  function tick() {
    const now = nowD();
    const H = pad2(now.getHours()), M = pad2(now.getMinutes()), S = pad2(now.getSeconds());

    if (H + ':' + M !== state.minuteStamp) {
      state.minuteStamp = H + ':' + M;
      $('#cH').textContent = H;
      $('#cM').textContent = M;
      const clk = $('#clock');
      clk.classList.remove('tick');
      void clk.offsetWidth;
      clk.classList.add('tick');
      if (state.focus !== 'clock') renderRail();
    }
    $('#cS').textContent = S;
    $('#secBar').style.width = (now.getSeconds() / 60 * 100) + '%';
    updatePeriod(now);
  }

  function periodInfo(now) {
    const sch = state.data.schedule || {};
    const periods = sch.periods || [];
    const dayKey = String(((now.getDay() + 6) % 7) + 1);
    const today = (sch.table || {})[dayKey] || [];
    const mins = nowMin(now);
    let cur = null, next = null, done = 0;

    periods.forEach((p, i) => {
      const s = toMin(p.start), e = toMin(p.end);
      if (mins >= e) done++;
      if (mins >= s && mins < e) cur = { ...p, idx: i, s, e };
      if (!next && mins < s) next = { ...p, idx: i, s };
    });
    return { periods, today, mins, cur, next, done, dayKey };
  }

  function updatePeriod(now) {
    const { periods, today, mins, cur, next, done } = periodInfo(now);
    const subjectOf = p => (p && today[p.idx]) || '自习';
    const ring = $('#periodRing');
    const firstStart = periods.length ? toMin(periods[0].start) : 0;
    const lastEnd = periods.length ? toMin(periods[periods.length - 1].end) : 0;
    let part = 0;

    if (cur) {
      part = (mins - cur.s) / (cur.e - cur.s);
      ring.style.setProperty('--p', (100 - Math.min(100, Math.max(0, part * 100))).toFixed(2));
      $('#periodNo').textContent = cur.no ?? cur.idx + 1;
      $('#curSubject').textContent = subjectOf(cur);
      $('#curTime').textContent = `${cur.start} — ${cur.end}`;
      $('#periodLeft').textContent = `剩余 ${fmtLeft((cur.e - mins) * 60)}`;
    } else if (!periods.length) {
      ring.style.setProperty('--p', 0);
      $('#periodNo').textContent = '—';
      $('#curSubject').textContent = '今日无课';
      $('#curTime').textContent = '——';
      $('#periodLeft').textContent = '好好休息';
    } else if (mins < firstStart) {
      ring.style.setProperty('--p', 0);
      $('#periodNo').textContent = next ? (next.no ?? next.idx + 1) : 1;
      $('#curSubject').textContent = '未开始';
      $('#curTime').textContent = next ? `${next.start} 上第一节课` : '——';
      $('#periodLeft').textContent = next ? `距开始 ${fmtLeft((next.s - mins) * 60)}` : '';
    } else if (mins >= lastEnd) {
      ring.style.setProperty('--p', 100);
      $('#periodNo').textContent = '—';
      $('#curSubject').textContent = '今日课程已结束';
      $('#curTime').textContent = `${periods.length} 节全部完成`;
      $('#periodLeft').textContent = '放学愉快';
    } else {
      ring.style.setProperty('--p', 0);
      $('#periodNo').textContent = next ? (next.no ?? next.idx + 1) : '—';
      $('#curSubject').textContent = '课间休息';
      $('#curTime').textContent = next ? `下节 ${next.start} 开始` : '——';
      $('#periodLeft').textContent = next ? `还有 ${fmtLeft((next.s - mins) * 60)}` : '';
    }

    const prog = periods.length ? Math.min(100, (done + part) / periods.length * 100) : 0;
    $('#dpText').textContent = `${done} / ${periods.length} 节`;
    $('#dpFill').style.width = prog.toFixed(1) + '%';
    $('#schedDone').textContent = `已完成 ${done} / ${periods.length} 节`;
    $('#sfFill').style.width = prog.toFixed(1) + '%';
    $('#schedRange').textContent = periods.length ? `${periods[0].start} — ${periods[periods.length - 1].end}` : '——';
    $('#csRest').innerHTML = `${Math.max(0, periods.length - done)}<em>节</em>`;
    // 时钟卡不再重复刊头的「出勤」，改放班级量化分（每天最重要的一条）
    const dAll = state.data || {};
    if ($('#csScore')) $('#csScore').textContent = num((dAll.classScore || {}).score);
    if ($('#csLate')) $('#csLate').innerHTML = `${(dAll.attendance || {}).late ?? 0}<em>人</em>`;
    $('#schedMeta').textContent = `共 ${periods.length} 节 · 已完成 ${done} 节`;
    $('#nextSubject').textContent = next
      ? `${subjectOf(next)} · 第 ${next.no ?? next.idx + 1} 节 · ${next.start}`
      : (periods.length ? '今日课程已结束' : '今日无课');

    // 进行中的那一格，进度条
    const nowCol = $('.prow.is-now .pr-bar i');
    if (nowCol) nowCol.style.width = (part * 100).toFixed(1) + '%';
  }

  /* ============================================================
     公告
     ============================================================ */
  const TAGS = ['', 'nt-sub', 'nt-mauve'];

  function splitChars(el, text) {
    el.innerHTML = '';
    [...text].forEach((ch, i) => {
      const s = document.createElement('span');
      s.textContent = ch === ' ' ? '\u00A0' : ch;
      s.style.animationDelay = (i * 22) + 'ms';
      el.appendChild(s);
    });
  }

  function renderNotices(d) {
    const list = (d.announcements || []).slice(0, 6);
    const stage = $('#noticeStage');
    const dots = $('#noticeDots');
    stage.innerHTML = ''; dots.innerHTML = '';
    if (!list.length) return;

    list.forEach((n, i) => {
      const item = document.createElement('div');
      item.className = 'n-item';
      item.innerHTML = `
        <span class="n-idx">${pad2(i + 1)}</span>
        <div class="n-tagrow">
          <span class="n-tag ${TAGS[i % TAGS.length]}">${n.tag || '通知'}</span>
          <span class="n-time">${n.time || ''}</span>
        </div>
        <h2 class="n-title"></h2>
        <p class="n-body">${n.body || ''}</p>
        <div class="n-hair"></div>`;
      item.querySelector('.n-title').dataset.text = n.title || '';
      stage.appendChild(item);
      const dot = document.createElement('i');
      if (i === 0) dot.classList.add('on');
      dots.appendChild(dot);
    });

    renderNoticeList(list);
    activateNotice(0, true);
    startNoticeCarousel();
  }

  function renderNoticeList(list) {
    const box = $('#nlist');
    if (!box) return;
    $('#nCount').textContent = String(list.length).padStart(2, '0');
    box.innerHTML = '';
    list.forEach((n, i) => {
      const b = document.createElement('button');
      b.className = 'nl-item' + (i === 0 ? ' is-on' : '');
      b.dataset.goto = String(i);
      b.innerHTML = `<span class="nl-no">${pad2(i + 1)}</span><span class="nl-txt"><span class="nl-title">${n.title || ''}</span></span>`;
      box.appendChild(b);
    });
  }

  function activateNotice(i, silent) {
    const items = $$('.n-item');
    if (!items.length) return;
    i = ((i % items.length) + items.length) % items.length;

    items.forEach(el => el.classList.remove('is-live'));
    const el = items[i];
    el.classList.add('is-live');
    splitChars(el.querySelector('.n-title'), el.querySelector('.n-title').dataset.text || '');

    $$('#noticeDots i').forEach((dt, k) => dt.classList.toggle('on', k === i));
    $$('.nl-item').forEach((it, k) => it.classList.toggle('is-on', k === i));
    state.noticeIdx = i;

    const n = (state.data.announcements || [])[i];
    if (n) $('#noticeFoot').textContent = n.foot || n.body || n.title || '';

    const prog = $('#nProg');
    const sec = Math.max(4, (state.data.settings && state.data.settings.noticeInterval) || 9);
    prog.style.animation = 'none';
    void prog.offsetWidth;
    prog.style.animation = `nProg ${sec}s linear forwards`;

    if (!silent && state.focus !== 'notice') renderRail();
  }

  function startNoticeCarousel() {
    clearInterval(state.noticeTimer);
    const sec = (state.data.settings && state.data.settings.noticeInterval) || 9;
    state.noticeTimer = setInterval(() => {
      if ($$('.n-item').length > 1) activateNotice(state.noticeIdx + 1);
    }, Math.max(4, sec) * 1000);
  }

  /* ============================================================
     班级量化
     ============================================================ */
  function renderScore(d) {
    const q = d.classScore || {};
    const recs = Array.isArray(q.records) ? q.records : [];
    const sum = recs.reduce((a, r) => a + (Number(r.points) || 0), 0);
    const sign = v => (v > 0 ? '+' : '');

    $('#qScore').textContent = num(q.score);
    $('#qLevel').textContent = q.level || '—';
    $('#qRank').textContent = q.rank || '';

    // 周次：与当前教学周不一致时提示「待清零」，提醒每周清一次
    const meta = d.meta || {};
    const curW = meta.termStart ? termWeek(meta.termStart, nowD()) : null;
    const weekTxt = q.week || (curW ? `第 ${curW} 周` : '');
    const stale = !!(curW && q.week && String(q.week).replace(/\s/g, '') !== `第${curW}周`);
    const qw = $('#qWeek');
    qw.textContent = stale ? `${weekTxt} · 待清零` : weekTxt;
    qw.classList.toggle('is-stale', stale);
    $('#qSectLabel').textContent = q.dayLabel || '昨日扣分明细';
    if (q.dayDate) $('#qDay').textContent = q.dayDate;
    $('#qDeduct').textContent = sign(sum) + sum;
    $('#qWeekDeduct').textContent = sign(q.weekDeduct || 0) + (q.weekDeduct ?? sum);

    // 扣分时点时间轴：按记录里的 time 落到 07:00–17:30，用真实数据填满左栏
    const tl = $('#qTimeline');
    if (tl) {
      const dayStart = 7 * 60, dayEnd = 17 * 60 + 30;
      const toM = t => {
        const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/);
        return m ? (+m[1]) * 60 + (+m[2]) : null;
      };
      const pts = recs.map(r => ({ min: toM(r.time), t: r.time, p: Number(r.points) || 0 }))
        .filter(it => it.min != null)
        .sort((a, b) => a.min - b.min)
        .slice(0, 8);
      if (pts.length) {
        tl.innerHTML = `<div class="qtl-head"><span>${q.dayLabel || '昨日'}扣分时点</span><span class="qtl-count">${pts.length} 次 · ${sign(sum)}${sum}</span></div>
          <div class="qtl-track"><span class="qtl-axis"></span>${pts.map((it, idx) => {
            const pct = Math.max(5, Math.min(95, 5 + (it.min - dayStart) / (dayEnd - dayStart) * 90));
            return `<span class="qtl-dot ${idx % 2 ? 'is-down' : 'is-up'}" style="left:${pct.toFixed(1)}%"><b>${it.p > 0 ? '+' : ''}${it.p}</b><i></i><em>${it.t}</em></span>`;
          }).join('')}</div>`;
      } else {
        tl.innerHTML = '';
      }
    }

    const list = $('#qList');
    list.innerHTML = '';
    const tint = item => {
      let h = 0;
      for (const c of String(item || '')) h = (h + c.charCodeAt(0)) % 3;
      return h === 0 ? 'i-main' : h === 1 ? '' : 'i-mauve';
    };

    if (!recs.length) {
      list.innerHTML = `<div class="q-empty">${q.dayLabel || '昨日'}无扣分 · 保持</div>`;
    } else {
      recs.forEach((r, i) => {
        const row = document.createElement('div');
        row.className = 'q-row';
        row.style.setProperty('--i', i);
        const p = Number(r.points) || 0;
        row.innerHTML = `
          <span class="q-item ${tint(r.item)}">${r.item || '其他'}</span>
          <span class="q-reason">${r.reason || ''}</span>
          <span class="q-pt">${p > 0 ? '+' : ''}${p}</span>`;
        list.appendChild(row);
      });
    }

    // 按项目汇总（由明细计算，不写死）
    const agg = new Map();
    recs.forEach(r => {
      const k = r.item || '其他';
      agg.set(k, (agg.get(k) || 0) + Math.abs(Number(r.points) || 0));
    });
    const bars = [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);

    let box = $('#qBars');
    if (!box) {
      box = document.createElement('div');
      box.className = 'q-bars';
      box.id = 'qBars';
      list.parentNode.appendChild(box);
    }
    if (!bars.length) { box.innerHTML = ''; return; }
    const max = Math.max(...bars.map(b => b[1]), 1);
    box.innerHTML = `<div class="qb-head">扣分构成 / 按项目</div>` + bars.map(([k, v]) => `
      <div class="qb-row">
        <span class="qb-k">${k}</span>
        <span class="qb-track"><i class="qb-fill" style="--w:${Math.round(v / max * 100)}%"></i></span>
        <span class="qb-v">-${v}</span>
      </div>`).join('');
    requestAnimationFrame(() => {
      $$('.qb-fill', box).forEach((el, i) => {
        setTimeout(() => { el.style.width = el.style.getPropertyValue('--w'); }, 60 + i * 80);
      });
    });
  }

  /* ============================================================
     课表
     ============================================================ */
  function renderSchedule(d) {
    const { periods, today, mins, cur } = periodInfo(nowD());
    const box = $('#periodCols');
    box.innerHTML = '';

    periods.forEach((p, i) => {
      const s = toMin(p.start), e = toMin(p.end);
      const col = document.createElement('div');
      col.className = 'prow';
      if (mins >= e) col.classList.add('is-past');
      else if (mins >= s && mins < e) col.classList.add('is-now');
      col.innerHTML = `
        <span class="pr-no">${p.no ?? i + 1}</span>
        <span class="pr-time">${p.start} — ${p.end}</span>
        <span class="pr-sub">${today[i] || '—'}</span>
        <span class="pr-tag">进行中</span>
        <span class="pr-bar"><i></i></span>`;
      box.appendChild(col);
    });

    if (!periods.length) {
      box.innerHTML = `<div class="pc-empty">今日无课</div>`;
    }
    if (cur) {
      const part = (mins - cur.s) / (cur.e - cur.s);
      const bar = $('.prow.is-now .pr-bar i');
      if (bar) bar.style.width = (part * 100).toFixed(1) + '%';
    }
  }

  /* ============================================================
     ⑤ 作业（独立板块）
     ============================================================ */
  function renderHomework(d) {
    const hw = d.homework || [];
    $('#hwCount').textContent = `${hw.length} 项`;
    const list = $('#hwList');
    if (!list) return;
    list.innerHTML = '';
    hw.forEach((h, i) => {
      const r = document.createElement('div');
      r.className = 'hw-row';
      r.style.setProperty('--i', i);
      r.innerHTML = `<span class="hw-k">${h.subject}</span><span class="hw-v">${h.content || ''}</span>`;
      list.appendChild(r);
    });
  }

  /* ============================================================
     ⑥ 值日 · 出勤 · 明日
     ============================================================ */
  function renderSide(d) {
    const duty = d.duty || {};
    $('#dutyWeek').textContent = duty.week || '';
    const names = $('#dutyNames');
    names.innerHTML = '';
    const students = duty.students || [];
    // 自适应：人多时切到紧凑档，字号/头像自动缩小，块内可滚动
    names.classList.toggle('is-many', students.length > 6);
    names.classList.toggle('is-crowded', students.length > 12);
    const dutyBox = $('#dutyNames') && $('#dutyNames').closest('.side-box');
    if (dutyBox) dutyBox.classList.toggle('is-crowded', students.length > 12);
    students.forEach(n => {
      const c = document.createElement('span');
      c.className = 'duty-chip';
      c.innerHTML = `<i>${[...n][0]}</i>${n}`;
      names.appendChild(c);
    });
    $('#dutyArea').textContent = duty.area || '';
    if ($('#dutyInline')) {
      const names = (duty.students || []);
      $('#dutyInline').textContent = names.length ? names.join(' · ') : '——';
    }

    const tmr = new Date(nowD().getTime() + 86400000);
    const tmrKey = String(((tmr.getDay() + 6) % 7) + 1);
    const arr = ((d.schedule && d.schedule.table) || {})[tmrKey] || [];
    $('#tmrDay').textContent = WEEK_CN[tmr.getDay()].replace('星期', '周');
    if ($('#tmrInline')) {
      $('#tmrInline').textContent = arr.filter(Boolean).slice(0, 3).join(' · ') || '休息日';
    }
    const tl = $('#tmrList');
    tl.innerHTML = '';
    const subs = arr.map((s, i) => ({ s, no: i + 1 })).filter(x => x.s);
    if (!subs.length) {
      tl.innerHTML = '<div class="tmr-empty">休息日</div>';
    } else {
      const periods = ((d.schedule && d.schedule.periods) || []);
      subs.forEach(({ s, no }) => {
        const p = periods[no - 1] || {};
        const r = document.createElement('div');
        r.className = 'tmr-row';
        r.innerHTML = `<i>${no}</i><span>${s}</span><em>${p.start || ''}</em>`;
        tl.appendChild(r);
      });
    }

    // 出勤占比条：用真实人数换算，迟到/请假为 0 时自动消失
    const att = d.attendance || {};
    const ap = Number(att.present) || 0, al = Number(att.late) || 0, av = Number(att.leave) || 0;
    const ab = $('#attBar');
    if (ab) {
      const total = ap + al + av;
      ab.innerHTML = total
        ? `<i class="ab-p" style="flex:${ap}"></i><i class="ab-l" style="flex:${al}"></i><i class="ab-v" style="flex:${av}"></i>`
        : '';
    }
  }

  /* ============================================================
     左侧缩略页栏
     ============================================================ */
  function peekMini(id) {
    const d = state.data || {};
    if (id === 'clock') {
      const now = nowD();
      const { cur, next, today, done, periods } = periodInfo(now);
      const subject = cur ? (today[cur.idx] || '自习') : (next ? (today[next.idx] || '自习') : '—');
      const which = cur ? `第 ${cur.no ?? cur.idx + 1} 节` : (next ? `第 ${next.no ?? next.idx + 1} 节` : '已放学');
      return `<div class="pk-hero">
                <span class="pk-big">${pad2(now.getHours())}:${pad2(now.getMinutes())}</span>
                <span class="pk-sub">${which} · ${subject} · 已上 ${done}/${periods.length}</span>
              </div>`;
    }
    if (id === 'notice') {
      const list = (d.announcements || []);
      const n = list[state.noticeIdx % (list.length || 1)] || {};
      return `<div class="pk-hero">
                <span class="pk-line">${n.title || '暂无公告'}</span>
                <span class="pk-sub">${n.tag || ''}${n.time ? ' · ' + n.time : ''} · 共 ${list.length} 条</span>
              </div>`;
    }
    if (id === 'score') {
      const q = d.classScore || {};
      const sum = (q.records || []).reduce((a, r) => a + (Number(r.points) || 0), 0);
      return `<div class="pk-hero">
                <span class="pk-big">${num(q.score)}</span>
                <span class="pk-sub">${q.level || '—'} · ${q.rank || ''} · 本周 ${q.weekDeduct ?? sum}</span>
              </div>`;
    }
    if (id === 'sched') {
      const { periods, mins, cur } = periodInfo(nowD());
      if (!periods.length) {
        return `<div class="pk-hero">
                  <span class="pk-big">—</span>
                  <span class="pk-sub">今日无课</span>
                </div>`;
      }
      const rows = periods.map(p => {
        const s = toMin(p.start), e = toMin(p.end);
        const on = mins >= s && mins < e;
        const past = mins >= e;
        return `<i class="${on ? 'on' : past ? 'past' : ''}"></i>`;
      }).join('');
      return `<div class="pk-hero">
                <span class="pk-srows">${rows}</span>
                <span class="pk-sub">${periods.length} 节 · ${cur ? `第 ${cur.no ?? cur.idx + 1} 节进行中` : '暂无进行中'}</span>
              </div>`;
    }
    if (id === 'homework') {
      const hw = d.homework || [];
      const text = hw.slice(0, 2).map(h => `${h.subject}·${(h.content || '').slice(0, 14)}`).join(' ');
      return `<div class="pk-hero">
                <span class="pk-big">${hw.length}</span>
                <span class="pk-sub">项作业 · ${text || '暂无'}</span>
              </div>`;
    }
    const duty = d.duty || {};
    const students = duty.students || [];
    return `<div class="pk-hero">
                <span class="pk-big">${students.length}</span>
                <span class="pk-sub">位值日生 · ${students.slice(0, 3).join(' ') || '暂无安排'}</span>
              </div>`;
  }

  function renderRail() {
    const rail = $('#rail');
    const cur = PAGES.find(p => p.id === state.focus) || PAGES[0];
    rail.innerHTML = `<div class="rail-head"><span>页面 / PAGES</span><b>${String(PAGES.length).padStart(2, '0')}</b></div>`;
    PAGES.filter(p => p.id !== state.focus).forEach((p, i) => {
      const b = document.createElement('button');
      b.className = 'peek';
      b.dataset.goto = p.id;
      b.style.animationDelay = (i * 50) + 'ms';
      b.innerHTML = `
        <div class="pk-top"><span class="pk-no">${p.no}</span><span class="pk-name">${p.name}</span></div>
        <div class="pk-mini">${peekMini(p.id)}</div>`;
      rail.appendChild(b);
    });
    const foot = document.createElement('div');
    foot.className = 'rail-foot';
    foot.innerHTML = `<i class="rf-dot"></i>正在展示 · ${cur.name}`;
    rail.appendChild(foot);
  }

  function focusPage(id, silent) {
    if (!PAGES.some(p => p.id === id)) id = 'clock';
    if (state.focus === id && !silent) return;
    state.focus = id;
    $$('.page').forEach(pg => pg.classList.toggle('is-focus', pg.dataset.page === id));
    renderRail();
  }

  function stepPage(dir) {
    const i = PAGES.findIndex(p => p.id === state.focus);
    const n = (i + dir + PAGES.length) % PAGES.length;
    focusPage(PAGES[n].id);
  }

  /* ============================================================
     布局：常规栅格 ↔ 焦点页（FLIP 补间）
     ============================================================ */
  const HINTS = {
    gallery: '轻点空白处退出 · 左右滑动换页 · 长按放大页还原全览',
    grid: '轻点卡片放大 · 轻点空白处退出'
  };

  function setHint() {
    const h = $('#hint');
    if (h) h.textContent = HINTS[state.layout] || '';
  }

  function persistLayout() {
    if (PREVIEW_LAYOUT) return;      // 截图/预览用的强制布局不写回真实配置
    const d = state.data;
    if (!d) return;
    d.settings = d.settings || {};
    d.settings.layout = state.layout;
    if (state.api && state.api.settings && state.api.settings.save) {
      try { state.api.settings.save(d); } catch (_) {}
    }
  }

  function applyLayout(mode, animate) {
    if (!mode || mode === state.layout) return;
    const stage = $('#stage');
    const work = $('.work');
    const pages = $$('.page');

    // 上一次 FLIP 没走完就先收干净，避免叠加变换把版面顶歪
    clearTimeout(state.flipTimer);
    pages.forEach(p => { p.style.transition = 'none'; p.style.transform = ''; p.style.transformOrigin = ''; });

    const first = animate ? new Map(pages.map(p => [p.dataset.page, p.getBoundingClientRect()])) : null;

    state.layout = mode;
    stage.classList.toggle('is-grid', mode === 'grid');
    work.classList.toggle('is-grid', mode === 'grid');
    setHint();
    renderRail();

    if (!animate) { persistLayout(); return; }

    // FLIP：先测末态，再把元素瞬时挪回原位，然后过渡回末态
    const last = new Map(pages.map(p => [p.dataset.page, p.getBoundingClientRect()]));
    pages.forEach(p => {
      const a = first.get(p.dataset.page);
      const b = last.get(p.dataset.page);
      if (!a || !b || !b.width || !b.height) return;
      const dx = a.left - b.left, dy = a.top - b.top;
      const sx = a.width / b.width, sy = a.height / b.height;
      p.style.transition = 'none';
      p.style.transformOrigin = '0 0';
      p.style.transform = `translate(${dx}px,${dy}px) scale(${sx},${sy})`;
    });

    requestAnimationFrame(() => {
      pages.forEach(p => {
        p.style.transition = 'transform .58s var(--ease), opacity .4s var(--ease-soft)';
        p.style.transform = '';
      });
      state.flipTimer = setTimeout(() => {
        pages.forEach(p => {
          p.style.transition = '';
          p.style.transform = '';
          p.style.transformOrigin = '';
        });
      }, 640);
    });

    persistLayout();
  }

  function maximize(id) {
    if (state.layout === 'grid') {
      focusPage(id, true);
      applyLayout('gallery', true);
    } else {
      focusPage(id);
    }
  }

  /* ============================================================
     触控
     ============================================================ */
  function bindGestures() {
    const board = $('#board');
    const ripples = $('#ripples');
    let sx = 0, sy = 0, st = 0, moved = false, active = false, startTarget = null;
    let pressTimer = null, pressCard = null, pressBar = null, longFired = false;

    const ripple = (x, y) => {
      const d = Math.max(window.innerWidth, window.innerHeight) * 0.4;
      const el = document.createElement('i');
      el.className = 'rip';
      el.style.cssText = `left:${x}px;top:${y}px;width:${d}px;height:${d}px`;
      ripples.appendChild(el);
      setTimeout(() => el.remove(), 620);
    };

    const cancelPress = () => {
      if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
      if (pressBar) { pressBar.remove(); pressBar = null; }
      if (pressCard) { pressCard.classList.remove('pressing'); pressCard = null; }
    };

    const startPress = card => {
      cancelPress();
      longFired = false;
      pressCard = card;
      card.classList.add('pressing');
      const bar = document.createElement('i');
      bar.className = 'press-bar';
      card.appendChild(bar);
      pressBar = bar;
      pressTimer = setTimeout(() => {
        longFired = true;
        const page = card.closest('.page');
        cancelPress();
        if (!page) return;
        // 长按：焦点页 → 还原全览；栅格里 → 放大该页
        if (state.layout === 'gallery') applyLayout('grid', true);
        else maximize(page.dataset.page);
      }, 620);
    };

    board.addEventListener('pointerdown', e => {
      if (state.exiting) return;
      active = true; moved = false;
      sx = e.clientX; sy = e.clientY; st = performance.now();
      startTarget = e.target;
      ripple(e.clientX, e.clientY);

      const card = e.target.closest('.page .card');
      if (card) startPress(card);
    }, { passive: true });

    board.addEventListener('pointermove', e => {
      if (!active) return;
      if (Math.abs(e.clientX - sx) > 14 || Math.abs(e.clientY - sy) > 14) {
        moved = true;
        cancelPress();
      }
    }, { passive: true });

    board.addEventListener('pointerup', e => {
      if (!active) return;
      active = false;
      const wasLong = longFired;
      longFired = false;
      cancelPress();

      const dx = e.clientX - sx, dy = e.clientY - sy;
      const dt = performance.now() - st;

      if (wasLong) return;

      // 横滑：公告页翻条，其余页换页
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        if (state.focus === 'notice') {
          activateNotice(state.noticeIdx + (dx < 0 ? 1 : -1));
          startNoticeCarousel();
        } else {
          stepPage(dx < 0 ? 1 : -1);
        }
        return;
      }

      if (moved || dt >= 700) return;

      // 缩略页 / 公告目录：直接在 pointerup 里响应（触控更可靠）
      const peek = startTarget && startTarget.closest('.peek');
      if (peek) { focusPage(peek.dataset.goto); return; }
      const nl = startTarget && startTarget.closest('.nl-item');
      if (nl) { activateNotice(Number(nl.dataset.goto)); startNoticeCarousel(); return; }

      // 其余交互元素交给各自的 click
      if (startTarget && startTarget.closest('.rail, .fab-exit')) return;

      const page = startTarget && startTarget.closest('.page');
      if (page) {
        // 栅格里轻点卡片 = 放大该卡片；焦点页里点卡片不退出
        if (state.layout === 'grid') maximize(page.dataset.page);
        return;
      }

      // 其余（空白 / 刊头 / 底栏）→ 退出
      exitBoard();
    }, { passive: true });

    board.addEventListener('pointercancel', () => { active = false; cancelPress(); }, { passive: true });

    // 点击：缩略页与公告目录
    board.addEventListener('click', e => {
      const peek = e.target.closest('.peek');
      if (peek) { focusPage(peek.dataset.goto); return; }
      const nl = e.target.closest('.nl-item');
      if (nl) {
        activateNotice(Number(nl.dataset.goto));
        startNoticeCarousel();
      }
    });

    $('#fabExit').addEventListener('click', e => { e.stopPropagation(); exitBoard(); });

    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') { exitBoard(); return; }
      if (e.key === 'g' || e.key === 'G') {
        applyLayout(state.layout === 'grid' ? 'gallery' : 'grid', true);
        return;
      }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      if (state.focus === 'notice') { activateNotice(state.noticeIdx + dir); startNoticeCarousel(); }
      else stepPage(dir);
    });

    let wheelLock = 0;
    board.addEventListener('wheel', e => {
      const t = Date.now();
      if (Math.abs(e.deltaX) <= 30) return;
      if (t - wheelLock < 700) return;
      wheelLock = t;
      if (state.focus === 'notice') activateNotice(state.noticeIdx + (e.deltaX > 0 ? 1 : -1));
      else stepPage(e.deltaX > 0 ? 1 : -1);
      startNoticeCarousel();
    }, { passive: true });

    // 主进程（托盘菜单）切换布局
    if (state.api && state.api.onLayout) {
      state.api.onLayout(mode => applyLayout(mode === 'grid' ? 'grid' : 'gallery', true));
    }
  }

  function exitBoard() {
    if (state.exiting) return;
    state.exiting = true;
    const board = $('#board');
    board.classList.add('is-out');
    // 立即通知主进程隐藏（不等动画），动画只是视觉反馈
    try { if (state.api && state.api.hide) state.api.hide(); } catch (_) {}
    // 兜底复原，防止卡在 is-out 幽灵态
    clearTimeout(state.exitTimer);
    state.exitTimer = setTimeout(() => { resetBoard(); }, 600);
  }

  function resetBoard() {
    state.exiting = false;
    clearTimeout(state.exitTimer);
    const board = $('#board');
    board.classList.remove('is-out');
    board.style.transform = '';
    board.style.opacity = '';
    // 清掉 FLIP 可能残留的内联变换
    $$('.page').forEach(p => {
      p.style.transition = '';
      p.style.transform = '';
      p.style.transformOrigin = '';
    });
  }

  /* ============================================================
     启动
     ============================================================ */
  async function init() {
    try {
      state.data = await loadData();
    } catch (err) {
      console.error('数据加载失败', err);
      return;
    }
    const d = state.data;

    renderMasthead(d);
    renderNotices(d);
    renderScore(d);
    renderSchedule(d);
    renderHomework(d);
    renderSide(d);

    $$('.page .card').forEach((c, i) => c.style.setProperty('--i', i));

    const startPage = PREVIEW_PAGE && PAGES.some(p => p.id === PREVIEW_PAGE) ? PREVIEW_PAGE : 'clock';
    focusPage(startPage, true);

    const startLayout = PREVIEW_LAYOUT || ((d.settings || {}).layout === 'grid' ? 'grid' : 'gallery');
    state.layout = startLayout === 'grid' ? 'gallery' : 'gallery';   // 先按 gallery 建立
    applyLayout(startLayout, false);
    setHint();

    tick();
    setInterval(tick, 1000);
    bindGestures();

    requestAnimationFrame(() => {
      $('#veil').classList.add('gone');
      setTimeout(() => $('#board').classList.add('is-ready'), 120);
    });

    setInterval(() => renderSchedule(d), 60000);

    if (state.api && state.api.onData) {
      state.api.onData(newData => {
        state.data = newData;
        renderMasthead(newData); renderNotices(newData); renderScore(newData);
        renderSchedule(newData); renderHomework(newData); renderSide(newData);
        renderRail();
      });
    }
    if (state.api && state.api.onReset) state.api.onReset(resetBoard);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
