import '../../src/styles.css';
import '../../src/retro-desktop.css';
import BrewMapRuntime from '../components/BrewMapRuntime';

export const metadata = {
  title: '브루맵 Retro Desktop',
  // 검색 로봇이 이 값을 읽어야 하므로 robots.txt에서는 /retro를 막지 않는다.
  robots: { index: false },
};

const retroShell = "\r\n    \u003cmain class=\"app-shell retro-main-shell\"\u003e\r\n      \u003csection class=\"retro-desktop-root\" id=\"home\" data-retro-desktop aria-label=\"BrewMap Retro Desktop\"\u003e\u003c/section\u003e\r\n      \u003cp class=\"retro-public-link\"\u003e\u003ca href=\"/#home\"\u003e검색 중심 공개 화면으로 이동\u003c/a\u003e\u003c/p\u003e\r\n    \u003c/main\u003e";

export default function RetroPage() {
  return (
    <>
      <div dangerouslySetInnerHTML={{ __html: retroShell }} />
      <BrewMapRuntime bodyClassName="is-retro-main" />
    </>
  );
}