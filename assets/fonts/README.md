공유 카드 그림(`src/share-image.js`)에 쓰는 글꼴이다. 모두 SIL Open Font License 1.1(`OFL.txt`)에 따라 배포하며, 필요한 글자만 추리고 글자의 위아래 기준을 서로 맞춘 수정본이다. 세 글꼴 모두 예약된 글꼴 이름(Reserved Font Name)은 없다.

| 파일 | 쓰는 글자 | 저작권 |
| --- | --- | --- |
| `Fredoka-SemiBold-subset.ttf` | 영문, `&`, 작은따옴표 | Copyright 2016 The Fredoka Project Authors (https://github.com/hafontia/Fredoka-One) |
| `Jua-Regular-subset.ttf` | 한글, 숫자, 나머지 부호 | Copyright 2018 The BM JUA Project Authors |
| `NotoSansKR-Bold-subset.otf` | 앞의 둘에 없는 한글, 가나, 가운뎃점, 카페 이름에 있는 한자(喫茶店) | © 2014-2021 Adobe (http://www.adobe.com/) |

원본은 [Fredoka](https://fonts.google.com/specimen/Fredoka)(SemiBold), [Jua](https://fonts.google.com/specimen/Jua), [Noto Sans KR Bold](https://github.com/notofonts/noto-cjk/tree/main/Sans/SubsetOTF/KR)다. 원본 세 개가 있는 폴더에서 아래 Python 코드를 실행하면 다시 만들어진다(`pip install fonttools`).

```python
from fontTools import subset

def chars(*ranges, text=''):
    return {c for a, b in ranges for c in range(a, b + 1)} | set(map(ord, text))

latin = chars((0x41, 0x5a), (0x61, 0x7a), (0xc0, 0xff), text="&'’")
rest = chars((0x20, 0x7e), (0xa0, 0xff), (0x2010, 0x2027), (0x3000, 0x30ff), (0x3131, 0x318e), (0xac00, 0xd7a3), text='喫茶店') - latin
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
