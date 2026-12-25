'use client';

// 프로그램 파일 하나를 받지 못하면 React 가 화면 전체를 이것으로 바꾸기도 한다. 없으면 영어로 된 기본 화면이 나온다.
export default function GlobalError() {
  const reload = (event) => {
    event.preventDefault();
    location.reload();
  };
  return (
    <html lang="ko">
      <body style={{ font: '16px/1.5 system-ui, sans-serif', margin: '20vh auto 0', maxWidth: '20em', padding: '0 20px', wordBreak: 'keep-all', colorScheme: 'light dark' }}>
        <title>브루맵</title>
        <h1>브루맵을 열지 못했어요</h1>
        <p>화면을 여는 데 필요한 파일을 받지 못했어요. 연결이 약하거나 서버에 문제가 있을 수 있어요.</p>
        <a href="/" onClick={reload} style={{ display: 'inline-block', padding: '10px 18px', border: '1px solid', borderRadius: 99, color: 'inherit', fontWeight: 600, textDecoration: 'none' }}>
          다시 시도
        </a>
      </body>
    </html>
  );
}
