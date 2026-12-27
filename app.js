/* ==========================================================================
   Ôn Tập Lịch Sử — Chủ Đề 1 (CNXH từ 1917 đến nay)
   - 87 Trắc Nghiệm (Instant Per-Question Feedback + End-of-Exam Scoring)
   - 5 Tự Luận Học Thuộc (1. Học nguyên văn · 2. Điền từ khóa · 3. Tự trả bài)
   - Browser Cache Tracking by Student Name (localStorage)
   ========================================================================== */
(function () {
  'use strict';

  const STORAGE_KEY = 'lichsu_cd1_tracker_v1';
  const EXAMS = window.EXAMS_DATA || [];
  const ESSAYS = window.ESSAYS_DATA || [];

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
    const p = store.profiles[store.activeProfileKey];
    if (p && !p.essays) p.essays = {};
    return p || null;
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
        essays: {},
      };
    } else {
      store.profiles[key].name = clean;
      if (!store.profiles[key].essays) store.profiles[key].essays = {};
    }
    store.activeProfileKey = key;
    saveStore(store);
    return store.profiles[key];
  }

  function getEssayProgress(profile, essayId) {
    if (!profile) return { mastered: false, clozeBestPct: null, recallBestCount: null, lastDraftText: '' };
    if (!profile.essays) profile.essays = {};
    return profile.essays[essayId] || { mastered: false, clozeBestPct: null, recallBestCount: null, lastDraftText: '' };
  }

  function updateEssayProgress(essayId, patch) {
    const profile = getActiveProfile();
    if (!profile) return;
    if (!profile.essays) profile.essays = {};
    const cur = profile.essays[essayId] || { mastered: false, clozeBestPct: null, recallBestCount: null, lastDraftText: '' };
    profile.essays[essayId] = { ...cur, ...patch, updatedAt: new Date().toISOString() };
    saveStore(store);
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
  let view = 'home'; // 'home' | 'quiz' | 'result' | 'review' | 'essay'
  let activeMenuTab = 'main'; // 'main' | 'practice' | 'essay' | 'econ'
  let activeExam = null;
  let currentIndex = 0;
  let mcqAnswers = {};
  let tfAnswers = {};
  let tfLocked = {};
  let remainingSec = 45 * 60;
  let timerHandle = null;
  let activeResultAttempt = null;
  let editingName = false;

  // Essay Studio state (scoped by subject: 'su' or 'kt')
  let activeEssaySubject = 'su';
  let activeEssayIdx = 0;
  let essayMode = 'read'; // 'read' | 'cloze' | 'recall'
  let essayHighlightOn = true;
  let essayHideMode = false;
  let essayRevealedBullets = {}; // { bulletIdx: true }
  let clozeInputMode = 'chips'; // 'chips' | 'type'
  let clozeValues = []; // string per blank slot
  let clozeActiveSlot = 0;
  let clozeChecked = false;
  let clozeBankOrder = []; // shuffled array of { chipIdx, text }
  let clozeUsedChipBySlot = {}; // { slotIdx: chipIdx }
  let recallDraft = '';
  let recallEvaluated = false;
  let recallManualTicks = {}; // { bulletIdx: bool }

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

  function normalizeVi(str) {
    return String(str ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[–—]/g, '-')
      .replace(/[.,;:()“”"'?!]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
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
      if (remainingSec % 5 === 0) persistInProgress();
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
    for (const q of exam.mcq) if (mAns[q.number]) mcqDone++;
    let tfDone = 0;
    for (const q of exam.tf) {
      const ans = tAns[q.number] || {};
      if (['a', 'b', 'c', 'd'].every(k => typeof ans[k] === 'boolean')) tfDone++;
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

  /* -------------------- Essay Helpers -------------------- */
  function getEssaysBySubject(subj) {
    return ESSAYS.filter(e => (e.subject || 'su') === subj);
  }

  function getActiveEssay() {
    const list = getEssaysBySubject(activeEssaySubject);
    return list[activeEssayIdx] || list[0];
  }

  function getEssayBlanksFlat(essay) {
    const slots = [];
    essay.bullets.forEach((b, bi) => {
      b.blanks.forEach((phrase, pli) => {
        slots.push({ slotIdx: slots.length, bulletIdx: bi, blankIdx: pli, answer: phrase });
      });
    });
    return slots;
  }

  function initEssayState(subj, idx, mode = 'read') {
    activeEssaySubject = subj || 'su';
    const list = getEssaysBySubject(activeEssaySubject);
    activeEssayIdx = Math.max(0, Math.min(idx, list.length - 1));
    const essay = list[activeEssayIdx];
    essayMode = mode;
    essayHideMode = false;
    essayRevealedBullets = {};

    const slots = getEssayBlanksFlat(essay);
    clozeValues = slots.map(() => '');
    clozeActiveSlot = 0;
    clozeChecked = false;
    clozeUsedChipBySlot = {};
    const indexed = slots.map((s, i) => ({ chipIdx: i, text: s.answer }));
    let seed = (activeEssayIdx + 1) * 9301 + (activeEssaySubject === 'kt' ? 7919 : 49297);
    for (let i = indexed.length - 1; i > 0; i--) {
      seed = (seed * 16807) % 2147483647;
      const j = seed % (i + 1);
      [indexed[i], indexed[j]] = [indexed[j], indexed[i]];
    }
    clozeBankOrder = indexed;

    const prog = getEssayProgress(getActiveProfile(), essay.id);
    recallDraft = prog.lastDraftText || '';
    recallEvaluated = false;
    recallManualTicks = {};
  }

  function highlightVerbatimText(text, highlights) {
    if (!essayHighlightOn || !highlights || !highlights.length) {
      return escapeHtml(text);
    }
    // Sort longer phrases first so substrings don't break longer matches
    const sorted = [...highlights].sort((a, b) => b.length - a.length);
    const ranges = [];
    for (const phrase of sorted) {
      let start = 0;
      while (true) {
        const pos = text.indexOf(phrase, start);
        if (pos === -1) break;
        const end = pos + phrase.length;
        const overlaps = ranges.some(r => pos < r.end && end > r.start);
        if (!overlaps) ranges.push({ start: pos, end });
        start = end;
      }
    }
    ranges.sort((a, b) => a.start - b.start);
    let html = '';
    let cursor = 0;
    for (const r of ranges) {
      if (r.start > cursor) html += escapeHtml(text.slice(cursor, r.start));
      html += `<mark class="kw-mark">${escapeHtml(text.slice(r.start, r.end))}</mark>`;
      cursor = r.end;
    }
    if (cursor < text.length) html += escapeHtml(text.slice(cursor));
    return html;
  }

  function evaluateRecall(essay, userText) {
    const norm = normalizeVi(userText);
    return essay.bullets.map((b, bi) => {
      const kwResults = b.keywords.map(kw => {
        const found = kw.patterns.some(pat => norm.includes(normalizeVi(pat)));
        return { label: kw.label, found };
      });
      const hitCount = kwResults.filter(k => k.found).length;
      const autoHit = kwResults.length > 0 && hitCount >= Math.ceil(kwResults.length / 2);
      const checked = typeof recallManualTicks[bi] === 'boolean' ? recallManualTicks[bi] : autoHit;
      return { bulletIdx: bi, cue: b.cue, text: b.text, kwResults, hitCount, autoHit, checked };
    });
  }

  /* -------------------- Quiz Scoring Engine -------------------- */
  function gradeExam(exam, mAns, tAns) {
    let mcqCorrect = 0, mcqPoints = 0, tfPoints = 0, tfItemsCorrect = 0;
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
      mcqCorrect, mcqTotal: exam.mcq.length,
      mcqPoints: Math.round(mcqPoints * 100) / 100, maxMcqPoints,
      tfItemsCorrect, tfTotalItems: exam.tf.length * 4,
      tfPoints: Math.round(tfPoints * 100) / 100, maxTfPoints,
      rawScore, maxRaw, score10, topicStats,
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
  function ensureProfileOrPrompt() {
    const profile = getActiveProfile();
    if (profile) return profile;
    const inp = document.getElementById('student-name-input');
    if (inp && inp.value.trim()) {
      return setOrCreateProfile(inp.value);
    }
    showToast('Vui lòng nhập họ tên thí sinh trước khi vào ôn tập!');
    if (inp) inp.focus();
    return null;
  }

  function openExam(examId, forceFresh = false) {
    const activeProf = ensureProfileOrPrompt();
    if (!activeProf) return;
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
      for (const q of exam.tf) {
        const ans = tfAnswers[q.number] || {};
        if (['a', 'b', 'c', 'd'].every(k => typeof ans[k] === 'boolean')) tfLocked[q.number] = true;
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

  function openEssay(essayId, startMode = 'read') {
    const activeProf = ensureProfileOrPrompt();
    if (!activeProf) return;
    const found = ESSAYS.find(e => e.id === essayId);
    if (!found) return;
    const subj = found.subject || 'su';
    const list = getEssaysBySubject(subj);
    const idx = list.findIndex(e => e.id === essayId);
    stopTimer();
    activeMenuTab = subj === 'kt' ? 'econ' : 'essay';
    initEssayState(subj, idx, startMode);
    view = 'essay';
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
        if (chosen || isRev) cls.push(chosen === q.answer ? 'rev-ok' : 'rev-bad');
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
    for (const q of activeExam.mcq) if (!mcqAnswers[q.number]) missing.push(`Câu ${q.number}`);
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
      : `<tr><td colspan="5" style="text-align:center;">Thí sinh này chưa hoàn thành bộ trắc nghiệm nào.</td></tr>`;

    const buildEssayTableRows = (subj) => getEssaysBySubject(subj).map(e => {
      const pr = getEssayProgress(profile, e.id);
      const totalB = e.bullets.length;
      const status = pr.mastered ? '✓ Đã thuộc vững' : (pr.clozeBestPct !== null || pr.recallBestCount !== null ? 'Đang ôn' : 'Chưa học');
      return `
        <tr>
          <td><strong>${escapeHtml(e.code)}</strong> · ${escapeHtml(e.title)}</td>
          <td>${pr.clozeBestPct !== null ? `${pr.clozeBestPct}%` : '—'}</td>
          <td>${pr.recallBestCount !== null ? `${pr.recallBestCount}/${totalB} ý` : '—'}</td>
          <td>${status}</td>
        </tr>
      `;
    }).join('');

    const suEssayRows = profile ? buildEssayTableRows('su') : '';
    const ktEssayRows = profile ? buildEssayTableRows('kt') : '';

    const profileSwitchBtns = allProfiles.map(p => {
      const doneCount = new Set(p.attempts.map(a => a.examId)).size;
      const isCur = profile && p.key === profile.key;
      return `<button type="button" class="btn-ink btn-sm ${isCur ? 'btn-ochre' : ''}" data-switch-profile="${escapeHtml(p.key)}">
        ${escapeHtml(p.name)} (${doneCount}/${EXAMS.length})
      </button>`;
    }).join('');

    openModal(`
      <div class="modal-header">
        <h2 class="modal-title">Lịch sử điểm số &amp; Tiến độ học thuộc</h2>
        <button type="button" class="btn-ink btn-sm btn-peach" data-close-modal>Đóng</button>
      </div>
      ${allProfiles.length > 0 ? `
        <div class="nav-section-title">Các thí sinh đã lưu trên trình duyệt này:</div>
        <div class="profile-pill-list">${profileSwitchBtns}</div>
      ` : ''}
      ${profile ? `
        <div class="nav-section-title">Bảng điểm Trắc nghiệm của: ${escapeHtml(profile.name)}</div>
        <div style="overflow-x:auto;">
          <table class="history-table">
            <thead>
              <tr><th>Bộ đề</th><th>Điểm</th><th>Chi tiết</th><th>Thời gian</th><th>Thao tác</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <div class="nav-section-title" style="margin-top:16px;">Tiến độ Tự luận Lịch Sử (5 câu):</div>
        <div style="overflow-x:auto;">
          <table class="history-table">
            <thead>
              <tr><th>Câu</th><th>Điền từ</th><th>Trả bài</th><th>Trạng thái</th></tr>
            </thead>
            <tbody>${suEssayRows}</tbody>
          </table>
        </div>
        <div class="nav-section-title" style="margin-top:16px;">Tiến độ Tự luận Kinh Tế (7 câu):</div>
        <div style="overflow-x:auto;">
          <table class="history-table">
            <thead>
              <tr><th>Câu</th><th>Điền từ</th><th>Trả bài</th><th>Trạng thái</th></tr>
            </thead>
            <tbody>${ktEssayRows}</tbody>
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
      showToast('Chưa có lượt làm bài trắc nghiệm nào để xuất.');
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

  /* -------------------- Render Home -------------------- */
  function renderHome() {
    const profile = getActiveProfile();
    const mainList = EXAMS.filter(e => (e.category || 'main') === 'main');
    const practiceList = EXAMS.filter(e => e.category === 'practice');
    const suEssays = getEssaysBySubject('su');
    const ktEssays = getEssaysBySubject('kt');

    let listHtml = '';
    let tabHeading = '';
    let summaryPill = '';

    if (activeMenuTab === 'essay' || activeMenuTab === 'econ') {
      const isEcon = activeMenuTab === 'econ';
      const activeList = isEcon ? ktEssays : suEssays;
      const masteredCount = profile ? activeList.filter(e => getEssayProgress(profile, e.id).mastered).length : 0;

      tabHeading = isEcon
        ? '7 CÂU TỰ LUẬN KINH TẾ — BÀI 5 & BÀI 7 (ĐỌC · ĐIỀN TỪ · TRẢ BÀI)'
        : '5 CÂU TỰ LUẬN LỊCH SỬ — CHỦ ĐỀ 1 (ĐỌC · ĐIỀN TỪ · TRẢ BÀI)';
      summaryPill = `Đã thuộc: ${masteredCount} / ${activeList.length} câu`;

      listHtml = activeList.map(essay => {
        const pr = getEssayProgress(profile, essay.id);
        const totalB = essay.bullets.length;
        const chips = [];
        if (pr.mastered) chips.push(`<span class="tag-chip done">✓ Đã thuộc vững</span>`);
        if (pr.clozeBestPct !== null) chips.push(`<span class="tag-chip progress">Điền từ: ${pr.clozeBestPct}%</span>`);
        if (pr.recallBestCount !== null) chips.push(`<span class="tag-chip">Trả bài: ${pr.recallBestCount}/${totalB} ý</span>`);
        const meta = `${totalB} ý cốt lõi · Đọc nguyên văn trước, luyện điền từ khóa và tự viết trả bài`;

        return `
          <div class="exam-row">
            <div class="exam-badge">
              <span class="exam-badge-sm">${escapeHtml(essay.badgeTop)}</span>
              <span class="exam-badge-num">${escapeHtml(essay.badgeNum)}</span>
            </div>
            <div class="exam-info">
              <div class="exam-title-line">
                <span class="exam-title">${escapeHtml(essay.title)}</span>
                <span class="tag-chip media">${escapeHtml(essay.topic)}</span>
                ${chips.join('')}
              </div>
              <div class="exam-meta">${escapeHtml(meta)}</div>
            </div>
            <div class="exam-cta-group">
              <button type="button" class="btn-ink btn-sm" data-open-essay="${escapeHtml(essay.id)}" data-essay-start="recall">Trả bài</button>
              <button type="button" class="btn-ink btn-sm btn-peach" data-open-essay="${escapeHtml(essay.id)}" data-essay-start="read">Học nguyên văn</button>
            </div>
          </div>
        `;
      }).join('');
    } else {
      const visibleList = activeMenuTab === 'practice' ? practiceList : mainList;
      const completedInTab = profile
        ? new Set(profile.attempts.filter(a => visibleList.some(e => e.id === a.examId)).map(a => a.examId)).size
        : 0;
      const completedAll = profile ? new Set(profile.attempts.map(a => a.examId)).size : 0;

      tabHeading = activeMenuTab === 'main'
        ? '3 ĐỀ TỔNG HỢP (55 CÂU TN + 12 CÂU ĐÚNG/SAI)'
        : '4 GÓI TƯ LIỆU ĐÚNG/SAI BỔ SUNG (20 CÂU — 80 Ý)';
      summaryPill = `Đã làm: ${completedInTab}/${visibleList.length} (Tổng ${completedAll}/${EXAMS.length})`;

      listHtml = visibleList.map((exam, i) => {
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
    }

    const studentBarHtml = (!profile || editingName)
      ? `
        <form id="name-form" class="student-form">
          <label for="student-name-input" class="student-label">Họ tên thí sinh:</label>
          <input
            id="student-name-input"
            class="student-input"
            type="text"
            maxlength="60"
            placeholder="Nhập tên của bạn để lưu điểm &amp; tiến độ..."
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

    appEl.innerHTML = `
      <header class="home-header">
        <div class="title-plaque">ÔN TẬP LỊCH SỬ &amp; KINH TẾ</div>
        <div class="subtitle-strip">Lịch sử Chủ đề 1 (87 TN + 5 Tự luận) · Kinh tế Bài 5 &amp; 7 (7 Tự luận học thuộc)</div>
        <div class="student-bar">${studentBarHtml}</div>
      </header>

      <main class="folded-card menu-card">
        <div class="menu-tabs" role="tablist" aria-label="Chọn khu vực ôn tập">
          <button type="button" role="tab" aria-selected="${activeMenuTab === 'main'}" class="menu-tab-btn ${activeMenuTab === 'main' ? 'active' : ''}" data-switch-tab="main">
            <span>3 Đề Sử (TN)</span>
            <span class="menu-tab-sub">67 câu · Phần I &amp; II</span>
          </button>
          <button type="button" role="tab" aria-selected="${activeMenuTab === 'practice'}" class="menu-tab-btn ${activeMenuTab === 'practice' ? 'active' : ''}" data-switch-tab="practice">
            <span>Tư Liệu Sử Đ/S</span>
            <span class="menu-tab-sub">20 câu còn lại</span>
          </button>
          <button type="button" role="tab" aria-selected="${activeMenuTab === 'essay'}" class="menu-tab-btn ${activeMenuTab === 'essay' ? 'active' : ''}" data-switch-tab="essay">
            <span>Tự Luận Sử</span>
            <span class="menu-tab-sub">5 câu · Đọc &amp; Trả bài</span>
          </button>
          <button type="button" role="tab" aria-selected="${activeMenuTab === 'econ'}" class="menu-tab-btn ${activeMenuTab === 'econ' ? 'active' : ''}" data-switch-tab="econ">
            <span>Tự Luận Kinh Tế</span>
            <span class="menu-tab-sub">7 câu · Bài 5 &amp; Bài 7</span>
          </button>
        </div>

        <div class="menu-top-row">
          <h1 class="menu-heading">${tabHeading}</h1>
          <span class="menu-summary-pill">${summaryPill}</span>
        </div>

        <div class="exam-list">${listHtml}</div>
      </main>

      <p class="home-footer-note">
        Chấm tức thì từng câu trắc nghiệm · Học nguyên văn, điền từ khóa &amp; tự trả bài Sử + Kinh tế · Lưu cache theo tên
      </p>
    `;
  }

  /* -------------------- Render Essay Studio (3 Modes, Dynamic Bullet Count) -------------------- */
  function renderEssayStudio() {
    const profile = getActiveProfile();
    const subjectList = getEssaysBySubject(activeEssaySubject);
    const essay = getActiveEssay();
    const totalB = essay.bullets.length;
    const subjLabel = activeEssaySubject === 'kt' ? 'KINH TẾ' : 'LỊCH SỬ';
    const prog = getEssayProgress(profile, essay.id);

    let modeBodyHtml = '';

    if (essayMode === 'read') {
      const bulletsHtml = essay.bullets.map((b, bi) => {
        const isMasked = essayHideMode && !essayRevealedBullets[bi];
        const prefix = totalB > 1 ? '- ' : '';
        const inner = isMasked
          ? `<button type="button" class="essay-hidden-mask" data-toggle-bullet="${bi}">Đang che để tự nhẩm — Bấm vào đây để lật xem nguyên văn</button>`
          : `<p class="essay-verbatim-text">${prefix}${highlightVerbatimText(b.text, b.highlights)}</p>`;

        return `
          <div class="essay-bullet-card">
            <div class="essay-bullet-head">
              <span class="essay-cue-tag">${escapeHtml(b.cue)}</span>
              ${essayHideMode ? `<button type="button" class="btn-ink btn-sm" data-toggle-bullet="${bi}">${isMasked ? 'Lật xem' : 'Che lại'}</button>` : ''}
            </div>
            ${inner}
          </div>
        `;
      }).join('');

      modeBodyHtml = `
        <div class="essay-toolbar">
          <div class="essay-toggle-group">
            <button type="button" class="toggle-pill ${essayHighlightOn ? 'on' : ''}" data-toggle-highlight>
              ${essayHighlightOn ? '✓ Đang tô nổi từ khóa' : 'Hiện văn bản thuần'}
            </button>
            <button type="button" class="toggle-pill ${essayHideMode ? 'on' : ''}" data-toggle-hide-mode>
              ${essayHideMode ? '✓ Đang bật chế độ che để nhẩm' : 'Bật chế độ che để nhẩm'}
            </button>
          </div>
          <span class="fb-sub">Đọc kỹ nguyên văn (${totalB} ý) trước khi luyện trả bài</span>
        </div>

        <div class="essay-bullets">${bulletsHtml}</div>

        <div class="essay-action-row">
          <button type="button" class="btn-ink btn-sm ${prog.mastered ? 'btn-ochre' : ''}" data-toggle-mastered>
            ${prog.mastered ? '✓ Đã đánh dấu thuộc câu này' : 'Đánh dấu đã thuộc câu này'}
          </button>
          <button type="button" class="btn-ink btn-peach" data-set-essay-mode="cloze">Bước 2: Luyện điền từ khóa →</button>
        </div>
      `;
    } else if (essayMode === 'cloze') {
      const slots = getEssayBlanksFlat(essay);
      let globalSlotCursor = 0;
      let correctBlanks = 0;

      const bulletsHtml = essay.bullets.map(b => {
        let remaining = b.text;
        let rendered = '';
        for (const phrase of b.blanks) {
          const sIdx = globalSlotCursor++;
          const pos = remaining.indexOf(phrase);
          const before = pos >= 0 ? remaining.slice(0, pos) : '';
          remaining = pos >= 0 ? remaining.slice(pos + phrase.length) : remaining;
          rendered += escapeHtml(before);

          const val = clozeValues[sIdx] || '';
          const isOk = normalizeVi(val) === normalizeVi(phrase);
          if (clozeChecked && isOk) correctBlanks++;

          if (clozeInputMode === 'chips') {
            const cls = ['cloze-slot'];
            if (!clozeChecked && clozeActiveSlot === sIdx) cls.push('active-slot');
            if (!clozeChecked && val) cls.push('filled');
            if (clozeChecked) cls.push(isOk ? 'is-correct' : 'is-wrong');
            rendered += `<button type="button" class="${cls.join(' ')}" data-select-slot="${sIdx}" ${clozeChecked ? 'disabled' : ''}>${val ? escapeHtml(val) : `[ Ô ${sIdx + 1} ]`}</button>`;
            if (clozeChecked && !isOk) {
              rendered += `<span class="cloze-fix-hint">→ ${escapeHtml(phrase)}</span>`;
            }
          } else {
            const cls = ['cloze-input'];
            if (clozeChecked) cls.push(isOk ? 'is-correct' : 'is-wrong');
            rendered += `<input type="text" class="${cls.join(' ')}" data-type-slot="${sIdx}" placeholder="Ô ${sIdx + 1}..." value="${escapeHtml(val)}" ${clozeChecked ? 'disabled' : ''} />`;
            if (clozeChecked && !isOk) {
              rendered += `<span class="cloze-fix-hint">→ ${escapeHtml(phrase)}</span>`;
            }
          }
        }
        rendered += escapeHtml(remaining);
        const prefix = totalB > 1 ? '- ' : '';

        return `
          <div class="essay-bullet-card">
            <div class="essay-bullet-head"><span class="essay-cue-tag">${escapeHtml(b.cue)}</span></div>
            <p class="cloze-bullet-text">${prefix}${rendered}</p>
          </div>
        `;
      }).join('');

      const usedChipSet = new Set(Object.values(clozeUsedChipBySlot));
      const wordBankHtml = (clozeInputMode === 'chips' && !clozeChecked)
        ? `
          <div class="word-bank">
            <p class="word-bank-title">Ngân hàng từ khóa (bấm thẻ để điền vào ô đang chọn · bấm ô đã điền để gỡ ra):</p>
            <div class="word-bank-chips">
              ${clozeBankOrder.map(c => `
                <button type="button" class="bank-chip" data-pick-chip="${c.chipIdx}" ${usedChipSet.has(c.chipIdx) ? 'disabled' : ''}>${escapeHtml(c.text)}</button>
              `).join('')}
            </div>
          </div>
        `
        : '';

      const pct = slots.length ? Math.round((correctBlanks / slots.length) * 100) : 0;
      const fbClass = pct === 100 ? 'fb-ok' : pct >= 60 ? 'fb-partial' : 'fb-bad';
      const clozeResultHtml = clozeChecked
        ? `
          <div class="instant-feedback-bar ${fbClass}" style="max-width:100%;">
            <span>${pct === 100 ? '✓ Xuất sắc!' : 'Kết quả điền từ khóa:'} Đúng ${correctBlanks}/${slots.length} ô (${pct}%).</span>
            <span class="fb-sub">${pct === 100 ? 'Đã nhớ rất chắc từ khóa!' : 'Xem các ô màu đỏ để ghi nhớ lại.'}</span>
          </div>
        `
        : '';

      modeBodyHtml = `
        <div class="essay-toolbar">
          <div class="essay-toggle-group">
            <button type="button" class="toggle-pill ${clozeInputMode === 'chips' ? 'on' : ''}" data-cloze-input-mode="chips">Ghép thẻ từ khóa</button>
            <button type="button" class="toggle-pill ${clozeInputMode === 'type' ? 'on' : ''}" data-cloze-input-mode="type">Tự gõ tay</button>
          </div>
          <span class="fb-sub">Tổng ${slots.length} từ khóa cốt lõi</span>
        </div>

        <div class="essay-bullets">${bulletsHtml}</div>
        ${wordBankHtml}
        ${clozeResultHtml}

        <div class="essay-action-row">
          <button type="button" class="btn-ink btn-sm" data-reset-cloze>Làm lại từ đầu</button>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${!clozeChecked
              ? `<button type="button" class="btn-ink btn-ochre" data-check-cloze>Kiểm tra kết quả</button>`
              : `<button type="button" class="btn-ink btn-peach" data-set-essay-mode="recall">Bước 3: Tự viết trả bài →</button>`
            }
          </div>
        </div>
      `;
    } else {
      if (!recallEvaluated) {
        modeBodyHtml = `
          <div class="essay-toolbar">
            <span class="fb-sub">Đáp án đã được ẩn hoàn toàn. Hãy tự gõ lại đủ ${totalB} ý bạn nhớ được (không cần giống từng dấu câu), hoặc nhẩm ngoài giấy rồi bấm Đối chiếu.</span>
          </div>

          <textarea
            id="recall-textarea"
            class="recall-textarea"
            placeholder="Gõ bài trả lời của bạn tại đây..."
          >${escapeHtml(recallDraft)}</textarea>

          <div class="essay-action-row">
            <button type="button" class="btn-ink btn-sm" data-set-essay-mode="read">← Xem lại nguyên văn</button>
            <button type="button" class="btn-ink btn-peach" data-eval-recall>Chấm ý chính &amp; Đối chiếu đáp án</button>
          </div>
        `;
      } else {
        const results = evaluateRecall(essay, recallDraft);
        const totalHit = results.filter(r => r.checked).length;
        const fbClass = totalHit === totalB ? 'fb-ok' : totalHit >= Math.ceil(totalB / 2) ? 'fb-partial' : 'fb-bad';
        const prefix = totalB > 1 ? '- ' : '';

        const cardsHtml = results.map(r => `
          <div class="recall-check-card ${r.checked ? 'hit' : 'miss'}">
            <div class="essay-bullet-head">
              <span class="essay-cue-tag">${escapeHtml(r.cue)}</span>
              <button type="button" class="btn-ink btn-sm" data-toggle-recall-tick="${r.bulletIdx}">
                ${r.checked ? '✓ Đã nhớ ý này' : '✗ Còn thiếu ý này'}
              </button>
            </div>
            <p class="essay-verbatim-text" style="font-size:0.9rem;">${prefix}${escapeHtml(r.text)}</p>
            <div class="recall-kw-tags">
              ${r.kwResults.map(k => `<span class="rkw-tag ${k.found ? 'found' : 'missing'}">${k.found ? '✓' : '·'} ${escapeHtml(k.label)}</span>`).join('')}
            </div>
          </div>
        `).join('');

        modeBodyHtml = `
          <div class="instant-feedback-bar ${fbClass}" style="max-width:100%;">
            <span>${totalHit === totalB ? `✓ Đã trả bài đủ ${totalB}/${totalB} ý cốt lõi!` : `Kết quả đối chiếu: Đạt ${totalHit}/${totalB} ý.`}</span>
            <span class="fb-sub">Bạn có thể bấm nút trên mỗi ý để tự xác nhận nếu diễn đạt theo cách khác</span>
          </div>

          <div class="recall-compare-grid">
            <div class="recall-user-box">
              <span class="essay-cue-tag">Bài trả lời của bạn</span>
              <p class="recall-user-text">${recallDraft.trim() ? escapeHtml(recallDraft) : `(Bạn chưa gõ nội dung — dùng chế độ tự nhẩm & đối chiếu ${totalB} ý bên phải)`}</p>
            </div>
            <div class="recall-check-list">${cardsHtml}</div>
          </div>

          <div class="essay-action-row">
            <button type="button" class="btn-ink btn-sm" data-retry-recall>Trả bài lại câu này</button>
            <button type="button" class="btn-ink btn-ochre" data-toggle-mastered>
              ${prog.mastered ? '✓ Đã thuộc vững câu này' : 'Xác nhận đã thuộc vững'}
            </button>
          </div>
        `;
      }
    }

    appEl.innerHTML = `
      <header class="quiz-topbar">
        <div class="topbar-left">
          <button type="button" class="btn-ink btn-sm" data-go-home>← Menu đề</button>
          <span class="status-pill">${subjLabel} · ${escapeHtml(essay.code)}${profile ? ' · ' + escapeHtml(profile.name) : ''}</span>
        </div>
        <div class="topbar-right">
          <span class="status-pill">${prog.mastered ? '✓ Đã thuộc' : 'Đang ôn'}</span>
        </div>
      </header>

      <main class="quiz-stage">
        <div class="question-header-wrap">
          <div class="question-num-box">${subjLabel} — ${escapeHtml(essay.code)}</div>
          <span class="part-mini-tag">${escapeHtml(essay.topic)}</span>
        </div>

        <div class="question-banner">${escapeHtml(essay.question)}</div>

        <div class="essay-mode-tabs" role="tablist">
          <button type="button" class="essay-mode-btn ${essayMode === 'read' ? 'active' : ''}" data-set-essay-mode="read">1. Học nguyên văn</button>
          <button type="button" class="essay-mode-btn ${essayMode === 'cloze' ? 'active' : ''}" data-set-essay-mode="cloze">2. Điền từ khóa</button>
          <button type="button" class="essay-mode-btn ${essayMode === 'recall' ? 'active' : ''}" data-set-essay-mode="recall">3. Tự trả bài</button>
        </div>

        <section class="folded-card answer-stage-card" style="justify-content:flex-start;">
          ${modeBodyHtml}
        </section>
      </main>

      <footer class="quiz-bottombar">
        <button type="button" class="btn-ink" data-prev-essay ${activeEssayIdx === 0 ? 'disabled' : ''}>← Câu trước</button>
        <div class="progress-center">Câu ${activeEssayIdx + 1} / ${subjectList.length}</div>
        ${activeEssayIdx < subjectList.length - 1
          ? `<button type="button" class="btn-ink btn-peach" data-next-essay>Câu tiếp theo →</button>`
          : `<button type="button" class="btn-ink btn-ochre" data-go-home>← Về menu tự luận</button>`
        }
      </footer>
    `;
  }

  /* -------------------- Render Quiz / Review -------------------- */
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
          <button type="button" class="${cls.join(' ')}" data-mcq-choice="${letter}" ${isRevealed ? 'disabled' : ''}>
            <span class="opt-letter-box">${letter}</span>
            <span class="opt-text">${escapeHtml(q.options[letter])}</span>
            ${badgeLabel ? `<span class="opt-status-label">${badgeLabel}</span>` : ''}
          </button>
        `;
      }).join('');

      let feedbackHtml = '';
      if (isRevealed) {
        if (userChoice === q.answer) {
          feedbackHtml = `<div class="instant-feedback-bar fb-ok"><span>✓ Chính xác! Bạn đã trả lời đúng câu này.</span><span class="fb-sub">+0,25 điểm</span></div>`;
        } else if (userChoice) {
          feedbackHtml = `<div class="instant-feedback-bar fb-bad"><span>✗ Chưa chính xác — Đáp án đúng là ${q.answer}.</span><span class="fb-sub">+0,00 điểm</span></div>`;
        } else {
          feedbackHtml = `<div class="instant-feedback-bar fb-bad"><span>Chưa chọn đáp án — Đáp án chuẩn là ${q.answer}.</span><span class="fb-sub">+0,00 điểm</span></div>`;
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

      const parasHtml = q.passage.split('\n').filter(Boolean).map(p => `<p class="tf-passage-para">${escapeHtml(p)}</p>`).join('');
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
              <button type="button" class="tf-btn ${picked === true ? 'active' : ''}" data-tf-key="${st.key}" data-tf-val="true" ${isRevealed ? 'disabled' : ''}>ĐÚNG</button>
              <button type="button" class="tf-btn ${picked === false ? 'active' : ''}" data-tf-key="${st.key}" data-tf-val="false" ${isRevealed ? 'disabled' : ''}>SAI</button>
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

      cardBodyHtml = `<div class="tf-split">${contextHtml}<div class="tf-statements">${stmtsHtml}</div></div>${feedbackHtml}`;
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
        <section class="folded-card answer-stage-card">${cardBodyHtml}</section>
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

  /* -------------------- Render Result -------------------- */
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
    else if (view === 'essay') renderEssayStudio();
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

  appEl.addEventListener('input', (e) => {
    if (e.target.hasAttribute('data-type-slot')) {
      const idx = parseInt(e.target.getAttribute('data-type-slot'), 10);
      clozeValues[idx] = e.target.value;
    } else if (e.target.id === 'recall-textarea') {
      recallDraft = e.target.value;
      const essay = getActiveEssay();
      if (essay) updateEssayProgress(essay.id, { lastDraftText: recallDraft });
    }
  });

  appEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;

    // Menu & profile actions
    if (btn.hasAttribute('data-switch-tab')) { activeMenuTab = btn.getAttribute('data-switch-tab'); render(); return; }
    if (btn.hasAttribute('data-edit-name')) {
      editingName = true; render();
      const inp = document.getElementById('student-name-input');
      if (inp) { inp.focus(); inp.select(); }
      return;
    }
    if (btn.hasAttribute('data-cancel-edit-name')) { editingName = false; render(); return; }
    if (btn.hasAttribute('data-open-history')) { showHistoryModal(); return; }
    if (btn.hasAttribute('data-start-exam')) { openExam(btn.getAttribute('data-start-exam'), false); return; }
    if (btn.hasAttribute('data-retry-exam')) { openExam(btn.getAttribute('data-retry-exam'), true); return; }
    if (btn.hasAttribute('data-open-essay')) {
      openEssay(btn.getAttribute('data-open-essay'), btn.getAttribute('data-essay-start') || 'read');
      return;
    }
    if (btn.hasAttribute('data-review-attempt')) {
      const id = btn.getAttribute('data-review-attempt');
      const prof = getActiveProfile();
      const att = prof && prof.attempts.find(x => x.id === id);
      if (att) openReview(att);
      return;
    }
    if (btn.hasAttribute('data-review-current')) { if (activeResultAttempt) openReview(activeResultAttempt); return; }
    if (btn.hasAttribute('data-go-home')) { goHome(); return; }
    if (btn.hasAttribute('data-back-result')) { view = 'result'; render(); return; }
    if (btn.hasAttribute('data-open-nav')) { showNavigatorModal(); return; }
    if (btn.hasAttribute('data-submit-exam')) { showConfirmSubmitModal(); return; }

    // Quiz navigation & instant grading
    if (btn.hasAttribute('data-prev-q')) {
      if (currentIndex > 0) { currentIndex--; persistInProgress(); render(); window.scrollTo({ top: 0, behavior: 'instant' }); }
      return;
    }
    if (btn.hasAttribute('data-next-q')) {
      const totalQ = activeExam.mcq.length + activeExam.tf.length;
      if (currentIndex < totalQ - 1) { currentIndex++; persistInProgress(); render(); window.scrollTo({ top: 0, behavior: 'instant' }); }
      return;
    }
    if (btn.hasAttribute('data-mcq-choice') && view === 'quiz') {
      const q = activeExam.mcq[currentIndex];
      if (mcqAnswers[q.number]) return;
      mcqAnswers[q.number] = btn.getAttribute('data-mcq-choice');
      persistInProgress();
      render();
      return;
    }
    if (btn.hasAttribute('data-tf-key') && view === 'quiz') {
      const q = activeExam.tf[currentIndex - activeExam.mcq.length];
      if (tfLocked[q.number]) return;
      const key = btn.getAttribute('data-tf-key');
      const val = btn.getAttribute('data-tf-val') === 'true';
      if (!tfAnswers[q.number]) tfAnswers[q.number] = {};
      tfAnswers[q.number][key] = val;
      if (['a', 'b', 'c', 'd'].every(k => typeof tfAnswers[q.number][k] === 'boolean')) {
        tfLocked[q.number] = true;
      }
      persistInProgress();
      render();
      return;
    }

    // Essay Studio actions
    if (btn.hasAttribute('data-set-essay-mode')) {
      essayMode = btn.getAttribute('data-set-essay-mode');
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    if (btn.hasAttribute('data-toggle-highlight')) { essayHighlightOn = !essayHighlightOn; render(); return; }
    if (btn.hasAttribute('data-toggle-hide-mode')) {
      essayHideMode = !essayHideMode;
      essayRevealedBullets = {};
      render();
      return;
    }
    if (btn.hasAttribute('data-toggle-bullet')) {
      const bi = parseInt(btn.getAttribute('data-toggle-bullet'), 10);
      essayRevealedBullets[bi] = !essayRevealedBullets[bi];
      render();
      return;
    }
    if (btn.hasAttribute('data-toggle-mastered')) {
      const essay = getActiveEssay();
      const cur = getEssayProgress(getActiveProfile(), essay.id);
      const next = !cur.mastered;
      updateEssayProgress(essay.id, { mastered: next });
      showToast(next ? `Đã đánh dấu thuộc vững ${essay.code}!` : `Đã bỏ đánh dấu thuộc ${essay.code}.`);
      render();
      return;
    }
    if (btn.hasAttribute('data-cloze-input-mode')) {
      const nextMode = btn.getAttribute('data-cloze-input-mode');
      if (nextMode !== clozeInputMode) {
        clozeInputMode = nextMode;
        const slots = getEssayBlanksFlat(getActiveEssay());
        clozeValues = slots.map(() => '');
        clozeUsedChipBySlot = {};
        clozeActiveSlot = 0;
        clozeChecked = false;
        render();
      }
      return;
    }
    if (btn.hasAttribute('data-select-slot') && !clozeChecked) {
      const sIdx = parseInt(btn.getAttribute('data-select-slot'), 10);
      if (clozeValues[sIdx]) {
        clozeValues[sIdx] = '';
        delete clozeUsedChipBySlot[sIdx];
      }
      clozeActiveSlot = sIdx;
      render();
      return;
    }
    if (btn.hasAttribute('data-pick-chip') && !clozeChecked) {
      const chipIdx = parseInt(btn.getAttribute('data-pick-chip'), 10);
      const chip = clozeBankOrder.find(c => c.chipIdx === chipIdx);
      if (!chip) return;
      let target = clozeActiveSlot;
      if (clozeValues[target]) {
        const firstEmpty = clozeValues.findIndex(v => !v);
        if (firstEmpty === -1) return;
        target = firstEmpty;
      }
      clozeValues[target] = chip.text;
      clozeUsedChipBySlot[target] = chipIdx;
      const nextEmpty = clozeValues.findIndex(v => !v);
      clozeActiveSlot = nextEmpty !== -1 ? nextEmpty : target;
      render();
      return;
    }
    if (btn.hasAttribute('data-reset-cloze')) {
      const slots = getEssayBlanksFlat(getActiveEssay());
      clozeValues = slots.map(() => '');
      clozeUsedChipBySlot = {};
      clozeActiveSlot = 0;
      clozeChecked = false;
      render();
      return;
    }
    if (btn.hasAttribute('data-check-cloze')) {
      const essay = getActiveEssay();
      const slots = getEssayBlanksFlat(essay);
      let ok = 0;
      slots.forEach((s, i) => { if (normalizeVi(clozeValues[i]) === normalizeVi(s.answer)) ok++; });
      const pct = Math.round((ok / slots.length) * 100);
      clozeChecked = true;
      const cur = getEssayProgress(getActiveProfile(), essay.id);
      const bestPct = cur.clozeBestPct === null ? pct : Math.max(cur.clozeBestPct, pct);
      updateEssayProgress(essay.id, { clozeBestPct: bestPct });
      render();
      return;
    }
    if (btn.hasAttribute('data-eval-recall')) {
      const essay = getActiveEssay();
      const totalB = essay.bullets.length;
      recallManualTicks = {};
      recallEvaluated = true;
      const results = evaluateRecall(essay, recallDraft);
      const hitCount = results.filter(r => r.checked).length;
      const cur = getEssayProgress(getActiveProfile(), essay.id);
      const bestRecall = cur.recallBestCount === null ? hitCount : Math.max(cur.recallBestCount, hitCount);
      updateEssayProgress(essay.id, {
        lastDraftText: recallDraft,
        recallBestCount: bestRecall,
        mastered: cur.mastered || hitCount === totalB,
      });
      render();
      return;
    }
    if (btn.hasAttribute('data-toggle-recall-tick')) {
      const bi = parseInt(btn.getAttribute('data-toggle-recall-tick'), 10);
      const essay = getActiveEssay();
      const totalB = essay.bullets.length;
      const resultsBefore = evaluateRecall(essay, recallDraft);
      recallManualTicks[bi] = !resultsBefore[bi].checked;
      const resultsAfter = evaluateRecall(essay, recallDraft);
      const hitCount = resultsAfter.filter(r => r.checked).length;
      const cur = getEssayProgress(getActiveProfile(), essay.id);
      const bestRecall = cur.recallBestCount === null ? hitCount : Math.max(cur.recallBestCount, hitCount);
      updateEssayProgress(essay.id, {
        recallBestCount: bestRecall,
        mastered: cur.mastered || hitCount === totalB,
      });
      render();
      return;
    }
    if (btn.hasAttribute('data-retry-recall')) {
      recallEvaluated = false;
      recallManualTicks = {};
      render();
      return;
    }
    if (btn.hasAttribute('data-prev-essay')) {
      if (activeEssayIdx > 0) { initEssayState(activeEssaySubject, activeEssayIdx - 1, 'read'); render(); window.scrollTo({ top: 0, behavior: 'instant' }); }
      return;
    }
    if (btn.hasAttribute('data-next-essay')) {
      const list = getEssaysBySubject(activeEssaySubject);
      if (activeEssayIdx < list.length - 1) { initEssayState(activeEssaySubject, activeEssayIdx + 1, 'read'); render(); window.scrollTo({ top: 0, behavior: 'instant' }); }
      return;
    }
  });

  modalContent.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-close-modal')) { closeModal(); return; }
    if (btn.hasAttribute('data-jump')) {
      currentIndex = parseInt(btn.getAttribute('data-jump'), 10);
      persistInProgress();
      closeModal();
      render();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    if (btn.hasAttribute('data-confirm-submit')) { submitExam(); return; }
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
    if (btn.hasAttribute('data-export-csv')) { exportCsvForProfile(); return; }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modalRoot.hidden) { closeModal(); return; }
    if (!modalRoot.hidden) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;

    if ((view === 'quiz' || view === 'review') && activeExam) {
      const totalQ = activeExam.mcq.length + activeExam.tf.length;
      if (e.key === 'ArrowLeft' && currentIndex > 0) {
        currentIndex--; persistInProgress(); render();
      } else if (e.key === 'ArrowRight' && currentIndex < totalQ - 1) {
        currentIndex++; persistInProgress(); render();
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
