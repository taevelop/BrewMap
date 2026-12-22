import { siteUrl } from '../src/site.js';

// 실제로 열리는 공개 주소만 넣는다. 카페별 주소는 아직 없다.
export default function sitemap() {
  return [{ url: `${siteUrl}/` }];
}
