import { siteUrl } from '../src/site.js';

export default function robots() {
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/admin', '/api', '/login'] },
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
