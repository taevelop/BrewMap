import net from 'node:net';

// 운영체제에 빈 포트를 하나 받아 돌려준다. 고정 포트는 다른 검사나 다른 연결이 이미 쓰고 있을 수 있다.
export const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer().unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
