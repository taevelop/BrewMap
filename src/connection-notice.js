const RETRY_EVERY = 15000;

// 화면이 열린 뒤 목록 위에 나오는 연결 안내.
// list 는 지금 보이는 목록이다. latest: 최신, saved: 연결이 안 돼 저장해 둔 것, base: 서버 오류로 대신 보여 주는 것.
// isLatest 는 최신 목록을 받아 지금 보이는 목록과 같은지 알려 준다. 받지 못하면 실패한다.
// keepWork 는 보던 것과 쓰던 메모를 남기고, 화면을 새로 열어도 되는지 알려 준다.
export function watchConnection(state, list, isLatest, keepWork) {
  // 카페 상세, 큰 지도, 빠른 추천이 목록과 그 위의 안내를 덮으므로, 그 위의 자리에도 같은 안내를 넣는다.
  const places = [state, document.getElementById('detail-note'), document.getElementById('quick-note')];
  // 기록을 불러오지 못했다는 안내가 먼저 나와 있을 수 있다(records.js).
  const startText = state.textContent;
  // 방금 최신 목록을 받았으면 브라우저가 끊겼다고 해도 믿지 않는다.
  let offline = !navigator.onLine && list !== 'latest';

  function show() {
    const note = offline
      ? '인터넷이 끊겼어요. ' +
        (list === 'latest' ? '지금 보이는 카페는 계속 볼 수 있어요.' : '저장해 둔 목록이라 최신 정보와 다를 수 있어요.')
      : {
          latest: '',
          saved: '연결이 약해요. 저장해 둔 목록이라 최신 정보와 다를 수 있어요.',
          base: '기본 목록을 보고 있어요. 최신 정보와 다를 수 있습니다.',
          outdated: '카페 정보가 바뀌었어요.',
        }[list];
    // 기록 안내는 연결 안내가 와도 지우지 않고 앞에 둔다.
    const text = [startText, note].filter(Boolean).join(' ');
    const label = list === 'outdated' && !offline ? '새로 보기' : '';
    for (const place of places) {
      place.hidden = !text;
      // 같은 안내를 다시 그리면 누르던 버튼이 사라져 누름과 초점을 잃고, 화면 낭독기가 또 읽는다.
      if (place.textContent === text + label) continue;
      place.textContent = text;
      if (!label) continue;
      // 보던 자리가 사라지므로 저절로 바꾸지 않는다.
      const reload = document.createElement('button');
      reload.type = 'button';
      reload.className = 'chip';
      reload.textContent = label;
      reload.onclick = async () => {
        if (await keepWork()) return location.reload();
        for (const { firstChild } of places) firstChild.data = '메모를 저장하지 못해 새로 보지 않았어요.';
      };
      place.append(reload);
    }
  }

  // 저장해 둔 목록을 보고 있는 동안에만 최신 목록을 다시 받아 본다.
  async function check() {
    if (list !== 'saved' || document.hidden) return;
    const same = await isLatest().catch(() => null);
    // 아직 연결되지 않거나, 겹쳐 보낸 다른 확인이 먼저 끝났다.
    if (same === null || list !== 'saved') return;
    list = same ? 'latest' : 'outdated';
    offline = false;
    clearInterval(timer);
    show();
  }

  const timer = setInterval(check, RETRY_EVERY);
  if (list !== 'saved') clearInterval(timer);
  window.addEventListener('offline', () => {
    offline = true;
    show();
  });
  window.addEventListener('online', async () => {
    await check();
    // 확인하는 동안 다시 끊겼을 수 있다.
    offline = !navigator.onLine;
    show();
  });
  document.addEventListener('visibilitychange', check);
  show();
  check();
}
