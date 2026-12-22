import '../../src/styles.css';
import '../../src/retro-desktop.css';
import BrewMapRuntime from '../components/BrewMapRuntime';

export const metadata = {
  title: '브루맵 운영 도구',
  description: '브루맵 카페 데이터, 제보, 태그, CSV, 공개 콘텐츠를 관리하는 운영 화면',
};

const adminShell = String.raw`<main class="app-shell admin-shell">
  <div class="top-layer">
    <nav class="top-nav" aria-label="브루맵 운영 메뉴">
      <a class="brand" href="/#home" aria-label="브루맵 공개 화면으로 이동"><img class="brand-mark" src="/assets/brewmap-brand-icon.svg" alt="" width="38" height="38" /><span>브루맵 운영 도구</span></a>
      <div class="nav-actions">
        <a href="/#home">공개 화면</a><a href="#admin-reports">제보 검토</a><a href="#admin-cafes">카페 관리</a><a href="#admin-content">콘텐츠 관리</a><a href="#admin-imports">CSV 가져오기</a>
      </div>
    </nav>
  </div>

  <section class="admin-gate" aria-label="운영 도구 접근 안내">
    <p class="eyebrow">운영자 전용</p>
    <h1>카페 데이터와 공개 콘텐츠를 분리된 화면에서 관리합니다</h1>
    <p>Server session and admin role are required before operating this console.</p>
    <p class="form-status admin-auth-status" data-admin-auth-status aria-live="polite">Checking admin session...</p>
  </section>

  <section class="ops-grid admin-review-grid" id="admin-reports">
    <article class="panel admin-panel">
      <p class="eyebrow">제보 검토</p>
      <h2>운영 검토 대기열</h2>
      <div class="admin-summary">
        <span><strong data-admin-pending-count>0건</strong> 대기</span>
        <span><strong data-admin-cafe-count>0개</strong> 카페</span>
        <span><strong data-admin-tag-count>0개</strong> 태그</span>
      </div>
      <ul data-admin-queue></ul>
    </article>
  </section>

  <section class="admin-workspace" id="admin-cafes" aria-label="브루맵 운영 도구">
    <div class="section-heading"><p class="eyebrow">운영 콘솔</p><h2>카페 · 태그 · 제보 · CSV 관리</h2><p>카페, 태그, CSV 변경은 이 화면에만 반영됩니다. 운영 DB에는 저장되지 않으며 새로고침하면 사라집니다.</p></div>
    <div class="admin-grid">
      <article class="admin-tool admin-cafe-tool">
        <div class="tool-heading"><p class="eyebrow">카페 관리</p><h3>기본 정보 편집</h3></div>
        <form class="admin-form" data-admin-cafe-form>
          <div class="form-pair"><label>ID<input data-admin-cafe-id placeholder="jeonpo-new-brew" required /></label><label>상태<select data-admin-cafe-status><option value="active">운영중</option><option value="closed">폐업</option><option value="hidden">숨김</option></select></label></div>
          <div class="form-pair"><label>카페명<input data-admin-cafe-name required /></label><label>도시<select data-admin-cafe-city><option value="부산">부산</option><option value="서울">서울</option></select></label></div>
          <label>권역<input data-admin-cafe-area placeholder="전포" required /></label>
          <label>주소<input data-admin-cafe-address required /></label>
          <div class="form-pair"><label>위도<input data-admin-cafe-latitude inputmode="decimal" placeholder="35.1549000" required /></label><label>경도<input data-admin-cafe-longitude inputmode="decimal" placeholder="129.0632000" required /></label></div>
          <div class="form-pair"><label>신뢰도<select data-admin-cafe-confidence><option value="A">A 등급</option><option value="B">B 등급</option><option value="C">C 등급</option><option value="D">D 등급</option><option value="X">검증 필요</option></select></label><label>검증 출처<select data-admin-cafe-source><option value="admin_verified">관리자 확인</option><option value="owner_verified">사장님 확인</option><option value="user_report">사용자 제보</option><option value="menu_photo">메뉴 사진</option></select></label></div>
          <label>최근 확인일<input data-admin-cafe-verified-at type="date" /></label>
          <div class="capability-checklist" data-admin-cafe-capabilities></div>
          <div class="form-pair"><label>네이버 지도<input data-admin-cafe-naver placeholder="#" /></label><label>카카오맵<input data-admin-cafe-kakao placeholder="#" /></label></div>
          <label>Google Maps<input data-admin-cafe-google placeholder="#" /></label>
          <div class="form-actions"><button type="submit">저장</button><button type="button" data-admin-cafe-new>새 카페</button><button type="button" class="danger-button" data-admin-cafe-delete>선택 카페 삭제</button></div>
          <p class="form-status" data-admin-cafe-status-text aria-live="polite"></p>
        </form>
      </article>

      <article class="admin-tool admin-list-tool">
        <div class="tool-heading"><p class="eyebrow">카페 목록</p><h3>운영 데이터</h3></div>
        <div class="admin-table" data-admin-cafe-list></div>
      </article>

      <article class="admin-tool admin-tag-tool">
        <div class="tool-heading"><p class="eyebrow">태그 관리</p><h3>커피 태그</h3></div>
        <form class="admin-form" data-admin-tag-form>
          <label>태그 ID<input data-admin-tag-key placeholder="batch_brew" required /></label>
          <label>라벨<input data-admin-tag-label placeholder="배치브루" required /></label>
          <label>그룹<input data-admin-tag-group placeholder="추출" required /></label>
          <label class="check-line"><input data-admin-tag-mvp type="checkbox" /> 공개 필터</label>
          <div class="form-actions"><button type="submit">태그 저장</button><button type="button" data-admin-tag-new>새 태그</button></div>
          <p class="form-status" data-admin-tag-status aria-live="polite"></p>
        </form>
        <div class="tag-admin-list" data-admin-tag-list></div>
      </article>

      <article class="admin-tool admin-csv-tool" id="admin-imports">
        <div class="tool-heading"><p class="eyebrow">CSV 가져오기</p><h3>검증 결과 미리보기</h3></div>
        <textarea data-csv-input rows="10" spellcheck="false" placeholder="id,name,city,area,address,latitude,longitude,capabilities,confidence,verification_source,verified_at,naver_map_url,kakao_map_url,google_map_url"></textarea>
        <div class="form-actions"><button type="button" data-csv-sample>샘플 불러오기</button><button type="button" data-csv-validate>변경 미리보기</button><button type="button" data-csv-import disabled>검증 결과 반영</button></div>
        <p class="form-status" data-csv-summary aria-live="polite"></p>
        <ul class="csv-errors" data-csv-errors></ul>
      </article>
    </div>
  </section>

  <section class="admin-workspace admin-content-workspace" id="admin-content" aria-label="브루맵 콘텐츠 관리">
    <div class="section-heading"><p class="eyebrow">콘텐츠 관리</p><h2>공개 페이지 · 홈 블록 · 게시 상태</h2></div>
    <div class="admin-content-summary" aria-label="콘텐츠 상태 요약">
      <span><strong data-admin-content-page-count>0개</strong> 페이지</span>
      <span><strong data-admin-content-draft-count>0개</strong> 초안</span>
      <span><strong data-admin-content-published-at>-</strong> 최근 게시</span>
    </div>
    <div class="admin-content-grid">
      <article class="admin-tool admin-content-pages-tool">
        <div class="tool-heading"><p class="eyebrow">페이지 목록</p><h3>운영 페이지</h3></div>
        <div class="admin-table" data-admin-content-page-list></div>
      </article>

      <article class="admin-tool admin-content-editor-tool">
        <div class="tool-heading"><p class="eyebrow">페이지 편집</p><h3>기본 정보와 SEO</h3></div>
        <form class="admin-form" data-admin-content-form>
          <div class="form-pair"><label>Slug<input data-admin-content-slug placeholder="home" required /></label><label>상태<select data-admin-content-status-select><option value="draft">초안</option><option value="published">게시됨</option><option value="archived">보관됨</option></select></label></div>
          <label>운영 제목<input data-admin-content-title required /></label>
          <label>설명<input data-admin-content-description /></label>
          <label>SEO 제목<input data-admin-content-seo-title /></label>
          <label>SEO 설명<textarea data-admin-content-seo-description rows="3"></textarea></label>
          <div class="form-actions"><button type="submit">페이지 저장</button><button type="button" data-admin-content-new>새 페이지</button><button type="button" data-admin-content-preview-action>미리보기</button><button type="button" data-admin-content-publish>게시</button></div>
          <p class="form-status" data-admin-content-status aria-live="polite"></p>
        </form>
      </article>

      <article class="admin-tool admin-content-blocks-tool">
        <div class="tool-heading"><p class="eyebrow">블록 목록</p><h3>홈 구성 요소</h3></div>
        <div class="admin-table" data-admin-content-block-list></div>
      </article>

      <article class="admin-tool admin-content-block-editor-tool">
        <div class="tool-heading"><p class="eyebrow">블록 편집</p><h3>타입별 콘텐츠</h3></div>
        <form class="admin-form" data-admin-content-block-form>
          <div class="form-pair"><label>Block key<input data-admin-content-block-key placeholder="home-hero" required /></label><label>타입<select data-admin-content-block-type><option value="hero">Hero</option><option value="notice">Notice</option><option value="curation_card">Curation card</option><option value="text">Text</option><option value="cta">CTA</option></select></label></div>
          <div class="form-pair"><label>순서<input data-admin-content-block-position inputmode="numeric" value="1" /></label><label class="check-line content-visible-line"><input data-admin-content-block-visible type="checkbox" checked /> 공개</label></div>
          <label>제목/Headline<input data-admin-content-block-headline /></label>
          <label>본문<textarea data-admin-content-block-body rows="4"></textarea></label>
          <div class="form-pair"><label>CTA 라벨<input data-admin-content-block-cta-label /></label><label>CTA 링크<input data-admin-content-block-cta-href placeholder="#cafes" /></label></div>
          <label>이미지 URL<input data-admin-content-block-image-url placeholder="/assets/curation/jeonpo-local-espresso.webp" /></label>
          <div class="form-pair"><label>연결 지역<input data-admin-content-block-linked-area placeholder="전포" /></label><label>연결 필터<input data-admin-content-block-linked-filter placeholder="filter_coffee" /></label></div>
          <div class="form-actions"><button type="submit">블록 저장</button><button type="button" data-admin-content-block-new>새 블록</button></div>
        </form>
      </article>

      <article class="admin-tool admin-content-preview-tool">
        <div class="tool-heading"><p class="eyebrow">미리보기</p><h3>공개 화면 요약</h3></div>
        <div class="content-preview" data-admin-content-preview></div>
      </article>
    </div>
  </section>

  <section class="admin-workspace" id="admin-history" aria-label="브루맵 변경 기록">
    <div class="admin-grid admin-history-grid">
      <article class="admin-tool admin-log-tool">
        <div class="tool-heading"><p class="eyebrow">변경 기록</p><h3>최근 운영 로그</h3></div>
        <ul class="admin-log-list" data-admin-log-list></ul>
      </article>
    </div>
  </section>
</main>`;

export default function AdminPage() {
  return (
    <>
      <div dangerouslySetInnerHTML={{ __html: adminShell }} />
      <BrewMapRuntime bodyClassName="admin-app" />
    </>
  );
}