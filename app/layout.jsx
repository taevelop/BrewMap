import { siteUrl } from '../src/site.js';
import { siteDescription, siteOpenGraph, siteTitle } from '../src/share-card.js';

export const metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: siteTitle,
    template: '%s | 브루맵',
  },
  description: siteDescription,
  // './'는 각 화면의 자기 주소가 된다.
  alternates: { canonical: './' },
  openGraph: { ...siteOpenGraph, url: './' },
  twitter: { card: 'summary_large_image' },
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  // iPhone 홈 화면에 추가할 때 나오는 이름.
  other: { 'apple-mobile-web-app-title': '브루맵' },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#F6F7F9',
};

export default function RootLayout({ children }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}