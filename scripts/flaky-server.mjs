import { createHash } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { gzipSync } from 'node:zlib';

// 앱 앞에 두는 중계 서버. 서비스 워커가 보낸 요청까지 포함해 약한 신호와 새 배포를 흉내 낸다.
// tls 에 { key, cert } 를 주면 https 로 연다. PC 의 광고 차단 프로그램이 http 응답과 서비스 워커를 바꾸는 것을 피할 때 쓴다.
// server.answer(주소)가 돌려주는 값: 'ok' | 'hang'(답하지 않음) | 'drop'(연결 끊음) | 상태 번호 | { delay: 밀리초 }
export async function flakyServer(target, tls) {
  const held = new Set();
  const server = {
    target,
    cafes: [],
    answer: () => 'ok',
    rewrite: null,
    requests: [],
    // 상태를 바꾼다. 답하지 않고 붙잡아 둔 연결은 끊어, 회복된 뒤의 요청이 그 뒤에서 기다리지 않게 한다.
    set(answer) {
      server.answer = typeof answer === 'function' ? answer : () => answer;
      for (const res of held) res.destroy();
      held.clear();
    },
    close: () =>
      new Promise((done) => {
        listener.close(done);
        listener.closeAllConnections();
      }),
  };

  function sendCafes(req, res) {
    const body = JSON.stringify({ cafes: server.cafes });
    const etag = `W/"${createHash('sha256').update(body).digest('base64url')}"`;
    const headers = { 'cache-control': 'public, max-age=0, must-revalidate', 'content-type': 'application/json', etag };
    if (req.headers['if-none-match'] === etag) return res.writeHead(304, headers).end();
    res.writeHead(200, { ...headers, 'content-encoding': 'gzip' }).end(gzipSync(body));
  }

  function forward(req, res) {
    // 브라우저가 보낸 요청으로 보이면 앱과의 사이에서도 응답이 바뀔 수 있어 그 표시를 뺀다.
    const headers = Object.fromEntries(
      Object.entries(req.headers).filter(([name]) => !/^(sec-|service-worker$|user-agent$|accept$)/.test(name)),
    );
    // 앱의 답을 기다리는 동안 다음 검사가 값을 바꿀 수 있어, 요청을 받은 때의 것을 쓴다.
    const { rewrite } = server;
    // 내용을 바꿔 보낼 때는 압축되지 않은 본문이 필요하다.
    // 앱의 파일은 그대로라 「바뀌지 않음」(304)이라고 답한다. 새 배포처럼 늘 새 본문을 받게 한다.
    if (rewrite) for (const name of ['accept-encoding', 'if-none-match', 'if-modified-since']) delete headers[name];
    const upstream = http.request({ host: '127.0.0.1', port: server.target, path: req.url, method: req.method, headers }, (from) => {
      if (!rewrite) return from.pipe(res.writeHead(from.statusCode, from.headers));
      const chunks = [];
      from.on('data', (chunk) => chunks.push(chunk));
      from.on('end', () => {
        const body = rewrite(req.url, Buffer.concat(chunks));
        const rest = { ...from.headers };
        for (const name of ['content-length', 'transfer-encoding', 'etag', 'last-modified']) delete rest[name];
        res.writeHead(from.statusCode, rest).end(body);
      });
    });
    upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  }

  function reply(req, res) {
    if (req.url === '/api/cafes') sendCafes(req, res);
    else forward(req, res);
  }

  const listener = (tls ? https : http).createServer(tls || {}, (req, res) => {
    const answer = server.answer(req.url);
    server.requests.push(req.url);
    if (answer === 'hang') held.add(res);
    else if (answer === 'drop') req.socket.destroy();
    else if (typeof answer === 'number') res.writeHead(answer, { 'cache-control': 'no-store' }).end();
    else if (answer.delay) setTimeout(() => reply(req, res), answer.delay);
    else reply(req, res);
  });
  // 운영체제가 고른 빈 포트로 연다. 실제 포트는 server.port 에 있다.
  await new Promise((done) => listener.listen(0, '127.0.0.1', done));
  server.port = listener.address().port;
  return server;
}
