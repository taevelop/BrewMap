import { accountsEnabled } from './features.js';
import surroundings from './surroundings.json';
import korea from './korea.json';
import seoul from './seoul.json';
import busan from './busan.json';
import rivers from './rivers.json';
import { createTileMap, createDetailMap } from './tile-map.js';
import { placeStations } from './station-labels.js';
import { lineY, nameLines, nameShape, nameSize, PICKS, placeName } from './map-name.js';
import { busanAreas } from './busan-areas.js';
import { inAppName, replacedCafes } from './records.js';
import { cafeReportUrl } from './report-form.js';
import { addressRest, cafeRowHtml, menuHtml, menuOf, plainAddress, shortAddress, shortMenuOf, shortName, TAGS } from './cafe-row.js';
import { createSearch } from './search.js';
import { COFFEES, EXTRAS, inPlace, pickCafes, placesIn } from './quick-pick.js';
import { mountStamps } from './stamp-board.js';
export function mountExplore({ cafes, records, startReport, tagLabel, partialList }) {
  const $ = (id) => document.getElementById(id);
  const cities = [...new Set(cafes.map((c) => c.city))].sort();
  const params = new URLSearchParams(location.search);
  let city = 'all';
  let CAFES = [],
    AREAS = [],
    tileMap = null;
  const cityChips = new Map();
  // 카페가 많은 지역부터, 수가 같으면 가나다순.
  function areasOf(list) {
    const totals = new Map();
    for (const c of list) totals.set(c.area, (totals.get(c.area) || 0) + 1);
    return [...new Map(list.map((c) => [c.area, c.areaName]))].sort(
      (a, b) => totals.get(b[0]) - totals.get(a[0]) || a[1].localeCompare(b[1], 'ko'),
    );
  }
  // 추천 결과를 닫을 때 followCity 가 따라간 도시. 사용자가 도시나 지역을 고르면 비운다.
  let followed = null;
  function chooseCity(next) {
    city = next;
    followed = null;
    CAFES = cafes.filter((c) => city === 'all' || c.city === city);
    AREAS = areasOf(CAFES);
    areaRow.replaceChildren();
    areaChips.clear();
    // 「전국」에서는 지역이 너무 많아 줄을 비운다. 빈 줄은 CSS 가 숨긴다.
    const listed = city === 'all' && cities.length > 1 ? [] : [['all', '전체'], ...AREAS];
    for (const [key, label] of listed) areaRow.append(areaChip(key, label));
    view.area = 'all';
    hideMapPreview();
    lastDistItems = [];
    tileMap?.remove();
    tileMap = null;
    buildDist();
    document.querySelector('.dist-title').textContent = (city === 'all' ? '전국' : city) + ' 분포';
  }

  function areaChip(key, label) {
    // 켜진 지역을 다시 누르면 풀린다. 누른 버튼이 손 밑에서 움직이지 않게 줄은 그대로 둔다.
    const chip = makeChip(label, key, () => {
      followed = null;
      if (view.area === key) setArea('all', false);
      else setArea(key);
    });
    areaChips.set(key, chip);
    return chip.btn;
  }
  // 구 전체는 지역 줄에 없다. 골랐을 때만 「전체」 옆에 버튼을 두어, 무엇이 걸렸는지 보이고 다시 눌러 풀 수 있게 한다.
  let districtChip = null;
  function showDistrictChip(key) {
    if (key === 'all' || areaChips.has(key)) return;
    districtChip?.remove();
    areaChips.delete(districtChip?.dataset.key);
    districtChip = areaChip(key, AREA_LABEL[key]);
    areaRow.firstChild.after(districtChip);
  }

  // 지역 필터는 상권이고 도시 지도는 구·군이다. 카페의 구·군은 주소에서 찾는다.
  const districts = Object.entries({ 부산: busan, 서울: seoul }).flatMap(([city, geo]) =>
    geo.districts.map((d) => ({ city, name: d.name })),
  );
  const districtNames = new Set(districts.map((d) => d.name));
  const districtOf = new Map(cafes.map((c) => [c.id, c.address.split(' ').find((w) => districtNames.has(w))]));
  var AREA_LABEL = {};
  var TAG_LABEL = {};
  var byId = new Map();

  TAGS.forEach(function (pair) {
    TAG_LABEL[pair[0]] = pair[1];
  });
  cafes.forEach(function (c) {
    AREA_LABEL[c.area] = c.areaName;
    const district = districtOf.get(c.id);
    if (district) {
      c.district = c.city + '/' + district;
      AREA_LABEL[c.district] = district;
    }
    byId.set(c.id, c);
  });
  const { saved, visits, memos, gone } = records;
  const inApp = inAppName(navigator.userAgent);
  const recordScope = records.account
    ? '저장한 카페와 방문 기록, 메모가 계정에 동기화됩니다.'
    : inApp
      ? '기록은 ' + inApp + ' 앱 안에만 남아요. Safari나 Chrome에서 열면 보이지 않아요.'
      : accountsEnabled
        ? '이 기기에만 기록됩니다. 로그인 후 계정으로 옮길 수 있어요.'
        : '기록은 이 브라우저에만 남아요. 오래 열지 않거나 데이터를 지우면 사라질 수 있어요.';

  var activeId = null;
  var userPos = null;
  // 기기가 알려 준 위치 오차(m).
  let userError = 0;
  var nearOn = false;

  var view = { tab: 'all', q: '', area: 'all', tags: new Set() };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function isDateStr(s) {
    return /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  }
  function distM(a, b) {
    var R = 6371000,
      toRad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toRad,
      dLng = (b.lng - a.lng) * toRad;
    var s1 = Math.sin(dLat / 2),
      s2 = Math.sin(dLng / 2);
    var h = s1 * s1 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * s2 * s2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function fmtDist(m) {
    if (m < 950) {
      var r = Math.max(10, Math.round(m / 10) * 10);
      return r + 'm';
    }
    return (m / 1000).toFixed(1) + 'km';
  }
  // 오차가 500m 를 넘으면 거리를 숨기고 대략적인 위치라고 알린다. 카페 한 곳의 500m 안에는 다른 카페가 보통 20곳쯤 있어
  // 순서를 믿기 어렵다. GPS 와 Wi-Fi 는 보통 100m 안쪽이고, 정확한 위치를 끈 휴대폰은 1km 를 넘는다.
  const isVague = () => userError > 500;
  // 카페 100곳 중 99곳은 3km 안에 다른 카페가 있다. 가장 가까운 카페가 그보다 멀면 등록된 동네 밖이다.
  const FAR = 3000;
  const about = (m) =>
    '약 ' + (m >= 950 ? Number((m / 1000).toFixed(m < 9950 ? 1 : 0)) + 'km' : Math.max(1, Math.round(m / 100)) * 100 + 'm');
  // 오차가 100m 를 넘으면 10m 단위로 적지 않는다.
  const distLabel = (c) => (userPos && !isVague() ? (userError > 100 ? about : fmtDist)(distM(userPos, c)) : '');
  const nearestCafe = (list) => list.reduce((best, c) => (distM(userPos, c) < distM(userPos, best) ? c : best));
  const isFar = () => distM(userPos, nearestCafe(cafes)) - userError > FAR;
  function locationNote() {
    const m = distM(userPos, nearestCafe(cafes));
    if (isFar())
      return (
        '가장 가까운 카페가 ' + about(m) + ' 떨어져 있어요. ' +
        '지금은 ' + cities.join('·') + '의 일부 동네 카페만 있어요.'
      );
    if (isVague())
      return '대략적인 위치예요(오차 ' + about(userError) + '). 거리는 표시하지 않고, 순서도 실제와 다를 수 있어요. 지역을 고르면 더 정확해요.';
    return '';
  }
  // 도시가 섞여 보일 때만 동네 앞에 도시를 붙인다.
  const placeOf = (c) => (city === 'all' ? c.city + ' ' : '') + c.areaName;
  // 검색으로 찾은 메뉴와 고른 메뉴를 앞에 놓고 굵게 적는다. 「라떼」로 찾았으면 「에스프레소(라떼)」다.
  function menuLine(c, found = new Map()) {
    const menu = shortMenuOf(c, new Set([...found.keys(), ...view.tags]));
    const chosen = [...menu.filter((t) => found.has(t)), ...menu.filter((t) => view.tags.has(t) && !found.has(t))];
    const label = (t) => (TAG_LABEL[t] || tagLabel(t)) + (found.get(t)?.length ? '(' + found.get(t).join(' ') + ')' : '');
    return {
      tags: [...chosen, ...menu.filter((t) => !chosen.includes(t))].map(label),
      chosen: chosen.length,
      confidence: c.confidence,
    };
  }
  const search = createSearch({ cafes, districtNames, tagLabel, memoOf: (id) => memos.get(id) });
  const passQuery = (c) => search.passes(c, view.q);
  function passView(c) {
    // 메모만 남긴 카페도 다시 찾을 수 있게 저장 탭에 둔다.
    if (view.tab === 'saved') return saved.has(c.id) || memos.has(c.id);
    if (view.tab === 'visit') return visits.has(c.id);
    if (view.tab === 'unvisited') return !visits.has(c.id);
    return true;
  }
  function passTags(c, set) {
    if (!set || set.size === 0) return true;
    for (var t of set) {
      if (c.capabilities.indexOf(t) === -1) return false;
    }
    return true;
  }
  // 질문에 답해 고른 카페. 필터가 하나라도 바뀌면 끝나고 보통 목록으로 돌아간다.
  let pickFor = null;
  let picked = null;
  let pickedFrom = null;
  let pickOnMap = null;
  // 고른 카페에 맞춘 지도의 자리. 지금 지도가 여기와 다르면 사용자가 움직인 것이다.
  let pickCam = null;
  let pickFitted = false;
  const filterKey = () => JSON.stringify([city, view.tab, view.q, view.area, [...view.tags]]);
  function currentPick() {
    if (pickFor === null || pickFor !== filterKey()) return null;
    // 「가까운 순」을 켜거나 끄면 다시 고른다. 위치는 이 계산에만 쓴다.
    if (!picked || pickedFrom !== pickSpot()) {
      picked = choosePicks({ city, area: view.area, tags: view.tags });
      pickedFrom = pickSpot();
    }
    return picked;
  }
  const pickSpot = () => (nearOn ? userPos : null);
  function choosePicks(answer) {
    const from = pickSpot();
    return pickCafes(cafes, answer, from && ((c) => distM(from, c)));
  }
  function getMatched() {
    return CAFES.filter(function (c) {
      return passQuery(c) && passView(c) && inPlace(c, view.area) && passTags(c, view.tags);
    });
  }
  function getVisible() {
    // 고른 카페는 이미 보여 줄 순서대로다. 거리로 다시 놓으면 고른 동네가 뒤로 밀릴 수 있다.
    if (currentPick()) return [...currentPick().picks];
    var out = getMatched();
    if (nearOn && userPos) {
      out.sort(function (a, b) {
        return distM(userPos, a) - distM(userPos, b);
      });
      return out;
    }
    return search.directFirst(out, view.q);
  }
  var shellEl = document.getElementById('shell');
  var searchInput = document.getElementById('search');
  var searchClear = document.getElementById('search-clear');
  var nearBtn = document.getElementById('near-btn');
  var locNote = document.getElementById('loc-note');
  var tabsEl = document.getElementById('tabs');
  var areaRow = document.getElementById('area-row');
  var tagRow = document.getElementById('tag-row');
  var resetBtn = document.getElementById('reset-btn');
  var distSvg = document.getElementById('dist-svg');
  var resultCount = document.getElementById('result-count');
  var listCard = document.getElementById('cafes');
  var listEl = document.getElementById('list');
  var emptyEl = document.getElementById('empty');
  var detailEl = document.getElementById('detail');
  var backdropEl = document.getElementById('backdrop');
  var dClose = document.getElementById('d-close');
  var dName = document.getElementById('d-name');
  var dSub = document.getElementById('d-sub');
  var dAddress = document.getElementById('d-address');
  const dMap = document.getElementById('d-map');
  const previewMap = createDetailMap(dMap);
  var dMapLinks = document.getElementById('d-map-links');
  var dTags = document.getElementById('d-tags');
  var dSave = document.getElementById('d-save');
  var dSaveLabel = document.getElementById('d-save-label');
  var dVisit = document.getElementById('d-visit');
  var dVisitLabel = document.getElementById('d-visit-label');
  var dDate = document.getElementById('d-date');
  const visitCard = document.getElementById('visit-card');
  var dMemo = document.getElementById('d-memo');
  var dMemoSave = document.getElementById('d-memo-save');
  var dMemoStatus = document.getElementById('d-memo-status');
  var areaChips = new Map();
  var tagChips = new Map();
  function makeChip(label, key, onClick) {
    var b = el('button', 'chip');
    b.type = 'button';
    b.dataset.key = key;
    b.setAttribute('aria-pressed', 'false');
    b.appendChild(el('span', 'chip-label', label));
    b.addEventListener('click', onClick);
    return { btn: b };
  }
  // 누르면 0곳이 되는 버튼은 점선으로 두른다. 이미 켠 버튼은 눌러서 끄는 것이라 그대로 둔다.
  function markEmpty({ btn }, empty) {
    btn.classList.toggle('is-empty', empty && !btn.classList.contains('is-on'));
    btn.title = btn.classList.contains('is-empty') ? '지금 조건에 맞는 카페가 없어요' : '';
  }
  function buildChips() {
    for (const key of ['all', ...cities]) {
      const chip = makeChip(key === 'all' ? '전체' : key, key === 'all' ? 'all' : key, () => {
        chooseCity(key);
        render();
      });
      $('city-row').append(chip.btn);
      cityChips.set(key, chip);
    }
    for (const [code, label] of TAGS) {
      // 거의 모든 카페에 있어 걸러지지 않는다. 검색과 예전 주소로는 계속 고를 수 있다.
      if (code === 'espresso_machine') continue;
      var chip = makeChip(label, code, function () {
        toggleTag(code);
      });
      tagRow.appendChild(chip.btn);
      tagChips.set(code, chip);
    }
  }
  // 마우스로는 줄을 옆으로 밀 수 없어, 가려진 버튼이 있는 쪽에 화살표를 둔다. 손가락으로 쓰는 화면에서는 CSS 가 숨긴다.
  // 줄의 버튼은 모두 Tab 으로 갈 수 있으므로 화살표는 초점을 받지 않는다.
  const withMouse = window.matchMedia('(hover: hover) and (pointer: fine)');
  const glide = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
  // 끝에 닿은 화살표는 사라지지 않고 흐려지기만 한다. 사라지면 이어 누르던 손이 밑의 버튼을 누른다.
  const syncArrows = [
    [areaRow, areaRow.parentElement, 140],
    [tagRow, tagRow.parentElement, 140],
    // 양 끝의 흐린 부분(32px)을 뺀 만큼 옮겨, 흐려서 못 읽은 조건이 다음에 또렷하게 나온다.
    [$('result-conds'), $('result-arrows'), 64],
  ].map(([row, place, overlap]) => {
    const [prev, next] = [-1, 1].map((side) => {
      const arrow = el('button', 'row-arrow ' + (side < 0 ? 'is-prev' : 'is-next'));
      arrow.type = 'button';
      arrow.tabIndex = -1;
      arrow.setAttribute('aria-hidden', 'true');
      arrow.innerHTML = '<svg class="glyph"><use href="#glyph-left"></use></svg>';
      arrow.addEventListener('mousedown', (e) => e.preventDefault());
      arrow.addEventListener('click', () => row.scrollBy({ left: side * (row.clientWidth - overlap), behavior: glide() }));
      place.append(arrow);
      return arrow;
    });
    const sync = () => {
      // 화살표 자리(안쪽 여백)를 빼고도 넘칠 때만 화살표를 둔다.
      const { paddingLeft, paddingRight } = getComputedStyle(row);
      const content = row.scrollWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
      row.classList.toggle('is-over', content > row.clientWidth);
      prev.classList.toggle('is-end', row.scrollLeft < 2);
      next.classList.toggle('is-end', row.scrollLeft > row.scrollWidth - row.clientWidth - 2);
    };
    row.addEventListener('scroll', sync, { passive: true });
    new ResizeObserver(sync).observe(row);
    return sync;
  });
  // 줄 밖이나 화살표 밑에 있는 버튼을 보이는 곳까지 옮긴다.
  function showChip(row, chip) {
    const edge = withMouse.matches ? 44 : 0;
    const [line, box] = [row, chip].map((node) => node.getBoundingClientRect());
    if (box.left < line.left + edge || box.right > line.right - edge)
      row.scrollLeft += box.left - line.left - 52;
  }
  // Tab 으로 간 버튼이 화살표 밑이나 줄 끝에 걸치면 브라우저는 옮기지 않는다. 마우스로 누를 때는 버튼이 손 밑에서 움직이지 않게 둔다.
  for (const row of [areaRow, tagRow])
    row.addEventListener('focusin', (e) => e.target.matches(':focus-visible') && showChip(row, e.target));
  function setArea(code, show = true) {
    const areaCity = code.split('/')[0];
    if (code !== 'all' && city !== areaCity) chooseCity(areaCity);
    if (code !== 'all') followed = null;
    hideMapPreview();
    view.area = code;
    showDistrictChip(code);
    fitAreaBounds(code);
    render();
    // 지도나 빠른 추천으로 고른 지역 버튼이 줄 밖에 있으면 보이는 곳까지 옮긴다.
    if (show && areaChips.has(code)) showChip(areaRow, areaChips.get(code).btn);
  }
  function toggleTag(code) {
    if (view.tags.has(code)) view.tags.delete(code);
    else view.tags.add(code);
    render();
  }
  function syncChips(items) {
    const counts = new Map([['all', 0]]);
    for (const c of CAFES) {
      if (!passView(c) || !passTags(c, view.tags) || !passQuery(c)) continue;
      counts.set('all', counts.get('all') + 1);
      for (const key of new Set([c.area, c.district])) counts.set(key, (counts.get(key) || 0) + 1);
    }
    areaChips.forEach(function (o, key) {
      var on = view.area === key;
      o.btn.classList.toggle('is-on', on);
      o.btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      markEmpty(o, !counts.get(key));
    });
    tagChips.forEach((chip, code) => {
      const on = view.tags.has(code);
      chip.btn.classList.toggle('is-on', on);
      chip.btn.setAttribute('aria-pressed', String(on));
      markEmpty(chip, !items.some((c) => c.capabilities.includes(code)));
    });
  }
  // 고른 조건을 카페에 나온 이름으로. 동네는 도시 전체에서 찾을 때 조건이 아니다.
  const answers = ({ area, tags }) => [
    ...(area === 'all' ? [] : [['area', AREA_LABEL[area]]]),
    ...[...tags].map((t) => [t, TAG_LABEL[t]]),
  ];
  function fitOf(answer, lack) {
    const label = ([key, name]) => (key === 'area' ? '동네(' + name + ')' : name);
    return {
      has: answers(answer).filter(([key]) => key !== lack).map(label),
      lack: answers(answer).filter(([key]) => key === lack).map(label)[0],
    };
  }
  const rowHtml = (c, extra) => {
    const { tags, ...more } = search.reasons(c, view.q);
    return cafeRowHtml({
      id: c.id,
      name: c.name,
      area: placeOf(c),
      address: c.address,
      ...more,
      ...extra,
      ...menuLine(c, tags),
      saved: saved.has(c.id),
      visited: visits.has(c.id),
      distance: distLabel(c),
      memo: memos.get(c.id),
      // 저장 탭에는 메모만 남긴 카페도 나온다. 저장한 카페와 구별한다.
      memoOnly: view.tab === 'saved' && !saved.has(c.id) && memos.has(c.id),
      active: c.id === activeId,
      fit: currentPick()?.lacks.has(c.id) ? fitOf(view, currentPick().lacks.get(c.id)) : null,
    });
  };
  let limit = 40;
  function renderList(items) {
    const visible = items.slice(0, limit);
    $('more').hidden = items.length <= limit;
    listEl.innerHTML = visible.map((c) => rowHtml(c)).join('');
    listCard.hidden = items.length === 0;
    const closed = renderGone();
    emptyEl.hidden = items.length > 0 || !!currentPick() || closed > 0;
    let offerReport = false;
    if (items.length === 0) {
      const plain = !view.q && view.area === 'all' && view.tags.size === 0;
      const noRecords =
        (view.tab === 'saved' && !saved.size && !memos.size && !goneIn('saved').length) ||
        (view.tab === 'visit' && !visits.size && !goneIn('visit').length);
      // 필터나 탭 때문에 안 보이는 카페는 이미 등록돼 있다. 어디에도 없는 것을 검색했을 때만 제보를 권한다.
      offerReport = !partialList && !noRecords && view.q !== '' && !cafes.some((c) => passQuery(c));
      emptyEl.textContent = '';
      var msg = '';
      if (noRecords && view.tab === 'saved')
        msg = '아직 저장한 카페가 없어요. 지도나 목록에서 카페를 눌러 저장해 보세요.';
      else if (noRecords)
        msg = '아직 방문 도장을 찍은 카페가 없어요. 다녀온 카페에 첫 도장을 남겨 보세요.';
      else if (plain && view.tab === 'unvisited') msg = '이 지역에서 아직 방문하지 않은 카페가 없어요.';
      else msg = '조건에 맞는 카페가 없어요. 검색어나 조건을 바꿔 보세요.';
      const words = view.q.split(/\s+/);
      const none = districts.find(
        (d) =>
          (city === 'all' || city === d.city) &&
          words.includes(d.name) &&
          !CAFES.some((c) => districtOf.get(c.id) === d.name),
      );
      if (none && !noRecords) msg = none.city + ' ' + none.name + '에는 아직 등록된 카페가 없어요.';
      var pMsg = document.createElement('div');
      pMsg.textContent = msg;
      emptyEl.appendChild(pMsg);
      if (noRecords) {
        var goAll = document.createElement('button');
        goAll.type = 'button';
        goAll.className = 'chip';
        goAll.style.marginTop = '12px';
        goAll.textContent = '전체 카페 둘러보기';
        goAll.onclick = function () {
          view.tab = 'all';
          render();
        };
        emptyEl.appendChild(goAll);
      }
    }
    $('empty-report-wrap').hidden = !offerReport;
  }
  // 지금 목록에 없는 카페의 기록. 지도와 상세는 없지만 이름, 동네, 방문일, 메모는 남아 있다.
  // 목록을 다 받지 못했으면 문을 닫았다고 말하지 않는다.
  const goneIn = (tab) =>
    [...gone.values()].filter((g) => (tab === 'visit' ? g.visit : g.saved || g.memo));
  let goneTab = null;
  function renderGone() {
    // 지웠다는 안내와 「되돌리기」는 그 탭에서만 보인다.
    if (view.tab !== goneTab) {
      goneTab = view.tab;
      $('gone-status').textContent = '';
    }
    const shown =
      ['saved', 'visit'].includes(view.tab) && !view.q && !view.tags.size && !currentPick()
        ? goneIn(view.tab).filter((g) =>
            g.area
              ? (city === 'all' || g.area.startsWith(city + '/')) && (view.area === 'all' || view.area === g.area)
              : city === 'all' && view.area === 'all',
          )
        : [];
    $('gone').hidden = !shown.length;
    $('gone-title').textContent = '지금 목록에 없는 카페 ' + shown.length + '곳';
    $('gone-note').textContent = partialList
      ? '카페 목록을 다 받지 못해 빠져 보일 수 있어요. 기록은 그대로 남아 있어요.'
      : '문을 닫았거나 목록에서 빠진 카페예요. 기록은 그대로 남아 있어요.';
    $('gone-list').replaceChildren(
      ...shown.map((g) => {
        const row = el('li', 'row gone-row');
        const top = el('span', 'row-top');
        top.append(el('span', 'row-name', g.name ? shortName(g.name) : '이름을 알 수 없는 카페'));
        const where = [g.area?.split('/')[1], g.visit && g.visit.replaceAll('-', '.') + ' 방문'].filter(Boolean);
        row.append(top, el('span', 'row-meta', where.join(' · ')));
        // 계정 기록은 서버에 있어 여기서 지우지 않는다.
        if (!records.account) {
          const forget = el('button', 'gone-forget', '기록 지우기');
          forget.type = 'button';
          forget.setAttribute('aria-label', '기록 지우기: ' + (g.name || '이름을 알 수 없는 카페'));
          forget.onclick = () => forgetGone(g);
          top.append(forget);
        }
        if (g.memo) {
          const memo = el('span', 'memo-preview');
          memo.innerHTML = '<svg class="glyph" aria-hidden="true"><use href="#glyph-pencil"></use></svg>';
          memo.append(el('span', 'memo-preview-text', g.memo.replace(/\s+/g, ' ')));
          row.append(memo);
        }
        return row;
      }),
    );
    return shown.length;
  }
  function forgetGone(g) {
    const name = g.name ? shortName(g.name) : '이름을 알 수 없는 카페';
    if (!confirm(name + '의 저장·방문·메모 기록을 이 기기에서 지울까요?')) return;
    const status = $('gone-status');
    let row;
    try {
      row = records.forget(g.id);
    } catch {
      status.textContent = '기록을 지우지 못했어요. 다시 시도해 주세요.';
      return;
    }
    render();
    status.textContent = name + '의 기록을 지웠어요. ';
    const undo = el('button', 'record-undo', '되돌리기');
    undo.type = 'button';
    undo.onclick = () => {
      try {
        records.restore(row);
        status.textContent = name + '의 기록을 되살렸어요.';
      } catch {
        status.textContent = '기록을 되살리지 못했어요. 다시 시도해 주세요.';
        status.append(undo);
      }
      render();
    };
    status.append(undo);
  }
  function highlightRows() {
    var rows = listEl.children;
    for (var i = 0; i < rows.length; i++) {
      var on = rows[i].dataset.id === activeId;
      rows[i].classList.toggle('is-active', on);
      if (on) rows[i].setAttribute('aria-current', 'true');
      else rows[i].removeAttribute('aria-current');
    }
  }
  // 카페 id → 점. 확대한 지도에 나온 적이 있는 점만 들어 있다.
  var dotEls = new Map();
  let shownIds = new Set();
  var distPaths = [];
  // 구 이름 → 도시 지도에 그 구의 숫자와 이름을 놓는 데 쓰는 값.
  let districtMarks = new Map();
  let districtLayout = null;
  var dotLayerEl = null;
  var clusterLayerEl = null;
  let clusterSpots = [];
  // 끝까지 확대해도 숫자로 묶여 있어 점을 따로 그리지 않는 카페.
  let stackedIds = new Set();
  let stacks = null;
  // 벌려 놓은 추천 표시가 선으로 가리키는 실제 자리. 이름이 덮지 않게 한다.
  let pickSpots = [];
  let nameLayerEl = null;
  let stationLayerEl = null;
  let cafeNameLayerEl = null;
  let cafeNameEls = new Map();
  let stationEls = new Map();
  var userDotLayerEl = null;
  var mapProj = null;
  var cafeCoords = Object.create(null);
  var areaBounds = {};
  // 지도에서 눌러 확대한 구. 지도를 움직이면 지운다.
  let openDistrict = null;
  // 구를 눌러 들어간 배율. 넓은 구도 이 배율부터는 동네 지도로 보여 주고, 더 축소하면 도시 지도로 돌아간다.
  let districtZoom = Infinity;
  var lastDistItems = [];
  // 추천한 카페를 보여 주는 동안에는 숫자로 묶지 않고 한 곳씩 표시한다.
  let pinned = false;
  let streetView = false;
  var mapW = 320,
    mapH = 240;
  var mapCam = { x: 0, y: 0, w: 320, h: 240, z: 1 };
  var mapMaxZoom = 36;
  // 큰 화면에서 지도를 크게 펴면 SVG 가 화면만큼 커진다. 숫자 원과 점은 지도 1단위가 1.5px 일 때보다 커지지 않게
  // 이만큼 나눠 그리고, 그만큼 카페를 잘게 묶는다.
  let markScale = 1;
  var mapDragged = false;
  var mapWrapEl = document.getElementById('dist-map-wrap');
  var mapExpandBtn = document.getElementById('map-expand-btn');
  var mapLocateBtn = document.getElementById('map-locate-btn');
  var mapZoomInBtn = document.getElementById('map-zoom-in');
  var mapZoomOutBtn = document.getElementById('map-zoom-out');
  var mapZoomResetBtn = document.getElementById('map-zoom-reset');
  var mapZoomBadge = document.getElementById('map-zoom-badge');
  var mapExpanded = false;
  var wantFocusUser = false;
  function setMapExpanded(on) {
    mapExpanded = !!on;
    mapWrapEl.classList.toggle('is-expanded', mapExpanded);
    // 큰 지도에 가려진 내용으로 초점이 넘어가지 않게 한다.
    for (let node = mapWrapEl; !node.classList.contains('main-col'); node = node.parentElement)
      for (const other of node.parentElement.children)
        if (other !== node && other !== dpEl) other.inert = mapExpanded;
    detailEl.inert = mapExpanded;
    mapExpandBtn.setAttribute('aria-pressed', mapExpanded ? 'true' : 'false');
    mapExpandBtn.setAttribute('aria-label', mapExpanded ? '지도 축소하기' : '지도 크게 보기');
    mapExpandBtn.innerHTML = mapExpanded
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 14 10 14 10 20"></polyline><polyline points="20 10 14 10 14 4"></polyline><line x1="14" y1="10" x2="21" y2="3"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>';
    applyMapCam();
  }
  function focusUserOnMap() {
    if (!userPos || !mapProj) return;
    var xy = mapProj(userPos.lng, userPos.lat);
    if (xy[0] < 0 || xy[0] > mapW || xy[1] < 0 || xy[1] > mapH) {
      mapCam = { x: 0, y: 0, w: mapW, h: mapH, z: 1 };
      applyMapCam();
      const note = locationNote();
      showNote(('현재 위치가 지도 범위 밖이에요. ' + note).trim(), !!note);
      return;
    }
    // 가까운 곳에 카페가 없으면 가장 가까운 카페까지, 위치가 정확하지 않으면 오차 범위까지 함께 비춘다.
    if (isFar() || isVague()) {
      const nearest = nearestCafe(CAFES);
      const r = isVague() ? errorRadius(xy) : 0;
      const fit = (...spots) => {
        const [xs, ys] = [0, 1].map((i) => spots.map((at) => at[i]));
        fitBounds({
          minX: Math.min(xy[0] - r, ...xs),
          maxX: Math.max(xy[0] + r, ...xs),
          minY: Math.min(xy[1] - r, ...ys),
          maxY: Math.max(xy[1] + r, ...ys),
        });
      };
      districtZoom = Infinity;
      if (!isFar()) return fit();
      fit(cafeCoords[nearest.id]);
      // 도시 지도의 숫자는 그 도시 카페들의 가운데에 있다. 그 숫자까지 보이게 한다.
      if (!streetView) fit(...CAFES.filter((c) => c.city === nearest.city).map((c) => cafeCoords[c.id]));
      return;
    }
    var tz = Math.min(mapMaxZoom, tileMap.locationZoom);
    mapCam.z = tz;
    mapCam.w = mapW / tz;
    mapCam.h = mapH / tz;
    mapCam.x = xy[0] - mapCam.w / 2;
    mapCam.y = xy[1] - mapCam.h / 2;
    applyMapCam();
  }
  const errorRadius = (at) => Math.abs(mapProj(userPos.lng, userPos.lat + userError / 111320)[1] - at[1]);
  function fitAreaBounds(code) {
    districtZoom = Infinity;
    if (!code || code === 'all' || !areaBounds[code]) {
      mapCam = { x: 0, y: 0, w: mapW, h: mapH, z: 1 };
      applyMapCam();
      return;
    }
    fitBounds(areaBounds[code]);
    uncoverNumbers(areaBounds[code], (c) => inPlace(c, code), getVisible());
    markHome();
  }
  // 고른 지역이나 추천에 맞춘 처음 지도. 「원위치」는 여기로만 돌아가고 지역과 필터는 그대로 둔다.
  let homeView = null;
  function markHome() {
    homeView = distSvg.getAttribute('viewBox');
    mapZoomResetBtn.hidden = true;
  }
  function returnHome() {
    fitAreaBounds(view.area);
    if (!currentPick()) return;
    pickOnMap = null;
    showPickOnMap();
  }
  function zoomFor(b) {
    var bw = Math.max(0.01, b.maxX - b.minX);
    var bh = Math.max(0.01, b.maxY - b.minY);
    var zx = mapW / (bw * 1.35);
    var zy = mapH / (bh * 1.35);
    return Math.max(1, Math.min(tileMap.locationZoom * 2, zx, zy));
  }
  function boundsOf(spots) {
    const [xs, ys] = [0, 1].map((i) => spots.map((at) => at[i]));
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  }
  function fitBounds(b) {
    var tz = zoomFor(b);
    mapCam.z = tz;
    mapCam.w = mapW / tz;
    mapCam.h = mapH / tz;
    mapCam.x = (b.minX + b.maxX) / 2 - mapCam.w / 2;
    mapCam.y = (b.minY + b.maxY) / 2 - mapCam.h / 2;
    applyMapCam();
  }
  // 버튼에 가린 숫자는 누를 수 없다. 고른 곳의 숫자가 모두 드러나는 가장 가까운 자리로 지도를 조금 옮기고,
  // 옮기는 것만으로 안 되면 조금 덜 확대한다. 고른 곳은 지도 안에 남긴다.
  const mapOverlays =
    '#map-back, #map-expand-btn, #map-locate-btn, .map-zoom-pill, #map-zoom-reset, #map-zoom-badge, #map-credit, #geo-credit';
  function uncoverNumbers(bounds, inside, shown, spot = null) {
    const frame = distSvg.getBoundingClientRect();
    const px = Math.min(frame.width / mapW, frame.height / mapH);
    if (!px || !(streetView || pinned)) return;
    const covers = [...mapWrapEl.querySelectorAll(mapOverlays)]
      .map((node) => node.getBoundingClientRect())
      .filter((box) => box.width)
      .map((box) => ({
        left: box.left - frame.left - frame.width / 2,
        right: box.right - frame.left - frame.width / 2,
        top: box.top - frame.top - frame.height / 2,
        bottom: box.bottom - frame.top - frame.height / 2,
      }));
    const midX = mapCam.x + mapCam.w / 2;
    const midY = mapCam.y + mapCam.h / 2;
    const hidden = (numbers, dx, dy) => {
      let sum = 0;
      for (const { x, y, r } of numbers) {
        for (const box of covers) {
          const gap = Math.hypot(
            Math.max(box.left - x - dx, 0, x + dx - box.right),
            Math.max(box.top - y - dy, 0, y + dy - box.bottom),
          );
          if (gap < r) sum += gap ? r - gap : r + 20;
        }
      }
      return sum;
    };
    let best = null;
    for (const zoom of [1, 0.9, 0.8, 0.7]) {
      const z = mapCam.z * zoom;
      const at = (x, y) => [(x - midX) * z * px, (y - midY) * z * px];
      // 필터를 풀었을 때와 지금 필터의 숫자를 모두 본다.
      const numbers = [...(pinned ? [] : [CAFES]), shown].flatMap((items) => {
        const groups = groupCafes(items, z * markScale, 23, pinned ? (c) => c.id : undefined).filter((g) => g.cafes.some(inside));
        for (const g of groups) [g.x, g.y] = [g.sx / g.n, g.sy / g.n];
        // 추천 표시는 벌려 놓은 자리로 잰다.
        if (pinned) spreadPins(groups, z * markScale);
        return groups.map((g) => {
          const [x, y] = at(g.x, g.y);
          return { x, y, r: ((pinned ? PIN : numberRadius(g.n)) * px) / markScale + 2 };
        });
      });
      // 내 위치도 버튼에 가리지 않게 한다.
      if (spot) {
        const [x, y] = at(...spot);
        numbers.push({ x, y, r: 6 * px });
      }
      const [left, top] = at(bounds.minX, bounds.minY);
      const [right, bottom] = at(bounds.maxX, bounds.maxY);
      const [halfW, halfH] = [(mapW * px) / 2, (mapH * px) / 2];
      for (let dx = -60; dx <= 60; dx += 6)
        for (let dy = -60; dy <= 60; dy += 6) {
          if (left + dx < -halfW || right + dx > halfW || top + dy < -halfH || bottom + dy > halfH) continue;
          const cost = hidden(numbers, dx, dy) * 100 + Math.hypot(dx, dy) + (1 - zoom) * 200;
          if (!best || cost < best.cost) best = { cost, z, dx, dy };
        }
      if (best?.cost < 1) return;
    }
    if (!best) return;
    mapCam.z = best.z;
    mapCam.w = mapW / best.z;
    mapCam.h = mapH / best.z;
    mapCam.x = midX - best.dx / (best.z * px) - mapCam.w / 2;
    mapCam.y = midY - best.dy / (best.z * px) - mapCam.h / 2;
    applyMapCam();
  }
  function clampCam() {
    mapCam.z = Math.max(1, Math.min(mapMaxZoom, mapCam.z));
    mapCam.w = mapW / mapCam.z;
    mapCam.h = mapH / mapCam.z;
    var padX = mapW * 0.15;
    var padY = mapH * 0.15;
    if (mapCam.z <= 1.001) {
      mapCam.x = 0;
      mapCam.y = 0;
    } else {
      mapCam.x = Math.max(-padX, Math.min(mapW - mapCam.w + padX, mapCam.x));
      mapCam.y = Math.max(-padY, Math.min(mapH - mapCam.h + padY, mapCam.y));
    }
  }
  function applyMapCam() {
    clampCam();
    if (!tileMap) return;
    markScale = Math.max(1, Math.min(distSvg.clientWidth / mapW, distSvg.clientHeight / mapH) / 1.5);
    if (mapCam.z < districtZoom - 0.001) districtZoom = Infinity;
    streetView = tileMap.draw(mapCam, view.area !== 'all' || districtZoom < Infinity, markScale);
    mapWrapEl.dataset.level = streetView ? 'street' : city === 'all' ? 'country' : 'city';
    $('map-back').hidden = city === 'all' && !streetView;
    $('map-back').textContent = '← ' + (streetView && city !== 'all' ? city : '전국');
    $('map-credit').hidden = !streetView;
    $('geo-credit').hidden = (city !== 'all' && !surroundings[city]) || streetView;
    $('district-credit').hidden = city === 'all';
    var rPaths = distSvg.querySelectorAll('.dist-river-layer path[data-w]');
    for (var rp = 0; rp < rPaths.length; rp++) {
      var bw = parseFloat(rPaths[rp].getAttribute('data-w') || '2.2');
      rPaths[rp].setAttribute('stroke-width', (bw / Math.pow(Math.max(1, mapCam.z), 0.72)).toFixed(3));
    }
    distSvg.setAttribute(
      'viewBox',
      mapCam.x.toFixed(5) + ' ' + mapCam.y.toFixed(5) + ' ' + mapCam.w.toFixed(5) + ' ' + mapCam.h.toFixed(5),
    );
    var lsw = (0.85 / mapCam.z).toFixed(3);
    dotEls.forEach(sizeDot);
    for (var j = 0; j < distPaths.length; j++) {
      distPaths[j].style.strokeWidth = lsw;
    }
    mapZoomResetBtn.hidden = mapCam.z <= 1.04 || distSvg.getAttribute('viewBox') === homeView;
    if (openDistrict && openDistrict.view !== distSvg.getAttribute('viewBox')) openDistrict = null;
    updateClusterVisibility();
    renderUserDot();
    renderMapText();
  }
  // 구를 누르면 그 구로 확대만 한다. 지역 필터는 그대로 둔다.
  function zoomToDistrict(name) {
    const { bounds } = districtMarks.get(name);
    const open = () => {
      openDistrict = { name, view: distSvg.getAttribute('viewBox') };
      renderMapText();
    };
    districtZoom = 1;
    fitBounds(bounds);
    open();
    uncoverNumbers(bounds, (c) => districtOf.get(c.id) === name, lastDistItems);
    districtZoom = mapCam.z;
    open();
    // 방금 나온 구 이름을 역 이름이 피한다.
    renderLabels();
  }
  function mapCaption() {
    if (openDistrict && !lastDistItems.some((c) => districtOf.get(c.id) === openDistrict.name)) {
      const { name } = openDistrict;
      if (currentPick()) return name + '에는 지금 보여 주는 카페가 없어요.';
      if (!CAFES.some((c) => districtOf.get(c.id) === name))
        return city + ' ' + name + '에는 아직 등록된 카페가 없어요.';
      return view.area === 'all'
        ? name + '에는 조건에 맞는 카페가 없어요.'
        : name + '에는 「' + AREA_LABEL[view.area] + '」 카페가 없어요. 모두 보려면 지역에서 「전체」를 누르세요.';
    }
    if (currentPick() && lastDistItems.length) return '컵을 누르면 카페 정보가 나와요.';
    if (atDeepest()) return '숫자를 누르면 카페를 고르고, 점을 누르면 카페 정보가 나와요.';
    if (streetView) return '숫자를 누르면 확대되고, 점을 누르면 카페 정보가 나와요.';
    if (city === 'all') return '도시 이름이나 숫자를 눌러 카페를 둘러보세요.';
    return (city === '부산' ? '구·군이나' : '구나') + ' 숫자를 눌러 확대해 보세요.';
  }
  function renderMapText() {
    // 끄는 동안 자주 불리므로 바뀐 글자만 쓴다.
    const write = (node, text) => node.textContent === text || (node.textContent = text);
    write($('map-caption'), mapCaption());
    // 큰 지도에서는 아래 안내가 가려지므로, 누른 구를 지도 안에 보여 준다. 숫자 원이 없으면 카페가 없다고 적는다.
    const none = openDistrict && !lastDistItems.some((c) => districtOf.get(c.id) === openDistrict.name);
    mapZoomBadge.hidden = !openDistrict;
    write(mapZoomBadge, openDistrict ? openDistrict.name + (none ? ' 카페 없음' : '') : '');
  }
  function renderUserDot() {
    if (!userDotLayerEl) return;
    userDotLayerEl.textContent = '';
    if (!nearOn || !userPos || !mapProj) return;
    var xy = mapProj(userPos.lng, userPos.lat);
    var NS = 'http://www.w3.org/2000/svg';
    var zScale = mapCam.z * markScale;
    if (isVague()) {
      const area = document.createElementNS(NS, 'circle');
      area.setAttribute('cx', xy[0]);
      area.setAttribute('cy', xy[1]);
      area.setAttribute('r', Math.max(errorRadius(xy), 6 / zScale));
      area.setAttribute('class', 'user-loc-area');
      area.style.strokeWidth = 1.2 / zScale;
      userDotLayerEl.append(area);
      return;
    }
    var rDot = (4.2 / zScale).toFixed(5);
    var rPulse = (5.0 / zScale).toFixed(5);
    var sw = (1.5 / zScale).toFixed(5);
    var pulse = document.createElementNS(NS, 'circle');
    pulse.setAttribute('cx', xy[0].toFixed(5));
    pulse.setAttribute('cy', xy[1].toFixed(5));
    pulse.setAttribute('r', rPulse);
    pulse.setAttribute('class', 'user-loc-pulse');
    var dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('cx', xy[0].toFixed(5));
    dot.setAttribute('cy', xy[1].toFixed(5));
    dot.setAttribute('r', rDot);
    dot.setAttribute('class', 'user-loc-dot');
    dot.style.strokeWidth = sw;
    userDotLayerEl.appendChild(pulse);
    userDotLayerEl.appendChild(dot);
  }
  // 화면 안인지 묻는 함수를 만든다. margin 은 화면 크기에 대한 여유 비율이다.
  function viewTest(margin = 0) {
    const ratio = distSvg.clientWidth / (distSvg.clientHeight || 1) || 4 / 3;
    const dx = Math.max(0, mapCam.h * ratio - mapCam.w) / 2 + mapCam.w * margin;
    const dy = Math.max(0, mapCam.w / ratio - mapCam.h) / 2 + mapCam.h * margin;
    const { x: left, y: top, w, h } = mapCam;
    return ([x, y]) => x >= left - dx && x <= left + w + dx && y >= top - dy && y <= top + h + dy;
  }
  // 지도 안의 숫자와 점을 버튼처럼 쓴다. 화면 밖에 있으면 초점을 받지 않는다.
  function makeMapButton(node, label, activate) {
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', label);
    node.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!mapDragged) activate();
    });
    node.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      activate();
      const next = dpEl.hidden ? clusterLayerEl.querySelector('[tabindex="0"]') : dpButton();
      (next || mapExpandBtn).focus({ preventScroll: true });
    });
  }
  function cafeMapLabel(c) {
    return shortName(c.name) + (visits.has(c.id) ? ', 방문' : '') + (saved.has(c.id) ? ', 저장' : '') + ', 미리보기';
  }
  function setMapButton(node, on) {
    node.setAttribute('tabindex', on ? '0' : '-1');
    node.setAttribute('aria-hidden', String(!on));
  }
  // 카페 한 곳의 점. 동네 지도의 한 곳짜리 묶음과 끝까지 확대한 지도가 같은 점을 쓴다.
  const DOT = 6.2;
  const DOT_LINE = 1.6;
  const dotRadius = (id) => (id === previewId ? 7.4 : shownIds.has(id) ? DOT : 4.2) / markScale;
  function sizeDot(dot, id) {
    dot.setAttribute('r', (dotRadius(id) / mapCam.z).toFixed(4));
    dot.style.strokeWidth = ((id === previewId ? 1.8 : DOT_LINE) / mapCam.z / markScale).toFixed(4);
  }
  function colorDot(dot, id) {
    const kind = !shownIds.has(id) ? 'base' : visits.has(id) ? 'visit' : saved.has(id) ? 'saved' : 'on';
    dot.setAttribute('class', 'dot-' + kind + (id === previewId ? ' dot-selected' : ''));
  }
  function paintDot(dot, id) {
    colorDot(dot, id);
    dot.setAttribute('aria-label', cafeMapLabel(byId.get(id)));
    dot.setAttribute('aria-pressed', String(id === previewId));
  }
  function makeDot(c) {
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    const [x, y] = cafeCoords[c.id];
    dot.setAttribute('cx', x.toFixed(5));
    dot.setAttribute('cy', y.toFixed(5));
    makeMapButton(dot, '', () => {
      if (shownIds.has(c.id)) showMapPreview(c.id);
    });
    sizeDot(dot, c.id);
    paintDot(dot, c.id);
    return dot;
  }
  // 화면에 들어온 점만 만들고, 만든 점은 지우지 않는다. 지우면 그 점에 있던 키보드 초점이 사라진다.
  function addDotsInView() {
    const near = viewTest(0.25);
    // 겹치는 순서와 Tab 순서가 카페 순서와 같도록 뒤에서부터 끼워 넣는다.
    let next = null;
    for (let i = CAFES.length - 1; i >= 0; i--) {
      const { id } = CAFES[i];
      let dot = dotEls.get(id);
      if (!dot) {
        if (!near(cafeCoords[id])) continue;
        dot = makeDot(CAFES[i]);
        dotEls.set(id, dot);
        dotLayerEl.insertBefore(dot, next);
      }
      next = dot;
    }
  }
  // 역 이름이 피할 자리를 화면 px 로 잰다. 지도를 고치기 전에 불러 배치 계산을 한 번 더 시키지 않는다.
  function measureMap() {
    const box = distSvg.getBoundingClientRect();
    const scale = Math.min(box.width / mapCam.w, box.height / mapCam.h);
    const buttons = [
      ...mapWrapEl.querySelectorAll('.map-ctrl-top, .map-ctrl > *, #map-back, #map-credit, #map-zoom-badge'),
      ...(mapExpanded ? [dpEl] : []),
    ]
      .map((node) => node.getBoundingClientRect())
      .filter((r) => r.width)
      .map((r) => ({
        left: r.left - box.left - 3,
        right: r.right - box.left + 3,
        top: r.top - box.top - 3,
        bottom: r.bottom - box.top + 3,
      }));
    return { width: box.width, height: box.height, scale, buttons };
  }
  // 동네 지도와 추천 지도에서만 이름을 놓으므로 그때만 화면을 잰다. 한 번 끄는 동안은 버튼이 그대로여서 처음 잰 값을 쓴다.
  let dragRoom = null;
  function labelRoom() {
    if (!(streetView || pinned)) return null;
    if (!distSvg.classList.contains('is-panning')) return measureMap();
    if (dragRoom?.z !== mapCam.z) dragRoom = { ...measureMap(), z: mapCam.z };
    return dragRoom;
  }
  const pxIn = ({ width, height, scale }) => ([x, y]) => [
    (x - mapCam.x - mapCam.w / 2) * scale + width / 2,
    (y - mapCam.y - mapCam.h / 2) * scale + height / 2,
  ];
  // 더 확대할 수 없는 동네 지도. 한 곳은 점으로, 점이 서로 붙은 곳은 숫자로 보여 준다.
  const atDeepest = () => streetView && !pinned && mapCam.z >= mapMaxZoom;
  // 지도에 보이는 표시. 마지막 값은 점이면 카페 id, 숫자면 묶인 카페들이다.
  const mapMarks = () => (atDeepest() ? [...singleCafes(), ...clusterSpots] : clusterSpots);
  function markNear({ clientX, clientY }) {
    const box = distSvg.getBoundingClientRect();
    const toPx = pxIn(measureMap());
    let best = { far: 22 };
    for (const mark of mapMarks()) {
      const [x, y] = toPx(mark);
      const far = Math.hypot(x - (clientX - box.left), y - (clientY - box.top));
      if (far <= best.far) best = { found: mark[3], far };
    }
    return best.found;
  }
  // 고른 카페의 이름표. 축소해서 여러 곳이 한 숫자가 되면 그 숫자 위에 놓는다. 도시 지도에는 추천한 카페에만 놓는다.
  // 지도 안에 그려서 이름표 위에서 시작한 끌기와 휠도 지도가 받는다.
  let nameEl = null;
  let nameBox = null;
  // 확대하는 동안에는 점들의 사이가 계속 바뀐다. 이름표가 튀지 않게 자리를 두고, 멈추면 한 번만 다시 고른다.
  let nameTimer = 0;
  const holdName = () => {
    clearTimeout(nameTimer);
    nameTimer = setTimeout(() => {
      if (distSvg.classList.contains('is-panning')) return holdName();
      nameTimer = 0;
      renderLabels();
    }, 180);
  };
  // 고른 카페를 가리키는 점이나 숫자의 자리와 크기.
  const chosenSpot = (id = previewId) =>
    clusterSpots.find(([, , , cafes]) => cafes.some((c) => c.id === id)) ?? [...cafeCoords[id], dotRadius(id) + 1];
  function renderName(room) {
    if (!nameLayerEl) return;
    let last = nameBox;
    nameBox = null;
    const spot = room?.scale && previewId && chosenSpot();
    const toPx = spot && pxIn(room);
    const [x, y] = spot ? toPx(spot) : [];
    if (!spot || x < 0 || y < 0 || x > room.width || y > room.height) {
      nameLayerEl.textContent = '';
      nameEl = null;
      return;
    }
    const { width, height, scale } = room;
    const drawn = nameEl?.dataset.id === previewId && nameEl.dataset.room === String(width);
    if (!drawn) last = null;
    const radius = (r) => (r / mapCam.z) * scale;
    const others = mapMarks().filter((other) => other !== spot && other[3] !== previewId);
    const marks = [...others, ...pickSpots].map((other) => {
      const [ox, oy] = toPx(other);
      return { x: ox, y: oy, r: radius(other[2]) };
    });
    if (last && (last.z !== mapCam.z || distSvg.classList.contains('is-panning'))) holdName();
    const moving = !!last && nameTimer > 0;
    // 추천한 카페의 이름은 두 줄로 좁힌 것도 놓아 보고 다른 추천을 덜 가리는 쪽을 쓴다.
    const layouts = (moving ? [last.max] : pinned ? [170, 100] : [170]).map((max) => layName(width, max));
    const boxes = layouts.map((size) =>
      placeName(
        { x, y, r: radius(spot[2]) },
        size,
        room,
        moving ? [] : marks,
        last?.max === size.max ? last : null,
        moving,
        pinned ? PICKS : undefined,
      ),
    );
    const best = boxes[1]?.cost < boxes[0].cost ? 1 : 0;
    const size = layouts[best];
    if (!drawn || nameEl.dataset.max !== String(size.max)) drawName(width, size);
    nameBox = { ...boxes[best], max: size.max, z: mapCam.z };
    const { left, top } = nameBox;
    const { tail, hit } = nameShape(nameBox, { x, y }, size);
    const [hitEl, body] = nameEl.children;
    hitEl.setAttribute('x', hit.x);
    hitEl.setAttribute('y', hit.y);
    body.lastChild.setAttribute('d', tail);
    const at = (px, start, span, whole) => start + span / 2 + (px - whole / 2) / scale;
    nameEl.setAttribute(
      'transform',
      'translate(' + at(left, mapCam.x, mapCam.w, width) + ' ' + at(top, mapCam.y, mapCam.h, height) + ') scale(' + 1 / scale + ')',
    );
  }
  const pen = document.createElement('canvas').getContext('2d');
  function layName(width, max) {
    pen.font = '700 13px ' + getComputedStyle(distSvg).fontFamily;
    const wide = (text) => pen.measureText(text).width;
    const name = shortName(byId.get(previewId).name);
    const lines = nameLines(name, wide, Math.min(max, width - 60) - wide(' ›'));
    lines.push(lines.pop() + ' ›');
    return { max, lines, ...nameSize(lines, wide) };
  }
  function drawName(width, { max, lines, w, h }) {
    const name = shortName(byId.get(previewId).name);
    const make = (tag, attrs, ...children) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      node.append(...children);
      return node;
    };
    nameEl = make(
      'g',
      { class: 'map-name', role: 'button', tabindex: 0, 'aria-label': name + ' 상세 보기' },
      make('rect', { class: 'map-name-hit', width: Math.max(44, w), height: Math.max(44, h) }),
      make('g', { class: 'map-name-body' }, make('rect', { width: w, height: h, rx: 12 }), make('path', {})),
      make('rect', { class: 'map-name-ring', x: -3, y: -3, width: w + 6, height: h + 6, rx: 15 }),
      ...lines.map((line, i) => make('text', { x: w / 2, y: lineY(i) }, line)),
    );
    Object.assign(nameEl.dataset, { id: previewId, room: width, max });
    nameEl.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (mapDragged) return;
      // 누르기 쉽게 넓힌 투명한 자리에 다른 카페가 보이면 그 카페를 고른다.
      const under =
        ev.target.closest('.map-name-hit') &&
        document
          .elementsFromPoint(ev.clientX, ev.clientY)
          .map((node) => node.closest('[role=button]'))
          .find((node) => node && node !== nameEl && distSvg.contains(node));
      if (under) under.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      else openDetail(previewId);
    });
    nameEl.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      openDetail(previewId, true);
    });
    nameLayerEl.replaceChildren(nameEl);
  }
  function renderLabels(room = labelRoom()) {
    renderName(room);
    renderStations(room);
  }
  // 이름을 적을 한 곳짜리 점. 고른 카페는 이름표가 따로 있다.
  function singleCafes() {
    if (pinned || !streetView) return [];
    if (atDeepest())
      return [...shownIds].filter((id) => !stackedIds.has(id)).map((id) => [...cafeCoords[id], dotRadius(id) + 1 / markScale, id]);
    return clusterSpots.filter((spot) => spot[3].length === 1).map(([x, y, r, [c]]) => [x, y, r, c.id]);
  }
  function renderStations(room) {
    if (!stationLayerEl) return;
    const { width, height, scale, buttons } = room || {};
    const all = scale ? tileMap.stations() : [];
    const toPx = scale && pxIn(room);
    // 한 곳짜리 점에는 카페 이름을 적는다. 끝까지 확대해도 어느 카페인지 알 수 있다. 역 이름보다 먼저 놓는다.
    const singles = scale ? singleCafes().filter((spot) => spot[3] !== previewId) : [];
    let placed = [];
    if (all.length || singles.length) {
      const dots = atDeepest() ? CAFES.filter((c) => !stackedIds.has(c.id)) : [];
      // 점의 테두리까지 피한다. 크게 편 지도에서는 1단위가 여러 px 이라 markScale 로 나눠 1.5px 쯤으로 맞춘다.
      const spots = [
        ...dots.map((c) => [...cafeCoords[c.id], dotRadius(c.id) + 1 / markScale]),
        ...clusterSpots,
        ...pickSpots,
      ];
      const obstacles = [...buttons, ...(nameBox ? [nameBox] : [])];
      const block = (at, r) => {
        const [x, y] = toPx(at);
        if (x > -40 && y > -40 && x < width + 40 && y < height + 40) obstacles.push({ x, y, r });
      };
      for (const [x, y, r] of spots) block([x, y], (r / mapCam.z) * scale + 1);
      if (nearOn && userPos) block(mapProj(userPos.lng, userPos.lat), (5.8 / mapCam.z) * scale + 1);
      const size = Math.max(11.5, Math.min(14, (scale / mapCam.z) * 10));
      stationLayerEl.setAttribute('font-size', size);
      cafeNameLayerEl.setAttribute('font-size', size);
      const cafes = singles.map(([x, y, r, id]) => {
        const [px, py] = toPx([x, y]);
        return { name: shortName(byId.get(id).name), x: px, y: py, gap: (r / mapCam.z) * scale + 1, id, spot: [x, y] };
      });
      const stations = all.map((s) => {
        const [x, y] = toPx([s.x, s.y]);
        return { ...s, x, y, at: s };
      });
      placed = placeStations([...cafes, ...stations], obstacles, { width, height, size }).map((s) => ({
        ...s,
        textY: s.dy + size * 0.36,
      }));
    }
    renderCafeNames(placed.filter((s) => s.id), scale);
    placed = placed.filter((s) => !s.id);
    const used = new Set(placed.map((s) => s.at));
    stationEls.forEach((node, at) => {
      if (used.has(at)) return;
      node.remove();
      stationEls.delete(at);
    });
    for (const { at, dx, textY } of placed) {
      let node = stationEls.get(at);
      if (!node) {
        const NS = 'http://www.w3.org/2000/svg';
        node = document.createElementNS(NS, 'g');
        const mark = document.createElementNS(NS, 'circle');
        mark.setAttribute('r', '3.6');
        const name = document.createElementNS(NS, 'text');
        name.textContent = at.name;
        node.append(mark, name);
        stationEls.set(at, node);
        stationLayerEl.append(node);
      }
      const transform = 'translate(' + at.x + ' ' + at.y + ') scale(' + 1 / scale + ')';
      const spot = transform + dx + ' ' + textY;
      if (node.dataset.spot === spot) continue;
      node.dataset.spot = spot;
      node.setAttribute('transform', transform);
      node.lastChild.setAttribute('x', dx);
      node.lastChild.setAttribute('y', textY);
    }
  }
  function renderCafeNames(placed, scale) {
    const used = new Set(placed.map((s) => s.id));
    cafeNameEls.forEach((node, id) => {
      if (used.has(id)) return;
      node.remove();
      cafeNameEls.delete(id);
    });
    for (const { id, name, spot, dx, textY } of placed) {
      let node = cafeNameEls.get(id);
      if (!node) {
        node = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        node.textContent = name;
        // 이름을 누르면 그 이름의 카페를 고른다. 화면 읽기 프로그램에는 숫자와 점이 이미 이름을 알린다.
        node.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (!mapDragged) showMapPreview(id);
        });
        cafeNameEls.set(id, node);
        cafeNameLayerEl.append(node);
      }
      const [x, y] = spot;
      node.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + 1 / scale + ')');
      node.setAttribute('x', dx);
      node.setAttribute('y', textY);
    }
  }
  // 타일 여러 장이 이어서 도착하면 모아서 한 번만 놓는다. 도로를 그리는 일과 겹치지 않게 조금 기다린다.
  let stationTimer = 0;
  function queueStations() {
    clearTimeout(stationTimer);
    stationTimer = setTimeout(() => {
      dragRoom = null;
      renderLabels();
    }, 60);
  }
  function updateClusterVisibility() {
    const room = labelRoom();
    const deepest = atDeepest();
    if (clusterLayerEl) {
      renderClusters(lastDistItems);
      const useClusters = !deepest || clusterSpots.length > 0;
      clusterLayerEl.style.opacity = useClusters ? '1' : '0';
      clusterLayerEl.style.pointerEvents = useClusters ? 'auto' : 'none';
      clusterLayerEl.style.visibility = useClusters ? 'visible' : 'hidden';
    }
    if (dotLayerEl) {
      dotLayerEl.style.opacity = deepest ? '1' : '0';
      dotLayerEl.style.pointerEvents = deepest ? 'auto' : 'none';
      const inView = viewTest();
      if (deepest) addDotsInView();
      dotEls.forEach((dot, id) => {
        dot.style.display = stackedIds.has(id) ? 'none' : '';
        setMapButton(dot, deepest && shownIds.has(id) && !stackedIds.has(id) && inView(cafeCoords[id]));
      });
    }
    renderLabels(room);
    // 고르는 줄은 그 카페들이 숫자 하나로 모여 있는 동안만 둔다. 배율, 지도 크기, 조건이 바뀌어 숫자가 사라지거나 구성이 달라지면 닫는다.
    const same = ([, , , cafes]) => cafes.length === choices.length && cafes.every((c) => choices.includes(c));
    if (choices && !clusterSpots.some(same)) hideMapPreview();
  }
  function inRing([x, y], ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[j];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  }
  // 구 안에서 숫자와 이름을 놓을 수 있는 자리. home 은 경계에서 가장 먼 안쪽이라 숫자의 기본 자리로 쓴다.
  function districtSpots(center, ring) {
    const [xs, ys] = [0, 1].map((i) => ring.map((at) => at[i]));
    const [left, top] = [Math.min(...xs), Math.min(...ys)];
    const [width, height] = [Math.max(...xs) - left, Math.max(...ys) - top];
    const toEdge = ([x, y]) =>
      Math.min(
        ...ring.map(([ax, ay], i) => {
          const [bx, by] = ring[(i + 1) % ring.length];
          const [dx, dy] = [bx - ax, by - ay];
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
          return Math.hypot(ax + t * dx - x, ay + t * dy - y);
        }),
      );
    const spots = [];
    let home = center;
    let room = 0;
    for (let i = 1; i < 24; i++)
      for (let j = 1; j < 24; j++) {
        const at = [left + (width * i) / 24, top + (height * j) / 24];
        if (!inRing(at, ring)) continue;
        spots.push(at);
        const edge = toEdge(at);
        if (edge > room) [home, room] = [at, edge];
      }
    const far = ([x, y]) => Math.hypot(x - center[0], y - center[1]);
    return { home, spots: spots.sort((a, b) => far(a) - far(b)) };
  }
  // 작은 구가 붙어 있으면 숫자가 겹친다. 겹친 숫자만 자기 구 안에서 덜 겹치는 가까운 자리로 옮긴다.
  function spreadNumbers(groups, numberSize, z) {
    const overlap = (g, [x, y]) =>
      groups.reduce((sum, o) => {
        const gap = (numberSize(g) + numberSize(o) + 2) / z;
        return o === g ? sum : sum + Math.max(0, gap - Math.hypot(o.x - x, o.y - y));
      }, 0);
    for (let pass = 0; pass < 8; pass++) {
      let moved = false;
      for (const g of groups) {
        const mark = districtMarks.get(g.district);
        if (!mark || !overlap(g, [g.x, g.y])) continue;
        const cost = (at) => overlap(g, at) * 20 + Math.hypot(at[0] - mark.home[0], at[1] - mark.home[1]);
        let best = [g.x, g.y];
        let least = cost(best) - 0.001;
        for (const at of mark.spots) {
          const now = cost(at);
          if (now < least) [best, least] = [at, now];
        }
        if (best[0] === g.x && best[1] === g.y) continue;
        [g.x, g.y] = best;
        moved = true;
      }
      if (moved && pass !== 3) continue;
      const tight = groups.filter((g) => !g.tight && overlap(g, [g.x, g.y]) > 0.01);
      if (!tight.length) break;
      for (const g of tight) g.tight = true;
    }
  }
  const PIN = 10;
  // 숫자 원의 가장자리에서 옅은 바깥 테두리 끝까지의 너비.
  const RIM = 3.5;
  // 가까이 붙은 추천 카페를 겹치지 않을 만큼만 벌린다.
  function spreadPins(pins, z = mapCam.z) {
    const apart = (2 * PIN + 2) / z;
    for (let pass = 0; pass < 24; pass++)
      pins.forEach((a, i) =>
        pins.slice(i + 1).forEach((b) => {
          const [dx, dy] = a.x === b.x && a.y === b.y ? [1, 0] : [b.x - a.x, b.y - a.y];
          const far = Math.hypot(b.x - a.x, b.y - a.y);
          if (far >= apart) return;
          const push = (apart - far) / 2 / Math.hypot(dx, dy);
          a.x -= dx * push;
          a.y -= dy * push;
          b.x += dx * push;
          b.y += dy * push;
        }),
      );
  }
  const numberRadius = (n) => (n >= 20 ? 11.2 : n >= 10 ? 9.8 : n >= 4 ? 9 : 8);
  // keyOf 를 주면 그 값이 같은 카페끼리, 없으면 화면에서 가까운 카페끼리 묶는다. 묶은 자리는 서로 apart 넘게 떨어진다.
  function groupCafes(items, z, reach, keyOf, apart = 25) {
    const groups = [];
    for (const c of items) {
      const xy = cafeCoords[c.id];
      if (!xy) continue;
      const key = keyOf?.(c);
      let g = groups.find((group) =>
        keyOf ? group.key === key : Math.hypot(group.sx / group.n - xy[0], group.sy / group.n - xy[1]) < reach / z,
      );
      if (!g) {
        g = { key, sx: 0, sy: 0, n: 0, cafes: [] };
        groups.push(g);
      }
      g.sx += xy[0];
      g.sy += xy[1];
      g.n += 1;
      g.cafes.push(c);
    }
    if (keyOf) return groups;
    // The centroid moves as cafes join a group. Merge any remaining overlaps.
    for (let i = 0; i < groups.length; i++) {
      const a = groups[i];
      for (let j = i + 1; j < groups.length; j++) {
        const b = groups[j];
        if (Math.hypot(a.sx / a.n - b.sx / b.n, a.sy / a.n - b.sy / b.n) * z >= apart) continue;
        a.sx += b.sx;
        a.sy += b.sy;
        a.n += b.n;
        a.cafes.push(...b.cafes);
        groups.splice(j, 1);
        j = i;
      }
    }
    return groups;
  }
  function renderClusters(items) {
    if (!clusterLayerEl) return;
    const focusedKey = clusterLayerEl.contains(document.activeElement) && document.activeElement.dataset.key;
    clusterLayerEl.textContent = '';
    clusterSpots = [];
    pickSpots = [];
    stackedIds = new Set();
    if (!items) return;
    const deepest = atDeepest();
    const pxPerUnit = Math.min(distSvg.clientWidth / mapW, distSvg.clientHeight / mapH) || 1;
    const national = city === 'all' && !streetView;
    // 도로가 나오기 전의 도시 지도는 구마다 숫자 하나, 동네 지도는 가까운 카페끼리 묶은 숫자를 쓴다.
    const byDistrict = !national && !streetView && districtMarks.size > 0;
    const keyOf = pinned ? (c) => c.id : national ? (c) => c.city : byDistrict ? (c) => districtOf.get(c.id) : undefined;
    var zScale = mapCam.z * markScale;
    // 끝까지 확대하면 점끼리 겹치는 곳만 묶는다. 덜 확대했을 때 묶는 거리보다 짧아, 풀린 숫자가 끝에서 다시 묶이지 않는다.
    const tight = deepest ? 2 * DOT + DOT_LINE : undefined;
    // 지도를 끄는 동안에는 묶음이 그대로다. 카페가 많아 다시 묶으면 끌 때마다 느려진다.
    const sameStacks = deepest && stacks?.items === items && stacks.z === zScale;
    const groups = sameStacks ? stacks.groups : groupCafes(items, zScale, tight ?? (streetView ? 23 : 28), keyOf, tight);
    if (deepest) stacks = { items, z: zScale, groups };
    for (const g of groups) {
      g.city = g.cafes[0].city;
      g.district = byDistrict && !pinned ? g.key : null;
      g.firstId = g.cafes[0].id;
      g.visited = g.cafes.filter((c) => visits.has(c.id)).length;
      g.saved = g.cafes.filter((c) => saved.has(c.id)).length;
    }
    for (const g of groups) [g.x, g.y] = districtMarks.get(g.district)?.home || [g.sx / g.n, g.sy / g.n];
    var NS = 'http://www.w3.org/2000/svg';
    // tight 는 비켜도 겹치는 작은 구의 숫자다. 글자가 들어가는 만큼만 남기고 원을 줄인다.
    const numberSize = (g) =>
      pinned ? PIN : g.tight ? 4.6 + 1.6 * String(g.n).length : national ? 14 : numberRadius(g.n);
    // 자리는 배율과 구별 숫자로만 정해진다. 지도를 끌기만 할 때는 앞서 정한 자리를 그대로 쓴다.
    const layoutKey = byDistrict && zScale + groups.map((g) => g.key + g.n).join();
    const sameLayout = byDistrict && districtLayout?.key === layoutKey;
    if (sameLayout) groups.forEach((g, i) => Object.assign(g, districtLayout.at[i]));
    else if (pinned) {
      const spots = groups.map(({ x, y }) => [x, y]);
      spreadPins(groups, zScale);
      // 벌린 카페는 선으로 실제 자리를 가리킨다.
      groups.forEach((g, i) => {
        const [x, y] = spots[i];
        if (Math.hypot(g.x - x, g.y - y) * zScale < 3) return;
        const line = document.createElementNS(NS, 'path');
        line.setAttribute('class', 'pick-line');
        line.setAttribute('d', 'M' + g.x + ' ' + g.y + 'L' + x + ' ' + y);
        line.style.strokeWidth = 2 / zScale;
        pickSpots.push([x, y, 3.6 / markScale]);
        const spot = document.createElementNS(NS, 'circle');
        spot.setAttribute('class', 'pick-spot');
        for (const [key, value] of Object.entries({ cx: x, cy: y, r: 2.6 / zScale })) spot.setAttribute(key, value);
        clusterLayerEl.append(line, spot);
      });
    }
    else if (byDistrict) {
      spreadNumbers(groups, numberSize, zScale);
      districtLayout = { key: layoutKey, at: groups.map(({ x, y, tight }) => ({ x, y, tight })) };
    }
    if (byDistrict && !sameLayout) {
      const size = Math.min(13, 9 + (mapCam.z - 1) * 1.6);
      // 글꼴은 기기마다 폭과 높이가 달라(리눅스와 윈도의 대신 쓰는 한글 글꼴) 글자 상자를 실제로 잰다.
      // w, h 는 상자의 반 너비와 반 높이(숫자 원과 같은 단위), dx, dy 는 글자 기준점에서 상자 가운데까지(지도 단위)다.
      const boxes = new Map();
      for (const label of districtMarks.values()) {
        label.el.setAttribute('font-size', size / zScale);
        const b = label.el.getBBox();
        const [x, y] = ['x', 'y'].map((key) => Number(label.el.getAttribute(key)) || 0);
        // 지도가 화면에 없으면 잴 수 없으니 한 글자를 글자 크기만큼으로 친다.
        boxes.set(
          label,
          b.width
            ? { w: (b.width / 2) * zScale + 1, h: (b.height / 2) * zScale + 1, dx: b.x + b.width / 2 - x, dy: b.y + b.height / 2 - y }
            : { w: (size * label.name.length) / 2, h: size / 2 + 1, dx: 0, dy: 0 },
        );
      }
      const occupied = groups.map((g) => ({ x: g.x, y: g.y, r: numberSize(g) + 1 }));
      const place = (label, at, anywhere) => {
        const { el, ring } = label;
        const { w, h, dx, dy } = boxes.get(label);
        // 글자 상자의 가운데. 기준점(at)은 상자 가운데에서 dx, dy 만큼 떨어져 있다.
        const [x, y] = [at[0] + dx, at[1] + dy];
        const covered = occupied.some((b) => {
          const [dx, dy] = [Math.abs(b.x - x) * zScale, Math.abs(b.y - y) * zScale];
          return b.r ? Math.hypot(Math.max(0, dx - w), Math.max(0, dy - h)) < b.r : dx < w + b.w && dy < h + b.h;
        });
        // 자리를 옮긴 이름은 글자 전체가, 숫자에 붙인 이름은 가운데가 자기 구 안에 들어가야 한다.
        const inside = () =>
          anywhere === 'center'
            ? inRing(at, ring)
            : [-1, 0, 1].every((i) => [-1, 1].every((j) => inRing([x + (i * w) / zScale, y + (j * h) / zScale], ring)));
        if (covered || !(anywhere === true || inside())) return false;
        el.style.opacity = '0.92';
        el.setAttribute('x', at[0].toFixed(5));
        el.setAttribute('y', at[1].toFixed(5));
        el.style.strokeWidth = 2.2 / zScale;
        occupied.push({ x, y, w, h });
        return true;
      };
      const numbers = new Map(groups.map((g) => [g.district, g]));
      const empty = [];
      // 숫자가 있는 구의 이름을 먼저 놓는다. 숫자의 아래, 위, 옆에서 가운데가 구 안인 자리, 구 안의 가까운 빈 자리 순으로 찾는다.
      // 그래도 없으면 숫자에 바로 붙인다. 붙인 이름은 구 경계를 넘어도 그 숫자의 이름으로 읽힌다.
      for (const label of districtMarks.values()) {
        label.el.style.opacity = '0';
        const g = numbers.get(label.name);
        if (!g) {
          empty.push(label);
          continue;
        }
        const { w, h, dx, dy } = boxes.get(label);
        const gap = (numberSize(g) + 2.5 + h) / zScale;
        const side = (numberSize(g) + 2.5 + w) / zScale;
        const far = ([x, y]) => Math.hypot(x - g.x, y - g.y);
        // 붙인 자리는 글자 상자의 가장자리가 숫자 원에서 2.5 떨어지게 기준점을 정한다.
        const attached = [[0, gap], [0, -gap], [side, 0], [-side, 0]].map(([ox, oy]) => [g.x + ox - dx, g.y + oy - dy]);
        attached.some((at) => place(label, at, 'center')) ||
          [...label.spots].sort((a, b) => far(a) - far(b)).some((at) => place(label, at)) ||
          attached.some((at) => place(label, at, true));
      }
      for (const label of empty)
        if (label.major || mapCam.z >= 1.85)
          place(label, label.center, true) || label.spots.some((at) => place(label, at));
    }
    const inView = viewTest();
    groups.forEach(function (g) {
      if (deepest) {
        if (g.n === 1) return;
        for (const c of g.cafes) stackedIds.add(c.id);
      }
      var cx = g.x;
      var cy = g.y;
      const single = (streetView || pinned) && g.n === 1;
      const chosen = g.cafes.some((c) => choices?.includes(c) || ((single || deepest) && c.id === previewId));
      // 숫자는 여러 곳이 모인 자리에만 쓴다. 한 곳이면 끝까지 확대했을 때와 같은 점을 그린다.
      const dot = single && !pinned;
      var baseR = dot ? dotRadius(g.firstId) * markScale : numberSize(g) * (chosen ? 1.2 : 1);
      clusterSpots.push([cx, cy, (baseR + (dot ? 1 : RIM)) / markScale, g.cafes]);
      var r = (baseR / zScale).toFixed(5);
      var sw = (3.6 / zScale).toFixed(5);
      var fs = ((national ? 10 : 9) / zScale).toFixed(5);
      var wrap = document.createElementNS(NS, 'g');
      wrap.setAttribute('class', 'dist-cluster' + (pinned ? ' is-pick' : '') + (chosen ? ' is-selected' : ''));
      if (single) wrap.setAttribute('aria-pressed', String(chosen));
      wrap.dataset.key = g.district || g.firstId;
      // 보이는 크기는 그대로 두고 누르는 영역만 44px 까지 넓힌다. 옆 숫자의 영역과는 겹치지 않는다.
      const nearest = Math.min(
        ...groups.filter((o) => o !== g).map((o) => Math.hypot(o.x - cx, o.y - cy) * zScale),
      );
      for (const [name, radius] of [
        ['hit', Math.max(baseR, Math.min((22 * markScale) / pxPerUnit, nearest / 2))],
        ...(dot ? [] : [['ring', baseR + RIM - 1]]),
      ]) {
        const circle = document.createElementNS(NS, 'circle');
        circle.setAttribute('class', 'dist-cluster-' + name);
        circle.setAttribute('cx', cx.toFixed(5));
        circle.setAttribute('cy', cy.toFixed(5));
        circle.setAttribute('r', (radius / zScale).toFixed(5));
        circle.style.strokeWidth = 2 / zScale;
        wrap.append(circle);
      }
      var bg = document.createElementNS(NS, 'circle');
      bg.setAttribute('cx', cx.toFixed(5));
      bg.setAttribute('cy', cy.toFixed(5));
      bg.setAttribute('r', r);
      bg.setAttribute(
        'class',
        'dist-cluster-bg' + (g.visited === g.n ? ' has-visit' : g.saved === g.n ? ' has-saved' : ''),
      );
      bg.style.strokeWidth = sw;
      if (dot) {
        colorDot(bg, g.firstId);
        sizeDot(bg, g.firstId);
      }
      var txt = document.createElementNS(NS, 'text');
      txt.setAttribute('x', cx.toFixed(5));
      txt.setAttribute('y', cy.toFixed(5));
      txt.setAttribute('class', 'dist-cluster-text');
      txt.setAttribute('font-size', fs);
      txt.textContent = String(g.n);
      if (national) {
        const label = document.createElementNS(NS, 'text');
        label.setAttribute('class', 'dist-map-label city-label');
        label.setAttribute('x', cx + (g.city === '서울' ? -30 : 30) / zScale);
        label.setAttribute('y', cy);
        label.setAttribute('font-size', 12 / zScale);
        label.style.strokeWidth = 3 / zScale;
        label.textContent = g.city;
        wrap.append(label);
      }
      wrap.appendChild(bg);
      if (pinned) {
        const cup = document.createElementNS(NS, 'use');
        const size = 11 / zScale;
        for (const [key, value] of Object.entries({ href: '#glyph-coffee', x: cx - size / 2, y: cy - size / 2, width: size, height: size }))
          cup.setAttribute(key, value);
        wrap.append(cup);
      } else if (!dot) wrap.appendChild(txt);
      // 숫자 전체의 색은 모든 카페가 해당할 때만 쓴다. 일부만 해당하면 점으로 알린다.
      const marks = [];
      if (g.visited && g.visited < g.n) marks.push('has-visit');
      if (g.saved && g.saved < g.n && g.visited < g.n) marks.push('has-saved');
      marks.forEach((name, i) => {
        const mark = document.createElementNS(NS, 'circle');
        mark.setAttribute('class', 'dist-cluster-mark ' + name);
        mark.setAttribute('cx', (cx + ((i ? -0.72 : 0.72) * baseR) / zScale).toFixed(5));
        mark.setAttribute('cy', (cy - (0.72 * baseR) / zScale).toFixed(5));
        mark.setAttribute('r', (3.4 / zScale).toFixed(5));
        mark.style.strokeWidth = 1 / zScale;
        wrap.append(mark);
      });
      const counts = (g.visited ? ', 방문 ' + g.visited + '곳' : '') + (g.saved ? ', 저장 ' + g.saved + '곳' : '');
      const label = national
        ? g.city + ' 카페 ' + g.n + '곳' + counts + ', 지도 보기'
        : g.district
          ? g.district + ', 카페 ' + g.n + '곳' + counts + ', 확대'
          : g.n === 1
            ? cafeMapLabel(byId.get(g.firstId))
            : '카페 ' + g.n + '곳' + counts + (deepest ? ', 고르기' : ', 확대');
      setMapButton(wrap, inView([cx, cy]));
      makeMapButton(wrap, label, () => {
        if (national) {
          chooseCity(g.city);
          render();
          return;
        }
        if (g.district) {
          zoomToDistrict(g.district);
          return;
        }
        if (g.n === 1) {
          showMapPreview(g.firstId);
          return;
        }
        if (deepest) {
          showChoices(g.cafes);
          return;
        }
        var targetZ = Math.min(mapMaxZoom, mapCam.z * 4);
        mapCam.z = targetZ;
        mapCam.w = mapW / targetZ;
        mapCam.h = mapH / targetZ;
        mapCam.x = cx - mapCam.w / 2;
        mapCam.y = cy - mapCam.h / 2;
        applyMapCam();
      });
      clusterLayerEl.appendChild(wrap);
    });
    if (focusedKey) {
      const next =
        clusterLayerEl.querySelector('[data-key="' + CSS.escape(focusedKey) + '"][tabindex="0"]') ||
        clusterLayerEl.querySelector('[tabindex="0"]');
      next?.focus({ preventScroll: true });
    }
  }
  function zoomAt(factor, cxSvg, cySvg) {
    var oldZ = mapCam.z;
    var newZ = Math.max(1, Math.min(mapMaxZoom, oldZ * factor));
    if (Math.abs(newZ - oldZ) < 0.001) return;
    var rx = (cxSvg - mapCam.x) / mapCam.w;
    var ry = (cySvg - mapCam.y) / mapCam.h;
    mapCam.z = newZ;
    mapCam.w = mapW / newZ;
    mapCam.h = mapH / newZ;
    mapCam.x = cxSvg - rx * mapCam.w;
    mapCam.y = cySvg - ry * mapCam.h;
    applyMapCam();
  }
  function clientToSvg(clientX, clientY) {
    var rect = distSvg.getBoundingClientRect();
    if (!rect.width || !rect.height) return [mapCam.x + mapCam.w / 2, mapCam.y + mapCam.h / 2];
    var scale = Math.min(rect.width / mapCam.w, rect.height / mapCam.h);
    var drawW = mapCam.w * scale;
    var drawH = mapCam.h * scale;
    var offX = (rect.width - drawW) / 2;
    var offY = (rect.height - drawH) / 2;
    var sx = mapCam.x + ((clientX - rect.left - offX) / drawW) * mapCam.w;
    var sy = mapCam.y + ((clientY - rect.top - offY) / drawH) * mapCam.h;
    return [sx, sy];
  }
  function bindMapInteractions() {
    var pointers = new Map();
    var startX = 0,
      startY = 0;
    var startCamX = 0,
      startCamY = 0;
    var startPinchDist = 0,
      startPinchZ = 1;
    var startPinchMid = [0, 0];
    function getDist(a, b) {
      return Math.hypot(a.x - b.x, a.y - b.y);
    }
    distSvg.addEventListener('pointerdown', function (e) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        mapDragged = false;
        startX = e.clientX;
        startY = e.clientY;
        startCamX = mapCam.x;
        startCamY = mapCam.y;
      } else if (pointers.size === 2) {
        mapDragged = true;
        var arr = Array.from(pointers.values());
        startPinchDist = getDist(arr[0], arr[1]);
        startPinchZ = mapCam.z;
        startPinchMid = clientToSvg((arr[0].x + arr[1].x) / 2, (arr[0].y + arr[1].y) / 2);
      }
      distSvg.classList.add('is-panning');
      dragRoom = null;
      try {
        e.target.setPointerCapture(e.pointerId);
      } catch (_) {}
    });
    distSvg.addEventListener('pointermove', function (e) {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        var dx = e.clientX - startX;
        var dy = e.clientY - startY;
        if (Math.hypot(dx, dy) > 6) mapDragged = true;
        if (mapCam.z > 1.001 && mapDragged) {
          var rect = distSvg.getBoundingClientRect();
          var unitsPerPx = Math.max(mapCam.w / rect.width, mapCam.h / rect.height);
          mapCam.x = startCamX - dx * unitsPerPx;
          mapCam.y = startCamY - dy * unitsPerPx;
          applyMapCam();
        }
      } else if (pointers.size === 2 && startPinchDist > 10) {
        var arr = Array.from(pointers.values());
        var d = getDist(arr[0], arr[1]);
        var targetZ = Math.max(1, Math.min(mapMaxZoom, startPinchZ * (d / startPinchDist)));
        var midX = (arr[0].x + arr[1].x) / 2;
        var midY = (arr[0].y + arr[1].y) / 2;
        var rect2 = distSvg.getBoundingClientRect();
        var rx = (midX - rect2.left) / rect2.width;
        var ry = (midY - rect2.top) / rect2.height;
        mapCam.z = targetZ;
        mapCam.w = mapW / targetZ;
        mapCam.h = mapH / targetZ;
        mapCam.x = startPinchMid[0] - rx * mapCam.w;
        mapCam.y = startPinchMid[1] - ry * mapCam.h;
        applyMapCam();
      }
    });
    function endPointer(e) {
      pointers.delete(e.pointerId);
      if (pointers.size === 0) {
        distSvg.classList.remove('is-panning');
      } else if (pointers.size === 1) {
        var rem = Array.from(pointers.values())[0];
        startX = rem.x;
        startY = rem.y;
        startCamX = mapCam.x;
        startCamY = mapCam.y;
      }
    }
    // 페이지를 굴리다 지도가 마우스 밑으로 들어오면 페이지가 계속 움직인다.
    // 굴리기를 멈추고 마우스를 움직이거나 지도를 누르면 그때부터 휠이 지도를 확대한다.
    const WHEEL_PAUSE = 300;
    let pageWheel = null;
    let lastWheelZoom = -Infinity;
    function releasePageWheel(e) {
      if (!pageWheel || e.timeStamp - pageWheel.at < WHEEL_PAUSE) return;
      if (Math.hypot(e.clientX - pageWheel.x, e.clientY - pageWheel.y) >= 5) pageWheel = null;
    }
    // 카페와 숫자를 누른 것은 여기까지 오지 않는다. 작은 점은 손가락 너비(44px) 안에서 가장 가까운 곳을 고르고,
    // 그 밖의 빈 곳을 누르면 고른 카페를 놓는다.
    distSvg.addEventListener('click', (e) => {
      if (mapDragged || e.target.closest('.dist-land')) return;
      const near = atDeepest() && markNear(e);
      if (!near) hideMapPreview();
      else if (Array.isArray(near)) showChoices(near);
      else showMapPreview(near);
    });
    distSvg.addEventListener('pointerup', endPointer);
    distSvg.addEventListener('pointercancel', endPointer);
    distSvg.addEventListener(
      'wheel',
      function (e) {
        let factor = e.deltaY < 0 ? 1.25 : 0.8;
        // 트랙패드 두 손가락 확대도 ctrlKey 로 들어온다.
        if (!mapExpanded && !e.ctrlKey && !e.metaKey) {
          releasePageWheel(e);
          if (pageWheel) return;
          // 트랙패드로 밀 때 섞이는 가로 신호는 무시한다. 페이지에 넘기면 남은 움직임까지 페이지로 간다.
          if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
            e.preventDefault();
            return;
          }
          if (e.deltaY > 0 && mapCam.z <= 1.001) {
            // 끝까지 축소한 휠의 남은 움직임으로 페이지가 갑자기 밀리지 않게 잠깐 막는다.
            if (e.timeStamp - lastWheelZoom < WHEEL_PAUSE) e.preventDefault();
            return;
          }
          lastWheelZoom = e.timeStamp;
          // 트랙패드는 조금씩 자주 들어오므로 굴린 양만큼만 확대한다. 마우스 휠 한 칸이 약 100px 이다.
          const notches = (e.deltaY * (e.deltaMode ? 33 : 1)) / 100;
          factor = 0.8 ** Math.max(-1, Math.min(1, notches));
        }
        e.preventDefault();
        var pt = clientToSvg(e.clientX, e.clientY);
        zoomAt(factor, pt[0], pt[1]);
      },
      { passive: false },
    );
    distSvg.addEventListener('pointermove', releasePageWheel);
    distSvg.addEventListener('pointerdown', () => (pageWheel = null));
    window.addEventListener(
      'wheel',
      (e) => {
        if (!e.defaultPrevented) pageWheel = { x: e.clientX, y: e.clientY, at: e.timeStamp };
      },
      { passive: true },
    );
    // 작은 지도는 세로 밀기를 페이지에 넘기므로(touch-action: pan-y) 두 손가락 동작만 지도가 맡는다.
    for (const type of ['touchstart', 'touchmove'])
      distSvg.addEventListener(
        type,
        (e) => {
          if (e.touches.length > 1 && e.cancelable) e.preventDefault();
        },
        { passive: false },
      );
    mapZoomInBtn.addEventListener('click', function () {
      zoomAt(1.5, mapCam.x + mapCam.w / 2, mapCam.y + mapCam.h / 2);
    });
    mapZoomOutBtn.addEventListener('click', function () {
      zoomAt(1 / 1.5, mapCam.x + mapCam.w / 2, mapCam.y + mapCam.h / 2);
    });
    $('map-back').addEventListener('click', () => {
      if (streetView) setArea('all');
      else {
        chooseCity('all');
        render();
      }
    });
    mapZoomResetBtn.addEventListener('click', returnHome);
    mapExpandBtn.addEventListener('click', function () {
      if (mapExpanded) collapseMap();
      else {
        setMapExpanded(true);
        enterOverlay('map');
      }
    });
    mapLocateBtn.addEventListener('click', () => locate(true));
  }
  function buildDist() {
    if (!CAFES.length) {
      document.getElementById('map').hidden = true;
      return;
    }
    areaBounds = Object.create(null);
    const geo = city === 'all' ? korea : city === '서울' ? seoul : city === '부산' ? busan : null;
    tileMap = createTileMap(distSvg, CAFES, geo?.bounds, queueStations);
    mapMaxZoom = tileMap.maxZoom;
    districtZoom = Infinity;
    mapCam = { x: 0, y: 0, w: mapW, h: mapH, z: 1 };
    const proj = tileMap.project;
    mapProj = proj;
    var NS = 'http://www.w3.org/2000/svg';
    var frag = document.createDocumentFragment();
    // 확대하기 전부터 이름을 보여 줄 구·군. 나머지는 1.85배부터 보인다.
    const majorDistricts = {
      서울: ['마포구', '강남구', '송파구', '강서구', '관악구', '노원구', '은평구', '성동구'],
      부산: ['해운대구', '중구', '부산진구', '수영구', '기장군', '강서구', '영도구', '금정구'],
    }[city];
    function ringCentroid(ring) {
      var sx = 0,
        sy = 0,
        n = ring.length;
      if (!n) return [0, 0];
      for (var i = 0; i < n; i++) {
        sx += ring[i][0];
        sy += ring[i][1];
      }
      return [sx / n, sy / n];
    }
    distPaths = [];
    districtMarks = new Map();
    districtLayout = null;
    if (geo && Array.isArray(geo.districts)) {
      var defs = document.createElementNS(NS, 'defs');
      var filt = document.createElementNS(NS, 'filter');
      filt.setAttribute('id', 'region-shadow');
      filt.setAttribute('x', '-8%');
      filt.setAttribute('y', '-8%');
      filt.setAttribute('width', '116%');
      filt.setAttribute('height', '116%');
      var fe = document.createElementNS(NS, 'feDropShadow');
      fe.setAttribute('dx', '0');
      fe.setAttribute('dy', '1.4');
      fe.setAttribute('stdDeviation', '1.8');
      fe.setAttribute('flood-color', '#243B55');
      fe.setAttribute('flood-opacity', '0.16');
      filt.appendChild(fe);
      defs.appendChild(filt);
      frag.appendChild(defs);
      const ringPath = (ring) =>
        'M' +
        ring
          .map(([lng, lat]) => {
            const [x, y] = proj(lng, lat);
            return x.toFixed(3) + ',' + y.toFixed(3);
          })
          .join(' ') +
        'Z';
      if (surroundings[city]) {
        const land = document.createElementNS(NS, 'path');
        land.setAttribute('class', 'dist-surroundings');
        land.setAttribute('aria-hidden', 'true');
        land.setAttribute('pointer-events', 'none');
        land.setAttribute('d', surroundings[city].map(ringPath).join(''));
        frag.append(land);
      }
      var mapLayer = document.createElementNS(NS, 'g');
      mapLayer.setAttribute('class', 'dist-map-layer');
      mapLayer.setAttribute('filter', 'url(#region-shadow)');
      var labelLayer = document.createElementNS(NS, 'g');
      labelLayer.setAttribute('class', 'dist-label-layer');
      areaBounds = {};
      geo.districts.forEach(function (d) {
        var parts = [];
        var bestRing = null;
        (d.rings || []).forEach(function (ring) {
          if (!ring || !ring.length) return;
          if (!bestRing || ring.length > bestRing.length) bestRing = ring;
          parts.push(ringPath(ring));
        });
        if (!parts.length) return;
        const nArea =
          city === 'all'
            ? CAFES.filter((c) => c.city === d.name).length
            : CAFES.filter((c) => districtOf.get(c.id) === d.name).length;
        // 색은 카페 수를 뜻한다. 도시 지도는 16곳부터 진한 베이지, 나머지는 기본 베이지다.
        var tier =
          nArea >= 16
            ? ' tier-3'
            : nArea >= 9 || city !== 'all'
              ? ' tier-2'
              : nArea >= 3
                ? ' tier-1'
                : '';
        let bounds = null;
        var p = document.createElementNS(NS, 'path');
        p.setAttribute('d', parts.join(' '));
        p.setAttribute('class', 'dist-land' + tier);
        if (city === 'all' && cities.includes(d.name)) {
          p.addEventListener('click', () => {
            if (mapDragged) return;
            chooseCity(d.name);
            render();
          });
        } else if (city === 'all') p.style.pointerEvents = 'none';
        else {
          p.dataset.district = d.name;
          const points = d.rings.flat().map(([lng, lat]) => proj(lng, lat));
          const [xs, ys] = [0, 1].map((i) => points.map((at) => at[i]));
          bounds = {
            minX: Math.min(...xs),
            maxX: Math.max(...xs),
            minY: Math.min(...ys),
            maxY: Math.max(...ys),
          };
          p.addEventListener('click', () => {
            if (!mapDragged) zoomToDistrict(d.name);
          });
        }
        var titleEl = document.createElementNS(NS, 'title');
        titleEl.textContent = d.name + (nArea || city !== 'all' ? ' (' + nArea + '곳)' : '');
        p.appendChild(titleEl);
        mapLayer.appendChild(p);
        distPaths.push(p);
        if (bestRing && city !== 'all') {
          var ctr = ringCentroid(bestRing);
          var cxy = proj(ctr[0], ctr[1]);
          var txt = document.createElementNS(NS, 'text');
          txt.setAttribute('class', 'dist-map-label');
          txt.textContent = d.name;
          labelLayer.appendChild(txt);
          const ring = bestRing.map(([lng, lat]) => proj(lng, lat));
          districtMarks.set(d.name, {
            el: txt,
            name: d.name,
            ring,
            bounds,
            center: cxy,
            ...districtSpots(cxy, ring),
            major: majorDistricts.includes(d.name),
          });
        }
      });
      frag.appendChild(mapLayer);
      var riverLayer = document.createElementNS(NS, 'g');
      riverLayer.setAttribute('class', 'dist-river-layer');
      riverLayer.setAttribute('pointer-events', 'none');
      const river = rivers[city];
      if (river) {
        // 부산은 하구에서 바다색으로 옅어진다. 수영강과 낙동강 하구를 이은 선에 직각으로 옅어진다.
        if (city === '부산') {
          const [ax, ay] = proj(129.137, 35.157);
          const [bx, by] = proj(128.95, 35.109);
          const [ux, uy] = [ay - by, bx - ax].map((v) => v / Math.hypot(ax - bx, ay - by));
          const fade = document.createElementNS(NS, 'linearGradient');
          fade.id = 'river-fade';
          fade.setAttribute('gradientUnits', 'userSpaceOnUse');
          for (const [name, value] of Object.entries({ x1: ax + ux * 32, y1: ay + uy * 32, x2: ax, y2: ay }))
            fade.setAttribute(name, value.toFixed(2));
          fade.append(...['river', 'sea'].map((name, i) => {
            const stop = document.createElementNS(NS, 'stop');
            stop.setAttribute('class', 'water-' + name);
            stop.setAttribute('offset', i);
            return stop;
          }));
          defs.append(fade);
          riverLayer.style.setProperty('--river', 'url(#river-fade)');
        }
        const add = (d, w) => {
          const path = document.createElementNS(NS, 'path');
          path.setAttribute('d', d);
          if (w) path.setAttribute('data-w', w);
          riverLayer.append(path);
        };
        add(river.area.map(ringPath).join(''));
        for (const { w, pts } of river.lines) add(ringPath(pts).slice(0, -1), w);
        const clip = document.createElementNS(NS, 'clipPath');
        clip.id = 'river-clip';
        for (const path of distPaths) {
          const outline = document.createElementNS(NS, 'path');
          outline.setAttribute('d', path.getAttribute('d'));
          clip.append(outline);
        }
        defs.append(clip);
        riverLayer.setAttribute('clip-path', 'url(#river-clip)');
        frag.appendChild(riverLayer);
      }
      frag.appendChild(labelLayer);
    }
    var dotLayer = document.createElementNS(NS, 'g');
    dotLayer.setAttribute('class', 'dist-dot-layer');
    cafeCoords = Object.create(null);
    dotEls = new Map();
    for (const c of CAFES) cafeCoords[c.id] = proj(c.lng, c.lat);
    var clusterLayer = document.createElementNS(NS, 'g');
    clusterLayer.setAttribute('class', 'dist-cluster-layer');
    nameLayerEl = document.createElementNS(NS, 'g');
    nameLayerEl.setAttribute('class', 'dist-name-layer');
    nameEl = null;
    var userDotLayer = document.createElementNS(NS, 'g');
    userDotLayer.setAttribute('class', 'user-loc-layer');
    stationLayerEl = document.createElementNS(NS, 'g');
    stationLayerEl.setAttribute('class', 'dist-station-layer');
    stationLayerEl.setAttribute('aria-hidden', 'true');
    stationEls = new Map();
    cafeNameLayerEl = document.createElementNS(NS, 'g');
    cafeNameLayerEl.setAttribute('class', 'dist-cafe-name-layer');
    cafeNameLayerEl.setAttribute('aria-hidden', 'true');
    cafeNameEls = new Map();
    dotLayerEl = dotLayer;
    clusterLayerEl = clusterLayer;
    userDotLayerEl = userDotLayer;
    frag.appendChild(stationLayerEl);
    frag.appendChild(dotLayer);
    frag.appendChild(clusterLayer);
    frag.appendChild(cafeNameLayerEl);
    frag.appendChild(userDotLayer);
    frag.appendChild(nameLayerEl);
    distSvg.textContent = '';
    distSvg.appendChild(frag);
    tileMap.attach();
    for (const c of CAFES) {
      const [x, y] = cafeCoords[c.id];
      const b = (areaBounds[c.area] ??= { minX: x, maxX: x, minY: y, maxY: y });
      b.minX = Math.min(x, b.minX);
      b.maxX = Math.max(x, b.maxX);
      b.minY = Math.min(y, b.minY);
      b.maxY = Math.max(y, b.maxY);
    }
    // 구 전체를 고르면 지도에서 구를 눌렀을 때와 같은 범위를 보여 준다.
    for (const { name, bounds } of districtMarks.values()) areaBounds[city + '/' + name] ??= bounds;
    applyMapCam();
  }
  var previewId = null;
  // 끝까지 확대해도 숫자로 남은 자리에서 고르는 중인 카페들.
  let choices = null;
  var dpEl = document.getElementById('dist-preview');
  var dpTitle = document.getElementById('dp-title');
  var dpMeta = document.getElementById('dp-meta');
  var dpTags = document.getElementById('dp-tags');
  const dpList = $('dp-list');
  var dpClose = document.getElementById('dp-close');
  var dpOpen = document.getElementById('dp-open');
  function showMapPreview(id) {
    var c = byId.get(id);
    if (!c) return;
    previewId = id;
    setChoices(null);
    dpTitle.textContent = shortName(c.name);
    dpMeta.textContent = [placeOf(c), shortAddress(c.address), distLabel(c)].filter(Boolean).join(' · ');
    dpTags.innerHTML = menuHtml(menuLine(c));
    dpEl.hidden = false;
    markPreview();
    if (streetView || pinned) uncoverSpot(chosenSpot());
  }
  // 미리보기의 단추 대신 그 자리의 카페를 목록과 같은 줄로 보여 준다. 줄은 지우지 않고 숨긴다. 이어 누른 손을 막을 때 누른 줄을 다시 본다.
  function setChoices(cafes) {
    choices = cafes;
    for (const node of [dpMeta, dpTags, dpOpen]) node.hidden = !!cafes;
    dpList.hidden = !cafes;
    if (!cafes) return;
    // 한 건물의 카페는 짧은 주소가 같다. 층과 호수까지 적는다.
    dpList.innerHTML = cafes.map((c) => rowHtml(c, { after: [addressRest(c.address)].filter(Boolean) })).join('');
  }
  function showChoices(cafes) {
    previewId = null;
    setChoices(cafes);
    dpTitle.textContent = '카페 ' + cafes.length + '곳 중에서 고르세요';
    dpEl.hidden = false;
    markPreview();
    const spot = chosenSpot(cafes[0].id);
    uncoverSpot(spot);
    if (!mapExpanded) revealChoices(spot);
  }
  // 작은 지도에서는 고르는 줄이 지도 밑에 나온다. 화면 아래에 붙은 막대에 가린 만큼만 페이지를 굴리고, 누른 숫자는 화면에 남긴다.
  function revealChoices(spot) {
    const room = measureMap();
    const number = distSvg.getBoundingClientRect().top + pxIn(room)(spot)[1] - (spot[2] / mapCam.z) * room.scale;
    const end = resultBar.hidden ? innerHeight : Math.min(innerHeight, resultBar.getBoundingClientRect().top);
    const top = Math.min(dpEl.getBoundingClientRect().bottom + 8 - end, number - 8);
    if (top > 0) scrollBy({ top, behavior: glide() });
  }
  const dpButton = () => (choices ? dpList.firstElementChild : dpOpen);
  // 큰 지도에서는 미리보기가 지도 아래쪽을 덮는다. 고른 표시가 그 밑이나 지도 밖에 있으면 보이는 곳까지 지도를 민다.
  function uncoverSpot(spot) {
    const room = measureMap();
    const [x, y] = pxIn(room)(spot);
    const r = (spot[2] / mapCam.z) * room.scale + 8;
    const bottom = mapExpanded ? dpEl.getBoundingClientRect().top - distSvg.getBoundingClientRect().top : room.height;
    const outside = (at, end) => (at < 0 ? at - r : at > end ? at + r - end : 0);
    const dx = outside(x, room.width);
    const dy = mapExpanded && y > 0 ? Math.max(0, y + r - bottom) : outside(y, bottom);
    if (!dx && !dy) return;
    mapCam.x += dx / room.scale;
    mapCam.y += dy / room.scale;
    applyMapCam();
  }
  function hideMapPreview() {
    if (!previewId && !choices) return;
    previewId = null;
    setChoices(null);
    dpEl.hidden = true;
    markPreview();
  }
  function markPreview() {
    dotEls.forEach((dot, id) => {
      paintDot(dot, id);
      sizeDot(dot, id);
    });
    updateClusterVisibility();
  }
  // 큰 지도에서는 미리보기 높이만큼 지도 버튼을 위로 올린다.
  new ResizeObserver(() => {
    mapWrapEl.style.setProperty('--preview', dpEl.offsetHeight + 'px');
    if (mapExpanded) queueStations();
  }).observe(dpEl);
  dpClose.addEventListener('click', hideMapPreview);
  dpList.addEventListener('click', (e) => {
    const row = e.target.closest('.row');
    if (!row) return;
    showMapPreview(row.dataset.id);
    dpOpen.focus({ preventScroll: true });
  });
  dpOpen.addEventListener('click', function (e) {
    if (previewId) openDetail(previewId, e.detail === 0);
  });
  function renderDist(items) {
    if (!CAFES.length) return;
    const chosen = view.area === 'all' ? [] : CAFES.filter((c) => inPlace(c, view.area));
    const active = new Set(chosen.map((c) => districtOf.get(c.id)));
    for (const path of distPaths) path.classList.toggle('is-active', active.has(path.dataset.district));
    shownIds = new Set(items.map((c) => c.id));
    lastDistItems = items;
    pinned = !!currentPick();
    markPreview();
    renderUserDot();
    renderMapText();
  }
  function syncTabs() {
    var btns = tabsEl.querySelectorAll('.tab');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].dataset.tab === view.tab;
      btns[i].classList.toggle('is-on', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    // 방문 기록이 없으면 「전체」와 같다. 보고 있을 때는 마지막 도장을 지워도 남겨 지금 어디인지 보인다.
    tabsEl.querySelector('[data-tab=unvisited]').hidden = !visits.size && view.tab !== 'unvisited';
    // 기록이 없으면 지도의 색이 하나뿐이다.
    $('legend').hidden = !visits.size && !saved.size;
    // 파일로 옮기는 것은 이 기기의 기록이다. 계정 기록을 볼 때는 숨긴다.
    $('records-file').hidden = !!records.account || !['saved', 'visit'].includes(view.tab);
  }
  function syncNearBtn() {
    mapLocateBtn.classList.toggle('is-on', nearOn);
    nearBtn.classList.toggle('is-on', nearOn);
    nearBtn.setAttribute('aria-pressed', nearOn ? 'true' : 'false');
  }
  const noLocation = '이 기기에서는 위치 기능을 지원하지 않습니다.';
  // 좌표는 보내지 않지만, 내 주변 지도 조각을 받아 오면 지도 서버가 대략의 동네를 알 수 있다.
  const locationUse =
    '내 위치는 거리 계산과 지도 표시에만 쓰고 저장하지 않아요. 내 주변 지도를 열면 지도 서버가 대략 어느 동네인지 알 수 있어요.';
  // 위치를 쓰기 어려우면 지역을 고르는 버튼을 함께 보여 준다. 큰 지도는 위쪽 안내를 가리므로 지도 안에도 보여 준다.
  function showNote(msg, offerArea = false) {
    locNote.textContent = msg;
    locNote.hidden = !msg;
    $('loc-area').hidden = !offerArea;
    $('map-note').hidden = !msg;
    $('map-note-area').hidden = !offerArea;
    $('map-note-text').textContent = msg;
  }
  function syncUrl() {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries({
      city: city === 'all' ? '' : city,
      q: view.q,
      area: view.area === 'all' ? '' : view.area,
      coffee: [...view.tags].join(','),
      tab: view.tab === 'all' ? '' : view.tab,
      pick: currentPick() ? '1' : '',
      cafe: byId.has(overlayState()) ? overlayState() : '',
    })) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== location.href) history.replaceState(history.state, '', url);
  }
  // 다시 그리면 누른 버튼이 없어지거나 숨겨진다. 같은 버튼이나 가까운 버튼으로 초점을 돌린다.
  function focusSpot() {
    const node = document.activeElement;
    if (!shellEl.contains(node)) return null;
    const row = node.closest('[id]');
    const key = ['id', 'key', 'areaKey'].find((k) => node.dataset[k]);
    const attr = { id: 'data-id', key: 'data-key', areaKey: 'data-area-key' }[key];
    return {
      node,
      find: () => (key ? row.querySelector('[' + attr + '="' + CSS.escape(node.dataset[key]) + '"]') : null),
      fallback: node.closest('#map')
        ? '#map-expand-btn'
        : node.closest('#result-bar')
          ? '#result-count'
          : row === listEl
            ? '#tabs .is-on'
            : '#city-row .is-on',
    };
  }
  const canFocus = (node) => !!node && node.isConnected && node.getClientRects().length > 0;
  function restoreFocus(spot) {
    if (!spot || canFocus(spot.node)) return;
    if (document.activeElement !== document.body && document.activeElement !== spot.node) return;
    const next = [spot.find(), document.querySelector(spot.fallback), document.querySelector('#tabs .is-on')].find(
      canFocus,
    );
    if (!next) return;
    next.focus({ preventScroll: true });
    if (next.classList.contains('chip')) next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  let clickSpot = null;
  shellEl.addEventListener('click', () => (clickSpot = focusSpot()), true);
  shellEl.addEventListener('click', () => restoreFocus(clickSpot));

  // 주소에 있는 지역을 연다. 지역 이름이 바뀌었으면 지금 목록에 있는 이름으로 잇는다.
  function openArea(area) {
    if (!area) return;
    const has = (key) => cafes.some((c) => c.area === key);
    const addWords = (words) => (view.q = (view.q + ' ' + words).trim());
    // 주소의 이름이 constructor 같은 객체 기본 속성이면 없는 지역으로 본다.
    const own = (names, key) => (Object.hasOwn(names, key) ? names[key] : null);
    const seoulName = own({ 도산: '서울/청담', 삼각지: '서울/남영·서울역' }, area.replace(/^서울\//, ''));
    const name = area.replace(/^부산\//, '');
    const old = area === name && city === '서울' ? null : own(busanAreas, name);
    if (has(area) || cafes.some((c) => c.district === area)) setArea(area);
    else if (has(seoulName)) setArea(seoulName);
    else if (old && (!old.areas.length || old.areas.some((a) => has('부산/' + a)))) {
      if (old.areas.length === 1) setArea('부산/' + old.areas[0]);
      else {
        // 여러 상권으로 나뉜 곳은 구 이름으로 찾아 예전과 같은 카페를 모두 보여 준다.
        if (city !== '부산') chooseCity('부산');
        addWords(old.district);
      }
    } else {
      // 새 상권 주소로 들어왔는데 목록이 아직 예전 것이면 그 상권이 있던 예전 지역을 연다.
      const before = Object.keys(busanAreas).find(
        (key) => busanAreas[key].areas.includes(name) && has('부산/' + key),
      );
      if (before) setArea('부산/' + before);
      else addWords(area);
    }
  }

  // 걸린 조건과 결과 수를 목록 바로 위에 두고, 그 자리가 화면 밖이면 화면 아래에 붙인다(CSS sticky).
  const resultBar = $('result-bar');
  const listTop = () => (emptyEl.hidden ? listCard : emptyEl).getBoundingClientRect().top;
  function clearSearch() {
    searchInput.value = view.q = '';
    searchClear.hidden = true;
  }
  function conditions() {
    const place = view.area === 'all' ? city : view.area;
    return [
      view.tab !== 'all' && [tabsEl.querySelector('[data-tab=' + view.tab + ']').textContent, () => (view.tab = 'all')],
      place !== 'all' && [AREA_LABEL[place] || place, () => (view.area === 'all' ? chooseCity('all') : setArea('all'))],
      ...[...view.tags].map((t) => [TAG_LABEL[t], () => view.tags.delete(t)]),
      view.q && ['“' + search.used(view.q) + '”', clearSearch],
      nearOn && ['가까운 순', leaveNear],
    ].filter(Boolean);
  }
  function renderResultBar(count) {
    const conds = conditions();
    resultBar.hidden = !conds.length || !!currentPick();
    resultCount.textContent = '카페 ' + count + '곳';
    $('result-conds').replaceChildren(
      ...conds.map(([label, clear]) => {
        const button = el('button', 'cond');
        button.type = 'button';
        button.setAttribute('aria-label', label + ' 조건 풀기');
        button.append(el('span', 'cond-label', label));
        button.insertAdjacentHTML('beforeend', '<svg class="glyph" aria-hidden="true"><use href="#glyph-x"></use></svg>');
        button.onclick = () => clearFromBar(clear);
        return button;
      }),
    );
    // 조건이 하나면 × 로 푼다.
    resetBtn.hidden = conds.length < 2;
    syncResultGo();
  }
  // 브라우저는 조금 보이는 조건에 초점이 가면 줄을 끝까지 밀어 주지 않는다. 누를 때는 손 밑에서 움직이지 않게 둔다.
  $('result-conds').addEventListener('focusin', (e) => {
    if (e.target.matches(':focus-visible')) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  function clearFromBar(clear) {
    // 목록을 내려 보고 있었거나 목록으로 가는 중이었으면 바뀐 목록의 처음부터 보여 준다.
    // 가는 중에 조건을 풀면 지도 위 내용의 높이가 바뀌어, 처음에 정한 도착 자리가 맞지 않는다.
    const going = performance.now() < goingUntil;
    const reading = listTop() < resultBar.getBoundingClientRect().top;
    clear();
    render();
    if (!going && !reading) return;
    goToList(going ? 'smooth' : 'auto');
    // 줄이 사라졌으면 보고 있는 목록에서 이어 간다.
    if (resultBar.hidden) listEl.querySelector('.row')?.focus({ preventScroll: true });
  }
  function syncResultGo() {
    // 줄이 목록 바로 위 제자리에 있어도 첫 카페가 화면 아래에 있으면 버튼을 남긴다. 카페가 없으면 볼 목록이 없다.
    const top = listTop();
    $('result-go').hidden = listCard.hidden || top < resultBar.getBoundingClientRect().bottom + 24 && top < window.innerHeight - 60;
  }
  // 목록으로 부드럽게 가는 중인지. 스크롤이 이어지는 동안 늘리고, 멈추면 곧 끝난다.
  let goingUntil = 0;
  window.addEventListener(
    'scroll',
    () => {
      const now = performance.now();
      if (now < goingUntil) goingUntil = now + 300;
    },
    { passive: true },
  );
  function goToList(behavior = glide()) {
    goingUntil = behavior === 'smooth' ? performance.now() + 500 : 0;
    scrollTo({ top: scrollY + listTop() - resultBar.offsetHeight - 16, behavior });
  }
  $('result-go').onclick = () => {
    resultCount.focus({ preventScroll: true });
    goToList();
  };
  window.addEventListener('scroll', syncResultGo, { passive: true });
  new ResizeObserver(syncResultGo).observe(document.body);
  // 휴대폰 화면 키보드는 화면 아래에 붙인 것을 가린다. 가린 만큼 올린다. 손가락으로 확대한 화면에서는 그대로 둔다.
  const seen = window.visualViewport;
  function liftResultBar() {
    const covered = seen.scale > 1.01 ? 0 : document.documentElement.clientHeight - seen.height - seen.offsetTop;
    resultBar.style.setProperty('--keyboard', Math.max(0, covered) + 'px');
  }
  for (const type of ['resize', 'scroll']) seen?.addEventListener(type, liftResultBar);

  let lastFilter = '';
  let lastBack = '';
  function render() {
    const spot = focusSpot();
    const filter = filterKey();
    if (!currentPick()) pickFor = null;
    if (filter !== lastFilter) {
      limit = 40;
      if (locNote.textContent === missingCafe) showNote('');
    }
    lastFilter = filter;
    if (backKey() !== lastBack) dropResult();
    lastBack = backKey();
    for (const [key, chip] of cityChips) {
      chip.btn.classList.toggle('is-on', key === city);
      chip.btn.setAttribute('aria-pressed', String(key === city));
      markEmpty(
        chip,
        !cafes.some(
          (c) => (key === 'all' || key === c.city) && passView(c) && passTags(c, view.tags) && passQuery(c),
        ),
      );
    }
    syncUrl();
    var items = getVisible();
    syncTabs();
    if (previewId && !items.some((c) => c.id === previewId)) hideMapPreview();
    // 저장과 방문 표시를 새로 적는다. 그 자리의 카페가 달라졌으면 지도를 그릴 때 닫힌다.
    if (choices) setChoices(choices);
    syncNearBtn();
    syncChips(currentPick() ? getMatched() : items);
    renderPick();
    renderList(items);
    renderDist(items);
    renderResultBar(items.length);
    syncArrows.forEach((sync) => sync());
    showPickOnMap();
    syncStamps();
    restoreFocus(spot);
  }
  const renderStamps = mountStamps({
    cafes,
    visits,
    gone,
    partialList,
    scopeNote: recordScope,
    tagName: (t) => TAG_LABEL[t] || tagLabel(t),
    openCafe: openDetail,
    openPage,
  });
  const syncStamps = () => renderStamps({ ...view, city }, byId.get(activeId));
  function renderPick() {
    const pick = currentPick();
    $('pick').hidden = !pick;
    if (!pick) return;
    const { picks, total, lacks } = pick;
    const more = total > picks.length;
    $('pick-answers').textContent = [city, ...answers(view).map(([, name]) => name)].join(' · ');
    $('pick-title').textContent = more
      ? '조건에 맞는 ' + total + '곳 중 ' + picks.length + '곳'
      : total
        ? '조건에 맞는 카페 ' + total + '곳'
        : picks.length
          ? '모두 맞는 카페는 없어요'
          : '맞는 카페가 없어요';
    const others = '주소를 공유하면 받는 사람에게는 다른 카페가 나올 수 있어요.';
    $('pick-how').textContent = more
      ? pickedFrom
        ? '조건에 맞는 카페 중 지금 위치에서 가까운 곳부터 골랐어요. ' + others
        : '순위가 아니에요. 답에 맞는 카페 중에서 골랐어요.'
      : total
        ? '조건에 모두 맞는 카페를 ' + (pickedFrom ? '가까운 곳부터 ' : '') + '빠짐없이 보여 줘요. 순위가 아니에요.'
        : picks.length
          ? '대신 조건이 하나만 빠진 카페 ' +
            picks.length +
            '곳을 ' +
            (pickedFrom
              ? (view.area !== 'all' && picks.some((c) => inPlace(c, view.area))
                  ? '고른 동네부터, 그 안에서는 지금 위치에서 가까운 순서로 보여 줘요. '
                  : '지금 위치에서 가까운 곳부터 보여 줘요. ') + others
              : '보여 줘요. ' +
                ([...lacks.values()].includes('area') ? '다른 동네는 고른 동네에서 가까운 곳부터예요.' : '순위가 아니에요.'))
          : '조건이 하나만 빠진 카페도 없어요. 다시 고르기를 눌러 조건을 바꿔 보세요.';
    $('pick-all').hidden = !more;
    $('pick-all').textContent = total + '곳 모두 보기';
  }
  function startPick() {
    picked = pickOnMap = null;
    pickFitted = false;
    pickFor = filterKey();
    render();
  }
  // 지도를 고른 카페에 맞춘다. 새로 골랐을 때만 옮기고, 그 뒤에 사용자가 움직인 지도는 건드리지 않는다.
  function showPickOnMap() {
    const pick = currentPick();
    if (pick && pick === pickOnMap) return;
    const camNow = () => distSvg.getAttribute('viewBox');
    const untouched = pickOnMap === null || camNow() === pickCam;
    if (untouched && pickOnMap && pickFitted) {
      pickFitted = false;
      fitAreaBounds(view.area);
    }
    pickOnMap = pick;
    if (!pick || !untouched) return;
    pickFitted = fitPick(pick.picks);
    pickCam = camNow();
    markHome();
  }
  function fitPick(picks) {
    if (!picks.length) return false;
    const spots = picks.map((c) => cafeCoords[c.id]);
    const inPicks = (c) => picks.includes(c);
    if (view.area === 'all' && pickedFrom) {
      // 도시 전체에서 가까운 곳을 골랐으면 그곳들과 내 위치를 비춘다. 5km 넘게 떨어져 있으면 카페가 다시 뭉치므로 카페만 비춘다.
      const me = Math.min(...picks.map((c) => distM(pickedFrom, c))) <= 5000 ? mapProj(pickedFrom.lng, pickedFrom.lat) : null;
      const bounds = boundsOf([...spots, ...(me ? [me] : [])]);
      // 구를 눌렀을 때처럼 이 배율부터 동네 지도로 보여 준다.
      districtZoom = 1;
      fitBounds(bounds);
      uncoverNumbers(bounds, inPicks, picks, me);
      districtZoom = mapCam.z;
      return true;
    }
    // 고른 도시, 구, 동네에서 시작한다. 카페가 겹치면 떨어져 보일 때까지 확대하되, 고른 곳이 지도를 꽉 채우는 데서 멈춘다.
    // 더 확대하면 어느 동네를 보고 있는지 알기 어렵다. 그래도 겹치는 카페는 spreadPins 가 벌린다.
    const inside = boundsOf(spots);
    const area = areaBounds[view.area];
    districtZoom = Infinity;
    const place = area && boundsOf([[area.minX, area.minY], [area.maxX, area.maxY], ...spots]);
    const gap = Math.min(...spots.flatMap((a, i) => spots.slice(i + 1).map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]))));
    const stage = place ? zoomFor(place) : 1;
    const z = Math.max(stage, Math.min(zoomFor(inside), (2 * PIN + 2) / gap, stage * (place ? 1.35 : 1.2)));
    const center = (size, low, high, middle) => {
      const room = size / z / 1.35 / 2;
      return Math.max(high - room, Math.min(low + room, middle)) - size / z / 2;
    };
    mapCam = {
      z,
      w: mapW / z,
      h: mapH / z,
      x: center(mapW, inside.minX, inside.maxX, place ? (place.minX + place.maxX) / 2 : mapW / 2),
      y: center(mapH, inside.minY, inside.maxY, place ? (place.minY + place.maxY) / 2 : mapH / 2),
    };
    applyMapCam();
    // 표시가 지도 끝에서 잘리지 않게 그 크기만큼 여유를 둔다. 위쪽에는 이름표가 들어갈 높이(46px)도 둔다.
    const rim = (PIN + RIM) / z;
    const name = 46 / (Math.min(distSvg.clientWidth / mapW, distSvg.clientHeight / mapH) || 1) / z;
    uncoverNumbers(boundsOf(spots.flatMap(([x, y]) => [[x - rim, y - rim - name], [x + rim, y + rim]])), inPicks, picks);
    return true;
  }
  function populateDetail(c) {
    dName.textContent = c.name;
    dSub.textContent = c.areaName;
    dAddress.textContent = plainAddress(c.address);
    $('d-how').open = false;
    const [year, month, day] = (c.verified_at || '').split('-').map(Number);
    $('d-checked').hidden = !day;
    $('d-checked').textContent = day
      ? year + '년 ' + month + '월 ' + day + '일에 정리했어요. 매장을 방문한 날은 아니에요.'
      : '';
    for (const [i, key] of ['naver', 'kakao', 'google'].entries()) {
      const link = dMapLinks.querySelectorAll('a')[i];
      link.href = c.links[key];
      const provider = ['네이버 지도', '카카오맵', 'Google 지도'][i];
      link.textContent = provider;
      link.setAttribute('aria-label', provider + '에서 찾기: ' + c.name + ' (새 창)');
    }
    $('record-scope').textContent = recordScope;

    dTags.replaceChildren(
      ...[...(c.confidence === 'X' ? ['메뉴 미확인'] : []), ...menuOf(c).map((t) => TAG_LABEL[t] || tagLabel(t))].map((label) =>
        el('span', 'tag-pill', label),
      ),
    );
    dMemo.value = drafts.get(c.id) ?? memos.get(c.id) ?? '';
    dMemoStatus.textContent = drafts.has(c.id) ? '아직 저장하지 못한 메모예요. 다시 저장해 주세요.' : '';
    dMemoStatus.classList.toggle('is-error', drafts.has(c.id));
    memoAlert.hidden = true;

    $('d-report-link').href = cafeReportUrl(c);
    $('d-report-link').setAttribute('aria-label', '폐업·메뉴 수정 제보: ' + c.name + ' (Google 설문, 새 탭)');
    showNearby(c);
    syncSaveBtn(c);
    dDate.value = todayStr();
    syncVisitBtn(c);
    syncStamps();
  }
  // 필터와 상관없이 등록된 카페 전체에서 찾는다. 1km 안에 없으면 칸을 숨긴다.
  function showNearby(c) {
    const near = cafes
      .filter((o) => o.id !== c.id)
      .map((o) => ({ id: o.id, name: shortName(o.name), m: distM(c, o) }))
      .filter((o) => o.m <= 1000)
      .sort((a, b) => a.m - b.m)
      .slice(0, 3);
    $('d-nearby').hidden = !near.length;
    $('d-nearby-list').replaceChildren(
      ...near.map((o) => {
        const button = el('button', 'nearby-cafe');
        button.type = 'button';
        button.setAttribute('aria-label', o.name + ', 직선거리 ' + fmtDist(o.m));
        button.append(el('span', '', o.name), el('span', '', fmtDist(o.m)));
        // 누른 버튼이 없어지므로 초점을 새 카페 이름으로 옮긴다.
        button.onclick = () => openDetail(o.id, true);
        const item = el('li');
        item.append(button);
        return item;
      }),
    );
  }
  function syncSaveBtn(c) {
    var on = saved.has(c.id);
    dSave.classList.toggle('is-on', on);
    dSave.setAttribute('aria-pressed', on ? 'true' : 'false');
    dSaveLabel.textContent = on ? '저장됨' : '저장';
  }
  function syncVisitBtn(c) {
    var on = visits.has(c.id);
    dVisit.classList.toggle('is-on', on);
    dVisit.setAttribute('aria-pressed', on ? 'true' : 'false');
    dVisitLabel.textContent = on ? '방문 완료' : '방문 도장 찍기';
    // 도장을 실수로 지워도 다시 찍으면 그 날짜로 돌아오게, 지운 뒤에는 날짜 칸을 그대로 둔다.
    if (on) dDate.value = visits.get(c.id);
    else if (!dDate.value || !dDate.checkValidity()) dDate.value = todayStr();
    visitCard.classList.toggle('is-on', on);
    if (!on) visitCard.classList.remove('is-landing');
    $('visit-day').textContent = dDate.value.replaceAll('-', '.');
  }
  function isCompact() {
    return window.matchMedia('(max-width: 899.98px)').matches;
  }
  // 상세 창, 큰 지도, 질문 창은 방문 기록 한 칸을 함께 쓴다. 뒤로 가기는 창만 닫는다.
  let leaving = false;
  let leaveTimer = 0;
  let leftAt = 0;
  const overlayState = () => history.state?.brewmapOverlay;
  const openOverlay = () => (quickEl.open ? quick.mode : mapExpanded ? 'map' : detailEl.hidden ? null : activeId);
  // 제목을 눌러 처음 화면으로 갈 때마다 방문 기록에 새 화면을 쌓는다. 번호가 다른 칸으로 가면 그 칸의 주소로 화면을 다시 만든다.
  let pageNo = history.state?.brewmapPage ?? 0;
  // 주소에 넣지 않는 것(펼친 줄 수, 보던 자리, 지도 위치, 가까운 순). 새로고침하면 사라진다.
  const pages = new Map();
  function keepPage() {
    pages.set(pageNo, { limit, scroll: scrollY, near: nearOn, map: keptMap() });
  }
  const keptMap = () => ({ city, cam: { ...mapCam }, districtZoom, cafe: previewId });
  function returnMap(kept) {
    if (kept?.city !== city) return;
    districtZoom = kept.districtZoom;
    mapCam = { ...kept.cam };
    applyMapCam();
    if (shownIds.has(kept.cafe)) showMapPreview(kept.cafe);
  }
  // 열린 창을 방문 기록은 그대로 두고 화면에서만 닫는다.
  function hideOverlays() {
    hideDetail();
    quickEl.close();
    if (mapExpanded) setMapExpanded(false);
  }
  function goHome() {
    if (leaving) return;
    if (conditions().length || openOverlay()) {
      keepPage();
      history.scrollRestoration = 'manual';
      pageNo += 1;
      history.pushState({ ...history.state, brewmapPage: pageNo, brewmapOverlay: null }, '', '/');
      history.scrollRestoration = 'auto';
    }
    hideOverlays();
    leaveNear();
    limit = 40;
    showUrl(new URLSearchParams());
    scrollTo(0, 0);
  }
  // 상세에서 다른 목록으로 갈 때도 새 화면을 쌓는다. 뒤로 가면 보던 카페의 상세로 돌아온다.
  function openPage(params, landing) {
    if (leaving) return;
    keepPage();
    history.scrollRestoration = 'manual';
    pageNo += 1;
    history.pushState({ ...history.state, brewmapPage: pageNo, brewmapOverlay: null }, '', '/?' + params);
    history.scrollRestoration = 'auto';
    hideOverlays();
    limit = 40;
    showUrl(params);
    if (landing) return landing();
    resultCount.focus({ preventScroll: true });
    goToList('auto');
  }
  function turnPage() {
    const wanted = overlayState();
    const linked = new URLSearchParams(location.search);
    keepPage();
    pageNo = history.state?.brewmapPage ?? 0;
    const kept = pages.get(pageNo);
    hideOverlays();
    leaveNear();
    nearOn = !!kept?.near;
    showUrl(linked);
    if (kept) {
      limit = kept.limit;
      renderList(getVisible());
      returnMap(kept.map);
    }
    resumeOverlay(wanted);
    // 브라우저가 옮긴 뒤에 보던 자리로 돌아간다.
    requestAnimationFrame(() => scrollTo(0, kept?.scroll ?? 0));
  }
  function resumeOverlay(wanted) {
    if (byId.has(wanted)) openDetail(wanted);
    else if (wanted === 'map') {
      setMapExpanded(true);
      returnMap(history.state.brewmapMap);
      // 새로고침하면 큰 지도 밑의 상세는 없어진다.
      dropResult();
    } else if (quickModes.includes(wanted)) openQuick(wanted, history.state.brewmapQuick);
    else return false;
    return true;
  }
  const homeLink = $('home-link');
  homeLink.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    goHome();
  });
  // 창 뒤로 비쳐 보이는 제목을 눌러도 처음 화면으로 간다.
  function onTitle({ clientX: x, clientY: y }) {
    const box = homeLink.getBoundingClientRect();
    return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  }
  function enterOverlay(value) {
    if (leaving) return;
    const state = { ...history.state, brewmapOverlay: value };
    // 새로고침하거나 상세에서 돌아왔을 때 같은 질문이나 결과를 다시 보여 준다. 위치는 넣지 않는다.
    if (quickModes.includes(value)) state.brewmapQuick = quick;
    // 상세 창이 열린 동안만 주소에 카페를 둔다. 뒤로 가면 카페가 없는 원래 주소로 돌아간다.
    const url = new URL(location.href);
    if (byId.has(value)) url.searchParams.set('cafe', value);
    else url.searchParams.delete('cafe');
    if (overlayState()) return history.replaceState(state, '', url);
    // 새로 여는 창은 앞 창의 답을 이어받지 않는다. 상세의 칸에 brewmapQuick 이 있으면 추천 결과 위에 쌓인 상세다.
    if (!quickModes.includes(value)) delete state.brewmapQuick;
    // 창을 닫을 때 그 사이 움직인 목록 위치가 되돌아가지 않게 한다.
    history.scrollRestoration = 'manual';
    history.pushState(state, '', url);
  }
  // 질문 창은 질문마다 한 칸을 쓴다. 닫으면 그 칸을 모두 지나 창을 열기 전으로 간다.
  // 추천 결과 위에 쌓인 상세는 한 칸만 지나 결과로 돌아간다. all 을 주면 밑에 있는 질문 창의 칸까지 모두 지난다.
  function leaveOverlay(all = false) {
    if (leaving || !overlayState()) return;
    leaving = true;
    leftAt = scrollY;
    // 닫자마자 새로 고치면 브라우저가 이 이동을 버려 popstate 가 오지 않을 수 있다. 그대로 두면 창을 다시 열지도 닫지도 못한다.
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => (leaving = false), 2000);
    const under = history.state.brewmapQuick;
    const steps = quickModes.includes(overlayState()) ? quick.depth : all && under ? 1 + (under.depth ?? 0) : 0;
    history.go(-1 - steps);
  }
  // 추천 결과로 돌아가는 것은 결과에서 연 카페를 바로 닫을 때뿐이다. 뒤 화면의 조건을 바꾸거나 다른 카페를 열면
  // 결과의 칸을 비우고 지금 열린 창만 다시 쌓는다. 그러지 않으면 창을 닫을 때 옛 결과가 보던 화면을 덮는다.
  let mapUnder = null;
  function dropResult() {
    if (openOverlay() && history.state?.brewmapQuick && !quickModes.includes(overlayState())) leaveOverlay(true);
  }
  const backKey = () => filterKey() + nearOn + !!currentPick();
  function collapseMap() {
    setMapExpanded(false);
    leaveOverlay();
  }
  window.addEventListener(
    'popstate',
    (event) => {
      const wanted = overlayState();
      const again = stepping === 'again';
      stepping = null;
      const turned = (history.state?.brewmapPage ?? 0) !== pageNo;
      if (!leaving && !wanted && !openOverlay() && !turned) return;
      // 같은 화면 안의 이동이라 Next 라우터가 주소를 되돌리지 않게 한다.
      event.stopImmediatePropagation();
      const left = leaving;
      leaving = false;
      clearTimeout(leaveTimer);
      if (turned) {
        turnPage();
        if (!overlayState()) history.scrollRestoration = 'auto';
        return;
      }
      // 앞으로 가기로 연 창을 닫으면 브라우저가 예전 자리로 되돌린다. 닫을 때 보던 자리를 지킨다.
      if (left && history.scrollRestoration === 'auto') requestAnimationFrame(() => scrollTo(0, leftAt));
      if (left && openOverlay()) {
        // 추천 결과 위에서 창을 바꾼 것이면 결과의 칸을 덮지 않고 그 위에 쌓는다.
        if (quickModes.includes(wanted) && !quickEl.open) history.pushState(history.state, '');
        if (mapUnder) {
          enterOverlay('map');
          history.replaceState({ ...history.state, brewmapMap: mapUnder }, '');
          history.pushState(history.state, '');
          mapUnder = null;
        }
        enterOverlay(openOverlay());
      } else if (quickModes.includes(wanted)) {
        hideDetail();
        openQuick(wanted, history.state.brewmapQuick, again);
      } else {
        quickEl.close();
        // 큰 지도에서 연 상세는 큰 지도 위에 쌓여 있다. 앞으로 가기로 다시 열 때 한 칸을 더 쌓지 않게 먼저 접는다.
        setMapExpanded(false);
        if (byId.has(wanted)) openDetail(wanted);
        else {
          hideDetail();
          if (resumeOverlay(wanted)) (dpEl.hidden ? mapExpandBtn : dpButton()).focus({ preventScroll: true });
        }
      }
      if (!overlayState()) history.scrollRestoration = 'auto';
      syncUrl();
    },
    true,
  );

  // 질문 창. 'quick' 은 질문과 결과, 'area' 는 위치를 쓸 수 없을 때 지역만 고른다.
  // quick 은 답(coffee, extra, city, district, area)과 보고 있는 곳(step, level)이다. level 은 동네 질문에서
  // 도시(0), 구(1), 동네(2) 중 무엇을 고르는지이고, depth 는 창을 연 뒤 방문 기록에 쌓은 칸 수다.
  const quickModes = ['quick', 'area'];
  const quickEl = $('quick');
  const firstLevel = cities.length > 1 ? 0 : 1;
  let quick = null;
  let stepping = null;
  function canResume(kept) {
    return (
      kept &&
      (!kept.city || cities.includes(kept.city)) &&
      [kept.district, kept.area].every((key) => !key || key === 'all' || AREA_LABEL[key])
    );
  }
  const districtFor = (place, area) =>
    (area && placesIn(cafes, place).find(({ key, areas }) => key === area || areas.some((a) => a.key === area))?.key) || null;
  function openQuick(mode, kept, again = false) {
    // 새로 열 때는 떠 있던 상세나 큰 지도의 칸을 비운다. 앞 추천 위에 쌓였으면 그 칸까지 비워야, 새 창을 닫을 때 앞 추천이 다시 나오지 않는다.
    hideDetail();
    if (!kept && !quickModes.includes(overlayState())) leaveOverlay(true);
    const depth = kept?.depth ?? 0;
    if (quickEl.open && depth < quick.depth) {
      // 이전 질문으로 돌아왔다. 나중에 고른 답도 눌린 채로 둔다.
      const { step, level } = again ? { step: 0, level: firstLevel } : kept;
      Object.assign(quick, { step, level, depth });
      drawQuick();
      slideQuick(-1);
      return;
    }
    if (quickEl.open && canResume(kept)) {
      quick = { ...kept };
      drawQuick();
      slideQuick(1);
      return;
    }
    if (mapExpanded) {
      // 지도 안의 버튼이 가려진다. 창을 닫으면 돌아올 자리를 미리 옮겨 둔다.
      setMapExpanded(false);
      mapLocateBtn.focus({ preventScroll: true });
    }
    if (canResume(kept)) {
      // 도시와 동네를 한 화면에서 고르던 때의 기록에는 level 과 depth 가 없다.
      const { step, city: place, area } = kept;
      quick = { level: step === 2 && place ? 1 : firstLevel, depth, district: districtFor(place, area), ...kept };
      // 처음 누른 버튼은 알 수 없다. 창을 닫으면 들어가는 버튼으로 돌아간다.
      if (mode === 'quick') $('quick-open').focus({ preventScroll: true });
    } else {
      const repeat = currentPick();
      const chosen = (codes) => codes.find((t) => view.tags.has(t)) ?? (repeat ? '' : null);
      const area = view.area === 'all' ? null : view.area;
      const place = city === 'all' ? cities.length === 1 && cities[0] : city;
      quick = {
        mode,
        step: mode === 'area' ? 2 : 0,
        level: firstLevel,
        depth,
        // null 은 아직 고르지 않은 것, '' 은 「상관없음」이다.
        coffee: chosen(COFFEES),
        extra: chosen(EXTRAS),
        city: place || null,
        district: districtFor(place, area),
        area: repeat ? view.area : area,
      };
    }
    quickEl.returnValue = '';
    if (!quickEl.open) quickEl.showModal();
    drawQuick();
  }
  function drawQuick() {
    const { mode, step } = quick;
    const areaOnly = mode === 'area';
    const district = quick.city === '부산' ? '구·군' : '구';
    const place = ['도시', district, '동네'][quick.level];
    $('quick-step').textContent = areaOnly
      ? '지역 고르기 ' + (quick.level - firstLevel + 1) + ' / ' + (3 - firstLevel)
      : ['커피', '카페', place, '결과'][step];
    $('quick-title').textContent =
      step === 2
        ? '어느 ' + ['도시로', quick.city === '부산' ? '구·군으로' : '구로', '동네로'][quick.level] + ' 갈까요?'
        : ['어떤 커피를 마시고 싶나요?', '어떤 카페가 좋나요?'][step];
    $('quick-prev').hidden = areaOnly ? quick.level === firstLevel : step === 0;
    $('quick-actions').hidden = step !== 3;
    if (step === 0) drawTagStep('coffee', COFFEES);
    else if (step === 1) drawTagStep('extra', EXTRAS);
    else if (step === 2) drawPlaceStep();
    else drawResult();
    quickEl.scrollTop = 0;
    const seen = quick.seen && $('quick-options').querySelector('[data-id="' + CSS.escape(quick.seen) + '"]');
    quick.seen = null;
    if (seen) seen.focus();
    else $('quick-title').focus({ preventScroll: true });
    enterOverlay(mode);
    syncMore();
  }
  // 다음 질문은 오른쪽에서, 이전 질문은 왼쪽에서 들어온다. 넘어가는 동안에는 새 질문이 눌리지 않는다.
  const TURN = 240;
  let turning;
  function holdQuick() {
    quickEl.classList.add('is-turning');
    clearTimeout(turning);
    turning = setTimeout(() => quickEl.classList.remove('is-turning'), TURN);
  }
  // 답할 때마다 방문 기록에 한 칸을 쌓아, 뒤로 가기도 한 단계씩 돌아간다.
  function goQuick(answer, stage) {
    if (stepping) return;
    Object.assign(quick, answer);
    // 막 닫은 창의 기록을 지나는 중이면 쌓지 않는다. 지금 창은 지나간 뒤에 한 칸으로 남는다.
    if (!leaving) {
      enterOverlay(quick.mode);
      quick.depth++;
      history.pushState({ ...history.state, brewmapQuick: quick }, '');
    }
    Object.assign(quick, stage);
    drawQuick();
    slideQuick(1);
  }
  function stepBack(again = false) {
    if (stepping || leaving) return;
    holdQuick();
    if (quick.depth) {
      stepping = again ? 'again' : 'back';
      history.go(again ? -quick.depth : -1);
      return;
    }
    // 예전 기록에서 다시 연 창에는 돌아갈 칸이 없다.
    const inPlaces = quick.step === 3 || quick.level > firstLevel;
    Object.assign(quick, { step: again ? 0 : inPlaces ? 2 : quick.step - 1, level: firstLevel });
    drawQuick();
    slideQuick(-1);
  }
  function slideQuick(way) {
    holdQuick();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const id of ['quick-title', 'quick-hint', 'quick-options'])
      $(id).animate(
        [{ transform: 'translateX(' + way * 72 + 'px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: TURN, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' },
      );
  }
  function quickGroup(name, buttons, cls = '') {
    const group = el('div', 'quick-group ' + cls);
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', name);
    group.append(...buttons);
    return group;
  }
  function quickButton(label, key, on, choose) {
    const button = el('button', 'quick-option' + (on ? ' is-on' : ''), label);
    button.type = 'button';
    button.dataset.key = key;
    button.setAttribute('aria-pressed', String(on));
    button.onclick = choose;
    return button;
  }
  const quickNotes = {
    filter_coffee: '물을 부어 천천히 내린 커피, 핸드드립 포함',
    decaf: '카페인을 줄인 커피',
    cold_brew: '찬물로 오래 우린 커피',
    flat_white: '에스프레소에 우유를 넣은 부드러운 커피',
    single_origin: '한 산지의 원두로 내린 커피가 있는 곳',
    house_blend: '여러 원두를 섞어 고유한 맛을 내는 곳',
    specialty_coffee: '품질 평가가 높은 원두를 쓰는 곳',
    roastery: '원두를 직접 볶는 곳',
    bean_sales: '원두를 사 갈 수 있는 곳',
  };
  function withNote(button, ...text) {
    if (!text[0]) return button;
    // 화면 읽기 프로그램이 이름과 설명을 붙여 읽지 않게 나눈다.
    const note = el('span', 'quick-note');
    note.append(...text);
    note.id = 'quick-note-' + button.dataset.key;
    button.setAttribute('aria-label', button.textContent);
    button.setAttribute('aria-describedby', note.id);
    button.append(note);
    return button;
  }
  function drawTagStep(field, codes) {
    const buttons = [...codes, ''].map((code) => {
      const name = code ? TAG_LABEL[code] : '상관없음';
      const button = quickButton(name, code, quick[field] === code, () =>
        goQuick({ [field]: code }, { step: quick.step + 1, level: firstLevel }),
      );
      return withNote(button, quickNotes[code]);
    });
    $('quick-options').replaceChildren(quickGroup($('quick-title').textContent, buttons, 'is-noted'));
    $('quick-hint').textContent = '';
  }
  // 구 이름을 몰라도 고를 수 있게 그 구의 동네를 함께 적는다. 여섯 곳까지 적고 나머지는 「등」으로 줄인다.
  // 줄은 이름 사이에서만 바뀐다. 「선릉·대치」가 둘로 나뉘면 다른 동네처럼 보인다.
  const listNames = (names) =>
    names.flatMap((name, i) => (i < names.length - 1 ? [el('span', '', name + ' ·'), ' '] : [el('span', '', name)]));
  function districtNote({ name, areas }) {
    if (areas.length === 1 && name.startsWith(areas[0].name)) return [];
    const more = areas.length > 6;
    return [...listNames(areas.slice(0, 6).map((a) => a.name)), ...(more ? [' 등'] : [])];
  }
  function drawPlaceStep() {
    const { mode, level } = quick;
    const choose = (answer) =>
      mode === 'area' ? finishArea({ ...quick, ...answer }) : goQuick(answer, { step: 3 });
    const option = (name, key, on, answer, stage) =>
      quickButton(name, key, on, () => (stage ? goQuick(answer, stage) : choose(answer)));
    if (level === 0) {
      const buttons = cities.map((name) => {
        const answer = name === quick.city ? {} : { city: name, district: null, area: null };
        const places = placesIn(cafes, name);
        const most = [...places].sort((a, b) => sizeOf(b) - sizeOf(a)).slice(0, 3);
        return withNote(
          option(name, name, quick.city === name, answer, { level: 1 }),
          ...listNames(most.map((p) => p.name)),
          ' ',
          el('span', '', '등'),
        );
      });
      $('quick-options').replaceChildren(quickGroup('도시', buttons, 'is-noted is-cities'));
      $('quick-hint').textContent =
        mode === 'area' ? '지금 고른 조건은 그대로 두고 지역만 바꿔요' : '도시, 구, 동네 순서로 좁혀 가요';
      return;
    }
    const places = placesIn(cafes, quick.city);
    const place = places.find((p) => p.key === quick.district);
    if (level === 1) {
      const buttons = places.map((p) => {
        const [only, more] = p.areas;
        const on = quick.district === p.key;
        const button = more
          ? option(p.name, p.key, on, on ? {} : { district: p.key, area: null }, { level: 2 })
          : option(p.name, p.key, on, { district: p.key, area: only.key });
        return withNote(button, ...districtNote(p));
      });
      const whole = option(quick.city + ' 전체', 'all', quick.area === 'all', { district: null, area: 'all' });
      whole.classList.add('is-wide');
      $('quick-options').replaceChildren(quickGroup(unitOf(quick.city), [whole, ...buttons], 'is-noted is-columns'));
      $('quick-hint').textContent = quick.city + ' › ' + unitOf(quick.city) + (quick.city === '부산' ? '을' : '를') + ' 골라 주세요';
      return;
    }
    const buttons = place.areas.map((a) => {
      const others = places.filter((p) => p !== place && p.areas.some(({ key }) => key === a.key));
      return withNote(
        option(a.name, a.key, quick.area === a.key, { area: a.key }),
        others.length ? others.map((p) => p.name).join('·') + ' 카페도 함께 나와요' : '',
      );
    });
    const whole = option(place.name + ' 전체', place.key, quick.area === place.key, { area: place.key });
    whole.classList.add('is-wide');
    $('quick-options').replaceChildren(quickGroup('동네', [whole, ...buttons], 'is-noted is-columns'));
    $('quick-hint').textContent = quick.city + ' › ' + place.name + ' › 동네를 골라 주세요';
  }
  const unitOf = (name) => (name === '부산' ? '구·군' : '구');
  const sizeOf = ({ areas }) => areas.reduce((sum, a) => sum + a.count, 0);
  const quickAnswer = () => ({
    city: quick.city,
    area: quick.area,
    tags: new Set([quick.coffee, quick.extra].filter(Boolean)),
  });
  // 결과를 보는 동안에는 뒤 화면의 필터를 바꾸지 않는다. 「지도에서 보기」를 눌러야 들어간다.
  function drawResult() {
    const answer = quickAnswer();
    const { picks, total, lacks } = choosePicks(answer);
    const where = answer.area === 'all' ? [answer.city + ' 전체'] : [answer.city];
    $('quick-title').textContent = total ? '추천 카페' : '모두 맞는 곳이 없어요';
    $('quick-hint').textContent = [
      ...where,
      ...answers(answer).map(([, name]) => name),
      total
        ? '조건에 모두 맞는 ' + total + '곳' + (total > picks.length ? ' 중 ' + picks.length + '곳' : '')
        : picks.length
          ? '하나만 빠진 카페 ' + picks.length + '곳'
          : '하나만 빠진 카페도 없어요',
      ...(pickSpot() && picks.length ? ['가까운 순'] : []),
    ].join(' · ');
    const list = el('ul', 'quick-cafes');
    list.append(
      ...picks.map((c) => {
        const { has, lack } = fitOf(answer, lacks.get(c.id));
        const button = el('button', 'quick-cafe');
        button.type = 'button';
        button.dataset.id = c.id;
        const head = el('span', 'quick-cafe-head');
        head.append(el('b', '', shortName(c.name)));
        if (lack) head.append(el('span', 'fit-lack', '일부 일치 ' + has.length + '/' + (has.length + 1)));
        const place = [c.areaName, shortAddress(c.address), pickSpot() && distLabel(c)].filter(Boolean);
        button.append(head, el('span', 'quick-cafe-place', place.join(' · ')));
        // 모두 맞으면 카페마다 같은 말이 되풀이된다. 빠진 조건이 있을 때만 적는다.
        if (lack && has.length) button.append(el('span', 'quick-cafe-fit', '일치: ' + has.join(' · ')));
        if (lack) button.append(el('span', 'quick-cafe-fit is-lack', '빠짐: ' + lack));
        button.onclick = () => openFromResult(c.id);
        const item = el('li');
        item.append(button);
        return item;
      }),
    );
    $('quick-options').replaceChildren(list);
    $('quick-map').hidden = !picks.length;
  }
  // 상세는 결과 위에 한 칸을 더 쌓는다. 상세를 닫거나 뒤로 가면 결과로 돌아온다.
  function openFromResult(id) {
    quick.seen = id;
    enterOverlay(quick.mode);
    history.pushState(history.state, '', location.href);
    quickEl.close();
    openDetail(id, true);
  }
  function applyPlace({ city: place, area }) {
    if (area === 'all') {
      chooseCity(place);
      fitAreaBounds('all');
    } else setArea(area);
    showNote('');
  }
  function finishArea(place) {
    quickEl.close();
    applyPlace(place);
    render();
    // 누른 「지역 고르기」는 안내와 함께 사라진다. 고른 지역 버튼으로 초점을 옮긴다.
    (areaRow.querySelector('.is-on') || $('city-row').querySelector('.is-on')).focus();
  }
  // 결과만 보고 닫았다. 아무 조건도 없던 화면이면 고른 도시를 목록과 지도에 함께 보여 준다.
  // 사용자가 하나라도 걸어 두었으면 보던 화면을 그대로 둔다. 앞 추천에서 따라간 도시는 사용자가 건 것이 아니다.
  // 커피와 동네는 「지도에서 보기」를 눌러야 들어간다.
  function followCity(place) {
    const alone = conditions().length === 1 && followed === city && view.area === 'all';
    if (place === city || (conditions().length && !alone)) return;
    chooseCity(place);
    followed = place;
    render();
  }
  // 닫기 버튼, Esc, 바깥 누르기가 모두 여기로 온다. 뒤로 가기로 닫혔으면 기록이 이미 옮겨져 있다.
  quickEl.addEventListener('close', () => {
    // 이전 질문으로 가는 중에 닫으면 방문 기록이 옮겨진 뒤 그 질문이 다시 나온다. 두 번 옮겨 사이트를 벗어나지 않게 한다.
    if (!quickEl.open && !stepping && quickModes.includes(overlayState())) {
      if (quick.step === 3 && !quickEl.returnValue) followCity(quick.city);
      leaveOverlay();
    }
  });
  quickEl.addEventListener('click', (e) => {
    if (e.target !== quickEl) return;
    if (onTitle(e)) goHome();
    else quickEl.close();
  });
  // 창 아래에 답이 더 있으면 화살표로 알린다. 가로로 든 휴대폰에서는 답 사이에서 딱 잘려 더 있는지 알 수 없다.
  const quickDown = $('quick-down');
  // 화살표로 내려가는 중이다. 멈추거나 직접 밀면 끝난다. 직접 내려서 본 답은 바로 고를 수 있다.
  let gliding = false;
  for (const type of ['scrollend', 'wheel', 'touchmove']) quickEl.addEventListener(type, () => (gliding = false), { passive: true });
  function syncMore() {
    const actions = $('quick-actions');
    const floor = actions.hidden ? quickEl.getBoundingClientRect().bottom : actions.getBoundingClientRect().top;
    // 마지막 답이 몇 px 만 가렸으면 다 보이는 것으로 본다. 그때 화살표를 두면 답을 더 가린다.
    const end = $('quick-options').getBoundingClientRect().bottom <= floor + 10;
    // 잇따라 누르던 손가락이 드러난 답을 누르지 않게, 화살표를 눌러 끝까지 내려갔으면 사라진 때부터 다시 잰다.
    if (end && gliding && !$('quick-more').hidden) holdTap(quickDown);
    // 키보드로 끝까지 내리면 화살표가 사라진다. 초점은 막 드러난 마지막 답으로 옮긴다.
    if (end && document.activeElement === quickDown)
      [...$('quick-options').querySelectorAll('button')].pop().focus({ preventScroll: true });
    $('quick-more').hidden = end;
  }
  // 제목 줄과 화살표 사이에 보이던 만큼 내린다. 화살표에 가려 있던 답이 맨 위로 온다.
  quickDown.onclick = () => {
    gliding = true;
    const top = quickEl.querySelector('.quick-head').getBoundingClientRect().bottom;
    quickEl.scrollBy({ top: Math.max(60, quickDown.getBoundingClientRect().top - top), behavior: glide() });
  };
  quickEl.addEventListener('scroll', syncMore, { passive: true });
  const watchQuick = new ResizeObserver(syncMore);
  for (const node of [quickEl, quickEl.firstElementChild]) watchQuick.observe(node);
  // 누르면 사라지거나 옮겨 가는 버튼이 있다. 이어 누르던 손이 그 자리에 드러난 다른 것을 누르지 않게 0.5초 동안 받지 않는다.
  // 같은 자리를 계속 누르면 그때마다 다시 잰다. 키보드(detail 0)와 스크롤은 막지 않는다.
  const CLEARS = '.cond, .result-reset';
  // 창을 열거나 목록으로 내려간다. 그 자리에 창의 첫 답이나 창 바깥, 목록의 카페가 온다.
  const MOVES = '#quick-open, #pick-again, #loc-area, #map-note-area, #result-go, #d-board, #d-unvisited, #dp-list .row';
  // 다시 누르면 꺼진다.
  const TOGGLES = '#area-row .chip, #tag-row .chip, #near-btn, #d-save';
  let lastTap = null;
  // 누른 일이 늦게 끝났으면 끝난 때부터 다시 잰다.
  function holdTap(button) {
    if (lastTap?.button === button) lastTap.timeStamp = performance.now();
  }
  function isStray(e) {
    if (!lastTap || e.timeStamp - lastTap.timeStamp >= 500) return false;
    const { button, box, clientX, clientY } = lastTap;
    // 버튼이 있던 자리만 막아, 바로 옆 버튼은 이어서 누를 수 있다.
    if (button.matches(TOGGLES))
      return e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
    // 조건을 지우면 줄이 줄거나 사라져 화면 전체가 움직인다. 어디를 눌러도 받지 않는다.
    if (button.matches(CLEARS)) return true;
    if (Math.hypot(e.clientX - clientX, e.clientY - clientY) >= 30) return false;
    // 지도의 숫자를 누르면 그 자리로 고르는 줄이 올라온다.
    if (button === distSvg) return !!choices;
    if (button.matches(MOVES)) return true;
    // 화살표는 끝에서 사라진다. 이어 누를 수 있는 것은 그 화살표뿐이다.
    if (button === quickDown) return !button.contains(e.target);
    // 창 안의 버튼은 창을 닫기도 한다. 창 바깥은 뒤 화면을 보면서 누르는 곳이라 막지 않는다.
    return !quickEl.contains(e.target);
  }
  window.addEventListener(
    'click',
    (e) => {
      if (!e.detail) return;
      const button = e.target.closest(['#quick button, #dist-svg', CLEARS, MOVES, TOGGLES].join());
      if (isStray(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (Math.hypot(e.clientX - lastTap.clientX, e.clientY - lastTap.clientY) < 30) lastTap.timeStamp = e.timeStamp;
      } else
        lastTap = button && {
          button,
          box: button.getBoundingClientRect(),
          timeStamp: e.timeStamp,
          clientX: e.clientX,
          clientY: e.clientY,
        };
    },
    true,
  );
  $('quick-close').onclick = () => quickEl.close();
  $('quick-prev').onclick = () => stepBack();
  $('quick-again').onclick = () => stepBack(true);
  $('quick-map').onclick = () => {
    const answer = quickAnswer();
    quickEl.close('map');
    clearSearch();
    view.tab = 'all';
    view.tags = answer.tags;
    applyPlace(answer);
    startPick();
    $('map').scrollIntoView({ block: 'start' });
    document.querySelector('.dist-title').focus({ preventScroll: true });
  };
  $('quick-open').onclick = $('pick-again').onclick = () => openQuick('quick');
  $('loc-area').onclick = $('map-note-area').onclick = () => openQuick('area');
  distSvg.addEventListener('pointerdown', () => ($('map-note').hidden = true));
  $('pick-all').onclick = () => {
    // 누른 버튼이 사라진다. 초점을 카페 수 안내로 옮겨 이어서 목록으로 갈 수 있게 한다.
    document.activeElement.blur();
    pickFor = null;
    render();
    resultCount.focus({ preventScroll: true });
  };

  const drafts = new Map();
  const memoAlert = el('p', 'memo-alert');
  memoAlert.setAttribute('role', 'status');
  memoAlert.hidden = true;
  shellEl.after(memoAlert);
  async function flushMemo() {
    const id = activeId;
    const text = dMemo.value;
    const value = text.trim() || null;
    if (!id || value === (memos.get(id) || null)) return drafts.delete(id);
    drafts.set(id, text);
    try {
      await records.change(id, 'memo', value);
      if (drafts.get(id) === text) drafts.delete(id);
      render();
      if (activeId !== id) return;
      dMemoStatus.classList.remove('is-error');
      dMemoStatus.textContent = value ? '메모를 저장했습니다.' : '메모를 삭제했습니다.';
    } catch {
      if (activeId === id) {
        dMemoStatus.classList.add('is-error');
        dMemoStatus.textContent = '아직 저장하지 못한 메모예요. 다시 저장해 주세요.';
      } else {
        memoAlert.textContent =
          byId.get(id).name + ' 메모를 저장하지 못했습니다. 카페를 다시 열면 입력한 글이 남아 있어요.';
        memoAlert.hidden = false;
      }
    }
  }
  // 새로고침하거나 탭을 닫거나 다른 앱으로 넘어가면 상세를 닫을 때처럼 저장한다.
  // 휴대폰은 숨긴 탭을 알리지 않고 닫기도 해서 떠날 때(pagehide)만으로는 모자라다.
  window.addEventListener('pagehide', flushMemo);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushMemo();
  });
  let openedFrom = null;
  function openDetail(id, byKeyboard = false) {
    var c = byId.get(id);
    if (!c) return;
    if (mapExpanded) {
      // 상세를 닫거나 뒤로 가면 보던 큰 지도로 돌아온다. 새로고침한 뒤에도 돌아올 수 있게 지도 위치를 함께 둔다.
      if (!leaving && overlayState() === 'map') {
        if (history.state.brewmapQuick) {
          mapUnder = keptMap();
          dropResult();
        } else {
          history.replaceState({ ...history.state, brewmapMap: keptMap() }, '');
          history.pushState(history.state, '');
        }
      }
      setMapExpanded(false);
    }
    if (!detailEl.hidden && activeId !== id) flushMemo();
    var isNew = activeId !== id;
    var wasHidden = detailEl.hidden;
    if (isNew && !wasHidden) dropResult();
    activeId = id;
    if (wasHidden) openedFrom = id;
    if (isNew) {
      populateDetail(c);
      detailEl.scrollTop = 0;
    }
    detailEl.hidden = false;
    backdropEl.hidden = false;
    shellEl.classList.add('has-detail');
    document.body.classList.add('detail-open');
    document.querySelector('.main-col').inert = isCompact();
    $('record-status').textContent = '';
    visitCard.classList.remove('is-landing');
    showShare('');
    if (locNote.textContent === missingCafe) showNote('');
    previewMap(c);
    highlightRows();
    if (byKeyboard || (wasHidden && isCompact())) dName.focus({ preventScroll: true });
    enterOverlay(id);
  }
  const missingCafe = '이 주소의 카페는 지금 목록에 없어요. 이름으로 검색하거나 아래에서 다른 카페를 둘러보세요.';
  function showShare(message, url) {
    $('share-status').textContent = message;
    $('share-url').hidden = !url;
    $('share-url').value = url || '';
  }
  // 받는 사람에게는 카페만 보낸다. 지금 화면의 검색어, 필터, 탭은 넣지 않는다.
  async function shareCafe() {
    const c = byId.get(activeId);
    if (!c) return;
    // 이 주소에서 메신저가 카페 카드를 읽는다(app/cafe/[id]/page.jsx).
    const url = new URL('/cafe/' + encodeURIComponent(c.id), location.href);
    // text 를 넣으면 iPhone 카카오톡이 카드와 같은 말을 따로 한 번 더 보낸다. 이름과 지역은 카드에 나온다.
    const data = { title: c.name + ' · ' + c.city + ' ' + c.areaName, url: url.href };
    showShare('');
    if (navigator.share) {
      try {
        return await navigator.share(data);
      } catch (error) {
        // 사용자가 공유 창을 닫았거나 이미 열려 있다.
        if (['AbortError', 'InvalidStateError'].includes(error.name)) return;
        // 공유를 기다리는 동안 다른 카페로 옮겼으면 예전 카페 주소를 복사하지 않는다.
        if (activeId !== c.id) return;
      }
    }
    let copied = true;
    try {
      await navigator.clipboard.writeText(url.href);
    } catch {
      copied = false;
    }
    if (activeId !== c.id) return;
    if (copied) return showShare('주소를 복사했어요. 원하는 곳에 붙여 넣으세요.');
    showShare('주소를 복사하지 못했어요. 아래 주소를 직접 복사해 주세요.', url.href);
    $('share-url').focus();
    $('share-url').select();
  }
  $('d-share').onclick = shareCafe;
  function closeDetail() {
    if (detailEl.hidden) return;
    hideDetail();
    leaveOverlay();
  }
  function hideDetail() {
    if (detailEl.hidden) return;
    var prev = activeId;
    flushMemo();
    detailEl.hidden = true;
    backdropEl.hidden = true;
    shellEl.classList.remove('has-detail');
    document.body.classList.remove('detail-open');
    document.querySelector('.main-col').inert = false;
    activeId = null;
    highlightRows();

    // 근처 카페로 옮겨 가 목록에 없는 카페면 처음 연 카페의 줄로 돌아간다.
    const rowOf = (id) => [...listEl.children].find((node) => node.dataset.id === id);
    (rowOf(prev) || rowOf(openedFrom) || tabsEl.querySelector('.is-on')).focus({ preventScroll: true });
  }
  listEl.addEventListener('click', function (e) {
    var t = e.target;
    while (t && t !== listEl && !(t.classList && t.classList.contains('row'))) t = t.parentNode;
    if (t && t !== listEl && t.dataset && t.dataset.id) openDetail(t.dataset.id, e.detail === 0);
  });
  tabsEl.addEventListener('click', function (e) {
    var t = e.target;
    while (t && t !== tabsEl && !(t.classList && t.classList.contains('tab'))) t = t.parentNode;
    if (t && t !== tabsEl && t.dataset && t.dataset.tab) {
      view.tab = t.dataset.tab;
      render();
    }
  });
  searchInput.addEventListener('input', function () {
    view.q = searchInput.value.trim();
    searchClear.hidden = searchInput.value.length === 0;
    render();
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const go = () => {
      resultCount.focus({ preventScroll: true });
      goToList();
    };
    // 한글을 조합하는 중이면 마지막 글자가 들어간 뒤에 옮긴다.
    if (e.isComposing) searchInput.addEventListener('compositionend', () => setTimeout(go), { once: true });
    else go();
  });
  searchClear.addEventListener('click', function () {
    clearSearch();
    render();
    searchInput.focus();
  });
  resetBtn.onclick = $('pick-clear').onclick = () =>
    clearFromBar(() => {
      if (city !== 'all') chooseCity('all');
      clearSearch();
      view.tab = 'all';
      view.area = 'all';
      fitAreaBounds('all');
      view.tags.clear();
      leaveNear();
    });
  function leaveNear() {
    nearOn = false;
    stopAsking();
    showNote('');
  }
  nearBtn.addEventListener('click', function () {
    if (nearOn) {
      leaveNear();
      render();
      return;
    }
    locate(false);
  });
  // 확인하는 동안 화면을 옮겼으면 늦게 온 위치는 버린다.
  let asking = null;
  function stopAsking() {
    asking = null;
    wantFocusUser = false;
    for (const button of [nearBtn, mapLocateBtn]) button.removeAttribute('aria-busy');
  }
  // 누를 때마다 위치를 새로 받는다. 걸어서 옮긴 뒤에 예전 위치를 보여 주지 않는다.
  async function locate(focusMap) {
    if (typeof navigator.geolocation?.getCurrentPosition !== 'function') return showNote(noLocation, true);
    wantFocusUser ||= focusMap;
    if (asking) return;
    const ask = (asking = {});
    for (const button of [nearBtn, mapLocateBtn]) button.setAttribute('aria-busy', 'true');
    const permission = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null);
    if (asking !== ask) return;
    // 브라우저가 물어보기 전에 어디에 쓰는지 먼저 화면에 보인다.
    showNote(permission?.state === 'granted' ? '현재 위치를 확인하는 중…' : locationUse);
    await new Promise((shown) => requestAnimationFrame(() => setTimeout(shown)));
    if (asking !== ask) return;
    const answer = (use) => (result) => asking === ask && use(result);
    navigator.geolocation.getCurrentPosition(answer(onPos), answer(onPosErr), {
      enableHighAccuracy: false,
      timeout: 10000,
      maximumAge: 0,
    });
  }
  function onPos(pos) {
    const focusMap = wantFocusUser;
    stopAsking();
    userPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    userError = pos.coords.accuracy || 0;
    nearOn = true;
    holdTap(nearBtn);
    showNote(locationNote(), !!locationNote());
    render();
    if (previewId) showMapPreview(previewId);
    // 결과를 보는 동안 위치가 확인되면 「지도에서 보기」와 어긋나지 않게 함께 다시 고른다.
    if (quickEl.open && quick.step === 3) drawQuick();
    if (focusMap) focusUserOnMap();
  }
  function onPosErr(err) {
    const focusMap = wantFocusUser;
    stopAsking();
    if (nearOn && err.code !== 1) {
      showNote('새 위치를 확인하지 못해 조금 전 위치를 보여 줘요. 잠시 후 다시 눌러 주세요.');
      if (focusMap) focusUserOnMap();
      return;
    }
    // 설치한 앱에는 주소창이 없다.
    const installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    showNote(
      {
        1:
          '위치를 쓸 수 없어요. ' +
          (installed ? '기기 설정에서 브루맵의' : '주소창 옆 아이콘이나 기기 설정에서') +
          ' 위치를 허용한 뒤 다시 눌러 주세요. 지역을 골라 찾아도 돼요.',
        2: '현재 위치를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.',
        3: '위치 확인 시간이 초과되었습니다. 다시 시도해 주세요.',
      }[err.code] || '위치를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
      true,
    );
  }
  window.matchMedia('(max-width: 899.98px)').addEventListener('change', () => {
    document.querySelector('.main-col').inert = !detailEl.hidden && isCompact();
  });
  dClose.addEventListener('click', closeDetail);
  backdropEl.addEventListener('click', (e) => (onTitle(e) ? goHome() : closeDetail()));
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (!detailEl.hidden) closeDetail();
      else if (mapExpanded) collapseMap();
    }
  });
  async function change(field, value) {
    const id = activeId;
    if (!id) return;
    const status = field === 'memo' ? dMemoStatus : $('record-status');
    const controls = [dSave, dVisit, dDate, dMemoSave, dMemo];
    const focused = document.activeElement;
    const text = dMemo.value;
    const newVisit = field === 'visit' && value && !visits.has(id);
    const lastVisit = visits.get(id);
    if (field === 'memo') drafts.set(id, text);
    controls.forEach((b) => (b.disabled = true));
    status.classList.remove('is-error');
    status.textContent = '저장 중…';
    try {
      await records.change(id, field, value);
      if (field === 'memo' && drafts.get(id) === text) drafts.delete(id);
      if (field === 'saved') holdTap(dSave);
      render();
      if (activeId === id) {
        status.textContent =
          field === 'memo'
            ? value
              ? '메모를 저장했습니다.'
              : '메모를 삭제했습니다.'
            : field === 'visit'
              ? value
                ? newVisit
                  ? stampText(byId.get(id))
                  : '방문일을 기록했습니다.'
                : '방문 기록을 지웠어요.'
              : value
                ? '저장한 카페에 추가했습니다.'
                : memos.has(id)
                  ? '저장에서 뺐어요. 메모가 있어 저장 탭에 남아요.'
                  : '저장 목록에서 뺐습니다.';
        if (field === 'visit' && !value && lastVisit) {
          // 잘못 눌러 지운 날짜를 바로 되살린다.
          const undo = el('button', 'record-undo', '되돌리기');
          undo.type = 'button';
          undo.onclick = () => change('visit', lastVisit);
          status.append(' ', undo);
        }
        if (newVisit) visitCard.classList.add('is-landing');
        if (newVisit || (field === 'visit' && !value)) stampedAt = performance.now();
      }
    } catch {
      if (activeId === id) {
        status.classList.add('is-error');
        status.textContent = '저장하지 못했습니다. 연결과 저장 공간을 확인하고 다시 시도해 주세요.';
      }
    } finally {
      controls.forEach((b) => (b.disabled = !records.notesReady && b !== dSave));
      if (activeId) {
        syncSaveBtn(byId.get(activeId));
        syncVisitBtn(byId.get(activeId));
      }
      // 저장하는 동안 버튼을 끄면 초점이 사라진다.
      if (activeId === id && document.activeElement === document.body) focused.focus({ preventScroll: true });
    }
  }
  // 「서면·전포에서 5곳째예요」. 전체 카페 수는 적지 않는다. 카페를 등록할 때마다 뒤처져 보이지 않게 한다.
  // 문을 닫아 목록에서 빠진 카페의 도장도 센다.
  function stampText(c) {
    const closed = goneIn('visit');
    const total = visits.size + closed.length;
    const here =
      cafes.filter((x) => x.area === c.area && visits.has(x.id)).length + closed.filter((g) => g.area === c.area).length;
    if (total === 1) return '첫 방문 도장을 찍었어요.';
    return (
      c.areaName + (here === 1 ? '에서는 처음이에요.' : '에서 ' + here + '곳째예요.') + ' 지금까지 ' + total + '곳에 다녀왔어요.'
    );
  }
  dSave.onclick = () => change('saved', !saved.has(activeId));
  // 빠르게 두 번 누르면 방금 찍은 도장이 지워지거나, 방금 지운 도장이 다시 찍힌다.
  // 찍거나 지운 뒤 0.7초 동안의 누름은 받지 않는다. 키보드(detail 0)는 막지 않는다.
  let stampedAt = -Infinity;
  dVisit.onclick = (e) => {
    if (e.detail && performance.now() - stampedAt < 700) return;
    change('visit', visits.has(activeId) ? null : dDate.value || todayStr());
  };
  // 빈 도장 자리를 눌러도 찍힌다. 지우는 것은 버튼으로만 한다.
  $('visit-slot').onclick = () => {
    if (!visits.has(activeId)) dVisit.click();
  };
  dDate.max = todayStr();
  dDate.onchange = () => {
    if (!dDate.checkValidity() || !dDate.value) return syncVisitBtn(byId.get(activeId));
    if (visits.has(activeId)) change('visit', dDate.value);
  };
  dMemoSave.onclick = () => change('memo', dMemo.value.trim() || null);

  dMemo.addEventListener('click', function () {
    if (!isCompact()) return;
    var block = dMemo.parentNode;
    var br = block.getBoundingClientRect();
    var dr = detailEl.getBoundingClientRect();
    var delta = br.bottom - dr.bottom + 20;
    if (delta > 0) detailEl.scrollTop += delta;
  });

  // 다른 탭이나 파일에서 기록이 바뀌었다. 입력하던 메모와 날짜는 그대로 둔다.
  function reloadRecords() {
    const visit = visits.get(activeId);
    const memo = memos.get(activeId) ?? '';
    records.reload();
    render();
    if (!activeId) return;
    syncSaveBtn(byId.get(activeId));
    if (visits.get(activeId) !== visit) syncVisitBtn(byId.get(activeId));
    // 저장할 때처럼 앞뒤 빈칸은 고친 것으로 보지 않는다. 메모가 그대로면 치던 빈칸도 그대로 둔다.
    const latest = memos.get(activeId) ?? '';
    if (latest !== memo && dMemo.value.trim() === memo.trim()) dMemo.value = latest;
  }
  if (!records.account)
    window.addEventListener('storage', (event) => {
      if (event.key !== records.guestKey) return;
      try {
        reloadRecords();
      } catch {
        // 읽을 수 없으면 지금 화면을 그대로 둔다.
      }
    });
  if (inApp)
    $('records-where').textContent =
      '지금은 ' + inApp + ' 앱 안에서 열었어요. 여기 남긴 기록은 이 앱 안에만 남고, Safari나 Chrome에서 열면 보이지 않아요.';
  function showFileStatus(message, isError = false) {
    $('records-file-status').textContent = message;
    $('records-file-status').classList.toggle('is-error', isError);
  }
  $('records-export').onclick = async () => {
    showFileStatus('');
    // 옆에 열린 상세 창에서 쓰던 메모도 넣는다.
    await flushMemo();
    const day = todayStr();
    let file;
    try {
      file = records.makeFile(day);
    } catch {
      return showFileStatus('이 기기의 기록을 읽을 수 없어 파일을 만들지 못했어요.', true);
    }
    const left = [
      file.skipped && '형식이 맞지 않는 기록 ' + file.skipped + '건은 넣지 못했어요.',
      drafts.size && '아직 저장하지 못한 메모 ' + drafts.size + '건은 들어가지 않았어요.',
    ].filter(Boolean);
    if (!file.count)
      return showFileStatus(
        ['파일로 저장할 기록이 없어요. 카페를 저장하거나 방문 도장, 메모를 남긴 뒤 이용해 주세요.', ...left].join('\n'),
      );
    const link = el('a');
    link.href = URL.createObjectURL(new Blob([file.text], { type: 'application/json' }));
    link.download = 'brewmap-records-' + day + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    showFileStatus(
      ['카페 ' + file.count + '곳의 기록을 파일로 만들었어요. 받은 파일에서 ' + link.download + ' 을 확인해 주세요.', ...left].join('\n'),
    );
  };
  $('records-import').onclick = () => {
    // 같은 파일을 다시 골라도 불러온다.
    $('records-input').value = '';
    $('records-input').click();
  };
  $('records-input').onchange = async () => {
    const file = $('records-input').files[0];
    if (!file) return;
    showFileStatus('파일을 확인하는 중…');
    await flushMemo();
    let result;
    try {
      result = await records.importFile(file);
      reloadRecords();
    } catch (error) {
      const reason = error.friendly
        ? error.message
        : '이 기기의 저장 공간이 부족하거나 기록을 읽고 쓸 수 없어 불러오지 못했어요.';
      return showFileStatus(reason + ' 기존 기록은 그대로예요.', true);
    }
    const { added, kept, apart, same, missing } = result;
    const count = (parts) =>
      parts.filter(([, n]) => n).map(([label, n, unit]) => label + ' ' + n + unit).join(', ');
    const addedText = count([['저장', added.saved, '곳'], ['방문일', added.visit, '건'], ['메모', added.memo, '건']]);
    const [keptText, apartText] = [kept, apart].map((n) =>
      count([['방문일', n.visit, '건'], ['메모', n.memo, '건']]),
    );
    showFileStatus(
      [
        addedText ? '불러왔어요. 추가: ' + addedText : apartText ? '불러왔어요.' : '새로 추가할 기록이 없어요.',
        same && '이미 있어 그대로 둔 기록: ' + same + '건',
        keptText && '파일과 내용이 달라 이 기기의 것을 남긴 기록: ' + keptText,
        apartText && '합쳐진 카페의 예전 기록은 화면에 보이지 않지만 이 기기에 보관했어요: ' + apartText,
        missing && '지금 목록에 없는 카페 ' + missing + '곳의 기록은 저장·방문 탭의 목록 아래에 따로 보여요.',
      ]
        .filter(Boolean)
        .join('\n'),
    );
  };

  const accountMenu = document.querySelector('.account-menu');
  document.addEventListener('click', (event) => {
    if (!accountMenu.contains(event.target) || event.target.closest('[data-new-report]'))
      accountMenu.open = false;
  });
  $('report-this').onclick = () => {
    const id = activeId;
    closeDetail();
    startReport(id);
  };
  document.querySelectorAll('[data-new-report]').forEach((b) => (b.onclick = () => startReport()));
  $('more').onclick = () => {
    const next = listEl.children.length;
    limit += 40;
    renderList(getVisible());
    if ($('more').hidden) listEl.children[next]?.focus({ preventScroll: true });
  };
  // 주소에 담긴 조건으로 화면을 만든다.
  function showUrl(params) {
    pickFor = null;
    view.q = params.get('q') || '';
    view.tab = ['visit', 'saved', 'unvisited'].includes(params.get('tab'))
      ? params.get('tab')
      : location.hash === '#saved'
        ? 'saved'
        : 'all';
    view.tags = new Set((params.get('coffee') || '').split(',').filter((k) => Object.hasOwn(TAG_LABEL, k)));
    if (!records.notesReady && ['visit', 'unvisited'].includes(view.tab)) view.tab = 'all';
    chooseCity(cities.includes(params.get('city')) ? params.get('city') : 'all');
    openArea(params.get('area'));
    searchInput.value = view.q;
    searchClear.hidden = !view.q;
    if (params.get('pick') === '1' && city !== 'all' && view.tab === 'all' && !view.q) startPick();
    else render();
    const on = tagRow.querySelector('.is-on');
    if (on) showChip(tagRow, on);
  }
  buildChips();
  distSvg.setAttribute('role', 'group');
  bindMapInteractions();
  // 미리 넣은 목록을 내려 보고 있었으면, 메모가 붙어 줄이 길어져도 보던 카페를 그 자리에 둔다.
  const reading =
    listEl.getBoundingClientRect().top < 0 &&
    [...listEl.children].find((row) => row.getBoundingClientRect().bottom > 0);
  const readingTop = reading && reading.getBoundingClientRect().top;
  showUrl(params);
  new ResizeObserver(applyMapCam).observe(distSvg);
  const kept = reading && [...listEl.children].find((row) => row.dataset.id === reading.dataset.id);
  if (kept) scrollBy(0, kept.getBoundingClientRect().top - readingTop);
  // 화면이 잠겨 있으면 상세 제목으로 초점을 옮기지 못한다.
  shellEl.inert = false;
  // 상세 창을 연 채 새로고침했으면 다시 연다.
  const linked = params.get('cafe');
  const linkedId = byId.has(linked) ? linked : replacedCafes.get(linked);
  if (!resumeOverlay(overlayState())) {
    if (overlayState()) history.replaceState({ ...history.state, brewmapOverlay: null }, '', location.href);
    // 카페 주소로 바로 들어왔다. render 가 지금 칸의 주소에서 카페를 뺐으므로, 닫거나 뒤로 가면 목록이 남는다.
    if (byId.has(linkedId)) openDetail(linkedId, true);
    // 첫 화면부터 잡아 둔 상세 자리(has-detail)는 없는 카페여도 남겨, 화면이 옆으로 밀리지 않게 한다.
    else if (linked) showNote(missingCafe);
  }
  return {
    // 화면을 새로 열기 전에 보던 큰 지도의 자리를 남기고 쓰던 메모를 저장한다. 저장하지 못한 메모가 있으면 알리고 false 를 준다.
    async keepWork() {
      if (overlayState() === 'map') history.replaceState({ ...history.state, brewmapMap: keptMap() }, '');
      await flushMemo();
      if (!drafts.size) return true;
      memoAlert.textContent = '저장하지 못한 메모가 있어 새로 보지 않았어요. 메모를 다시 저장하거나 복사해 두세요.';
      memoAlert.hidden = false;
      return false;
    },
  };
}
