import BrewMapRuntime from './components/BrewMapRuntime';
import '../src/explore.css';
import { accountsEnabled } from '../src/features.js';
import { newCafeReportUrl, reportFormUrl } from '../src/report-form.js';
import { cafeRowHtml, tagSorter, TAGS } from '../src/cafe-row.js';
import { sortCafes } from '../src/cafe-order.js';
import catalog from '../data/public-cafes.json';

const accountOnly = accountsEnabled ? '' : ' hidden';
// 계정 기능을 켜면 앱 안의 제보를 쓰므로 설문 링크를 숨긴다.
const surveyOnly = accountsEnabled ? ' hidden' : '';

// 프로그램과 최신 목록을 받는 동안 볼 수 있게 첫 카페들을 미리 넣는다. 최신 목록이 오면 explore.js 가 모두 바꾼다.
const tagLabels = new Map(TAGS);
const orderedTags = tagSorter(catalog);
const firstRows = sortCafes(catalog)
  .slice(0, 20)
  .map((c) => cafeRowHtml({ ...c, tags: orderedTags(c).map((t) => tagLabels.get(t) || t) }))
  .join('');

// 프로그램을 기다리지 않고 카페 목록을 요청한다. 시간 제한은 프로그램이 온 뒤 main.js 가 잰다.
const earlyCafes = `<script>window.earlyCafes = fetch('/api/cafes', { cache: 'no-cache' }).then(async (r) => new Response(await r.blob(), r))
window.earlyCafes.catch(() => {})</script>`;

const publicShell = earlyCafes + String.raw`<svg aria-hidden="true" style="display:none"><symbol id="glyph-bookmark" viewBox="0 0 24 24" fill="none"><path d='m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z'/></symbol><symbol id="glyph-check" viewBox="0 0 24 24" fill="none"><path d='M20 6 9 17l-5-5'/></symbol><symbol id="glyph-check-circle" viewBox="0 0 24 24" fill="none"><circle cx='12' cy='12' r='10'/><path d='m9 12 2 2 4-4'/></symbol><symbol id="glyph-coffee" viewBox="0 0 24 24" fill="none"><path d='M10 2v2'/><path d='M14 2v2'/><path d='M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1'/><path d='M6 2v2'/></symbol><symbol id="glyph-left" viewBox="0 0 24 24" fill="none"><path d='m15 18-6-6 6-6'/></symbol><symbol id="glyph-pencil" viewBox="0 0 24 24" fill="none"><path d='M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z'/><path d='m15 5 4 4'/></symbol><symbol id="glyph-rotate-ccw" viewBox="0 0 24 24" fill="none"><path d='M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8'/><path d='M3 3v5h5'/></symbol><symbol id="glyph-search" viewBox="0 0 24 24" fill="none"><path d='m21 21-4.34-4.34'/><circle cx='11' cy='11' r='8'/></symbol><symbol id="glyph-share" viewBox="0 0 24 24" fill="none"><circle cx='18' cy='5' r='3'/><circle cx='6' cy='12' r='3'/><circle cx='18' cy='19' r='3'/><path d='m8.6 13.5 6.8 4'/><path d='m15.4 6.5-6.8 4'/></symbol><symbol id="glyph-target" viewBox="0 0 24 24" fill="none"><circle cx='12' cy='12' r='10'/><circle cx='12' cy='12' r='6'/><circle cx='12' cy='12' r='2'/></symbol><symbol id="glyph-x" viewBox="0 0 24 24" fill="none"><path d='M18 6 6 18'/><path d='m6 6 12 12'/></symbol></svg>
<div class="shell" id="shell" inert>
<script>if (/[?&]cafe=[^&]/.test(location.search)) document.getElementById('shell').classList.add('has-detail')</script>
<div class="main-col">
<header class="top">
<div class="title-line">
<h1 class="app-title"><svg class="app-mark" width="26" height="26" viewBox="0 0 1024 1024" aria-hidden="true"><circle cx="512" cy="512" r="512" fill="#2D1B12"/><circle cx="512" cy="512" r="430" fill="#D96B2B"/><g transform="translate(512 384) scale(1.4) translate(-467.5 -426)"><path fill="#F8EBD2" d="M467.5 263C366 263 284 343 284 441C284 520 332 573 375 630C410 676 440 716 462.5 763Q467.5 771 472.5 763C495 716 525 676 560 630C603 573 651 520 651 441C651 343 569 263 467.5 263Z"/><circle cx="467.5" cy="426" r="71" fill="#2D1B12"/></g></svg>브루맵<span style="font-size:13px;font-weight:500;color:var(--quiet);margin-left:6px;letter-spacing:-0.01em">커피 지도</span></h1>
<p class="count-line" id="count-line" aria-live="polite">불러오는 중</p>
<a class="top-report" id="top-report" href="${reportFormUrl}" target="_blank" rel="noopener noreferrer" aria-label="제보 (Google 설문, 새 탭)"${surveyOnly}>+ 제보</a>
<details class="account-menu"${accountOnly}>
<summary>계정</summary>
<div class="account-panel">
<span id="scope"></span>
<a href="/login" data-login-nav>로그인</a>
<button data-logout-action hidden>로그아웃</button>
<button data-new-report>정보 제보</button>
<button id="merge" hidden>이 기기의 기록 가져오기</button>
<p id="sync-status" role="status"></p></div>
</details>
</div>
<p style="margin:2px 0 10px;font-size:13px;color:var(--quiet);letter-spacing:-0.01em">마시고 싶은 커피로 카페를 찾고, 다녀온 곳을 기록하세요.</p>
<p id="load-state" role="status">카페를 불러오는 중입니다.</p>
<div class="search-line">
<div class="search-field" id="search-field">
<svg class="glyph search-glyph" aria-hidden="true"><use href="#glyph-search"></use></svg>
<input id="search" type="search" placeholder="카페명·지역·메뉴" aria-label="카페명, 주소, 지역, 메뉴로 검색" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" />
<button id="search-clear" class="search-clear" type="button" aria-label="검색어 지우기" hidden><svg class="glyph" aria-hidden="true"><use href="#glyph-x"></use></svg></button>
</div>
<button id="near-btn" class="near-btn" type="button" aria-pressed="false"><svg class="glyph" aria-hidden="true"><use href="#glyph-target"></use></svg><span>가까운 순</span></button>
</div>
<div id="quick-chips" style="display:flex;align-items:center;gap:6px;overflow-x:auto;scrollbar-width:none" aria-label="추천 검색">
<span style="white-space:nowrap;font-size:11px;color:var(--quiet)">추천 검색</span>
</div>
<button class="quick-open" id="quick-open" type="button" aria-haspopup="dialog">3문항 빠른 추천 <span aria-hidden="true">→</span></button>
<div class="loc-line">
<p class="loc-note" id="loc-note" role="status" aria-live="polite" hidden></p>
<button class="chip" id="loc-area" type="button" aria-haspopup="dialog" hidden>지역 고르기</button>
</div>
</header>
<nav class="tabs" id="tabs" aria-label="카페 보기">
<button class="tab is-on" type="button" data-tab="all" aria-pressed="true">전체</button>
<button class="tab" type="button" id="saved" data-tab="saved" aria-pressed="false">저장</button>
<button class="tab" type="button" data-tab="visit" aria-pressed="false">방문</button>
<button class="tab" type="button" data-tab="unvisited" aria-pressed="false">미방문</button>
</nav>
<details class="records-file" id="records-file" hidden>
<summary>기록을 파일로 보관하고 옮기기</summary>
<div class="records-file-body">
<p>저장한 카페, 방문일, 메모를 파일로 받아 두고, 다른 기기나 브라우저에서 불러올 수 있어요.</p>
<p>파일에는 메모가 그대로 들어 있어요. 공용 PC에서는 받은 파일을 지워 주세요.</p>
<div class="records-file-actions">
<button class="btn-soft" id="records-export" type="button">파일로 저장</button>
<button class="btn-soft" id="records-import" type="button">파일 불러오기</button>
<input id="records-input" type="file" accept=".json,application/json" aria-label="불러올 기록 파일" hidden />
</div>
<p id="records-file-status" role="status"></p>
</div>
</details>
<script>if (/[?&](city|area)=/.test(location.search)) document.head.insertAdjacentHTML('beforeend', '<style>#shell[inert] .filter-line:has(> #area-row:empty){display:grid}#shell[inert] #reset-row{display:block!important;height:44px;visibility:hidden}</style>')
if (/[?&]tab=(saved|visit)|#saved$/.test(location.search + location.hash)) document.head.insertAdjacentHTML('beforeend', '<style>#shell[inert] #records-file{display:block!important;visibility:hidden}</style>')</script>
<section class="filters" aria-label="필터">
<div class="filter-line"><span class="filter-label">도시</span><div class="chip-row" id="city-row" role="group" aria-label="도시 필터"></div></div>
<div class="filter-line">
<span class="filter-label" aria-hidden="true">지역</span>
<div class="chip-row" id="area-row" role="group" aria-label="지역 필터"></div>
</div>
<div class="filter-line">
<span class="filter-label" aria-hidden="true">커피</span>
<div class="chip-row" id="tag-row" role="group" aria-label="커피·조건 필터"></div>
</div>
<div class="reset-row" id="reset-row" hidden>
<button id="reset-btn" class="reset-btn" type="button"><svg class="glyph" aria-hidden="true"><use href="#glyph-rotate-ccw"></use></svg><span>필터 초기화</span></button>
</div>
</section>
<section class="card dist-card" id="map" aria-label="지역 분포">
<div class="dist-head">
<h2 class="dist-title" tabindex="-1">카페 분포</h2>
<div class="legend" aria-hidden="true">
<span class="legend-item"><i class="lg-dot lg-visit"></i>방문</span>
<span class="legend-item"><i class="lg-dot lg-saved"></i>저장</span>
<span class="legend-item"><i class="lg-dot lg-all"></i>일반</span>
</div>
</div>
<div class="dist-body">
<div class="dist-map-wrap" id="dist-map-wrap">
<svg id="dist-svg" class="dist-svg" role="img" aria-label="카페 위치 분포 지도 (확대·축소·이동 가능)" preserveAspectRatio="xMidYMid meet"></svg>
<div class="map-ctrl-top">
<button class="map-icon-btn" id="map-expand-btn" type="button" aria-label="지도 크게 보기" aria-pressed="false">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline>
<line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line>
</svg>
</button>
</div>
<button type="button" class="map-btn" id="map-back" hidden>← 전국</button>
<div class="map-note" id="map-note" hidden>
<p id="map-note-text" role="status"></p>
<button class="chip" id="map-note-area" type="button" aria-haspopup="dialog">지역 고르기</button>
</div>
<span class="credit" id="geo-credit"><a target="_blank" rel="noopener noreferrer" href="https://www.geoboundaries.org/">© geoBoundaries</a><span id="district-credit" hidden> · citypopulation.de · <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener noreferrer">CC BY 3.0</a> · 서울 구 <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">©&nbsp;OpenStreetMap</a></span> · 경계 단순화</span>
<span class="credit" id="map-credit" hidden><a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> · <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a></span>
<span class="map-zoom-badge" id="map-zoom-badge" hidden>1.0x</span>
<div class="map-ctrl" role="group" aria-label="지도 확대 축소">
<button class="map-btn map-btn-reset" id="map-zoom-reset" type="button" aria-label="지도 초기화" hidden>초기화</button>
<button class="map-icon-btn" id="map-locate-btn" type="button" aria-label="내 위치로 이동">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<circle cx="12" cy="12" r="3"></circle>
<path d="M12 2v3M12 19v3M2 12h3M19 12h3"></path>
<circle cx="12" cy="12" r="7"></circle>
</svg>
</button>
<div class="map-zoom-pill">
<button class="map-btn" id="map-zoom-in" type="button" aria-label="지도 확대">+</button>
<button class="map-btn" id="map-zoom-out" type="button" aria-label="지도 축소">−</button>
</div>
</div>
</div>
<div class="dist-preview" id="dist-preview" hidden aria-live="polite">
<div class="dist-preview-head">
<strong class="dist-preview-title" id="dp-title"></strong>
<button class="dist-preview-close" id="dp-close" type="button" aria-label="미리보기 닫기">×</button>
</div>
<p class="dist-preview-meta" id="dp-meta"></p>
<div class="dist-preview-tags" id="dp-tags"></div>
<div class="dist-preview-foot">
<span class="dist-preview-meta" id="dp-status"></span>
<button class="dist-preview-btn" id="dp-open" type="button">상세 보기</button>
</div>
</div>
<div class="dist-side">
<p id="tile-status" hidden role="status">일부 도로 정보를 불러오지 못했어요. 카페 위치는 확인할 수 있어요.</p>
<p class="dist-lead" id="dist-lead"></p>
<p class="dist-cap" id="map-caption"></p>
<p class="dist-match" id="dist-match"></p>
</div>
</div>
</section>
<p class="result-count" id="result-count" tabindex="-1" data-result-count aria-live="polite"></p>
<section class="pick" id="pick" aria-labelledby="pick-title" hidden>
<p class="pick-answers" id="pick-answers"></p>
<h2 class="pick-title" id="pick-title" tabindex="-1"></h2>
<p class="pick-how" id="pick-how"></p>
<div class="pick-actions">
<button class="chip" id="pick-all" type="button"></button>
<button class="chip" id="pick-again" type="button" aria-haspopup="dialog">다시 고르기</button>
</div>
</section>
<section class="card list-card" id="cafes" aria-label="카페 목록">
<div id="list">${firstRows}</div>
<script>if (/[?&](q|city|area|coffee|tab)=/.test(location.search) || location.hash === '#saved') document.getElementById('list').textContent = ''</script>
</section>
<p class="empty" id="empty" hidden></p><button class="chip" id="more" hidden>더 보기</button>
<div id="empty-report-wrap" style="text-align:center;margin-top:10px" hidden>
<button class="link-btn" data-new-report${accountOnly}>새 카페 제보하기</button>
<div${surveyOnly}>
<a class="link-btn report-link" id="empty-report" href="${newCafeReportUrl.replaceAll('&', '&amp;')}" target="_blank" rel="noopener noreferrer" aria-label="새 카페 제보하기 (Google 설문, 새 탭)">새 카페 제보하기</a>
<p class="report-note">Google 설문이 새 탭에서 열려요.</p>
</div>
</div>

<section data-auth-workspace hidden><article class="panel report-panel" id="report">
      <p class="eyebrow">정보 제보</p>
      <h2>카페 추가·수정 요청</h2>
      <p>새 카페나 달라진 정보를 알려 주세요. 확인 후 반영합니다.</p>
      <form class="report-form" data-report-form>
        <label>카페<select data-report-cafe></select></label>
        <label>제보 유형<select data-report-type><option value="update">수정</option><option value="add">추가</option><option value="delete">삭제</option><option value="closed">폐업</option><option value="menu_change">메뉴 변경</option></select></label>
        <label>제보 내용<textarea data-report-detail maxlength="2000" rows="4" placeholder="예: 디카페인 메뉴가 없어졌습니다." required></textarea></label>
        <button type="submit">정보 제보하기</button>
        <p class="form-status" data-report-status aria-live="polite"></p>
      </form>
    </article></section>
</div>
<aside class="detail" id="detail" hidden aria-label="카페 상세">
<div class="detail-head">
<div class="detail-title-wrap">
<h2 class="detail-name" id="d-name" tabindex="-1"></h2>
<p class="detail-sub" id="d-sub"></p>
</div>
<button class="icon-btn" id="d-close" type="button" aria-label="상세 닫기"><svg class="glyph" aria-hidden="true"><use href="#glyph-x"></use></svg></button>
</div>
<div class="detail-body">
<p class="detail-address" id="d-address"></p>
<p class="detail-facts" id="d-facts"></p>
<details class="how-verified" id="d-how">
<summary>어떻게 확인했나요?</summary>
<ul>
<li>브루맵 운영자가 모은 자료로 상호, 주소, 커피 정보를 정리했어요.</li>
<li>「메뉴 확인」은 화면에 나온 커피 정보가 브루맵 자료에 있다는 뜻이에요. 매장의 전체 메뉴는 아니에요.</li>
<li>「운영자 확인」은 카페 사장님이 아니라 브루맵이 확인했다는 뜻이에요.</li>
<li>날짜는 자료를 정리한 날이고, 매장을 방문한 날이 아니에요.</li>
<li>정보가 틀리거나 바뀌었을 수 있으니, 가기 전에 지도나 매장에서 영업 여부와 메뉴를 확인해 주세요.</li>
</ul>
</details>
<div class="map-frame" id="d-map">
<div class="detail-tiles" aria-hidden="true"></div>
<img class="detail-marker" src="/assets/brewmap-detail-pin.svg" width="36" height="48" alt="카페 위치" />
<a class="credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>
<span role="status" hidden>위치 미리보기를 불러오지 못했습니다. 아래 외부 지도에서 확인하세요.</span>
</div>
<h3 class="block-label">외부 지도에서 찾기</h3>
<div class="map-links" id="d-map-links">

<a class="link-btn" target="_blank" rel="noopener noreferrer"></a>
<a class="link-btn" target="_blank" rel="noopener noreferrer"></a>
<a class="link-btn" target="_blank" rel="noopener noreferrer"></a>
</div>
<section class="d-block">
<h3 class="block-label">커피 메뉴와 특징</h3>
<div class="tag-wrap" id="d-tags"></div>
</section>
<div class="detail-actions">
<button class="btn-toggle" id="d-save" type="button" aria-pressed="false">
<svg class="glyph" aria-hidden="true"><use href="#glyph-bookmark"></use></svg><span id="d-save-label">저장</span>
</button>
<button class="btn-toggle" id="d-share" type="button">
<svg class="glyph" aria-hidden="true"><use href="#glyph-share"></use></svg>공유
</button>
</div>
<p id="share-status" role="status"></p>
<input class="share-url" id="share-url" type="text" readonly aria-label="공유할 주소" hidden />
<p id="record-scope"></p><p id="record-status" role="status"></p>
<section class="d-block">
<h3 class="block-label">방문 도장</h3>
<button class="btn-stamp" id="d-visit" type="button" aria-pressed="false">
<svg class="glyph" aria-hidden="true"><use href="#glyph-check-circle"></use></svg><span id="d-visit-label">방문 도장 찍기</span>
</button>
<div class="date-field">
<label class="date-label" for="d-date">방문일</label>
<input id="d-date" type="date" />
</div>
</section>
<section class="d-block">
<label class="block-label" for="d-memo">나만의 메모</label>
<textarea maxlength="2000" class="memo-input" id="d-memo" rows="3" placeholder="맛, 자리, 재방문할 이유 등을 적어 두세요"></textarea>
<div class="memo-row">
<button class="btn-soft" id="d-memo-save" type="button">메모 저장</button>
<span class="memo-status" id="d-memo-status" role="status"></span>
</div>
<div${accountOnly} style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:8px">
<span style="font-size:12px;color:var(--quiet)">주소나 메뉴가 달라졌나요?</span>
<button id="report-this">정보 수정 요청</button>
</div>
</section>
<section class="d-block" id="d-report" aria-labelledby="d-report-title"${surveyOnly}>
<h3 class="block-label" id="d-report-title">틀린 정보가 있나요?</h3>
<a class="link-btn report-link" id="d-report-link" target="_blank" rel="noopener noreferrer">폐업·메뉴 수정 제보</a>
<p class="report-note">Google 설문이 새 탭에서 열려요. 카페 이름과 주소를 미리 채워 드려요.</p>
</section>
<section class="d-block" id="d-nearby" aria-labelledby="d-nearby-title" hidden>
<h3 class="block-label" id="d-nearby-title">근처 카페 · 직선거리</h3>
<ul class="nearby-list" id="d-nearby-list"></ul>
</section>
</div>
</aside>
</div>
<div class="backdrop" id="backdrop" hidden></div>
<dialog class="quick" id="quick" aria-labelledby="quick-title">
<div class="quick-body">
<div class="quick-head">
<button class="icon-btn" id="quick-prev" type="button" aria-label="이전 질문"><svg class="glyph" aria-hidden="true"><use href="#glyph-left"></use></svg></button>
<p class="quick-step" id="quick-step"></p>
<button class="icon-btn" id="quick-close" type="button" aria-label="닫기"><svg class="glyph" aria-hidden="true"><use href="#glyph-x"></use></svg></button>
</div>
<h2 class="quick-title" id="quick-title" tabindex="-1" aria-describedby="quick-step quick-hint"></h2>
<p class="quick-hint" id="quick-hint"></p>
<div id="quick-options"></div>
<div class="quick-actions" id="quick-actions">
<button class="btn-soft" id="quick-again" type="button">다시 고르기</button>
<button class="btn-soft quick-map" id="quick-map" type="button">지도에서 보기</button>
</div>
</div>
</dialog>`;

export default function Page() {
  return <>
    <main id="home" dangerouslySetInnerHTML={{ __html: publicShell }} />
    <BrewMapRuntime />
  </>;
}
