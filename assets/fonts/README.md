공유 카드 그림(`src/share-image.js`)과 도장판 제목에 쓰는 글꼴이다. 모두 SIL Open Font License 1.1(`OFL.txt`)에 따라 배포하며, 필요한 글자만 추리고 글자의 위아래 기준을 서로 맞춘 수정본이다. 세 글꼴 모두 예약된 글꼴 이름(Reserved Font Name)은 없다.

| 파일 | 쓰는 글자 | 저작권 |
| --- | --- | --- |
| `Fredoka-SemiBold-subset.ttf` | 영문, `&`, 작은따옴표 | Copyright 2016 The Fredoka Project Authors (https://github.com/hafontia/Fredoka-One) |
| `Jua-Regular-subset.ttf` | 한글, 숫자, 나머지 부호 | Copyright 2018 The BM JUA Project Authors |
| `NotoSansKR-Bold-subset.otf` | 앞의 둘에 없는 한글, 가나, 가운뎃점, 카페 이름에 있는 한자(喫茶店雨乃日珈琲) | © 2014-2021 Adobe (http://www.adobe.com/) |

원본은 [Fredoka](https://fonts.google.com/specimen/Fredoka)(SemiBold), [Jua](https://fonts.google.com/specimen/Jua), [Noto Sans KR Bold](https://github.com/notofonts/noto-cjk/tree/main/Sans/SubsetOTF/KR)다. 원본 세 개가 있는 폴더에서 아래 Python 코드를 실행하면 다시 만들어진다(`pip install fonttools`).

```python
from fontTools import subset

def chars(*ranges, text=''):
    return {c for a, b in ranges for c in range(a, b + 1)} | set(map(ord, text))

latin = chars((0x41, 0x5a), (0x61, 0x7a), (0xc0, 0xff), text="&'’")
rest = chars((0x20, 0x7e), (0xa0, 0xff), (0x2010, 0x2027), (0x3000, 0x30ff), (0x3131, 0x318e), (0xac00, 0xd7a3), text='喫茶店雨乃日珈琲') - latin
for source, wanted, target in [
    ('Fredoka-SemiBold.ttf', latin, 'Fredoka-SemiBold-subset.ttf'),
    ('Jua-Regular.ttf', rest, 'Jua-Regular-subset.ttf'),
    ('NotoSansKR-Bold.otf', rest, 'NotoSansKR-Bold-subset.otf'),
]:
    options = subset.Options(layout_features=['kern'], hinting=False, name_IDs=['*'])
    font = subset.load_font(source, options)
    found = wanted & set(font.getBestCmap())
    rest = rest - found
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=found)
    subsetter.subset(font)
    # 한 이름에 글꼴이 섞여도 줄 간격이 같도록 위아래 기준을 맞춘다.
    font['hhea'].ascent = font['OS/2'].sTypoAscender = 850
    font['hhea'].descent = font['OS/2'].sTypoDescender = -150
    font['hhea'].lineGap = font['OS/2'].sTypoLineGap = 0
    subset.save_font(font, target, options)
```

글자를 더하면 `src/share-image.js`의 `drawable`도 고친다. 세 글꼴에 모두 없는 글자가 든 이름은 공통 그림으로 나간다. `npm run test:seo`가 공개 목록에 그런 이름이 없는지 검사한다.

## 첫 화면 제목

첫 화면 제목의 「브루맵」은 `Jua-Regular-subset.ttf`의 세 글자를 도형으로 바꿔 `app/page.jsx`에 적은 것이다. 글꼴 파일은 화면에 보내지 않는다. 이 폴더에서 아래 코드를 실행하면 같은 도형이 나온다.

```python
from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont

font = TTFont('Jua-Regular-subset.ttf')
glyphs = font.getGlyphSet()


# 앞 점과의 차이만 적어 짧게 만든다. 눈금은 글자 크기의 1/500 이다.
class RelativePen(BasePen):
    path = ''
    x = 0

    def add(self, command, *points):
        points = [(round((self.x + px) / 2), round((850 - py) / 2)) for px, py in points]
        ox, oy = (0, 0) if command == 'M' else self.at
        self.path += command + ''.join(f'{v:+d}' for px, py in points for v in (px - ox, py - oy)).replace('+', ' ').strip()
        self.at = points[-1]

    def _moveTo(self, p):
        self.add('M', p)

    def _lineTo(self, p):
        self.add('l', p)

    def _qCurveToOne(self, a, b):
        self.add('q', a, b)

    def _closePath(self):
        self.path += 'z'


pen = RelativePen(glyphs)
for char in '브루맵':
    glyph = glyphs[font.getBestCmap()[ord(char)]]
    glyph.draw(pen)
    pen.x += glyph.width - 10  # 자간 -0.01em
print(f'<svg viewBox="0 0 {(pen.x + 10) // 2} 500"><path d="{pen.path}"/></svg>')
```

## 도장판 제목

방문 탭의 도장판 제목(`src/stamp-board.css`)은 `Jua-stamp-title.woff`로 쓴다. 제목에 나오는 글자만 담아 6KB 안쪽이다. 가운뎃점은 Jua 에 없어 평소 글꼴로 나온다. `src/stamp-board.js`의 표에 동네를 더하면 그 동네 이름을 `text`에 넣고 이 폴더에서 다시 만든다. `npm run test:records`가 제목 글자가 파일에 모두 있는지 검사한다.

```python
from fontTools import subset

text = '서면전포카페곳도장판0123456789 '
options = subset.Options(hinting=False, name_IDs=['*'], flavor='woff', layout_features=['kern'])
font = subset.load_font('Jua-Regular-subset.ttf', options)
subsetter = subset.Subsetter(options)
subsetter.populate(text=text)
subsetter.subset(font)
subset.save_font(font, 'Jua-stamp-title.woff', options)
```
