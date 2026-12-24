// 「공유」가 보내는 주소. 메신저는 여기서 카페 카드를 읽고, 사람은 바로 첫 화면의 카페 상세(/?cafe=id)로 간다.
import { cafeOpenGraph } from '../../../src/share-card.js';

// 빌드 때 만들지 않고 처음 요청받은 카페만 만들어 다음 배포까지 보관한다.
export const generateStaticParams = () => [];

export async function generateMetadata({ params }) {
  const { id } = await params;
  // 검색 결과에는 첫 화면만 나오게 한다. 로봇이 이 값을 읽어야 하므로 robots.txt 에서는 막지 않는다.
  return { robots: { index: false }, openGraph: cafeOpenGraph(id) };
}

export default async function CafeSharePage({ params }) {
  const { id } = await params;
  return (
    <>
      {/* replace 라서 뒤로 가기가 이 화면에 걸리지 않는다. refresh 태그는 따라가는 수집기가 있어 쓰지 않는다. */}
      <script dangerouslySetInnerHTML={{ __html: "location.replace('/?cafe=' + location.pathname.split('/')[2])" }} />
      <noscript>
        <a href={'/?cafe=' + id}>브루맵에서 카페 보기</a>
      </noscript>
    </>
  );
}
