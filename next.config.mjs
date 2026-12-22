/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // 미리보기를 포함한 vercel.app 주소는 검색에 노출하지 않는다.
  async headers() {
    return [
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
