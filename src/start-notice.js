// 화면이 열릴 때까지(#shell[inert])의 안내. 프로그램 파일을 못 받아도 움직여야 하므로 첫 화면 HTML 안에 그대로 넣는다.
// 5초가 지나면 늦어지고 있다고 알리고, 15초가 지나거나 프로그램 파일을 받지 못하면 「다시 시도」를 보여 준다.
// 프로그램이 시작되면 main.js 가 그때부터 20초를 다시 재고, 화면을 열 때 이 안내를 지운다. 새로 고침은 사람이 누를 때만 한다.
export const startNotice = String.raw`<script>
window.startFailed = () => {
  const shell = document.getElementById('shell')
  const state = document.getElementById('load-state')
  if (!state || !shell.inert) return
  state.hidden = false
  state.textContent = navigator.onLine
    ? '화면을 여는 데 필요한 파일을 받지 못했어요. 연결이 약하거나 서버에 문제가 있을 수 있어요.'
    : '인터넷이 끊겨 화면을 열지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.'
  const retry = document.createElement('a')
  retry.href = location.href
  retry.textContent = '다시 시도'
  retry.onclick = () => { location.reload(); return false }
  state.append(retry)
  shell.inert = false
}
document.addEventListener('DOMContentLoaded', () => { if (window.startFileFailed) startFailed() })
setTimeout(() => {
  if (document.getElementById('shell')?.inert) document.getElementById('load-state').textContent = '연결이 느려요. 카페를 불러오고 있으니 조금만 기다려 주세요.'
}, 5000)
window.startTimer = setTimeout(startFailed, 15000)
</script>`;

// 위의 안내는 디자인 파일을 받은 뒤에야 실행된다. 그 전에 실패한 프로그램 파일을 기억하고, 답 없이 멈춘 디자인 파일은
// 15초 뒤에 포기해 안내가 나오게 한다. 디자인 파일을 기다리지 않고 실행되도록 async 와 data 주소를 쓴다.
export const startWatch =
  'data:text/javascript,' +
  encodeURIComponent(`addEventListener('error', (event) => {
  if (!event.target.src?.includes('/_next/')) return
  window.startFileFailed = true
  window.startFailed?.()
}, true)
setTimeout(() => {
  for (const link of document.querySelectorAll('link[rel=stylesheet]')) {
    if (link.sheet) continue
    window.startFileFailed = true
    link.remove()
  }
}, 15000)`);
