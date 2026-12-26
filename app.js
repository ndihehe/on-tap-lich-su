/* ==========================================================================
   Ôn Tập Lịch Sử — Chủ Đề 1 (CNXH từ 1917 đến nay)
   Instant Per-Question Feedback + End-of-Exam Scoring + Browser Cache Tracking
   ========================================================================== */
(function () {
  'use strict';

  const STORAGE_KEY = 'lichsu_cd1_tracker_v1';
  const EXAMS = window.EXAMS_DATA || [];

  // Official Vietnamese 2025 THPT scoring:
  // Part I: 0.25 pt per MCQ
  // Part II: per T/F question (4 items): 0->0, 1->0.1, 2->0.25, 3->0.5, 4->1.0
  const TF_POINTS_TABLE = [0, 0.1, 0.25, 0.5, 1.0];

  const TOPIC_LABELS = {
    'Liên Xô': 'Liên Xô & Cách mạng 1917 (1917–1991)',
    'Đông Âu': 'Đông Âu & Hệ thống XHCN (1944–1991)',
    'Trung Quốc': 'Trung Quốc Cải cách – Mở cửa (1978–nay)',
    'CNXH 1991+': 'CNXH Châu Á, Cu-ba & 1991–nay',
  };

  /* -------------------- Storage & Profile Cache -------------------- */
  function normalizeName(name) {
    return (name || '').trim().replace(/\s+/g, ' ');
  }

  function nameToKey(name) {
    return normalizeName(name).toLowerCase();
  }

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.profiles) {
          return parsed;
        }
      }
    } catch (e) {
      console.warn('Could not read localStorage:', e);
    }
    return { activeProfileKey: null, profiles: {} };
  }

  function saveStore(s) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    } catch (e) {
      console.warn('Could not write localStorage:', e);
    }
  }

  let store = loadStore();

  function getActiveProfile() {
    if (!store.activeProfileKey) return null;
    return store.profiles[store.activeProfileKey] || null;
  }

  function setOrCreateProfile(rawName) {
    const clean = normalizeName(rawName);
    if (!clean) return null;
    const key = nameToKey(clean);
    if (!store.profiles[key]) {
      store.profiles[key] = {
        key,
        name: clean,
        createdAt: new Date().toISOString(),
        inProgress: {},
        attempts: [],
      };
    } else {
      store.profiles[key].name = clean;
    }
    store.activeProfileKey = key;
    saveStore(store);
    return store.profiles[key];
  }

  function getBestAttempt(profile, examId) {
    if (!profile) return null;
    const list = profile.attempts.filter(a => a.examId === examId);
    if (!list.length) return null;
    return list.reduce((best, cur) => (cur.score10 > best.score10 ? cur : best), list[0]);
  }

  function getLatestAttempt(profile, examId) {
    if (!profile) return null;
    const list = profile.attempts.filter(a => a.examId === examId);
    return list.length ? list[list.length - 1] : null;
  }

  /* -------------------- App UI State -------------------- */
  let view = 'home'; // 'home' | 'quiz' | 'result' | 'review'
  let activeMenuTab = 'main'; // 'main' | 'practice'
  let activeExam = null;
  let currentIndex = 0;
  let mcqAnswers = {};  // { qNum: 'A'|'B'|'C'|'D' } -> locked immediately upon selection!
  let tfAnswers = {};   // { qNum: { a: bool, b: bool, c: bool, d: bool } }
  let tfLocked = {};    // { qNum: true } -> auto-locked immediately once all 4 items are chosen!
  let remainingSec = 45 * 60;
  let timerHandle = null;
  let activeResultAttempt = null;
  let editingName = false;

  const appEl = document.getElementById('app');
  const modalRoot = document.getElementById('modal-root');
  const modalContent = document.getElementById('modal-content');
  const toastEl = document.getElementById('toast');

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2400);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function formatDateTime(iso) {
    try {
      const d = new Date(iso);
      return d.toLocaleString('vi-VN', {
        hour: '2-digit', minute: '2-digit',
        day: '2-digit', month: '2-digit', year: 'numeric',
      });
    } catch {
      return iso;
    }
  }

  function stopTimer() {
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
  }

  function startTimer() {
    stopTimer();
    timerHandle = setInterval(() => {
      if (view !== 'quiz' || !activeExam) {
        stopTimer();
        return;
      }
      remainingSec = Math.max(0, remainingSec - 1);
      const pill = document.getElementById('timer-pill');
      if (pill) {
        pill.textContent = `⏱ ${formatTime(remainingSec)}`;
        pill.classList.toggle('timer-warn', remainingSec <= 300);
      }
      if (remainingSec % 5 === 0) {
        persistInProgress();
      }
      if (remainingSec === 0) {
        stopTimer();
        showToast('Hết giờ làm bài! Hệ thống tự động chấm điểm.');
        submitExam();
      }
    }, 1000);
  }

  function persistInProgress() {
    const profile = getActiveProfile();
    if (!profile || !activeExam || view !== 'quiz') return;
    profile.inProgress[activeExam.id] = {
      currentIndex,
      remainingSec,
      mcqAnswers,
      tfAnswers,
      tfLocked,
      updatedAt: new Date().toISOString(),
    };
    saveStore(store);
  }

  function countAnswered(exam, mAns, tAns) {
    let mcqDone = 0;
    for (const q of exam.mcq) {
      if (mAns[q.number]) mcqDone++;
    }
    let tfDone = 0;
    for (const q of exam.tf) {
      const ans = tAns[q.number] || {};
      const filled = ['a', 'b', 'c', 'd'].filter(k => typeof ans[k] === 'boolean').length;
      if (filled === 4) tfDone++;
    }
    return { mcqDone, tfDone, totalDone: mcqDone + tfDone, total: exam.mcq.length + exam.tf.length };
  }

  function formatAttemptSummaryParts(a) {
    const exam = EXAMS.find(e => e.id === a.examId);
    const mcqTotal = typeof a.mcqTotal === 'number' ? a.mcqTotal : (exam ? exam.mcq.length : 0);
    const tfTotalItems = typeof a.tfTotalItems === 'number' ? a.tfTotalItems : (exam ? exam.tf.length * 4 : 0);
    const bits = [];
    if (mcqTotal > 0) bits.push(`I: ${a.mcqCorrect}/${mcqTotal}`);
    if (tfTotalItems > 0) bits.push(`II: ${a.tfItemsCorrect}/${tfTotalItems} ý`);
    return bits.join(' · ');
  }

  /* -------------------- Scoring Engine -------------------- */
  function gradeExam(exam, mAns, tAns) {
    let mcqCorrect = 0;
    let mcqPoints = 0;
    let tfPoints = 0;
    let tfItemsCorrect = 0;

    const topicStats = {
      'Liên Xô': { correct: 0, total: 0 },
      'Đông Âu': { correct: 0, total: 0 },
      'Trung Quốc': { correct: 0, total: 0 },
      'CNXH 1991+': { correct: 0, total: 0 },
    };

    for (const q of exam.mcq) {
      if (topicStats[q.topic]) topicStats[q.topic].total += 1;
      if (mAns[q.number] === q.answer) {
        mcqCorrect += 1;
        mcqPoints += 0.25;
        if (topicStats[q.topic]) topicStats[q.topic].correct += 1;
      }
    }

    for (const q of exam.tf) {
      const ans = tAns[q.number] || {};
      let subCorrect = 0;
      for (const st of q.statements) {
        if (topicStats[q.topic]) topicStats[q.topic].total += 1;
        if (ans[st.key] === st.isTrue) {
          subCorrect += 1;
          tfItemsCorrect += 1;
          if (topicStats[q.topic]) topicStats[q.topic].correct += 1;
        }
      }
      tfPoints += TF_POINTS_TABLE[subCorrect];
    }

    const maxMcqPoints = Math.round(exam.mcq.length * 0.25 * 100) / 100;
    const maxTfPoints = Math.round(exam.tf.length * 1.0 * 100) / 100;
    const rawScore = Math.round((mcqPoints + tfPoints) * 100) / 100;
    const maxRaw = Math.round((maxMcqPoints + maxTfPoints) * 100) / 100;
    const score10 = maxRaw > 0 ? Math.round((rawScore / maxRaw) * 10 * 100) / 100 : 0;

    return {
      mcqCorrect,
      mcqTotal: exam.mcq.length,
      mcqPoints: Math.round(mcqPoints * 100) / 100,
      maxMcqPoints,
      tfItemsCorrect,
      tfTotalItems: exam.tf.length * 4,
      tfPoints: Math.round(tfPoints * 100) / 100,
      maxTfPoints,
      rawScore,
      maxRaw,
      score10,
      topicStats,
    };
  }

  function submitExam() {
    stopTimer();
    const profile = getActiveProfile();
    if (!profile || !activeExam) return;

    const graded = gradeExam(activeExam, mcqAnswers, tfAnswers);
    const attempt = {
      id: `${activeExam.id}_${Date.now()}`,
      examId: activeExam.id,
      category: activeExam.category || 'main',
      examCode: activeExam.code,
      examTitle: activeExam.title,
      completedAt: new Date().toISOString(),
      durationUsedSec: Math.max(1, activeExam.durationMinutes * 60 - remainingSec),
      ...graded,
      mcqAnswers: JSON.parse(JSON.stringify(mcqAnswers)),
      tfAnswers: JSON.parse(JSON.stringify(tfAnswers)),
    };

    profile.attempts.push(attempt);
    delete profile.inProgress[activeExam.id];
    saveStore(store);

    activeResultAttempt = attempt;
    view = 'result';
    closeModal();
    render();
  }

  /* -------------------- Navigation Actions -------------------- */
  function openExam(examId, forceFresh = false) {
    const profile = getActiveProfile();
    if (!profile) {
      const inp = document.getElementById('student-name-input');
      if (inp && inp.value.trim()) {
        setOrCreateProfile(inp.value);
      } else {
        showToast('Vui lòng nhập họ tên thí sinh trước khi vào làm bài!');
        if (inp) inp.focus();
        return;
      }
    }

    const activeProf = getActiveProfile();
    const exam = EXAMS.find(e => e.id === examId);
    if (!exam) return;

    activeMenuTab = exam.category === 'practice' ? 'practice' : 'main';
    activeExam = exam;
    const saved = !forceFresh ? activeProf.inProgress[exam.id] : null;
    if (saved) {
      currentIndex = Math.min(saved.currentIndex || 0, exam.mcq.length + exam.tf.length - 1);
      remainingSec = typeof saved.remainingSec === 'number' ? saved.remainingSec : exam.durationMinutes * 60;
      mcqAnswers = saved.mcqAnswers || {};
      tfAnswers = saved.tfAnswers || {};
      tfLocked = saved.tfLocked || {};
      // Ensure any already-4/4 TF from saved state is locked
      for (const q of exam.tf) {
        const ans = tfAnswers[q.number] || {};
        if (['a', 'b', 'c', 'd'].every(k => typeof ans[k] === 'boolean')) {
          tfLocked[q.number] = true;
        }
      }
      showToast(`Đã khôi phục bài làm dở (${exam.code}).`);
    } else {
      currentIndex = 0;
      remainingSec = exam.durationMinutes * 60;
      mcqAnswers = {};
      tfAnswers = {};
      tfLocked = {};
      persistInProgress();
    }

    view = 'quiz';
    startTimer();
    render();
  }

  function openReview(attempt) {
    const exam = EXAMS.find(e => e.id === attempt.examId);
    if (!exam) return;
    stopTimer();
    activeMenuTab = exam.category === 'practice' ? 'practice' : 'main';
    activeExam = exam;
    activeResultAttempt = attempt;
    mcqAnswers = attempt.mcqAnswers || {};
    tfAnswers = attempt.tfAnswers || {};
    tfLocked = {};
    for (const q of exam.tf) tfLocked[q.number] = true;
    currentIndex = 0;
    view = 'review';
    closeModal();
    render();
  }

  function goHome() {
    if (view === 'quiz') persistInProgress();
    stopTimer();
    view = 'home';
    activeExam = null;
    closeModal();
    render();
  }

  /* -------------------- Modals -------------------- */
  function openModal(html) {
    modalContent.innerHTML = html;
    modalRoot.hidden = false;
  }

  function closeModal() {
    modalRoot.hidden = true;
    modalContent.innerHTML = '';
  }

  modalRoot.addEventListener('click', (e) => {
    if (e.target === modalRoot) closeModal();
  });

  function showNavigatorModal() {
    if (!activeExam) return;
    const isRev = view === 'review';

    let sectionsHtml = '';
    if (activeExam.mcq.length > 0) {
      const mcqCells = activeExam.mcq.map((q, idx) => {
        const cls = ['nav-cell'];
        if (idx === currentIndex) cls.push('current');
        const chosen = mcqAnswers[q.number];
        if (chosen || isRev) {
          cls.push(chosen === q.answer ? 'rev-ok' : 'rev-bad');
        }
        return `<button type="button" class="${cls.join(' ')}" data-jump="${idx}">${q.number}</button>`;
      }).join('');
      sectionsHtml += `
        <div class="nav-section-title">Phần I — Trắc nghiệm nhiều lựa chọn (${activeExam.mcq.length} câu)</div>
        <div class="nav-grid">${mcqCells}</div>
      `;
    }

    if (activeExam.tf.length > 0) {
      const tfCells = activeExam.tf.map((q, idx) => {
        const globalIdx = activeExam.mcq.length + idx;
        const cls = ['nav-cell'];
        if (globalIdx === currentIndex) cls.push('current');
        const ans = tfAnswers[q.number] || {};
        const filled = ['a', 'b', 'c', 'd'].filter(k => typeof ans[k] === 'boolean').length;
        if (tfLocked[q.number] || isRev) {
          const allRight = q.statements.every(st => ans[st.key] === st.isTrue);
          cls.push(allRight ? 'rev-ok' : 'rev-bad');
        } else if (filled > 0) {
          cls.push('partial');
        }
        return `<button type="button" class="${cls.join(' ')}" data-jump="${globalIdx}">II.${q.number}</button>`;
      }).join('');
      sectionsHtml += `
        <div class="nav-section-title">Phần II — Trắc nghiệm Đúng/Sai (${activeExam.tf.length} câu × 4 ý)</div>
        <div class="nav-grid">${tfCells}</div>
      `;
    }

    openModal(`
      <div class="modal-header">
        <h2 class="modal-title">Phiếu chuyển nhanh câu hỏi — ${escapeHtml(activeExam.code)}</h2>
        <button type="button" class="btn-ink btn-sm btn-peach" data-close-modal>Đóng</button>
      </div>
      ${sectionsHtml}
      <div class="nav-legend">
        <span><span class="legend-dot" style="background:var(--correct-bg)"></span>Đúng hoàn toàn</span>
        <span><span class="legend-dot" style="background:var(--wrong-bg)"></span>Sai / có ý sai</span>
        <span><span class="legend-dot" style="background:var(--selected-bg)"></span>Đang làm dở (1–3 ý)</span>
        <span><span class="legend-dot" style="background:var(--paper-white)"></span>Chưa làm</span>
      </div>
    `);
  }

  function showConfirmSubmitModal() {
    if (!activeExam) return;
    const stats = countAnswered(activeExam, mcqAnswers, tfAnswers);
    const missing = [];
    for (const q of activeExam.mcq) {
      if (!mcqAnswers[q.number]) missing.push(`Câu ${q.number}`);
    }
    for (const q of activeExam.tf) {
      const ans = tfAnswers[q.number] || {};
      const filled = ['a', 'b', 'c', 'd'].filter(k => typeof ans[k] === 'boolean').length;
      if (filled < 4) missing.push(`Phần II - Câu ${q.number} (còn ${4 - filled} ý)`);
    }

    openModal(`
      <div class="modal-header">
        <h2 class="modal-title">Xác nhận nộp bài — ${escapeHtml(activeExam.code)}</h2>
        <button type="button" class="btn-ink btn-sm" data-close-modal>Quay lại</button>
      </div>
      <p style="margin:0 0 12px;line-height:1.6;">
        Bạn đã hoàn thành <strong>${stats.totalDone}/${stats.total}</strong> câu hỏi.
        ${missing.length
          ? `<br><span style="color:var(--wrong-border);font-weight:700;">Còn thiếu: ${escapeHtml(missing.join(', '))}.</span>`
          : `<br><span style="color:var(--correct-border);font-weight:700;">Đã hoàn thành đầy đủ tất cả câu hỏi!</span>`
        }
      </p>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px;">
        <button type="button" class="btn-ink" data-close-modal>Làm thêm</button>
        <button type="button" class="btn-ink btn-peach" data-confirm-submit>Nộp bài &amp; Tổng kết điểm</button>
      </div>
    `);
  }

  function showHistoryModal() {
    const profile = getActiveProfile();
    const allProfiles = Object.values(store.profiles);

    const rows = profile && profile.attempts.length
      ? [...profile.attempts].reverse().map(a => {
          const maxRaw = typeof a.maxRaw === 'number' ? a.maxRaw : 10;
          return `
            <tr>
              <td><strong>${escapeHtml(a.examCode)}</strong></td>
              <td><strong>${a.score10.toFixed(1)}/10</strong> (${a.rawScore.toFixed(2)}/${maxRaw.toFixed(2)})</td>
              <td>${escapeHtml(formatAttemptSummaryParts(a))}</td>
              <td>${escapeHtml(formatDateTime(a.completedAt))}</td>
              <td><button type="button" class="btn-ink btn-sm btn-peach" data-review-attempt="${escapeHtml(a.id)}">Xem lại</button></td>
            </tr>
          `;
        }).join('')
      : `<tr><td colspan="5" style="text-align:center;">Thí sinh này chưa hoàn thành bộ đề nào.</td></tr>`;

    const profileSwitchBtns = allProfiles.map(p => {
      const doneCount = new Set(p.attempts.map(a => a.examId)).size;
      const isCur = profile && p.key === profile.key;
      return `<button type="button" class="btn-ink btn-sm ${isCur ? 'btn-ochre' : ''}" data-switch-profile="${escapeHtml(p.key)}">
        ${escapeHtml(p.name)} (${doneCount}/${EXAMS.length})
      </button>`;
    }).join('');

    openModal(`
      <div class="modal-header">
        <h2 class="modal-title">Lịch sử điểm số &amp; Hồ sơ đã lưu</h2>
        <button type="button" class="btn-ink btn-sm btn-peach" data-close-modal>Đóng</button>
      </div>
      ${allProfiles.length > 0 ? `
        <div class="nav-section-title">Các thí sinh đã lưu trên trình duyệt này:</div>
        <div class="profile-pill-list">${profileSwitchBtns}</div>
      ` : ''}
      ${profile ? `
        <div class="nav-section-title">Bảng điểm của: ${escapeHtml(profile.name)}</div>
        <div style="overflow-x:auto;">
          <table class="history-table">
            <thead>
              <tr>
                <th>Bộ đề</th>
                <th>Điểm</th>
                <th>Chi tiết</th>
                <th>Thời gian</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px;flex-wrap:wrap;">
          <button type="button" class="btn-ink btn-sm" data-export-csv>Tải bảng điểm (.CSV)</button>
        </div>
      ` : `<p>Hãy nhập tên thí sinh ở màn hình chính để bắt đầu lưu điểm.</p>`}
    `);
  }

  function exportCsvForProfile() {
    const profile = getActiveProfile();
    if (!profile || !profile.attempts.length) {
      showToast('Chưa có lượt làm bài nào để xuất.');
      return;
    }
    const header = ['Thí sinh', 'Bộ đề', 'Điểm quy đổi (thang 10)', 'Điểm thô', 'Điểm thô tối đa', 'Chi tiết đúng', 'Thời gian hoàn thành'];
    const lines = [header.join(',')];
    for (const a of profile.attempts) {
      const maxRaw = typeof a.maxRaw === 'number' ? a.maxRaw : 10;
      lines.push([
        `"${profile.name.replace(/"/g, '""')}"`,
        `"${a.examCode}"`,
        a.score10.toFixed(2),
        a.rawScore.toFixed(2),
        maxRaw.toFixed(2),
        `"${formatAttemptSummaryParts(a)}"`,
        `"${formatDateTime(a.completedAt)}"`,
      ].join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Bang_Diem_LichSu_CD1_${profile.name.replace(/\s+/g, '_')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Đã tải file bảng điểm CSV!');
  }

  /* -------------------- Render Views -------------------- */
  function renderHome() {
    const profile = getActiveProfile();
    const mainList = EXAMS.filter(e => (e.category || 'main') === 'main');
    const practiceList = EXAMS.filter(e => e.category === 'practice');
    const visibleList = activeMenuTab === 'practice' ? practiceList : mainList;

    const completedInTab = profile
      ? new Set(profile.attempts.filter(a => visibleList.some(e => e.id === a.examId)).map(a => a.examId)).size
      : 0;
    const completedAll = profile ? new Set(profile.attempts.map(a => a.examId)).size : 0;

    const examRowsHtml = visibleList.map((exam, i) => {
      const best = getBestAttempt(profile, exam.id);
      const latest = getLatestAttempt(profile, exam.id);
      const draft = profile && profile.inProgress[exam.id];
      const totalQ = exam.mcq.length + exam.tf.length;

      let statusTag = '';
      let scoreSummary = `${exam.subtitle} · ${exam.durationMinutes} phút`;
      let primaryBtnText = 'Bắt đầu';

      if (draft) {
        const st = countAnswered(exam, draft.mcqAnswers || {}, draft.tfAnswers || {});
        statusTag = `<span class="tag-chip progress">Đang làm (${st.totalDone}/${totalQ})</span>`;
        primaryBtnText = 'Làm tiếp';
      } else if (best) {
        statusTag = `<span class="tag-chip done">Cao nhất: ${best.score10.toFixed(1)}/10</span>`;
        const tries = profile.attempts.filter(a => a.examId === exam.id).length;
        scoreSummary = `Đã làm ${tries} lần · ${formatAttemptSummaryParts(best)}`;
        primaryBtnText = 'Làm lại';
      }

      const mediaChip = exam.hasMediaTag
        ? `<span class="tag-chip media">${escapeHtml(exam.hasMediaTag)}</span>`
        : '';

      return `
        <div class="exam-row">
          <div class="exam-badge">
            <span class="exam-badge-sm">${escapeHtml(exam.badgeTop || 'ĐỀ')}</span>
            <span class="exam-badge-num">${escapeHtml(exam.badgeNum || `0${i + 1}`)}</span>
          </div>
          <div class="exam-info">
            <div class="exam-title-line">
              <span class="exam-title">${escapeHtml(exam.title)}</span>
              ${mediaChip}
              ${statusTag}
            </div>
            <div class="exam-meta">${escapeHtml(scoreSummary)}</div>
          </div>
          <div class="exam-cta-group">
            ${latest ? `<button type="button" class="btn-ink btn-sm" data-review-attempt="${escapeHtml(latest.id)}">Xem bài</button>` : ''}
            <button type="button" class="btn-ink btn-sm btn-peach" data-start-exam="${escapeHtml(exam.id)}">${primaryBtnText}</button>
          </div>
        </div>
      `;
    }).join('');

    const studentBarHtml = (!profile || editingName)
      ? `
        <form id="name-form" class="student-form">
          <label for="student-name-input" class="student-label">Họ tên thí sinh:</label>
          <input
            id="student-name-input"
            class="student-input"
            type="text"
            maxlength="60"
            placeholder="Nhập tên của bạn để lưu điểm..."
            value="${profile ? escapeHtml(profile.name) : ''}"
            required
          />
          <button type="submit" class="btn-ink btn-peach btn-sm">Lưu tên</button>
          ${profile ? `<button type="button" class="btn-ink btn-sm" data-cancel-edit-name>Hủy</button>` : ''}
        </form>
      `
      : `
        <div class="student-identity">
          <span class="student-label">Thí sinh:</span>
          <span class="student-name-chip">${escapeHtml(profile.name)}</span>
        </div>
        <div class="student-actions">
          <button type="button" class="btn-ink btn-sm" data-edit-name>Đổi tên</button>
          <button type="button" class="btn-ink btn-sm btn-peach" data-open-history>Bảng điểm (${profile.attempts.length})</button>
        </div>
      `;

    const tabHeading = activeMenuTab === 'main'
      ? '3 ĐỀ TỔNG HỢP (55 CÂU TN + 12 CÂU ĐÚNG/SAI)'
      : '4 GÓI TƯ LIỆU ĐÚNG/SAI BỔ SUNG (20 CÂU — 80 Ý)';

    appEl.innerHTML = `
      <header class="home-header">
        <div class="title-plaque">ÔN TẬP LỊCH SỬ — CHỦ ĐỀ 1</div>
        <div class="subtitle-strip">Chủ nghĩa xã hội từ năm 1917 đến nay · Chấm ngay sau từng câu &amp; Tổng kết cuối đề</div>
        <div class="student-bar">${studentBarHtml}</div>
      </header>

      <main class="folded-card menu-card">
        <div class="menu-tabs" role="tablist" aria-label="Chọn khu vực đề">
          <button
            type="button"
            role="tab"
            aria-selected="${activeMenuTab === 'main'}"
            class="menu-tab-btn ${activeMenuTab === 'main' ? 'active' : ''}"
            data-switch-tab="main"
          >
            <span>3 Đề Thi Tổng Hợp</span>
            <span class="menu-tab-sub">67 câu · Đủ cả Phần I &amp; Phần II</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected="${activeMenuTab === 'practice'}"
            class="menu-tab-btn ${activeMenuTab === 'practice' ? 'active' : ''}"
            data-switch-tab="practice"
          >
            <span>Luyện Tư Liệu Đúng/Sai</span>
            <span class="menu-tab-sub">20 câu tư liệu còn lại · Phủ đủ 100%</span>
          </button>
        </div>

        <div class="menu-top-row">
          <h1 class="menu-heading">${tabHeading}</h1>
          <span class="menu-summary-pill">Đã làm: ${completedInTab}/${visibleList.length} (Tổng ${completedAll}/${EXAMS.length})</span>
        </div>

        <div class="exam-list">${examRowsHtml}</div>
      </main>

      <p class="home-footer-note">
        87 câu trắc nghiệm (55 câu Phần I + 32 câu Đúng/Sai) · Báo đúng/sai ngay khi hoàn thành mỗi câu · Lưu cache theo tên
      </p>
    `;
  }

  function renderQuizOrReview() {
    const profile = getActiveProfile();
    const isRev = view === 'review';
    const totalQ = activeExam.mcq.length + activeExam.tf.length;
    const isPartOne = currentIndex < activeExam.mcq.length;
    const stats = countAnswered(activeExam, mcqAnswers, tfAnswers);

    let titlePlaqueText = '';
    let partTagText = '';
    let bannerText = '';
    let cardBodyHtml = '';

    if (isPartOne) {
      const q = activeExam.mcq[currentIndex];
      titlePlaqueText = `CÂU HỎI ${q.number}`;
      partTagText = `Phần I · ${q.topic}`;
      bannerText = q.question;

      const userChoice = mcqAnswers[q.number];
      // Show instant feedback right after selecting an option (or in review mode)
      const isRevealed = isRev || Boolean(userChoice);

      const optionsHtml = ['A', 'B', 'C', 'D'].map(letter => {
        const cls = ['mcq-option'];
        let badgeLabel = '';
        if (isRevealed) {
          if (letter === q.answer) {
            cls.push('is-correct');
            badgeLabel = userChoice === letter ? '✓ Chính xác' : '✓ Đáp án chuẩn';
          } else if (userChoice === letter) {
            cls.push('is-wrong');
            badgeLabel = '✗ Bạn chọn';
          }
        }
        return `
          <button
            type="button"
            class="${cls.join(' ')}"
            data-mcq-choice="${letter}"
            ${isRevealed ? 'disabled' : ''}
          >
            <span class="opt-letter-box">${letter}</span>
            <span class="opt-text">${escapeHtml(q.options[letter])}</span>
            ${badgeLabel ? `<span class="opt-status-label">${badgeLabel}</span>` : ''}
          </button>
        `;
      }).join('');

      let feedbackHtml = '';
      if (isRevealed) {
        if (userChoice === q.answer) {
          feedbackHtml = `
            <div class="instant-feedback-bar fb-ok">
              <span>✓ Chính xác! Bạn đã trả lời đúng câu này.</span>
              <span class="fb-sub">+0,25 điểm</span>
            </div>
          `;
        } else if (userChoice) {
          feedbackHtml = `
            <div class="instant-feedback-bar fb-bad">
              <span>✗ Chưa chính xác — Đáp án đúng là ${q.answer}.</span>
              <span class="fb-sub">+0,00 điểm</span>
            </div>
          `;
        } else {
          feedbackHtml = `
            <div class="instant-feedback-bar fb-bad">
              <span>Chưa chọn đáp án — Đáp án chuẩn là ${q.answer}.</span>
              <span class="fb-sub">+0,00 điểm</span>
            </div>
          `;
        }
      }

      cardBodyHtml = `<div class="mcq-options">${optionsHtml}</div>${feedbackHtml}`;
    } else {
      const tfIdx = currentIndex - activeExam.mcq.length;
      const q = activeExam.tf[tfIdx];
      titlePlaqueText = activeExam.mcq.length > 0 ? `PHẦN II — CÂU ${q.number}` : `TƯ LIỆU — CÂU ${q.number}`;
      partTagText = `Đúng / Sai · ${q.topic}`;
      bannerText = q.promptTitle;

      const curAns = tfAnswers[q.number] || {};
      const filledCount = ['a', 'b', 'c', 'd'].filter(k => typeof curAns[k] === 'boolean').length;
      const isRevealed = isRev || Boolean(tfLocked[q.number]);

      const parasHtml = q.passage
        .split('\n')
        .filter(Boolean)
        .map(p => `<p class="tf-passage-para">${escapeHtml(p)}</p>`)
        .join('');

      const contextHtml = `
        <div class="tf-context-panel">
          ${parasHtml}
          ${q.sourceRef ? `<p class="tf-source-ref">(${escapeHtml(q.sourceRef)})</p>` : ''}
          ${!isRevealed ? `<div class="tf-hint-strip">Chọn đủ cả 4 ý a, b, c, d (${filledCount}/4) để chấm kết quả câu này ngay lập tức.</div>` : ''}
        </div>
      `;

      let subCorrect = 0;
      const stmtsHtml = q.statements.map(st => {
        const picked = curAns[st.key];
        const cls = ['tf-item'];
        let reviewNote = '';
        if (isRevealed) {
          const ok = picked === st.isTrue;
          if (ok) subCorrect++;
          cls.push(ok ? 'is-correct' : 'is-wrong');
          reviewNote = ok
            ? `<span class="tf-review-note">✓ Chính xác (${st.isTrue ? 'ĐÚNG' : 'SAI'})</span>`
            : `<span class="tf-review-note">✗ ${typeof picked !== 'boolean' ? 'Bỏ trống' : 'Sai'} · Chuẩn: ${st.isTrue ? 'ĐÚNG' : 'SAI'}</span>`;
        }
        return `
          <div class="${cls.join(' ')}">
            <div class="tf-item-head">
              <span class="tf-letter-box">${st.key})</span>
              <span class="tf-stmt-text">${escapeHtml(st.text)}</span>
            </div>
            <div class="tf-toggle-row">
              ${reviewNote}
              <button
                type="button"
                class="tf-btn ${picked === true ? 'active' : ''}"
                data-tf-key="${st.key}"
                data-tf-val="true"
                ${isRevealed ? 'disabled' : ''}
              >ĐÚNG</button>
              <button
                type="button"
                class="tf-btn ${picked === false ? 'active' : ''}"
                data-tf-key="${st.key}"
                data-tf-val="false"
                ${isRevealed ? 'disabled' : ''}
              >SAI</button>
            </div>
          </div>
        `;
      }).join('');

      let feedbackHtml = '';
      if (isRevealed) {
        const pts = TF_POINTS_TABLE[subCorrect];
        const fbClass = subCorrect === 4 ? 'fb-ok' : subCorrect >= 2 ? 'fb-partial' : 'fb-bad';
        const icon = subCorrect === 4 ? '✓' : subCorrect >= 2 ? '!' : '✗';
        feedbackHtml = `
          <div class="instant-feedback-bar ${fbClass}" style="max-width:100%;">
            <span>${icon} Hoàn thành câu: Đúng ${subCorrect}/4 ý.</span>
            <span class="fb-sub">+${pts.toFixed(2).replace('.', ',')} / 1,00 điểm</span>
          </div>
        `;
      }

      cardBodyHtml = `
        <div class="tf-split">
          ${contextHtml}
          <div class="tf-statements">${stmtsHtml}</div>
        </div>
        ${feedbackHtml}
      `;
    }

    appEl.innerHTML = `
      <header class="quiz-topbar">
        <div class="topbar-left">
          <button type="button" class="btn-ink btn-sm" data-go-home>← Menu đề</button>
          <span class="status-pill">${escapeHtml(activeExam.code)}${profile ? ' · ' + escapeHtml(profile.name) : ''}</span>
        </div>
        <div class="topbar-right">
          ${isRev
            ? `<button type="button" class="btn-ink btn-sm btn-ochre" data-back-result>Xem tổng điểm</button>`
            : `<span id="timer-pill" class="status-pill ${remainingSec <= 300 ? 'timer-warn' : ''}">⏱ ${formatTime(remainingSec)}</span>`
          }
          <button type="button" class="btn-ink btn-sm" data-open-nav>Phiếu câu (${stats.totalDone}/${totalQ})</button>
          ${!isRev ? `<button type="button" class="btn-ink btn-sm btn-peach" data-submit-exam>Nộp bài</button>` : ''}
        </div>
      </header>

      <main class="quiz-stage">
        <div class="question-header-wrap">
          <div class="question-num-box">${titlePlaqueText}</div>
          <span class="part-mini-tag">${partTagText}</span>
        </div>

        <div class="question-banner">${escapeHtml(bannerText)}</div>

        <section class="folded-card answer-stage-card">
          ${cardBodyHtml}
        </section>
      </main>

      <footer class="quiz-bottombar">
        <button type="button" class="btn-ink" data-prev-q ${currentIndex === 0 ? 'disabled' : ''}>← Câu trước</button>
        <div class="progress-center">Câu ${currentIndex + 1} / ${totalQ}</div>
        ${currentIndex < totalQ - 1
          ? `<button type="button" class="btn-ink btn-peach" data-next-q>Câu tiếp theo →</button>`
          : (isRev
            ? `<button type="button" class="btn-ink btn-ochre" data-back-result>Về bảng kết quả</button>`
            : `<button type="button" class="btn-ink btn-ochre" data-submit-exam>Hoàn tất &amp; Tổng kết</button>`)
        }
      </footer>
    `;
  }

  function renderResult() {
    const profile = getActiveProfile();
    const a = activeResultAttempt;
    if (!a) return goHome();

    const exam = EXAMS.find(e => e.id === a.examId);
    const mcqTotal = typeof a.mcqTotal === 'number' ? a.mcqTotal : (exam ? exam.mcq.length : 0);
    const tfTotalItems = typeof a.tfTotalItems === 'number' ? a.tfTotalItems : (exam ? exam.tf.length * 4 : 0);
    const maxRaw = typeof a.maxRaw === 'number' ? a.maxRaw : 10;
    const maxMcqPts = typeof a.maxMcqPoints === 'number' ? a.maxMcqPoints : Math.round(mcqTotal * 0.25 * 100) / 100;
    const maxTfPts = typeof a.maxTfPoints === 'number' ? a.maxTfPoints : (tfTotalItems / 4);

    const scoreCardsHtml = `
      <div class="score-stat highlight">
        <div class="score-stat-label">ĐIỂM TỔNG KẾT (THANG 10)</div>
        <div class="score-stat-value">${a.score10.toFixed(2)} / 10</div>
        <div class="score-stat-sub">Điểm gốc: ${a.rawScore.toFixed(2)} / ${maxRaw.toFixed(2)}</div>
      </div>
      ${mcqTotal > 0 ? `
        <div class="score-stat">
          <div class="score-stat-label">PHẦN I — NHIỀU LỰA CHỌN</div>
          <div class="score-stat-value">${a.mcqCorrect} / ${mcqTotal}</div>
          <div class="score-stat-sub">${a.mcqPoints.toFixed(2)} / ${maxMcqPts.toFixed(2)} điểm</div>
        </div>
      ` : ''}
      ${tfTotalItems > 0 ? `
        <div class="score-stat">
          <div class="score-stat-label">PHẦN II — ĐÚNG / SAI</div>
          <div class="score-stat-value">${a.tfItemsCorrect} / ${tfTotalItems} ý</div>
          <div class="score-stat-sub">${a.tfPoints.toFixed(2)} / ${maxTfPts.toFixed(2)} điểm</div>
        </div>
      ` : ''}
    `;

    const activeTopics = Object.keys(TOPIC_LABELS).filter(k => (a.topicStats?.[k]?.total || 0) > 0);
    const breakdownHtml = activeTopics.map(key => {
      const st = a.topicStats[key];
      return `
        <div class="lesson-box">
          <span class="lesson-box-name">${escapeHtml(TOPIC_LABELS[key])}</span>
          <span class="lesson-box-score">${st.correct} / ${st.total} ý đúng</span>
        </div>
      `;
    }).join('');

    appEl.innerHTML = `
      <header class="home-header">
        <div class="title-plaque">KẾT QUẢ — ${escapeHtml(a.examCode)}</div>
        <div class="ochre-banner" style="width:100%;">
          Thí sinh: ${escapeHtml(profile ? profile.name : '')} · Thời gian làm: ${formatTime(a.durationUsedSec)}
        </div>
      </header>

      <main class="folded-card result-card">
        <div class="score-hero">${scoreCardsHtml}</div>

        <div>
          <div class="nav-section-title" style="margin-top:0;">Thống kê theo từng mạch kiến thức:</div>
          <div class="lesson-breakdown">${breakdownHtml}</div>
        </div>

        <div class="result-actions">
          <button type="button" class="btn-ink btn-peach" data-review-current>Xem lại từng câu &amp; Đáp án chuẩn</button>
          <button type="button" class="btn-ink btn-ochre" data-retry-exam="${escapeHtml(a.examId)}">Làm lại bộ này</button>
          <button type="button" class="btn-ink" data-go-home>← Về menu chọn đề</button>
        </div>
      </main>
    `;
  }

  function render() {
    if (view === 'home') renderHome();
    else if (view === 'quiz' || view === 'review') renderQuizOrReview();
    else if (view === 'result') renderResult();
  }

  /* -------------------- Event Delegation -------------------- */
  appEl.addEventListener('submit', (e) => {
    if (e.target.id === 'name-form') {
      e.preventDefault();
      const inp = document.getElementById('student-name-input');
      const val = normalizeName(inp ? inp.value : '');
      if (!val) {
        showToast('Vui lòng nhập họ tên thí sinh!');
        return;
      }
      setOrCreateProfile(val);
      editingName = false;
      showToast(`Đã lưu hồ sơ thí sinh: ${val}`);
      render();
    }
  });

  appEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;

    if (btn.hasAttribute('data-switch-tab')) {
      activeMenuTab = btn.getAttribute('data-switch-tab');
      render();
      return;
    }
    if (btn.hasAttribute('data-edit-name')) {
      editingName = true;
      render();
      const inp = document.getElementById('student-name-input');
      if (inp) { inp.focus(); inp.select(); }
      return;
    }
    if (btn.hasAttribute('data-cancel-edit-name')) {
      editingName = false;
      render();
      return;
    }
    if (btn.hasAttribute('data-open-history')) {
      showHistoryModal();
      return;
    }
    if (btn.hasAttribute('data-start-exam')) {
      openExam(btn.getAttribute('data-start-exam'), false);
      return;
    }
    if (btn.hasAttribute('data-retry-exam')) {
      openExam(btn.getAttribute('data-retry-exam'), true);
      return;
    }
    if (btn.hasAttribute('data-review-attempt')) {
      const id = btn.getAttribute('data-review-attempt');
      const prof = getActiveProfile();
      const att = prof && prof.attempts.find(x => x.id === id);
      if (att) openReview(att);
      return;
    }
    if (btn.hasAttribute('data-review-current')) {
      if (activeResultAttempt) openReview(activeResultAttempt);
      return;
    }
    if (btn.hasAttribute('data-go-home')) {
      goHome();
      return;
    }
    if (btn.hasAttribute('data-back-result')) {
      view = 'result';
      render();
      return;
    }
    if (btn.hasAttribute('data-open-nav')) {
      showNavigatorModal();
      return;
    }
    if (btn.hasAttribute('data-submit-exam')) {
      showConfirmSubmitModal();
      return;
    }
    if (btn.hasAttribute('data-prev-q')) {
      if (currentIndex > 0) {
        currentIndex--;
        persistInProgress();
        render();
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      return;
    }
    if (btn.hasAttribute('data-next-q')) {
      const totalQ = activeExam.mcq.length + activeExam.tf.length;
      if (currentIndex < totalQ - 1) {
        currentIndex++;
        persistInProgress();
        render();
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      return;
    }
    if (btn.hasAttribute('data-mcq-choice') && view === 'quiz') {
      const q = activeExam.mcq[currentIndex];
      if (mcqAnswers[q.number]) return; // Already answered & revealed
      mcqAnswers[q.number] = btn.getAttribute('data-mcq-choice');
      persistInProgress();
      render();
      return;
    }
    if (btn.hasAttribute('data-tf-key') && view === 'quiz') {
      const q = activeExam.tf[currentIndex - activeExam.mcq.length];
      if (tfLocked[q.number]) return; // Already completed & revealed
      const key = btn.getAttribute('data-tf-key');
      const val = btn.getAttribute('data-tf-val') === 'true';
      if (!tfAnswers[q.number]) tfAnswers[q.number] = {};
      tfAnswers[q.number][key] = val;

      // Auto-lock & immediately reveal results as soon as all 4 items are answered!
      const ans = tfAnswers[q.number];
      if (['a', 'b', 'c', 'd'].every(k => typeof ans[k] === 'boolean')) {
        tfLocked[q.number] = true;
      }
      persistInProgress();
      render();
      return;
    }
  });

  modalContent.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-close-modal')) {
      closeModal();
      return;
    }
    if (btn.hasAttribute('data-jump')) {
      currentIndex = parseInt(btn.getAttribute('data-jump'), 10);
      persistInProgress();
      closeModal();
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    if (btn.hasAttribute('data-confirm-submit')) {
      submitExam();
      return;
    }
    if (btn.hasAttribute('data-switch-profile')) {
      const key = btn.getAttribute('data-switch-profile');
      if (store.profiles[key]) {
        store.activeProfileKey = key;
        saveStore(store);
        showToast(`Đã chuyển sang hồ sơ: ${store.profiles[key].name}`);
        closeModal();
        view = 'home';
        render();
      }
      return;
    }
    if (btn.hasAttribute('data-review-attempt')) {
      const id = btn.getAttribute('data-review-attempt');
      const prof = getActiveProfile();
      const att = prof && prof.attempts.find(x => x.id === id);
      if (att) openReview(att);
      return;
    }
    if (btn.hasAttribute('data-export-csv')) {
      exportCsvForProfile();
      return;
    }
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modalRoot.hidden) {
      closeModal();
      return;
    }
    if (!modalRoot.hidden) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;

    if ((view === 'quiz' || view === 'review') && activeExam) {
      const totalQ = activeExam.mcq.length + activeExam.tf.length;
      if (e.key === 'ArrowLeft' && currentIndex > 0) {
        currentIndex--;
        persistInProgress();
        render();
      } else if (e.key === 'ArrowRight' && currentIndex < totalQ - 1) {
        currentIndex++;
        persistInProgress();
        render();
      } else if (view === 'quiz' && currentIndex < activeExam.mcq.length) {
        const up = e.key.toUpperCase();
        const q = activeExam.mcq[currentIndex];
        if (['A', 'B', 'C', 'D'].includes(up) && !mcqAnswers[q.number]) {
          mcqAnswers[q.number] = up;
          persistInProgress();
          render();
        }
      }
    }
  });

  window.addEventListener('beforeunload', () => {
    if (view === 'quiz') persistInProgress();
  });

  render();
})();
