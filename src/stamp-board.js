// 동네 도장판. 인스타그램 게시물 「○○ 카페 5곳」의 카페를 동네마다 한 줄씩 둔다.
// 동네를 더하려면 이 표에 한 줄을 더하고, 제목 글자가 Jua-stamp-title.woff 에 있는지 본다(assets/fonts/README.md).
// 칸에는 목록의 카페 이름을 쓴다. 표의 이름은 카페가 목록에서 빠졌을 때만 쓴다.
import { shortName } from './cafe-row.js';

export const stampBoards = [
  {
    area: '부산/서면·전포',
    cafes: [
      ['jeonpo-kakao-13318273', '에프엠커피'],
      ['jeonpo-hytte-roastery', '히떼 로스터리'],
      ['jeonpo-kakao-56775844', '다운트클래식'],
      ['jeonpo-month-coffee-bar', '먼스커피바'],
      ['jeonpo-viceversa-roastery', '바이스벌사 로스터리'],
    ],
  },
];

const areaName = (area) => area.split('/')[1];

// 문을 닫은 카페는 다녀왔으면 도장을 남기고, 못 가 봤으면 칸을 빼고 나머지로 완성한다.
// 목록을 다 받지 못했으면(partial) 빠진 카페가 문을 닫았는지 모르므로 칸을 남기고 「지금 목록에 없음」으로 적는다.
// nameOf 는 지금 목록에 있는 카페의 이름을 주고, 없으면 undefined 다.
export function boardCells(board, { nameOf, visitOf, partial = false }) {
  const cells = [];
  const dropped = [];
  for (const [id, name] of board.cafes) {
    const visit = visitOf(id);
    const listed = nameOf(id);
    const state = listed ? 'open' : partial ? 'missing' : 'closed';
    if (state === 'closed' && !visit) dropped.push(name);
    else cells.push({ id, name: listed || name, visit, state });
  }
  return { cells, dropped, stamped: cells.filter((c) => c.visit).length };
}

const svg = (body, cls) => `<svg class="${cls}" viewBox="0 0 104 104" aria-hidden="true">${body}</svg>`;
const emptyMark = svg(
  '<circle cx="52" cy="52" r="48" /><use href="#glyph-pin" x="37.5" y="32.5" width="29" height="39" />',
  'visit-empty',
);
const stampMark = (day) =>
  svg(
    '<g class="visit-ink"><circle cx="52" cy="52" r="48" /><circle cx="52" cy="52" r="42" />' +
      '<use href="#glyph-pin" x="37" y="13.5" width="30" height="30" /><text x="52" y="62">방문</text>' +
      `<text class="visit-day" x="52" y="79">${day}</text></g>`,
    'visit-stamp',
  );
// 받침이 있으면 「은」, 없으면 「는」.
const topic = (name) => {
  const code = name.charCodeAt(name.length - 1) - 0xac00;
  return name + (code < 0 || code > 11171 ? '은(는)' : code % 28 ? '은' : '는');
};
const spoken = (date) => {
  const [, month, day] = date.split('-').map(Number);
  return month + '월 ' + day + '일';
};

export function mountStamps({ cafes, visits, gone, partialList, scopeNote, tagName, openCafe, openPage }) {
  const $ = (id) => document.getElementById(id);
  const byId = new Map(cafes.map((c) => [c.id, c]));
  const visitOf = (id) => visits.get(id) || gone.get(id)?.visit;
  const nameOf = (id) => byId.has(id) && shortName(byId.get(id).name);
  const cellsOf = (board) => boardCells(board, { nameOf, visitOf, partial: partialList });
  const boardWith = (id) => stampBoards.find((b) => b.cafes.some(([cafe]) => cafe === id));
  const title = (board, n) => areaName(board.area) + ' 카페 ' + n + '곳 도장판';
  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  function boardSection(board) {
    const { cells, dropped, stamped } = cellsOf(board);
    const done = stamped === cells.length;
    const section = node('section', 'card stamp-board');
    const heading = node('h2', 'stamp-title', title(board, cells.length));
    heading.id = 'stamp-title-' + board.area;
    heading.tabIndex = -1;
    section.setAttribute('aria-labelledby', heading.id);
    section.dataset.area = board.area;
    section.append(heading, node('p', 'stamp-count', done ? '모두 다녀왔어요.' : cells.length + '곳 중 ' + stamped + '곳 방문'));
    if (!done) section.append(node('p', 'stamp-hint', '카페를 누르면 방문 도장을 찍을 수 있어요.'));
    const grid = node('ul', 'stamp-grid');
    grid.dataset.n = cells.length;
    for (const cell of cells) {
      // 목록에 없는 카페는 상세가 없어 누를 수 없다. 화면 읽기 프로그램이 건너뛰지 않게 그림으로 읽힌다.
      const open = cell.state === 'open';
      const why = { closed: '문 닫음', missing: '지금 목록에 없음' }[cell.state];
      const box = node(open ? 'button' : 'div', 'stamp-cell');
      if (open) {
        box.type = 'button';
        box.dataset.id = cell.id;
        box.onclick = (e) => openCafe(cell.id, e.detail === 0);
      } else box.setAttribute('role', 'img');
      box.setAttribute(
        'aria-label',
        cell.name + ', ' + (cell.visit ? spoken(cell.visit) + ' 방문' : '아직 안 감') + (why ? ', ' + why : ''),
      );
      box.insertAdjacentHTML('beforeend', cell.visit ? stampMark(cell.visit.slice(5).replace('-', '.')) : emptyMark);
      box.append(node('span', 'stamp-name', cell.name));
      if (why) box.append(node('span', 'tag tag-closed', why));
      const item = node('li');
      item.append(box);
      grid.append(item);
    }
    section.append(grid);
    const note = node('p', 'stamp-note');
    if (dropped.length) note.append(topic(dropped.join(', ')) + ' 문을 닫아 뺐어요.', node('br'));
    note.append(scopeNote);
    section.append(note);
    return section;
  }

  // 방문 탭에서 그 동네를 볼 때만 보인다. 서울을 고르거나 다른 동네를 고르면 숨긴다. 칸이 모두 빠진 도장판도 숨긴다.
  function renderBoards(view) {
    const root = $('stamp-boards');
    const shown =
      view.tab === 'visit'
        ? stampBoards.filter(
            (b) =>
              (view.city === 'all' || b.area.startsWith(view.city + '/')) &&
              (view.area === 'all' || view.area === b.area) &&
              cellsOf(b).cells.length,
          )
        : [];
    root.replaceChildren(...shown.map(boardSection));
    root.hidden = !shown.length;
  }

  // 상세의 도장판 줄. 도장판에 있는 카페에만 나오고, 도장을 찍기 전부터 있어 찍은 뒤에 화면이 밀리지 않는다.
  function renderBoardLink(c) {
    const link = $('d-board');
    const board = c && boardWith(c.id);
    link.hidden = !board;
    if (!board) return;
    const { cells, stamped } = cellsOf(board);
    const dots = node('span', 'board-dots');
    for (const cell of cells) dots.append(node('i', cell.visit ? 'is-on' : ''));
    const line = node('span', 'board-line');
    line.append(dots, cells.length + '곳 중 ' + stamped + '곳 방문');
    link.replaceChildren(node('span', 'board-name', title(board, cells.length)), line);
    link.onclick = () =>
      openPage(new URLSearchParams({ city: board.area.split('/')[0], area: board.area, tab: 'visit' }), () => {
        const heading = $('stamp-boards').querySelector('[data-area="' + CSS.escape(board.area) + '"] .stamp-title');
        heading.scrollIntoView({ block: 'start' });
        heading.focus({ preventScroll: true });
      });
  }

  // 그 동네에서 안 가 본 카페로. 고른 커피는 남기고 검색어만 푼다. 버튼의 수와 목록의 수가 같아야 한다.
  function renderNext(c, tags) {
    const block = $('d-next');
    const button = $('d-unvisited');
    if (!c) return (block.hidden = true);
    const here = cafes.filter((x) => x.area === c.area && [...tags].every((t) => x.capabilities.includes(t)));
    const stamped =
      cafes.some((x) => x.area === c.area && visits.has(x.id)) || [...gone.values()].some((g) => g.visit && g.area === c.area);
    const shown = stamped ? here.filter((x) => !visits.has(x.id)) : here;
    block.hidden = !shown.length;
    const kind = [...tags].map(tagName).join('·');
    const what = (kind ? kind + ' ' : '') + '카페 ' + shown.length + '곳 보기';
    button.textContent = c.areaName + (stamped ? '에서 안 가 본 ' : ' ') + what;
    const params = new URLSearchParams({ city: c.city, area: c.area });
    if (tags.size) params.set('coffee', [...tags].join(','));
    if (stamped) params.set('tab', 'unvisited');
    button.onclick = () => openPage(params);
  }

  return function render(view, active) {
    renderBoards(view);
    renderBoardLink(active);
    renderNext(active, view.tags);
  };
}
