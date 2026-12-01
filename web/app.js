/* Morning AI Zine — 클라이언트 앱 (무백엔드 정적 PWA) */
(() => {
  // 공통 유틸리티(web/lib/utils.js)에서 자주 쓰는 도우미 함수를 가져옵니다.
  const {
    loadJSON,
    saveJSON,
    escapeHTML,
    highlightSummary,
    formatDateLabel,
    fetchJSON,
    copyText,
    debounce,
  } = window.ZineUtils;

  // 브라우저 저장소(localStorage)에 기록할 항목 이름 목록입니다.
  const STORAGE_KEYS = {
    THEME: "ai_zine_theme",
    FONT_SCALE: "ai_zine_font_scale",
    SCRAPS: "ai_zine_scraps_v1",
    READ_CARDS: "ai_zine_read_cards_v1",
    COMPLETED_DATES: "ai_zine_completed_dates_v1",
    STUDY_STATE: "ai_zine_study_state_v1",
    MINDSET_STATE: "ai_zine_mindset_state_v1",
  };

  // 데일리 마인드셋 기본 문구 (개인 맞춤 수정은 전적으로 브라우저 localStorage에만 저장)
  const DEFAULT_MINDSET_RULES = [
    "사전 공유 필수: 사소한 물건·일정도 결정 전 5초 먼저 물어보기",
    "침묵·방치 금지: 상대가 다운됐을 때 입 다물지 말고 3초 안에 먼저 말 걸기",
    "동반 침울 금지: 목소리 반 톤 밝게 유지하고, 막히면 A/B 선택지로 챙기기",
    "매일의 노력: 당장 티가 안 나도 오늘의 3분 연습 타이머 무조건 켜기",
  ];

  const DEFAULT_ROUTINE_LABELS = [
    "매일 3분 집중 연습",
    "사소한 결정 먼저 공유하고 물어보기",
    "먼저 밝게 다정한 한 마디 건네기",
  ];

  // 한 번 불러온 날짜별 에디션을 메모리에 저장해 과월호 전환 속도를 높입니다.
  const editionCache = new Map();

  // 앱 전체의 현재 화면 상태와 데이터를 한곳에서 관리합니다.
  const state = {
    activeTab: "today",
    dates: [],
    currentDate: null,
    edition: null,
    picks: [],
    picksTag: "ALL",
    picksQuery: "",
    radar: null,
    radarCategory: "major",
    onpremFilter: "ALL",
    radarExpanded: { major: false, onprem: false },
    expandedRepos: new Set(),
    studyItems: [],
    studyCategory: "ALL",
    studyCurrentId: null,
    studyListOpen: false,
    studyState: loadJSON(STORAGE_KEYS.STUDY_STATE, { readIds: [], quizAnswers: {} }),
    mindsetCards: [],
    mindsetCardIndex: 0,
    mindsetSosTab: "replay",
    mindsetEditingRules: false,
    mindsetEditingRoutines: false,
    mindsetTimerSec: 180,
    mindsetTimerRunning: false,
    mindsetState: loadJSON(STORAGE_KEYS.MINDSET_STATE, {
      rules: DEFAULT_MINDSET_RULES,
      routineLabels: DEFAULT_ROUTINE_LABELS,
      checkedByDate: {},
      completedDates: [],
      customMemo: "",
    }),
    scraps: loadJSON(STORAGE_KEYS.SCRAPS, []),
    readCardsByDate: loadJSON(STORAGE_KEYS.READ_CARDS, {}),
    completedDates: loadJSON(STORAGE_KEYS.COMPLETED_DATES, []),
    termFlipped: false,
  };

  let mindsetTimerInterval = null;

  let toastTimer = null;

  // 화면 하단에 짧은 안내 메시지(토스트)를 2.2초간 띄웁니다.
  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2200);
  }

  // 클립보드 복사 후 결과에 따라 사용자에게 토스트로 알려줍니다.
  async function handleCopy(text, successLabel = "클립보드에 복사했어요") {
    const ok = await copyText(text);
    showToast(ok ? successLabel : "복사에 실패했어요. 직접 선택해 주세요.");
  }

  /* ---------------- 공통 UI 조각 렌더러 (중복 마크업 제거) ---------------- */

  // 프롬프트 또는 CLI 명령어 복사 박스 HTML을 생성합니다.
  function renderCopyBox(type, copyTextValue) {
    if (!copyTextValue) return "";
    const label = type === "prompt" ? "Prompt" : "Command";
    return `
      <div class="copy-box">
        <div class="copy-box-head">
          <span>${label}</span>
          <button type="button" class="copy-btn" data-copy-raw="${escapeHTML(copyTextValue)}">복사</button>
        </div>
        <pre class="copy-code">${escapeHTML(copyTextValue)}</pre>
      </div>`;
  }

  // 저장(스크랩) 버튼 HTML을 공통 형식으로 생성합니다.
  function renderScrapButton(itemId, dataAttr, dataValue) {
    const saved = isScrapped(itemId);
    return `
      <button type="button" class="pill-btn ${saved ? "saved" : ""}" ${dataAttr}="${escapeHTML(dataValue)}">
        ${saved ? "저장됨 ★" : "저장"}
      </button>`;
  }

  // 카드 읽음 확인 버튼 HTML을 공통 형식으로 생성합니다.
  function renderReadButton(readSet, cardKey) {
    const checked = readSet.has(cardKey);
    return `
      <button type="button" class="pill-btn ${checked ? "checked" : ""}" data-read-card="${cardKey}">
        ${checked ? "읽음 ✓" : "확인"}
      </button>`;
  }

  // 카톡·사내 메신저 공유용 원터치 브리핑 포맷 문자열을 생성합니다.
  function formatBriefingText(title, summaryLines, url) {
    const lines = (Array.isArray(summaryLines) ? summaryLines : [summaryLines])
      .filter(Boolean)
      .slice(0, 2)
      .map((line) => `• ${line}`);
    const parts = [`[Morning AI Zine] ${title}`, ...lines];
    if (url) parts.push(`원문: ${url}`);
    return parts.join("\n");
  }

  // 원터치 브리핑 복사 버튼 HTML을 공통 형식으로 생성합니다.
  function renderBriefingCopyButton(briefingText) {
    return `
      <button type="button" class="pill-btn" data-share-briefing="${escapeHTML(briefingText)}">
        복사
      </button>`;
  }

  // 1줄 실무 시사점("그래서 내 일엔?") 콜아웃 HTML을 생성합니다(필드가 없으면 생략해 하위 호환성 유지).
  function renderTakeawayBox(takeaway) {
    if (!takeaway) return "";
    return `
      <div class="takeaway-box">
        <span class="takeaway-label">그래서 내 일엔?</span>
        <p class="takeaway-text">${escapeHTML(takeaway)}</p>
      </div>`;
  }

  /* ---------------- 테마 (라이트 / 다크 모드) & 글자 크기 (가 / 가+) ---------------- */

  // 저장된 글자 크기 설정(normal / large)을 복원합니다.
  function initFontScale() {
    const saved = localStorage.getItem(STORAGE_KEYS.FONT_SCALE) || "normal";
    applyFontScale(saved);
  }

  function applyFontScale(scale) {
    const isLarge = scale === "large";
    document.documentElement.setAttribute("data-font-scale", isLarge ? "large" : "normal");
    localStorage.setItem(STORAGE_KEYS.FONT_SCALE, isLarge ? "large" : "normal");
    const btn = document.getElementById("btn-font-toggle");
    if (btn) {
      btn.textContent = isLarge ? "가+" : "가";
      btn.classList.toggle("active", isLarge);
      btn.setAttribute("aria-pressed", String(isLarge));
    }
  }

  // 저장된 테마 설정이나 기기 시스템 설정에 맞춰 초기 테마를 적용합니다.
  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    const prefersDark =
      window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(saved || (prefersDark ? "dark" : "light"));
  }

  // 선택한 테마(light/dark)를 문서와 상태바 색상에 반영하고 저장합니다.
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
    const isDark = theme === "dark";
    const moon = document.getElementById("icon-moon");
    const sun = document.getElementById("icon-sun");
    if (moon) moon.hidden = isDark;
    if (sun) sun.hidden = !isDark;
    const metaTheme = document.getElementById("meta-theme-color");
    if (metaTheme) metaTheme.setAttribute("content", isDark ? "#0d0e11" : "#F7F5F0");
  }

  /* ---------------- 스크랩 서랍 ---------------- */

  // 특정 ID의 항목이 이미 스크랩되어 있는지 확인합니다.
  function isScrapped(id) {
    return state.scraps.some((s) => s.id === id);
  }

  // 항목을 스크랩 서랍에 추가하거나 이미 있으면 제거합니다.
  function toggleScrap(item) {
    const idx = state.scraps.findIndex((s) => s.id === item.id);
    if (idx >= 0) {
      state.scraps.splice(idx, 1);
      showToast("스크랩에서 제거했어요");
    } else {
      state.scraps.unshift({
        id: item.id,
        kind: item.kind || "스크랩",
        title: item.title,
        subtitle: item.subtitle || "",
        url: item.url || "",
        copy_text: item.copy_text || "",
        saved_at: new Date().toISOString().slice(0, 10),
      });
      showToast("스크랩 서랍에 담았어요");
    }
    saveJSON(STORAGE_KEYS.SCRAPS, state.scraps);
    updateScrapBadge();
    renderScrapDrawer();
    renderActiveTab();
  }

  // 헤더 우측 스크랩 아이콘 위의 저장 개수 배지를 갱신합니다.
  function updateScrapBadge() {
    const badge = document.getElementById("scrap-count");
    if (!badge) return;
    const count = state.scraps.length;
    badge.textContent = String(count);
    badge.hidden = count === 0;
  }

  // 스크랩 서랍을 열고 뒤쪽 배경 스크롤을 잠시 잠급니다.
  function openScrapDrawer() {
    renderScrapDrawer();
    document.getElementById("scrap-backdrop").hidden = false;
    document.getElementById("scrap-drawer").hidden = false;
    document.body.style.overflow = "hidden";
  }

  // 스크랩 서랍을 닫고 배경 스크롤을 원래대로 복원합니다.
  function closeScrapDrawer() {
    document.getElementById("scrap-backdrop").hidden = true;
    document.getElementById("scrap-drawer").hidden = true;
    document.body.style.overflow = "";
  }

  // 스크랩 서랍 안에 저장된 항목 목록을 그립니다.
  function renderScrapDrawer() {
    const list = document.getElementById("scrap-list");
    const sub = document.getElementById("drawer-sub");
    if (!list || !sub) return;
    sub.textContent = `저장한 항목 ${state.scraps.length}개`;

    if (state.scraps.length === 0) {
      list.innerHTML = `<div class="empty-state">아직 스크랩한 항목이 없어요.<br/>카드 우측 하단의 <strong>저장</strong>을 눌러 모아보세요.</div>`;
      return;
    }

    list.innerHTML = state.scraps
      .map(
        (item) => `
      <article class="scrap-item">
        <div class="scrap-item-head">
          <span class="kicker-pill neutral">${escapeHTML(item.kind)}</span>
          <button type="button" class="pill-btn" data-remove-scrap="${escapeHTML(item.id)}">삭제</button>
        </div>
        <h3 class="scrap-item-title">${escapeHTML(item.title)}</h3>
        ${item.subtitle ? `<p class="scrap-item-sub">${escapeHTML(item.subtitle)}</p>` : ""}
        <div class="card-footer" style="margin-top:10px;padding-top:8px;">
          ${
            item.url
              ? `<a class="source-link" href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">원문 보기 ↗</a>`
              : `<span class="source-link">${escapeHTML(item.saved_at)}</span>`
          }
          ${
            item.copy_text
              ? `<button type="button" class="pill-btn" data-copy-raw="${escapeHTML(item.copy_text)}">복사</button>`
              : ""
          }
        </div>
      </article>`
      )
      .join("");
  }

  /* ---------------- 완독 진행률 & 연속 출석(Streak) ---------------- */

  // 특정 날짜에 읽음 표시한 카드 ID 집합을 돌려줍니다.
  function getReadSet(dateStr) {
    return new Set(state.readCardsByDate[dateStr] || []);
  }

  // 카드 1장을 읽음 처리하고, 5장을 모두 읽으면 해당 날짜를 완독 기록에 추가합니다.
  function markCardRead(dateStr, cardKey) {
    if (!dateStr) return;
    const set = getReadSet(dateStr);
    const prevSize = set.size;
    set.add(cardKey);
    if (set.size === prevSize) return;
    state.readCardsByDate[dateStr] = Array.from(set);
    saveJSON(STORAGE_KEYS.READ_CARDS, state.readCardsByDate);
    if (set.size >= 5) {
      markDateCompleted(dateStr);
    }
    updateReadProgressUI();
  }

  // 오늘의 5장 카드를 한 번에 모두 완독 처리합니다.
  function markAllCardsRead(dateStr) {
    if (!dateStr) return;
    state.readCardsByDate[dateStr] = ["c1", "c2", "c3", "c4", "c5"];
    saveJSON(STORAGE_KEYS.READ_CARDS, state.readCardsByDate);
    markDateCompleted(dateStr);
    updateReadProgressUI();
    renderToday();
    showToast("오늘치 3분 컷 완료 ☕");
  }

  // 완독한 날짜를 중복 없이 최신순으로 저장합니다.
  function markDateCompleted(dateStr) {
    if (!state.completedDates.includes(dateStr)) {
      state.completedDates.push(dateStr);
      state.completedDates.sort().reverse();
      saveJSON(STORAGE_KEYS.COMPLETED_DATES, state.completedDates);
    }
  }

  // 가장 최근 완독일부터 하루씩 거슬러 올라가며 연속 출석 일수를 계산합니다.
  function computeStreak() {
    if (state.completedDates.length === 0) return 0;
    const sorted = Array.from(new Set(state.completedDates)).sort().reverse();
    let streak = 1;
    for (let i = 1; i < sorted.length; i++) {
      const prev = new Date(sorted[i - 1] + "T00:00:00");
      const curr = new Date(sorted[i] + "T00:00:00");
      if (Math.round((prev - curr) / 86400000) === 1) {
        streak += 1;
      } else {
        break;
      }
    }
    return streak;
  }

  // 상단 진행률 바(0~5장)를 현재 읽음 상태에 맞게 갱신합니다.
  function updateReadProgressUI() {
    const wrap = document.getElementById("read-progress-wrap");
    const fill = document.getElementById("read-progress-fill");
    const label = document.getElementById("read-progress-label");
    if (!wrap || !fill || !label) return;
    wrap.hidden = state.activeTab !== "today";
    const count = Math.min(5, getReadSet(state.currentDate).size);
    const readMin = state.edition?.read_time_min ?? 3;
    fill.style.width = `${(count / 5) * 100}%`;
    label.textContent = count >= 5 ? "5 / 5 완료 ☕" : `${count} / 5 카드 · ${readMin}분 컷`;
  }

  /* ---------------- 날짜별 에디션 로딩 (메모리 캐시 · 스켈레톤 · 누락 폴백) ---------------- */

  // 네트워크 지연 시 빈 화면 대신 보여줄 스켈레톤 카드 HTML을 생성합니다.
  function renderSkeleton(count = 3) {
    return Array.from({ length: count })
      .map(
        () => `
      <div class="skeleton-card" aria-hidden="true">
        <div class="skeleton-line short"></div>
        <div class="skeleton-line title"></div>
        <div class="skeleton-line"></div>
        <div class="skeleton-line"></div>
      </div>`
      )
      .join("");
  }

  // 특정 날짜의 에디션 JSON이 없거나 불러오지 못했을 때 안전한 복구 화면을 표시합니다.
  function renderMissingEditionFallback(dateStr) {
    const latestDate = state.dates[0];
    const canJumpLatest = latestDate && latestDate !== dateStr;
    const html = `
      <div class="empty-state">
        <strong>${escapeHTML(dateStr)}</strong> 호수의 데이터를 찾을 수 없어요.<br/>
        아직 발행되지 않았거나 일시적인 네트워크 지연일 수 있습니다.
        <div style="margin-top:14px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
          <button type="button" class="pill-btn" data-retry-date="${escapeHTML(dateStr)}">다시 시도</button>
          ${
            canJumpLatest
              ? `<button type="button" class="btn-primary" data-jump-date="${escapeHTML(latestDate)}">최신 호수로 돌아가기</button>`
              : ""
          }
        </div>
      </div>`;
    const todayFeed = document.getElementById("today-feed");
    const buzzFeed = document.getElementById("buzz-feed");
    if (todayFeed) todayFeed.innerHTML = html;
    if (buzzFeed) buzzFeed.innerHTML = html;
  }

  // 선택한 날짜의 에디션 JSON을 불러오고(캐시 우선), 오늘/불판 탭을 갱신합니다.
  async function loadEdition(dateStr) {
    state.currentDate = dateStr;
    state.termFlipped = false;

    const select = document.getElementById("edition-select");
    if (select && select.value !== dateStr) {
      select.value = dateStr;
    }

    let edition = editionCache.get(dateStr);
    if (!edition) {
      const todayFeed = document.getElementById("today-feed");
      if (todayFeed) todayFeed.innerHTML = renderSkeleton(3);
      try {
        edition = await fetchJSON(`./data/editions/${dateStr}.json`);
        editionCache.set(dateStr, edition);
      } catch {
        state.edition = null;
        renderMissingEditionFallback(dateStr);
        showToast("해당 호수를 불러오지 못했어요");
        return;
      }
    }
    state.edition = edition;

    const issueBadge = document.getElementById("issue-badge");
    if (issueBadge) {
      issueBadge.textContent = `No.${String(edition.issue_no).padStart(2, "0")}`;
    }

    renderToday();
    renderBuzz();
    updateReadProgressUI();
  }

  /* ---------------- 1번 탭: 오늘 (5장 유한 피드) ---------------- */

  function renderToday() {
    const container = document.getElementById("today-feed");
    if (!container || !state.edition) return;

    const { date, brief } = state.edition;
    const readSet = getReadSet(date);
    const allDone = readSet.size >= 5;
    const streak = computeStreak();
    const { hero_news: hero, hot_issue: hot, term_of_day: term, daily_pick: pick, lunch_talk: lunch } = brief;

    const heroBrief = formatBriefingText(hero.title, hero.summary, hero.url);
    const hotBrief = formatBriefingText(hot.title, hot.summary, hot.url);
    const termBrief = formatBriefingText(term.term, [term.analogy, term.office_line], "");
    const pickBrief = formatBriefingText(pick.title, [pick.description], pick.url);

    container.innerHTML = `
      ${renderRoutineSlimBar()}

      <!-- 1번 카드: 히어로 빅뉴스 -->
      <article class="card card-hero ${readSet.has("c1") ? "is-read" : ""}" data-card-key="c1">
        <div class="card-kicker-row">
          <span class="kicker-pill">${escapeHTML(hero.category || "BIG NEWS")}</span>
          <span class="card-num">01 / 05</span>
        </div>
        <h2 class="card-title">${escapeHTML(hero.title)}</h2>
        <ul class="summary-list">
          ${(hero.summary || []).map((line) => `<li>${highlightSummary(line)}</li>`).join("")}
        </ul>
        ${renderTakeawayBox(hero.takeaway)}
        <div class="card-footer">
          <a class="source-link" href="${escapeHTML(hero.url)}" target="_blank" rel="noopener noreferrer">
            ${escapeHTML(hero.source)} ↗
          </a>
          <div class="card-actions">
            ${renderReadButton(readSet, "c1")}
            ${renderBriefingCopyButton(heroBrief)}
            ${renderScrapButton(hero.id, "data-scrap-target", "hero")}
          </div>
        </div>
      </article>

      <!-- 2번 카드: 핫 이슈 -->
      <article class="card ${readSet.has("c2") ? "is-read" : ""}" data-card-key="c2">
        <div class="card-kicker-row">
          <span class="kicker-pill">HOT ISSUE</span>
          <span class="card-num">02 / 05</span>
        </div>
        <h2 class="card-title">${escapeHTML(hot.title)}</h2>
        <ul class="summary-list">
          ${(hot.summary || []).map((line) => `<li>${highlightSummary(line)}</li>`).join("")}
        </ul>
        ${renderTakeawayBox(hot.takeaway)}
        <div class="card-footer">
          <a class="source-link" href="${escapeHTML(hot.url)}" target="_blank" rel="noopener noreferrer">
            ${escapeHTML(hot.source)} ↗
          </a>
          <div class="card-actions">
            ${renderReadButton(readSet, "c2")}
            ${renderBriefingCopyButton(hotBrief)}
            ${renderScrapButton(hot.id, "data-scrap-target", "hot")}
          </div>
        </div>
      </article>

      <!-- 3번 카드: 1줄 신조어 플립 -->
      <article class="card term-card ${state.termFlipped ? "flipped" : ""} ${readSet.has("c3") ? "is-read" : ""}" data-card-key="c3" id="term-flip-card" aria-expanded="${state.termFlipped}">
        <div class="card-kicker-row">
          <span class="kicker-pill">1줄 신조어</span>
          <span class="card-num">03 / 05</span>
        </div>
        <h2 class="term-word">${escapeHTML(term.term)}</h2>
        <p class="term-analogy">${escapeHTML(term.analogy)}</p>
        <span class="term-flip-hint">
          ${state.termFlipped ? "회의실 실전 멘트 열림 ▴" : "탭해서 회의실 멘트 뒤집어 보기 ↻"}
        </span>
        <div class="term-office-box" ${state.termFlipped ? "" : "hidden"}>
          ${escapeHTML(term.office_line)}
        </div>
        <div class="card-footer" style="margin-top:14px;">
          <span class="source-link">오늘의 개념 비유</span>
          <div class="card-actions">
            ${renderReadButton(readSet, "c3")}
            ${renderBriefingCopyButton(termBrief)}
            ${renderScrapButton(term.id, "data-scrap-target", "term")}
          </div>
        </div>
      </article>

      <!-- 4번 카드: 오늘의 줍줍 -->
      <article class="card ${readSet.has("c4") ? "is-read" : ""}" data-card-key="c4">
        <div class="card-kicker-row">
          <span class="kicker-pill">오늘의 줍줍 · ${pick.type === "prompt" ? "#프롬프트" : "#툴"}</span>
          <span class="card-num">04 / 05</span>
        </div>
        <h2 class="card-title">${escapeHTML(pick.title)}</h2>
        <p class="pick-desc">${highlightSummary(pick.description)}</p>
        ${renderCopyBox(pick.type, pick.copy_text)}
        <div class="card-footer">
          <a class="source-link" href="${escapeHTML(pick.url)}" target="_blank" rel="noopener noreferrer">
            링크 열기 ↗
          </a>
          <div class="card-actions">
            ${renderReadButton(readSet, "c4")}
            ${renderBriefingCopyButton(pickBrief)}
            ${renderScrapButton(pick.id, "data-scrap-target", "pick")}
          </div>
        </div>
      </article>

      <!-- 5번 카드: 점심 한 마디 -->
      <article class="card card-quote ${readSet.has("c5") ? "is-read" : ""}" data-card-key="c5">
        <div class="card-kicker-row">
          <span class="kicker-pill">점심 한 마디</span>
          <span class="card-num">05 / 05</span>
        </div>
        <div class="quote-mark">“</div>
        <p class="quote-text">${escapeHTML(lunch.quote)}</p>
        <div class="card-footer">
          <span class="source-link">동료와 가볍게 던질 인사이트</span>
          <div class="card-actions">
            ${renderReadButton(readSet, "c5")}
            <button type="button" class="pill-btn" data-share-briefing="${escapeHTML(formatBriefingText("점심 한 마디", [lunch.quote], ""))}">복사</button>
          </div>
        </div>
      </article>

      <!-- 하단 완독 도장 & 연속 출석 카운터 -->
      <div class="finish-card ${allDone ? "completed" : ""}" id="finish-card">
        ${
          allDone
            ? `
          <div class="finish-stamp">오늘치 3분 컷 완료 ☕</div>
          <p class="finish-sub">5장의 카드를 모두 읽었습니다. 오늘도 가벼운 하루 되세요!</p>
          <div class="streak-pill">🔥 연속 출석 ${streak}일째</div>
        `
            : `
          <h3 class="finish-title">오늘치 5장 중 ${readSet.size}장 확인</h3>
          <p class="finish-sub">카드를 읽고 완료 도장을 찍어 연속 출석 기록을 쌓아보세요.</p>
          <button type="button" class="btn-primary" id="btn-complete-edition">오늘치 3분 컷 완료 찍기 ☕</button>
        `
        }
      </div>
    `;
  }

  /* ---------------- 2번 탭: 불판 (옹호파 vs 회의파) ---------------- */

  function renderBuzz() {
    const container = document.getElementById("buzz-feed");
    if (!container || !state.edition) return;
    const items = state.edition.buzz || [];

    if (items.length === 0) {
      container.innerHTML = `<div class="empty-state">오늘 등록된 불판 이슈가 없습니다.</div>`;
      return;
    }

    container.innerHTML = items
      .map(
        (item, idx) => `
      <article class="card">
        <div class="card-kicker-row">
          <span class="kicker-pill">${escapeHTML(item.tag)}</span>
          <span class="card-num">💬 ${Number(item.comment_count || 0).toLocaleString()}</span>
        </div>
        <h2 class="card-title">${escapeHTML(item.title)}</h2>
        <p class="buzz-context">${escapeHTML(item.context)}</p>
        <div class="vs-grid">
          <div class="vs-box pro">
            <span class="vs-label">옹호파 · 낙관론</span>
            <p class="vs-text">${escapeHTML(item.pro_side)}</p>
          </div>
          <span class="vs-badge" aria-hidden="true">VS</span>
          <div class="vs-box con">
            <span class="vs-label">회의파 · 비판론</span>
            <p class="vs-text">${escapeHTML(item.con_side)}</p>
          </div>
        </div>
        <div class="card-footer">
          <a class="source-link" href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">
            ${escapeHTML(item.source)} 원문 ↗
          </a>
          <div class="card-actions">
            ${renderBriefingCopyButton(formatBriefingText(item.title, [item.context, `옹호: ${item.pro_side}`], item.url))}
            ${renderScrapButton(item.id, "data-scrap-buzz", idx)}
          </div>
        </div>
      </article>`
      )
      .join("");
  }

  /* ---------------- 3번 탭: 줍줍 (태그 필터 + 키워드 검색) ---------------- */

  function renderPicks() {
    const container = document.getElementById("picks-list");
    if (!container) return;

    const q = state.picksQuery.trim().toLowerCase();
    const filtered = state.picks.filter((item) => {
      if (state.picksTag !== "ALL" && item.tag !== state.picksTag) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.description} ${item.tag} ${item.copy_text || ""} ${item.office_line || ""}`.toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="empty-state">조건에 맞는 줍줍 항목이 없어요.</div>`;
      return;
    }

    container.innerHTML = filtered
      .map(
        (item) => `
      <article class="card">
        <div class="card-kicker-row">
          <span class="kicker-pill">${escapeHTML(item.tag)}</span>
          <span class="card-num">${escapeHTML(item.date)}</span>
        </div>
        <h2 class="card-title">${escapeHTML(item.title)}</h2>
        <p class="pick-desc">${escapeHTML(item.description)}</p>
        ${
          item.office_line
            ? `<div class="term-office-box" style="margin-bottom:12px;">${escapeHTML(item.office_line)}</div>`
            : ""
        }
        ${renderCopyBox(item.type, item.copy_text)}
        <div class="card-footer">
          ${
            item.url
              ? `<a class="source-link" href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">바로가기 ↗</a>`
              : `<span class="source-link">아카이브 항목</span>`
          }
          <div class="card-actions">
            ${renderBriefingCopyButton(formatBriefingText(item.title, [item.description], item.url))}
            ${renderScrapButton(item.id, "data-scrap-pick-id", item.id)}
          </div>
        </div>
      </article>`
      )
      .join("");
  }

  /* ---------------- 4번 탭: 판도 (주간 GitHub & 모델 랭킹) ---------------- */

  // 전주 대비 순위 변동 값(숫자 또는 "NEW")을 상승/하락/신규 배지로 변환합니다.
  function renderDeltaBadge(delta) {
    if (delta === "NEW") return `<span class="delta-badge delta-new">NEW</span>`;
    const num = Number(delta);
    if (num > 0) return `<span class="delta-badge delta-up">▲${num}</span>`;
    if (num < 0) return `<span class="delta-badge delta-down">▼${Math.abs(num)}</span>`;
    return `<span class="delta-badge delta-same">—</span>`;
  }

  // 컨텍스트 문자열("1.1M", "200K")을 상대 비교 바 비율(0~100)용 숫자로 변환합니다.
  function parseContextTokens(ctxStr) {
    const raw = String(ctxStr || "").toUpperCase();
    const m = raw.match(/(\d+(?:\.\d+)?)\s*([MK])/);
    if (!m) return 0;
    const val = parseFloat(m[1]);
    return m[2] === "M" ? val * 1000 : val;
  }

  // 예상 VRAM 문자열("32B · VRAM ~64GB")에서 GB 수치를 추출합니다(추출 불가 시 Infinity).
  function parseVramGB(vramStr) {
    const m = String(vramStr || "").match(/~?(\d+(?:\.\d+)?)\s*GB/i);
    return m ? parseFloat(m[1]) : Number.POSITIVE_INFINITY;
  }

  function renderRadar() {
    const container = document.getElementById("radar-content");
    const updatedEl = document.getElementById("radar-updated");
    if (!container || !state.radar) return;

    if (updatedEl) {
      updatedEl.textContent = `${state.radar.week_label || state.radar.updated_at} 기준`;
    }

    const repos = state.radar.github_trending_top5 || [];
    const majorModels = state.radar.major_models || [];
    const onpremModels = state.radar.onprem_models || [];

    const maxCtxK = Math.max(1, ...majorModels.map((m) => parseContextTokens(m.context_window)));
    const maxTrend = Math.max(1, ...onpremModels.map((m) => Number(m.trending_score || m.likes || 1)));

    const renderMajorList = () => {
      const expanded = Boolean(state.radarExpanded.major);
      const visible = expanded ? majorModels : majorModels.slice(0, 5);
      const cardsHTML = visible
        .map((m) => {
          const ctxPct = Math.max(18, Math.round((parseContextTokens(m.context_window) / maxCtxK) * 100));
          const inner = `
            <div class="rank-row-top">
              <span class="rank-num ${m.rank === 1 ? "top1" : ""}">${m.rank}</span>
              <div class="rank-model">
                <span class="rank-model-name">${escapeHTML(m.name)}</span>
                <span class="rank-provider">${escapeHTML(m.provider)}${m.released_at ? ` · ${escapeHTML(m.released_at)} 출시` : ""}</span>
              </div>
              ${renderDeltaBadge(m.delta)}
            </div>
            <div class="metric-strip">
              <span class="metric-chip strong">컨텍스트 <strong>${escapeHTML(m.context_window || "—")}</strong></span>
              <span class="metric-chip">입력/1M <strong>${escapeHTML(m.input_price || "—")}</strong></span>
              <span class="metric-chip">출력/1M <strong>${escapeHTML(m.output_price || "—")}</strong></span>
            </div>
            <div class="mini-bar-wrap" aria-hidden="true">
              <div class="mini-bar-track"><div class="mini-bar-fill" style="width:${ctxPct}%"></div></div>
              <span class="mini-bar-label">컨텍스트 ${ctxPct}%</span>
            </div>`;
          return m.url
            ? `<a class="rank-card" href="${escapeHTML(m.url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
            : `<div class="rank-card">${inner}</div>`;
        })
        .join("");

      const moreBtn =
        majorModels.length > 5
          ? `<button type="button" class="radar-more-btn" data-toggle-radar-more="major">${
              expanded ? "접기 ▴" : `더보기 (6~${majorModels.length}위) ▾`
            }</button>`
          : "";
      return `${cardsHTML}${moreBtn}`;
    };

    const filteredOnPrem = onpremModels.filter((m) => {
      if (state.onpremFilter === "PERMISSIVE") {
        const lic = String(m.license || "").toLowerCase();
        return lic.includes("apache") || lic.includes("mit");
      }
      if (state.onpremFilter === "SINGLE_GPU") {
        return parseVramGB(m.params_vram) <= 80;
      }
      if (state.onpremFilter === "LIGHT") {
        return parseVramGB(m.params_vram) <= 24;
      }
      return true;
    });

    const renderOnPremList = () => {
      const chipsHTML = `
        <div class="radar-filter-row" role="tablist" aria-label="폐쇄망 오픈LLM 필터">
          <button type="button" class="chip ${state.onpremFilter === "ALL" ? "active" : ""}" data-onprem-filter="ALL">전체</button>
          <button type="button" class="chip ${state.onpremFilter === "PERMISSIVE" ? "active" : ""}" data-onprem-filter="PERMISSIVE">완전개방(Apache/MIT)</button>
          <button type="button" class="chip ${state.onpremFilter === "SINGLE_GPU" ? "active" : ""}" data-onprem-filter="SINGLE_GPU">단일 GPU(≤80GB)</button>
          <button type="button" class="chip ${state.onpremFilter === "LIGHT" ? "active" : ""}" data-onprem-filter="LIGHT">경량(≤24GB)</button>
        </div>`;

      if (filteredOnPrem.length === 0) {
        return `${chipsHTML}<div class="empty-state">선택한 조건에 맞는 폐쇄망 오픈LLM이 없습니다.</div>`;
      }

      const expanded = Boolean(state.radarExpanded.onprem);
      const visible = expanded ? filteredOnPrem : filteredOnPrem.slice(0, 5);

      const cardsHTML = visible
        .map((m) => {
          const scoreVal = Number(m.trending_score || m.likes || 0);
          const pct = Math.max(18, Math.round((scoreVal / maxTrend) * 100));
          const inner = `
            <div class="rank-row-top">
              <span class="rank-num ${m.rank === 1 ? "top1" : ""}">${m.rank}</span>
              <div class="rank-model">
                <span class="rank-model-name">${escapeHTML(m.name)}</span>
                <span class="rank-provider">${escapeHTML(m.org)}</span>
              </div>
              ${renderDeltaBadge(m.delta)}
            </div>
            <div class="spec-badges">
              <span class="spec-badge license">${escapeHTML(m.license)}</span>
              <span class="spec-badge vram">${escapeHTML(m.params_vram)}</span>
              ${m.vllm_supported ? `<span class="spec-badge vllm">vLLM 지원</span>` : ""}
            </div>
            <div class="mini-bar-wrap" aria-hidden="true">
              <div class="mini-bar-track"><div class="mini-bar-fill" style="width:${pct}%"></div></div>
              <span class="mini-bar-label">인기도 ${pct}%</span>
            </div>`;
          return m.url
            ? `<a class="rank-card" href="${escapeHTML(m.url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
            : `<div class="rank-card">${inner}</div>`;
        })
        .join("");

      const moreBtn =
        filteredOnPrem.length > 5
          ? `<button type="button" class="radar-more-btn" data-toggle-radar-more="onprem">${
              expanded ? "접기 ▴" : `더보기 (6~${filteredOnPrem.length}위) ▾`
            }</button>`
          : "";
      return `${chipsHTML}${cardsHTML}${moreBtn}`;
    };

    const renderRepoItem = (repo) => {
      const isOpen = state.expandedRepos.has(repo.name);
      const ds = repo.detail_summary || {};
      const whatHow = (ds.what_how || ds.what || "").trim();
      const reactions = (ds.reactions || ds.how || "").trim();
      const useCase = (ds.use_case || "").trim();
      const descTrim = String(repo.description || "").trim();
      const hasValidDetail = Boolean(
        (whatHow && whatHow !== descTrim) || reactions || useCase
      );

      const detailHTML = isOpen
        ? `
        <div class="repo-detail-panel">
          ${
            hasValidDetail
              ? `
            ${
              whatHow
                ? `<div class="repo-detail-row">
                    <span class="repo-detail-k">핵심 원리</span>
                    <p class="repo-detail-v">${highlightSummary(whatHow)}</p>
                  </div>`
                : ""
            }
            ${
              reactions
                ? `<div class="repo-detail-row">
                    <span class="repo-detail-k reaction">개발자 반응</span>
                    <p class="repo-detail-v">${highlightSummary(reactions)}</p>
                  </div>`
                : ""
            }
            ${
              useCase
                ? `<div class="repo-detail-row">
                    <span class="repo-detail-k usecase">실무 활용</span>
                    <p class="repo-detail-v">${highlightSummary(useCase)}</p>
                  </div>`
                : ""
            }`
              : `<p class="repo-detail-empty">상세 요약 준비 중입니다. 아래 GitHub에서 원문을 확인하세요.</p>`
          }
          <a class="repo-ext-link" href="${escapeHTML(repo.url)}" target="_blank" rel="noopener noreferrer">GitHub 열기 ↗</a>
        </div>`
        : "";

      return `
        <article class="repo-item ${isOpen ? "expanded" : ""}">
          <div class="repo-item-top">
            <span class="rank-num ${repo.rank === 1 ? "top1" : ""}">${repo.rank}</span>
            <div class="repo-info">
              <a class="repo-name" href="${escapeHTML(repo.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(repo.name)}</a>
              <p class="repo-desc">${escapeHTML(repo.description)}</p>
              <div class="repo-meta-row">
                <div class="repo-meta">
                  <span class="star-gain">★ +${Number(repo.weekly_stars || 0).toLocaleString()}</span>
                  ${repo.language ? `<span>· ${escapeHTML(repo.language)}</span>` : ""}
                </div>
                <button
                  type="button"
                  class="repo-toggle-btn ${isOpen ? "open" : ""}"
                  data-toggle-repo="${escapeHTML(repo.name)}"
                  aria-expanded="${isOpen}"
                >
                  ${isOpen ? "접기 ▴" : "요약 보기 ▾"}
                </button>
              </div>
            </div>
          </div>
          ${detailHTML}
        </article>`;
    };

    container.innerHTML = `
      <section class="card">
        <h2 class="radar-block-title">
          <span>GitHub AI 급상승 TOP 5</span>
          <span class="card-num">주간 ★ 증가</span>
        </h2>
        <div class="repo-list">
          ${repos.map(renderRepoItem).join("")}
        </div>
      </section>

      <section class="card">
        <h2 class="radar-block-title">
          <span>LLM 판도 비교 TOP 10</span>
          <span class="card-num">전주 대비</span>
        </h2>
        <div class="seg-tabs seg-tabs-2" role="tablist" aria-label="모델 비교 부문">
          <button type="button" class="seg-btn ${state.radarCategory === "major" ? "active" : ""}" data-radar-cat="major">메이저 빅테크</button>
          <button type="button" class="seg-btn ${state.radarCategory === "onprem" ? "active" : ""}" data-radar-cat="onprem">폐쇄망 오픈LLM</button>
        </div>
        <div class="rank-list">
          ${state.radarCategory === "major" ? renderMajorList() : renderOnPremList()}
        </div>
      </section>
    `;
  }

  /* ---------------- 5번 탭: 독학 (Study — 5분 IT·AI 교양) ---------------- */

  const STUDY_CAT_META = {
    장애실화: "🔥 장애실화",
    AI원리: "🧠 AI원리",
    바이브코딩: "🛠️ 바이브코딩",
    CS잡학: "💡 CS잡학",
  };

  function getStudyReadSet() {
    return new Set(state.studyState?.readIds || []);
  }

  function saveStudyState() {
    saveJSON(STORAGE_KEYS.STUDY_STATE, state.studyState);
  }

  function getFilteredStudyItems() {
    if (state.studyCategory === "ALL") return state.studyItems;
    return state.studyItems.filter((item) => item.category === state.studyCategory);
  }

  // 현재 카테고리 내에서 미독 에피소드를 랜덤으로 뽑아 즉시 전환합니다.
  function shuffleStudyEpisode(scrollTop = false) {
    const pool = getFilteredStudyItems();
    if (pool.length === 0) return;

    const readSet = getStudyReadSet();
    const unread = pool.filter((it) => !readSet.has(it.id) && it.id !== state.studyCurrentId);
    const unreadFallback = pool.filter((it) => !readSet.has(it.id));

    let candidates = unread;
    if (candidates.length === 0 && unreadFallback.length > 0) {
      candidates = unreadFallback;
    } else if (candidates.length === 0) {
      showToast("이 카테고리 완독! 다시 섞어서 보여드려요");
      candidates = pool.filter((it) => it.id !== state.studyCurrentId);
      if (candidates.length === 0) candidates = pool;
    }

    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    state.studyCurrentId = picked.id;
    renderStudy();
    if (scrollTop) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function renderStudy() {
    const container = document.getElementById("study-content");
    const progressEl = document.getElementById("study-progress");
    if (!container) return;

    const totalCount = state.studyItems.length;
    const readSet = getStudyReadSet();
    const totalRead = state.studyItems.filter((it) => readSet.has(it.id)).length;
    if (progressEl) {
      progressEl.textContent = `${totalCount}편 중 ${totalRead}편 완독`;
    }

    if (totalCount === 0) {
      container.innerHTML = `<div class="empty-state">등록된 독학 에피소드가 없습니다.</div>`;
      return;
    }

    const pool = getFilteredStudyItems();
    let current = pool.find((it) => it.id === state.studyCurrentId);
    if (!current && pool.length > 0) {
      // 기본값: 현재 카테고리의 첫 미독 글, 모두 읽었으면 최신 글
      current = pool.find((it) => !readSet.has(it.id)) || pool[0];
      state.studyCurrentId = current.id;
    }

    const latestDate = state.studyItems[0]?.date || "";
    const toolbarHTML = `
      <div class="study-toolbar">
        <div class="chip-row" role="tablist" aria-label="독학 카테고리">
          <button type="button" class="chip ${state.studyCategory === "ALL" ? "active" : ""}" data-study-cat="ALL">전체</button>
          <button type="button" class="chip ${state.studyCategory === "장애실화" ? "active" : ""}" data-study-cat="장애실화">🔥 장애실화</button>
          <button type="button" class="chip ${state.studyCategory === "AI원리" ? "active" : ""}" data-study-cat="AI원리">🧠 AI원리</button>
          <button type="button" class="chip ${state.studyCategory === "바이브코딩" ? "active" : ""}" data-study-cat="바이브코딩">🛠️ 바이브코딩</button>
          <button type="button" class="chip ${state.studyCategory === "CS잡학" ? "active" : ""}" data-study-cat="CS잡학">💡 CS잡학</button>
        </div>
        <button type="button" class="study-shuffle-btn" data-study-shuffle="top">
          🎲 다른 썰 뽑기
        </button>
      </div>`;

    if (!current) {
      container.innerHTML = `${toolbarHTML}<div class="empty-state">이 카테고리에 아직 에피소드가 없습니다.</div>`;
      return;
    }

    const isRead = readSet.has(current.id);
    const isToday = current.date === latestDate;
    const selectedAns = state.studyState?.quizAnswers?.[current.id];
    const hasAnswered = selectedAns !== undefined && selectedAns !== null;
    const isCorrect = hasAnswered && Number(selectedAns) === Number(current.quiz?.answer_index);

    const shareText = formatBriefingText(
      `[5분 독학] ${current.title}`,
      [current.analogy_summary, current.takeaway],
      ""
    );

    const cardHTML = `
      <article class="card">
        <div class="card-kicker-row">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="kicker-pill">${escapeHTML(STUDY_CAT_META[current.category] || current.category)}</span>
            ${isToday ? `<span class="study-today-badge">TODAY</span>` : ""}
          </div>
          <span class="card-num">약 ${Number(current.read_time_min || 4)}분 · ${escapeHTML(current.date)}</span>
        </div>

        <h2 class="card-title">${escapeHTML(current.title)}</h2>
        <p class="study-hook">${highlightSummary(current.hook)}</p>

        <div class="study-analogy-box">
          <span class="study-analogy-label">💡 1줄 비유</span>
          <p class="study-analogy-text">${escapeHTML(current.analogy_summary)}</p>
        </div>

        <div class="study-sections">
          ${(current.sections || [])
            .map(
              (sec) => `
            <div>
              <h3 class="study-sec-heading">${escapeHTML(sec.heading)}</h3>
              <p class="study-sec-body">${highlightSummary(sec.body)}</p>
            </div>`
            )
            .join("")}
        </div>

        <div class="takeaway-box">
          <span class="takeaway-label">그래서 기억할 1줄</span>
          <p class="takeaway-text">${escapeHTML(current.takeaway)}</p>
        </div>

        ${
          current.quiz
            ? `
          <div class="study-quiz-card">
            <span class="study-quiz-kicker">📝 1분 확인 퀴즈</span>
            <p class="study-quiz-q">${escapeHTML(current.quiz.question)}</p>
            <div class="study-quiz-options">
              ${(current.quiz.options || [])
                .map((opt, idx) => {
                  let cls = "";
                  if (hasAnswered) {
                    if (idx === current.quiz.answer_index) cls = "correct";
                    else if (idx === Number(selectedAns)) cls = "wrong";
                  }
                  return `
                    <button
                      type="button"
                      class="study-quiz-opt ${cls}"
                      data-study-quiz-id="${escapeHTML(current.id)}"
                      data-study-quiz-opt="${idx}"
                    >
                      <span>${idx + 1}.</span>
                      <span>${escapeHTML(opt)}</span>
                    </button>`;
                })
                .join("")}
            </div>
            ${
              hasAnswered
                ? `<div class="study-quiz-exp ${isCorrect ? "" : "wrong"}">
                    <strong>${isCorrect ? "정답이에요! 🎉" : "아쉬워요! 정답 해설:"}</strong> ${escapeHTML(current.quiz.explanation)}
                  </div>`
                : ""
            }
          </div>`
            : ""
        }

        <div class="study-action-bar">
          <div class="card-actions">
            <button type="button" class="pill-btn ${isRead ? "checked" : ""}" data-study-toggle-read="${escapeHTML(current.id)}">
              ${isRead ? "완독 완료 ✓" : "✓ 완독 체크"}
            </button>
            ${renderBriefingCopyButton(shareText)}
          </div>
          <button type="button" class="pill-btn" data-study-shuffle="next">
            🎲 다음 썰 뽑기
          </button>
        </div>
      </article>`;

    const listHTML = `
      <button type="button" class="study-drawer-toggle" data-study-toggle-list="1" aria-expanded="${state.studyListOpen}">
        <span>📚 전체 목록 보기 (${pool.length}편)</span>
        <span>${state.studyListOpen ? "접기 ▴" : "펼치기 ▾"}</span>
      </button>
      ${
        state.studyListOpen
          ? `<div class="study-list-panel">
              ${pool
                .map((item) => {
                  const done = readSet.has(item.id);
                  const active = item.id === current.id;
                  return `
                    <button type="button" class="study-list-item ${active ? "active" : ""}" data-study-select="${escapeHTML(item.id)}">
                      <div class="study-list-main">
                        <div class="study-list-meta">
                          <span>${escapeHTML(STUDY_CAT_META[item.category] || item.category)}</span>
                          <span>· ${escapeHTML(item.date)}</span>
                        </div>
                        <p class="study-list-title">${escapeHTML(item.title)}</p>
                      </div>
                      ${done ? `<span class="study-done-mark">✓ 완독</span>` : ""}
                    </button>`;
                })
                .join("")}
            </div>`
          : ""
      }`;

    container.innerHTML = `${toolbarHTML}${cardHTML}${listHTML}`;
  }

  /* ---------------- 데일리 마인드셋 & 루틴 오버레이 ---------------- */

  function getTodayLocalISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function getYesterdayLocalISO() {
    const dt = new Date();
    dt.setDate(dt.getDate() - 1);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function saveMindsetState() {
    saveJSON(STORAGE_KEYS.MINDSET_STATE, state.mindsetState);
  }

  function getTodayRoutineChecked() {
    const today = getTodayLocalISO();
    const arr = state.mindsetState?.checkedByDate?.[today];
    return new Set(Array.isArray(arr) ? arr : []);
  }

  function isYesterdayRoutineMissed() {
    const yest = getYesterdayLocalISO();
    const completed = new Set(state.mindsetState?.completedDates || []);
    return !completed.has(yest);
  }

  function computeMindsetStreak() {
    const dates = Array.from(new Set(state.mindsetState?.completedDates || [])).sort().reverse();
    if (dates.length === 0) return 0;
    let streak = 1;
    for (let i = 1; i < dates.length; i++) {
      const prev = new Date(dates[i - 1] + "T00:00:00");
      const curr = new Date(dates[i] + "T00:00:00");
      if (Math.round((prev - curr) / 86400000) === 1) streak += 1;
      else break;
    }
    return streak;
  }

  function setRoutineItemChecked(idx, checked) {
    const today = getTodayLocalISO();
    const set = getTodayRoutineChecked();
    if (checked) set.add(idx);
    else set.delete(idx);

    state.mindsetState.checkedByDate = state.mindsetState.checkedByDate || {};
    state.mindsetState.checkedByDate[today] = Array.from(set).sort();

    const completedSet = new Set(state.mindsetState.completedDates || []);
    if (set.size >= 3) completedSet.add(today);
    else completedSet.delete(today);
    state.mindsetState.completedDates = Array.from(completedSet).sort().reverse();

    saveMindsetState();
  }

  function formatTimerMMSS(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function startMindsetTimer() {
    if (state.mindsetTimerRunning) return;
    if (state.mindsetTimerSec <= 0) state.mindsetTimerSec = 180;
    state.mindsetTimerRunning = true;
    clearInterval(mindsetTimerInterval);
    mindsetTimerInterval = setInterval(() => {
      state.mindsetTimerSec -= 1;
      if (state.mindsetTimerSec <= 0) {
        state.mindsetTimerSec = 0;
        state.mindsetTimerRunning = false;
        clearInterval(mindsetTimerInterval);
        setRoutineItemChecked(0, true);
        showToast("3분 집중 연습 완료! 오늘 루틴 1단계 달성 🎉");
        renderMindsetOverlay();
        if (state.activeTab === "today") renderToday();
        return;
      }
      const disp = document.getElementById("mindset-timer-display");
      if (disp) disp.textContent = formatTimerMMSS(state.mindsetTimerSec);
    }, 1000);
    renderMindsetOverlay();
  }

  function pauseMindsetTimer() {
    state.mindsetTimerRunning = false;
    clearInterval(mindsetTimerInterval);
    renderMindsetOverlay();
  }

  function resetMindsetTimer() {
    state.mindsetTimerRunning = false;
    clearInterval(mindsetTimerInterval);
    state.mindsetTimerSec = 180;
    renderMindsetOverlay();
  }

  // 오늘 탭 최상단 슬림 리마인더 바 (평범한 투두 리마인더 톤)
  function renderRoutineSlimBar() {
    const doneCount = getTodayRoutineChecked().size;
    const allDone = doneCount >= 3;
    const missedYest = !allDone && isYesterdayRoutineMissed();
    return `
      <button type="button" class="routine-slim-bar ${allDone ? "done" : ""}" data-open-mindset="1">
        <span class="routine-slim-left">
          ${missedYest ? `<span class="routine-missed-dot" aria-label="어제 루틴 미완료"></span>` : ""}
          <span>${allDone ? "✦ 오늘의 루틴 완료 ✓" : `✦ 오늘의 루틴 · ${doneCount}/3 완료`}</span>
        </span>
        <span>${allDone ? "보기 →" : "→"}</span>
      </button>`;
  }

  function openMindsetOverlay() {
    const overlay = document.getElementById("mindset-overlay");
    if (!overlay) return;
    renderMindsetOverlay();
    overlay.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeMindsetOverlay() {
    const overlay = document.getElementById("mindset-overlay");
    if (!overlay) return;
    overlay.hidden = true;
    document.body.style.overflow = "";
    if (state.activeTab === "today") renderToday();
  }

  function renderMindsetOverlay() {
    const body = document.getElementById("mindset-body");
    if (!body) return;

    const rules = Array.isArray(state.mindsetState.rules) && state.mindsetState.rules.length === 4
      ? state.mindsetState.rules
      : DEFAULT_MINDSET_RULES;
    const routineLabels =
      Array.isArray(state.mindsetState.routineLabels) && state.mindsetState.routineLabels.length === 3
        ? state.mindsetState.routineLabels
        : DEFAULT_ROUTINE_LABELS;

    const checkedSet = getTodayRoutineChecked();
    const streak = computeMindsetStreak();
    const missedYest = isYesterdayRoutineMissed();

    // 블록 1: 나의 절대 금지선
    const block1HTML = `
      <section class="card mindset-rules-card">
        <div class="mindset-block-head">
          <h3 class="mindset-block-title">🚧 나의 절대 금지선</h3>
          <button type="button" class="pill-btn" data-mindset-edit-rules="1">
            ${state.mindsetEditingRules ? "취소" : "편집"}
          </button>
        </div>
        ${
          state.mindsetEditingRules
            ? `<div class="inline-edit-stack">
                ${rules
                  .map(
                    (r, i) =>
                      `<input type="text" class="inline-edit-input" data-rule-input="${i}" value="${escapeHTML(r)}" />`
                  )
                  .join("")}
                <div class="inline-edit-actions">
                  <button type="button" class="pill-btn" data-mindset-reset-rules="1">기본값</button>
                  <button type="button" class="pill-btn saved" data-mindset-save-rules="1">저장</button>
                </div>
              </div>`
            : `<ul class="mindset-rules-list">
                ${rules
                  .map((r, i) => `<li><span class="rule-num">${i + 1}</span><span>${escapeHTML(r)}</span></li>`)
                  .join("")}
              </ul>`
        }
      </section>`;

    // 블록 2: 3분 신뢰 루틴 & 원터치 타이머
    const block2HTML = `
      <section class="card">
        <div class="mindset-block-head">
          <h3 class="mindset-block-title">⏱️ 3분 신뢰 루틴 (${checkedSet.size}/3)</h3>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="kicker-pill">🔥 연속 ${streak}일</span>
            <button type="button" class="pill-btn" data-mindset-edit-routines="1">
              ${state.mindsetEditingRoutines ? "취소" : "편집"}
            </button>
          </div>
        </div>
        ${
          missedYest && checkedSet.size < 3
            ? `<p class="routine-missed-banner">어제 루틴을 건너뛰었어요. 오늘 딱 3분만 다시 이어가요.</p>`
            : ""
        }
        ${
          state.mindsetEditingRoutines
            ? `<div class="inline-edit-stack">
                ${routineLabels
                  .map(
                    (lbl, i) =>
                      `<input type="text" class="inline-edit-input" data-routine-input="${i}" value="${escapeHTML(lbl)}" />`
                  )
                  .join("")}
                <div class="inline-edit-actions">
                  <button type="button" class="pill-btn saved" data-mindset-save-routines="1">저장</button>
                </div>
              </div>`
            : `<div class="routine-list">
                ${routineLabels
                  .map((lbl, idx) => {
                    const isChecked = checkedSet.has(idx);
                    const timerHTML =
                      idx === 0
                        ? `<div class="timer-bar">
                            <span class="timer-display" id="mindset-timer-display">${formatTimerMMSS(state.mindsetTimerSec)}</span>
                            <div class="timer-controls">
                              ${
                                state.mindsetTimerRunning
                                  ? `<button type="button" class="pill-btn" data-timer-action="pause">일시정지</button>`
                                  : `<button type="button" class="pill-btn saved" data-timer-action="start">${
                                      state.mindsetTimerSec < 180 && state.mindsetTimerSec > 0 ? "▶ 재개" : "▶ 3분 타이머"
                                    }</button>`
                              }
                              <button type="button" class="pill-btn" data-timer-action="reset">초기화</button>
                            </div>
                          </div>`
                        : "";
                    return `
                      <div class="routine-row ${isChecked ? "checked" : ""}">
                        <div class="routine-row-main" data-toggle-routine="${idx}" role="checkbox" aria-checked="${isChecked}" tabindex="0">
                          <span class="routine-check">${isChecked ? "✓" : ""}</span>
                          <span class="routine-label">${escapeHTML(lbl)}</span>
                        </div>
                        ${timerHTML}
                      </div>`;
                  })
                  .join("")}
              </div>`
        }
      </section>`;

    // 블록 3: 오늘의 매일 배달 카드 (mindset.json 연동)
    const card = state.mindsetCards[state.mindsetCardIndex] || null;
    const block3HTML = card
      ? `
      <section class="card">
        <div class="mindset-block-head">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="kicker-pill">${escapeHTML(card.theme)}</span>
            <span class="card-num">${escapeHTML(card.date)}</span>
          </div>
          ${
            state.mindsetCards.length > 1
              ? `<button type="button" class="pill-btn" data-mindset-next-card="1">🎲 다른 카드 보기</button>`
              : ""
          }
        </div>
        <h3 class="mindset-block-title" style="margin-bottom:8px;">💬 오늘의 진지충 탈출</h3>
        <p class="tiki-situation">${escapeHTML(card.tiki_taka.situation)}</p>
        <div class="tiki-box serious">
          <span class="tiki-box-label">❌ 진지충 답변</span>
          <p class="tiki-box-text">${escapeHTML(card.tiki_taka.serious_reply)}</p>
        </div>
        ${(card.tiki_taka.witty_replies || [])
          .map(
            (rep, i) => `
          <div class="tiki-box witty" data-copy-raw="${escapeHTML(rep)}">
            <span class="tiki-box-label">✅ 센스 받아치기 ${i + 1} (탭해서 복사)</span>
            <p class="tiki-box-text">${escapeHTML(rep)}</p>
          </div>`
          )
          .join("")}
        <p class="tiki-principle">💡 ${escapeHTML(card.tiki_taka.principle)}</p>
        <div class="warm-mission-box">
          <span class="takeaway-label">🌿 오늘의 다정 한 스푼</span>
          <p class="takeaway-text">${escapeHTML(card.warm_mission)}</p>
        </div>
        <p class="mindset-quote-line">✦ ${escapeHTML(card.mindset_quote)}</p>
      </section>`
      : `<section class="card"><div class="empty-state">오늘의 마인드셋 카드를 불러오는 중이에요.</div></section>`;

    // 블록 4: 비상 대처 치트키 (오프라인 즉시 열람 3탭 + 나만의 추가 메모)
    const sosReplayHTML = `
      <div class="sos-card-list">
        ${[
          "어 잠깐, 방금 엄청 재밌는 거였지? 내 귀가 놓쳤다, 한 번만 리플레이!",
          "표정 보니까 명대사 나온 것 같은데? 나도 웃고 싶으니까 천천히 한 번만 더 들려줘!",
          "방금 드립이었지? 나 웃을 준비 됐어, 3초 전으로 되감기 부탁!",
        ]
          .map(
            (line) =>
              `<button type="button" class="sos-line-btn" data-copy-raw="${escapeHTML(line)}">💬 ${escapeHTML(line)}</button>`
          )
          .join("")}
      </div>`;

    const sosDownHTML = `
      <div class="sos-card-list">
        <div class="sos-step-box">
          <span class="sos-step-title">1단계 · 침묵 0초 컷 (3초 안에 목소리 반 톤 올려 먼저 열기)</span>
          <button type="button" class="sos-line-btn" data-copy-raw="오늘 많이 힘들었지? 나한테 다 털어놔, 내가 들을 준비 딱 돼 있어!">“오늘 많이 힘들었지? 나한테 다 털어놔, 내가 들을 준비 딱 돼 있어!”</button>
          <button type="button" class="sos-line-btn" data-copy-raw="얼굴 보니까 오늘 배터리 완전 방전됐네. 편하게 앉아, 내가 마실 거 바로 챙겨올게.">“얼굴 보니까 오늘 배터리 완전 방전됐네. 편하게 앉아, 내가 마실 거 바로 챙겨올게.”</button>
        </div>
        <div class="sos-step-box">
          <span class="sos-step-title">2단계 · 적극 내 편 리액션 (취조·한숨 금지, 에너지 올리기)</span>
          <button type="button" class="sos-line-btn" data-copy-raw="헐, 그건 진짜 너무했다! 속상할 만하네. 내가 가서 대신 한마디 해주고 싶네 진짜.">“헐, 그건 진짜 너무했다! 속상할 만하네. 내가 가서 대신 한마디 해주고 싶네 진짜.”</button>
          <button type="button" class="sos-line-btn" data-copy-raw="고생 진짜 많았어, 오늘 하루 버틴 것만으로도 완전 대단한 건데?">“고생 진짜 많았어, 오늘 하루 버틴 것만으로도 완전 대단한 건데?”</button>
        </div>
        <div class="sos-step-box">
          <span class="sos-step-title">3단계 · 막히면 A/B 선택지 (침묵 대신 가벼운 행동 2개 제안)</span>
          <button type="button" class="sos-line-btn" data-copy-raw="지금 기분 풀리는 거 1번 달달한 거 사 먹기, 2번 맛있는 거 시켜놓고 쉬기. 골라봐, 내가 바로 움직일게!">“지금 기분 풀리는 거 1번 달달한 거 사 먹기, 2번 맛있는 거 시켜놓고 쉬기. 골라봐, 내가 바로 움직일게!”</button>
          <button type="button" class="sos-line-btn" data-copy-raw="잠깐 동네 한 바퀴 바람 쐬고 올까, 아니면 집에서 내가 어깨 좀 주물러줄까?">“잠깐 동네 한 바퀴 바람 쐬고 올까, 아니면 집에서 내가 어깨 좀 주물러줄까?”</button>
        </div>
      </div>`;

    const sosBrakeHTML = `
      <div>
        <div class="sos-brake-quote">“지금 카톡 한 줄로 물어보면 10초 걸리는데, 안 물어보고 결정하면 며칠이 깨진다.”</div>
        <ul class="mindset-rules-list">
          <li><span class="rule-num">1</span><span>이걸 내가 혼자 정해도 상대가 서운하지 않을까?</span></li>
          <li><span class="rule-num">2</span><span>10초만 먼저 물어보면 안 되는 일인가?</span></li>
          <li><span class="rule-num">3</span><span>지금 바로 사진 찍거나 카톡 한 줄 보냈나?</span></li>
        </ul>
      </div>`;

    const sosBody =
      state.mindsetSosTab === "replay"
        ? sosReplayHTML
        : state.mindsetSosTab === "down"
        ? sosDownHTML
        : sosBrakeHTML;

    const block4HTML = `
      <section class="card">
        <div class="mindset-block-head">
          <h3 class="mindset-block-title">🚨 비상 대처 치트키</h3>
          <span class="card-num">탭해서 바로 복사</span>
        </div>
        <div class="seg-tabs" role="tablist" aria-label="비상 대처 상황">
          <button type="button" class="seg-btn ${state.mindsetSosTab === "replay" ? "active" : ""}" data-sos-tab="replay">놓쳤을 때</button>
          <button type="button" class="seg-btn ${state.mindsetSosTab === "down" ? "active" : ""}" data-sos-tab="down">다운됐을 때</button>
          <button type="button" class="seg-btn ${state.mindsetSosTab === "brake" ? "active" : ""}" data-sos-tab="brake">결정 전</button>
        </div>
        ${sosBody}
        <div class="mindset-memo-wrap">
          <label for="mindset-custom-memo" class="takeaway-label" style="margin:0;">🔒 나만의 추가 메모 (이 기기 브라우저에만 저장)</label>
          <textarea
            id="mindset-custom-memo"
            class="mindset-memo-input"
            rows="3"
            placeholder="내 폰에서만 보고 싶은 개인 약속이나 나만의 멘트를 자유롭게 적어두세요."
          >${escapeHTML(state.mindsetState.customMemo || "")}</textarea>
          <div class="inline-edit-actions">
            <button type="button" class="pill-btn saved" data-mindset-save-memo="1">메모 저장</button>
          </div>
        </div>
      </section>`;

    body.innerHTML = `${block1HTML}${block2HTML}${block3HTML}${block4HTML}`;
  }

  /* ---------------- 탭 전환 & 이벤트 연결 ---------------- */

  // 하단 4개 탭 중 선택한 탭만 화면에 표시하고 스크롤을 맨 위로 올립니다.
  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      const isActive = panel.dataset.tab === tab;
      panel.hidden = !isActive;
      panel.classList.toggle("active", isActive);
    });
    document.querySelectorAll(".bottom-nav .nav-item").forEach((btn) => {
      const isActive = btn.dataset.tab === tab;
      btn.classList.toggle("active", isActive);
      if (isActive) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    updateReadProgressUI();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  // 현재 열려 있는 탭만 다시 그려 불필요한 화면 갱신을 줄입니다.
  function renderActiveTab() {
    if (state.activeTab === "today") renderToday();
    else if (state.activeTab === "buzz") renderBuzz();
    else if (state.activeTab === "picks") renderPicks();
    else if (state.activeTab === "radar") renderRadar();
    else if (state.activeTab === "study") renderStudy();
  }

  // 오늘 탭 카드의 스크랩 데이터를 종류별로 깔끔하게 조립합니다.
  function buildTodayScrapItem(kindKey, brief) {
    if (kindKey === "hero") {
      return {
        id: brief.hero_news.id,
        kind: "빅뉴스",
        title: brief.hero_news.title,
        subtitle: brief.hero_news.summary?.[0] || "",
        url: brief.hero_news.url,
      };
    }
    if (kindKey === "hot") {
      return {
        id: brief.hot_issue.id,
        kind: "핫이슈",
        title: brief.hot_issue.title,
        subtitle: brief.hot_issue.summary?.[0] || "",
        url: brief.hot_issue.url,
      };
    }
    if (kindKey === "term") {
      return {
        id: brief.term_of_day.id,
        kind: "#신조어",
        title: brief.term_of_day.term,
        subtitle: brief.term_of_day.analogy,
      };
    }
    if (kindKey === "pick") {
      return {
        id: brief.daily_pick.id,
        kind: brief.daily_pick.type === "prompt" ? "#프롬프트" : "#툴",
        title: brief.daily_pick.title,
        subtitle: brief.daily_pick.description,
        url: brief.daily_pick.url,
        copy_text: brief.daily_pick.copy_text || "",
      };
    }
    return null;
  }

  // 모든 버튼·입력창·키보드 이벤트를 한곳에서 등록합니다.
  function bindEvents() {
    // 하단 4개 탭 전환
    document.querySelectorAll(".bottom-nav .nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // 상단 과월호 날짜 선택
    document.getElementById("edition-select").addEventListener("change", (e) => {
      loadEdition(e.target.value).catch(() => showToast("해당 호수를 불러오지 못했어요"));
    });

    // 글자 크기 (가 / 가+) 토글
    document.getElementById("btn-font-toggle").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-font-scale") || "normal";
      const next = current === "large" ? "normal" : "large";
      applyFontScale(next);
      showToast(next === "large" ? "큰 글자로 키웠어요 (가+)" : "기본 글자 크기예요 (가)");
    });

    // 다크/라이트 모드 토글
    document.getElementById("btn-theme-toggle").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") || "light";
      applyTheme(current === "dark" ? "light" : "dark");
    });

    // 마인드셋 & 루틴 오버레이 열기/닫기
    document.getElementById("btn-mindset-open").addEventListener("click", openMindsetOverlay);
    document.getElementById("btn-close-mindset").addEventListener("click", closeMindsetOverlay);

    // 스크랩 서랍 열기 및 닫기 (버튼·배경·ESC 키)
    document.getElementById("btn-scrap-drawer").addEventListener("click", openScrapDrawer);
    document.getElementById("btn-close-drawer").addEventListener("click", closeScrapDrawer);
    document.getElementById("scrap-backdrop").addEventListener("click", closeScrapDrawer);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeScrapDrawer();
        closeMindsetOverlay();
      }
    });

    // 줍줍 검색 입력은 120ms 디바운스를 적용해 불필요한 반복 렌더링을 방지합니다.
    const handleSearchInput = debounce((value) => {
      state.picksQuery = value;
      renderPicks();
    }, 120);
    document.getElementById("picks-search").addEventListener("input", (e) => {
      handleSearchInput(e.target.value);
    });

    // 줍줍 태그 칩 필터
    document.getElementById("picks-chips").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn) return;
      state.picksTag = btn.dataset.tag;
      document.querySelectorAll("#picks-chips .chip").forEach((c) => {
        c.classList.toggle("active", c === btn);
      });
      renderPicks();
    });

    // 동적으로 그려지는 카드 내부 버튼은 이벤트 위임으로 한 번에 처리합니다.
    document.body.addEventListener("click", (e) => {
      const shareBtn = e.target.closest("[data-share-briefing]");
      if (shareBtn) {
        e.stopPropagation();
        handleCopy(shareBtn.getAttribute("data-share-briefing"), "브리핑 복사됨");
        return;
      }

      const copyBtn = e.target.closest("[data-copy-raw]");
      if (copyBtn) {
        e.stopPropagation();
        handleCopy(copyBtn.getAttribute("data-copy-raw"));
        return;
      }

      const removeBtn = e.target.closest("[data-remove-scrap]");
      if (removeBtn) {
        const id = removeBtn.getAttribute("data-remove-scrap");
        const found = state.scraps.find((s) => s.id === id);
        if (found) toggleScrap(found);
        return;
      }

      const readBtn = e.target.closest("[data-read-card]");
      if (readBtn) {
        e.stopPropagation();
        const cardKey = readBtn.getAttribute("data-read-card");
        markCardRead(state.currentDate, cardKey);
        renderToday();
        // 한 손 엄지 UX: 확인 직후 아직 읽지 않은 다음 카드(또는 하단 완료 영역)로 부드럽게 스크롤합니다.
        requestAnimationFrame(() => {
          const order = ["c1", "c2", "c3", "c4", "c5"];
          const currentIdx = order.indexOf(cardKey);
          const readSet = getReadSet(state.currentDate);
          const nextKey = order.slice(currentIdx + 1).find((k) => !readSet.has(k));
          const targetEl = nextKey
            ? document.querySelector(`[data-card-key="${nextKey}"]`)
            : document.getElementById("finish-card");
          if (targetEl) {
            targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        });
        return;
      }

      if (e.target.closest("#btn-complete-edition")) {
        markAllCardsRead(state.currentDate);
        return;
      }

      const scrapTarget = e.target.closest("[data-scrap-target]");
      if (scrapTarget && state.edition) {
        e.stopPropagation();
        const item = buildTodayScrapItem(
          scrapTarget.getAttribute("data-scrap-target"),
          state.edition.brief
        );
        if (item) toggleScrap(item);
        return;
      }

      const buzzBtn = e.target.closest("[data-scrap-buzz]");
      if (buzzBtn && state.edition) {
        const idx = Number(buzzBtn.getAttribute("data-scrap-buzz"));
        const item = state.edition.buzz?.[idx];
        if (item) {
          toggleScrap({
            id: item.id,
            kind: "불판",
            title: item.title,
            subtitle: item.context,
            url: item.url,
          });
        }
        return;
      }

      const pickBtn = e.target.closest("[data-scrap-pick-id]");
      if (pickBtn) {
        const id = pickBtn.getAttribute("data-scrap-pick-id");
        const item = state.picks.find((p) => p.id === id);
        if (item) {
          toggleScrap({
            id: item.id,
            kind: item.tag,
            title: item.title,
            subtitle: item.description,
            url: item.url || "",
            copy_text: item.copy_text || "",
          });
        }
        return;
      }

      // 신조어 카드 본문을 탭하면 회의실 실전 멘트를 펼치거나 접습니다.
      const flipCard = e.target.closest("#term-flip-card");
      if (flipCard && !e.target.closest("button") && !e.target.closest("a")) {
        state.termFlipped = !state.termFlipped;
        markCardRead(state.currentDate, "c3");
        renderToday();
        return;
      }

      // 누락된 호수 폴백 UI의 '다시 시도' / '최신 호수로 돌아가기' 버튼
      const retryBtn = e.target.closest("[data-retry-date]");
      if (retryBtn) {
        const targetDate = retryBtn.getAttribute("data-retry-date");
        editionCache.delete(targetDate);
        loadEdition(targetDate);
        return;
      }

      const jumpBtn = e.target.closest("[data-jump-date]");
      if (jumpBtn) {
        loadEdition(jumpBtn.getAttribute("data-jump-date"));
        return;
      }

      // 판도 탭의 모델 부문(메이저 빅테크 / 폐쇄망 오픈LLM) 전환
      const radarCatBtn = e.target.closest("[data-radar-cat]");
      if (radarCatBtn) {
        state.radarCategory = radarCatBtn.getAttribute("data-radar-cat");
        renderRadar();
        return;
      }

      // GitHub 급상승 저장소 아코디언 상세 요약 토글
      const repoToggleBtn = e.target.closest("[data-toggle-repo]");
      if (repoToggleBtn) {
        e.preventDefault();
        e.stopPropagation();
        const repoName = repoToggleBtn.getAttribute("data-toggle-repo");
        if (state.expandedRepos.has(repoName)) {
          state.expandedRepos.delete(repoName);
        } else {
          state.expandedRepos.add(repoName);
        }
        renderRadar();
        return;
      }

      // LLM 판도 비교 TOP 10 더보기 / 접기 토글
      const radarMoreBtn = e.target.closest("[data-toggle-radar-more]");
      if (radarMoreBtn) {
        const key = radarMoreBtn.getAttribute("data-toggle-radar-more");
        state.radarExpanded[key] = !state.radarExpanded[key];
        renderRadar();
        return;
      }

      // 폐쇄망 오픈LLM 퀵 필터 칩 전환
      const onpremFilterBtn = e.target.closest("[data-onprem-filter]");
      if (onpremFilterBtn) {
        state.onpremFilter = onpremFilterBtn.getAttribute("data-onprem-filter");
        state.radarExpanded.onprem = false;
        renderRadar();
        return;
      }

      // 5번 탭(독학): 카테고리 필터
      const studyCatBtn = e.target.closest("[data-study-cat]");
      if (studyCatBtn) {
        state.studyCategory = studyCatBtn.getAttribute("data-study-cat");
        state.studyCurrentId = null;
        renderStudy();
        return;
      }

      // 5번 탭(독학): 다른 썰 뽑기 / 다음 썰 뽑기
      const studyShuffleBtn = e.target.closest("[data-study-shuffle]");
      if (studyShuffleBtn) {
        const mode = studyShuffleBtn.getAttribute("data-study-shuffle");
        shuffleStudyEpisode(mode === "next");
        return;
      }

      // 5번 탭(독학): 1분 확인 퀴즈 선택
      const quizOptBtn = e.target.closest("[data-study-quiz-opt]");
      if (quizOptBtn) {
        const articleId = quizOptBtn.getAttribute("data-study-quiz-id");
        const optIdx = Number(quizOptBtn.getAttribute("data-study-quiz-opt"));
        state.studyState.quizAnswers = state.studyState.quizAnswers || {};
        state.studyState.quizAnswers[articleId] = optIdx;
        saveStudyState();
        renderStudy();
        return;
      }

      // 5번 탭(독학): 완독 체크 토글
      const studyReadBtn = e.target.closest("[data-study-toggle-read]");
      if (studyReadBtn) {
        const articleId = studyReadBtn.getAttribute("data-study-toggle-read");
        const readSet = getStudyReadSet();
        if (readSet.has(articleId)) {
          readSet.delete(articleId);
        } else {
          readSet.add(articleId);
          showToast("독학 1편 완독 완료 ☕");
        }
        state.studyState.readIds = Array.from(readSet);
        saveStudyState();
        renderStudy();
        return;
      }

      // 5번 탭(독학): 전체 목록 서랍 토글
      if (e.target.closest("[data-study-toggle-list]")) {
        state.studyListOpen = !state.studyListOpen;
        renderStudy();
        return;
      }

      // 오늘 탭 슬림 바에서 마인드셋 오버레이 열기
      if (e.target.closest("[data-open-mindset]")) {
        openMindsetOverlay();
        return;
      }

      // 마인드셋 블록 1: 절대 금지선 인라인 편집/저장/기본값
      if (e.target.closest("[data-mindset-edit-rules]")) {
        state.mindsetEditingRules = !state.mindsetEditingRules;
        renderMindsetOverlay();
        return;
      }
      if (e.target.closest("[data-mindset-reset-rules]")) {
        state.mindsetState.rules = [...DEFAULT_MINDSET_RULES];
        state.mindsetEditingRules = false;
        saveMindsetState();
        renderMindsetOverlay();
        showToast("기본 문구로 복원했어요");
        return;
      }
      if (e.target.closest("[data-mindset-save-rules]")) {
        const inputs = Array.from(document.querySelectorAll("[data-rule-input]"));
        const next = inputs.map((el, i) => el.value.trim() || DEFAULT_MINDSET_RULES[i]);
        state.mindsetState.rules = next;
        state.mindsetEditingRules = false;
        saveMindsetState();
        renderMindsetOverlay();
        showToast("나의 금지선을 저장했어요");
        return;
      }

      // 마인드셋 블록 2: 루틴 항목 편집/저장, 체크 토글, 3분 타이머
      if (e.target.closest("[data-mindset-edit-routines]")) {
        state.mindsetEditingRoutines = !state.mindsetEditingRoutines;
        renderMindsetOverlay();
        return;
      }
      if (e.target.closest("[data-mindset-save-routines]")) {
        const inputs = Array.from(document.querySelectorAll("[data-routine-input]"));
        state.mindsetState.routineLabels = inputs.map((el, i) => el.value.trim() || DEFAULT_ROUTINE_LABELS[i]);
        state.mindsetEditingRoutines = false;
        saveMindsetState();
        renderMindsetOverlay();
        showToast("루틴 항목을 저장했어요");
        return;
      }
      const routineToggle = e.target.closest("[data-toggle-routine]");
      if (routineToggle) {
        const idx = Number(routineToggle.getAttribute("data-toggle-routine"));
        const checked = getTodayRoutineChecked().has(idx);
        setRoutineItemChecked(idx, !checked);
        renderMindsetOverlay();
        if (state.activeTab === "today") renderToday();
        return;
      }
      const timerAction = e.target.closest("[data-timer-action]");
      if (timerAction) {
        const act = timerAction.getAttribute("data-timer-action");
        if (act === "start") startMindsetTimer();
        else if (act === "pause") pauseMindsetTimer();
        else if (act === "reset") resetMindsetTimer();
        return;
      }

      // 마인드셋 블록 3: 다른 배달 카드 순환
      if (e.target.closest("[data-mindset-next-card]")) {
        if (state.mindsetCards.length > 1) {
          state.mindsetCardIndex = (state.mindsetCardIndex + 1) % state.mindsetCards.length;
          renderMindsetOverlay();
        }
        return;
      }

      // 마인드셋 블록 4: 비상 치트키 3탭 전환 및 개인 메모 저장
      const sosTabBtn = e.target.closest("[data-sos-tab]");
      if (sosTabBtn) {
        state.mindsetSosTab = sosTabBtn.getAttribute("data-sos-tab");
        renderMindsetOverlay();
        return;
      }
      if (e.target.closest("[data-mindset-save-memo]")) {
        const ta = document.getElementById("mindset-custom-memo");
        if (ta) {
          state.mindsetState.customMemo = ta.value;
          saveMindsetState();
          showToast("나만의 메모를 이 기기에 저장했어요");
        }
        return;
      }

      // 5번 탭(독학): 전체 목록에서 특정 에피소드 선택
      const studySelectBtn = e.target.closest("[data-study-select]");
      if (studySelectBtn) {
        state.studyCurrentId = studySelectBtn.getAttribute("data-study-select");
        state.studyListOpen = false;
        renderStudy();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  }

  /* ---------------- 앱 최초 구동 ---------------- */

  // 초기 데이터를 병렬로 불러오며, 일부 파일이 누락되어도 나머지 탭이 정상 동작하도록 보호합니다.
  async function init() {
    initTheme();
    initFontScale();
    updateScrapBadge();
    bindEvents();

    const feed = document.getElementById("today-feed");
    if (feed) feed.innerHTML = renderSkeleton(3);

    const [datesRes, picksRes, radarRes, studyRes, mindsetRes] = await Promise.allSettled([
      fetchJSON("./data/index.json"),
      fetchJSON("./data/picks.json"),
      fetchJSON("./data/radar.json"),
      fetchJSON("./data/study.json"),
      fetchJSON("./data/mindset.json"),
    ]);

    if (mindsetRes.status === "fulfilled") {
      const mData = mindsetRes.value;
      state.mindsetCards = Array.isArray(mData) ? mData : mData.items || [];
    } else {
      state.mindsetCards = [];
    }

    if (picksRes.status === "fulfilled") {
      const picksData = picksRes.value;
      state.picks = Array.isArray(picksData) ? picksData : picksData.items || [];
    } else {
      state.picks = [];
    }
    renderPicks();

    if (radarRes.status === "fulfilled") {
      state.radar = radarRes.value;
      renderRadar();
    } else {
      const radarEl = document.getElementById("radar-content");
      if (radarEl) {
        radarEl.innerHTML = `<div class="empty-state">주간 판도 데이터를 불러오지 못했어요.</div>`;
      }
    }

    if (studyRes.status === "fulfilled") {
      const studyData = studyRes.value;
      state.studyItems = Array.isArray(studyData) ? studyData : studyData.items || [];
      renderStudy();
    } else {
      state.studyItems = [];
      renderStudy();
    }

    if (datesRes.status === "fulfilled" && Array.isArray(datesRes.value) && datesRes.value.length > 0) {
      state.dates = datesRes.value;
      const select = document.getElementById("edition-select");
      select.innerHTML = state.dates
        .map((d) => `<option value="${escapeHTML(d)}">${escapeHTML(formatDateLabel(d))}</option>`)
        .join("");
      await loadEdition(state.dates[0]);
    } else if (feed) {
      feed.innerHTML = `<div class="empty-state">발행된 호수 목록을 불러오지 못했습니다.<br/>네트워크 상태를 확인하거나 잠시 후 새로고침해 주세요.</div>`;
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
