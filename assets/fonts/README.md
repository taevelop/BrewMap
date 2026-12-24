`NotoSansKR-Bold-subset.otf`는 카페별 미리보기 그림에 쓰는 [Noto Sans KR Bold](https://github.com/notofonts/noto-cjk/tree/main/Sans/SubsetOTF/KR)의 일부다. SIL Open Font License 1.1(`OFL.txt`)에 따라 배포한다.

한글 전체, 로마자, 가나, 문장부호와 지금 카페 이름에 있는 한자(喫茶店)만 넣었다. 다시 만드는 방법:

```
pyftsubset NotoSansKR-Bold.otf --unicodes="U+0020-007E,U+00A0-017F,U+2010-2027,U+3000-30FF,U+3131-318E,U+AC00-D7A3" --text="喫茶店" --output-file=NotoSansKR-Bold-subset.otf --layout-features=kern
```

글자를 더하면 `src/share-image.js`의 `drawable`도 고친다. 글꼴에 없는 글자가 든 이름은 공통 그림으로 나간다.
