/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // 첫 규칙은 모든 응답에 붙인다. CSP 는 다른 사이트의 화면 안에 표시하는 것만 다룬다.
  // 둘째 규칙은 미리보기를 포함한 vercel.app 주소를 검색에 노출하지 않는다.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        source: '/:path*',
        has: [{ type: 'host', value: '.*\\.vercel\\.app' }],
        headers: [{ key: 'X-Robots-Tag', value: 'noindex' }],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: '/index.html',
        destination: '/',
        permanent: true,
      },
      {
        source: '/admin.html',
        destination: '/admin',
        permanent: true,
      },
      {
        source: '/retro.html',
        destination: '/retro',
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
