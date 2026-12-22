#!/usr/bin/env python3
"""Re-audit the generated Busan cafe inventory against permit coordinates and Overture POIs.

This script intentionally keeps permit-only records out of the confirmed list. A current
permit is evidence that a registration exists, not that a consumer-facing cafe is still
operating under the same name.

Runtime dependency:
    uv run --with pyproj python scripts/audit-busan-cafe-inventory.py
"""

from __future__ import annotations

import csv
import json
import math
import os
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

from pyproj import Transformer


ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / "artifacts"
TEMP = Path(os.environ.get("TEMP", os.environ.get("TMP", ".")))
AUDIT_DATE = date(2026, 7, 14)
SOURCE_DATE = "2026-07-13"
OVERTURE_RELEASE = "2026-06-17.0"

INVENTORY_PATH = ARTIFACTS / f"busan-cafe-inventory-{SOURCE_DATE}.csv"
OVERTURE_PATH = TEMP / "busan_overture_places_2026-06-17.geojson"
OSM_PATH = TEMP / "busan_osm_cafes.json"
PERMIT_PATHS = [
    TEMP / "busan_rest_cafes.download",
    TEMP / "busan_general_restaurants.download",
    TEMP / "busan_bakeries.download",
]

OUTPUT_ALL = ARTIFACTS / f"busan-cafe-inventory-{AUDIT_DATE.isoformat()}-rechecked.csv"
OUTPUT_CONFIRMED = ARTIFACTS / f"busan-cafe-inventory-{AUDIT_DATE.isoformat()}-confirmed.csv"
OUTPUT_REVIEW = ARTIFACTS / f"busan-cafe-inventory-{AUDIT_DATE.isoformat()}-review.csv"
OUTPUT_EXCLUDED = ARTIFACTS / f"busan-cafe-inventory-{AUDIT_DATE.isoformat()}-excluded.csv"
OUTPUT_REPORT = ARTIFACTS / f"busan-cafe-inventory-audit-{AUDIT_DATE.isoformat()}.md"


DISTRICT_ORDER = [
    "중구",
    "서구",
    "동구",
    "영도구",
    "부산진구",
    "동래구",
    "남구",
    "북구",
    "해운대구",
    "사하구",
    "금정구",
    "강서구",
    "연제구",
    "수영구",
    "사상구",
    "기장군",
]


CAFE_MARKER_RE = re.compile(
    r"카페|까페|커피|coffee|cafe|caff[eè]|로스터|roast|에스프레소|espresso|"
    r"브루|brew|핸드드립|드립|바리스타|다방|찻집|티룸|tea\s*room|"
    r"베이커리|제과|디저트|라떼|아메리카노|빈즈?|beans?",
    re.IGNORECASE,
)

HIGH_RISK_RE = re.compile(
    r"마트|슈퍼|복권|장례|축산|정육|편의점|렌터카|자동차|세차|주유소|"
    r"PC방|피시방|게임|스터디|독서실|만화|키즈|놀이|펜션|모텔|호텔|"
    r"병원|의원|약국|요양|교회|성당|사찰|학교|대학교|도서관|박물관|"
    r"미술관|백화점|공항|체육센터|행정복지센터|문화센터|복지관|"
    r"광고|인쇄|문구|유통센터|판매점|매점|식당|푸드코트",
    re.IGNORECASE,
)


CHAIN_PATTERNS = {
    "스타벅스": ["스타벅스", "starbucks"],
    "투썸플레이스": ["투썸", "twosomeplace"],
    "메가MGC커피": ["메가mgc", "mgc커피", "mgccoffee", "메가커피", "메가엠지씨"],
    "컴포즈커피": ["컴포즈", "composecoffee"],
    "더벤티": ["더벤티", "theventi"],
    "빽다방": ["빽다방", "paikscoffee", "paikdabang"],
    "이디야": ["이디야", "ediya"],
    "엔제리너스": ["엔제리너스", "angelinus"],
    "탐앤탐스": ["탐앤탐스", "tomntoms", "tomtom"],
    "파스쿠찌": ["파스쿠찌", "파스쿠치", "pascucci"],
    "카페베네": ["카페베네", "caffebene"],
    "할리스": ["할리스", "hollys"],
    "커피빈": ["커피빈", "coffeebean"],
    "폴바셋": ["폴바셋", "paulbassett"],
    "블루보틀": ["블루보틀", "bluebottle"],
    "카페051": ["카페051", "cafe051"],
    "하삼동커피": ["하삼동"],
    "텐퍼센트커피": ["텐퍼센트", "10percent", "tenpercent"],
    "더리터": ["더리터", "theliter"],
    "블루샥": ["블루샥", "blueshak"],
    "하이오커피": ["하이오", "hiocoffee"],
    "베러먼데이": ["베러먼데이", "bettermonday"],
    "어벤커피": ["어벤커피", "어벤더치", "avencoffee"],
    "댄싱컵": ["댄싱컵", "dancingcup"],
    "스몰굿커피": ["스몰굿커피", "smallgoodcoffee"],
    "플루800": ["플루800", "flu800"],
    "영커피": ["영커피", "youngcoffee"],
    "천씨씨커피": ["천씨씨", "1000cccoffee", "1000cc커피"],
    "커피베이": ["커피베이", "coffeebay"],
    "커피에반하다": ["커피에반하다"],
    "매머드커피": ["매머드커피", "mammothcoffee"],
    "감성커피": ["감성커피"],
    "토프레소": ["토프레소", "topresso"],
    "더착한커피": ["더착한커피"],
    "커피마마": ["커피마마"],
    "요거프레소": ["요거프레소", "yogerpresso"],
    "카페게이트": ["카페게이트", "cafegate"],
    "카페봄봄": ["카페봄봄", "cafebombom"],
    "백억커피": ["백억커피"],
    "벌크커피": ["벌크커피", "bulkcoffee"],
    "공차": ["공차", "gongcha"],
    "쥬씨": ["쥬씨", "juicy"],
    "팔공티": ["팔공티", "80tea"],
    "설빙": ["설빙", "sulbing"],
    "배스킨라빈스": ["배스킨라빈스", "baskinrobbins"],
    "던킨": ["던킨", "dunkin"],
    "파리바게뜨": ["파리바게뜨", "parisbaguette"],
    "뚜레쥬르": ["뚜레쥬르", "touslesjours"],
    "세븐일레븐": ["세븐일레븐", "7eleven"],
    "이마트24": ["이마트24", "emart24"],
    "미니스톱": ["미니스톱", "ministop"],
    "롯데리아": ["롯데리아", "lotteria"],
    "맥도날드": ["맥도날드", "mcdonald"],
    "버거킹": ["버거킹", "burgerking"],
}


CHAIN_PATTERNS.update(
    {
        "카페16온스": ["카페16온스", "cafe16oz", "16온스"],
        "달콤커피": ["달콤커피", "dalkommcoffee"],
        "드롭탑": ["드롭탑", "cafedroptop"],
        "로티보이": ["로티보이", "rotiboy"],
        "그라찌에": ["그라찌에", "grazie"],
        "커피명가": ["커피명가"],
        "읍천리382": ["읍천리382"],
        "와플대학": ["와플대학"],
        "와플칸": ["와플칸", "wafflekhan"],
        "크리스피크림도넛": ["크리스피크림", "krispykreme"],
    }
)

MANUAL_DECISIONS = {
    "현대사": {
        "status": "excluded_false_positive",
        "reason": "동일 상호·주소의 공개 업종은 광고기획이며 현재 카페 장소 근거가 없음",
        "url": "https://www.life114.co.kr/?M_SEQ=1850644",
    },
    "착한마트": {
        "status": "excluded_false_positive",
        "reason": "공개 업종이 슈퍼·마트이며 독립 카페 근거가 없음",
        "url": "https://fms.purpleo.co.kr/view/73950",
    },
    "썬미니마트": {
        "status": "excluded_false_positive",
        "reason": "동일 주소 공개 상가정보가 슈퍼마켓으로 확인됨",
        "url": "https://zippoom.com/review/_deuUNOAXELPcCFOBuivbg",
    },
    "탑마트장림점": {
        "status": "excluded_false_positive",
        "reason": "공식 자료상 준대규모 유통시설이며 독립 카페가 아님",
        "url": "https://child.saha.go.kr/portal/Downfiles/s_basicplan_2601.pdf",
    },
    "문현축산물종합유통센터": {
        "status": "excluded_false_positive",
        "reason": "축산물 판매·음식점 업체로 확인되고 독립 카페 근거가 없음",
        "url": "https://onkorea.co.kr/bnam/k24557/n/1",
    },
    "(주)시민장례식장": {
        "status": "excluded_false_positive",
        "reason": "공식 운영 주체가 장례식장이며 독립 카페가 아님",
        "url": "https://www.siminf.co.kr/",
    },
    "타코이야기(두근두근 복권판매점)": {
        "status": "excluded_false_positive",
        "reason": "현재 공개 업종이 복권판매점으로 확인됨",
        "url": "https://lotto.asamaru.net/%EB%A1%9C%EB%98%90645/%ED%8C%90%EB%A7%A4%EC%A0%90/%EB%B6%80%EC%82%B0%EA%B4%91%EC%97%AD%EC%8B%9C/%EA%B8%88%EC%A0%95%EA%B5%AC/%EB%A1%9C%EB%98%90%EB%B3%B5%EA%B6%8C-r2Mv/",
    },
    "남항복권": {
        "status": "excluded_scope",
        "reason": "복권판매점 상호이며 현재 독립 카페 근거가 없음",
        "url": "https://lotto.asamaru.net/%EB%A1%9C%EB%98%90645/%ED%8C%90%EB%A7%A4%EC%A0%90/%EB%B6%80%EC%82%B0%EA%B4%91%EC%97%AD%EC%8B%9C/%EC%98%81%EB%8F%84%EA%B5%AC/%EB%82%A8%ED%95%AD%EB%B3%B5%EA%B6%8C-r2P7/",
    },
    "해파랑편의점": {
        "status": "excluded_scope",
        "reason": "편의점 상호이며 독립 카페가 아님",
        "url": "https://www.114.co.kr/life/localBillStore/detail/591780",
    },
    "대한예수교장로회 세계로교회": {
        "status": "confirmed_official",
        "reason": "교회 공식 안내에 카페세계로와 전용 전화번호가 명시됨",
        "url": "https://www.segero.org/%EB%B3%B5%EC%A0%9C-%ED%97%8C%EA%B8%88%EA%B3%84%EC%A2%8C-1",
        "display_name": "카페세계로",
    },
    "새밭마을 행복센터": {
        "status": "confirmed_official",
        "reason": "사상구청 공식 시설현황에 2층 마을카페 운영이 명시됨",
        "url": "https://www.sasang.go.kr/index.sasang?menuCd=DOM_000000112008002000",
        "display_name": "새밭마을 행복센터 2층 마을카페",
    },
}


MANUAL_DECISIONS.update(
    {
        "플리찌": {
            "status": "excluded_false_positive",
            "reason": "동일 상호·주소의 공식 사업체가 주얼리 전문점으로 확인됨",
            "url": "https://flizze.com/",
        },
        "요가무드라": {
            "status": "excluded_false_positive",
            "reason": "동일 상호·주소의 현재 운영 업종이 요가원으로 확인됨",
            "url": "https://www.relaxweek.kr/_subpage/kor/popup/corpinfo.window2024.php?wm_id=171",
        },
        "쁘띠꾸아 부산대점": {
            "status": "excluded_false_positive",
            "reason": "동일 상호·주소의 현재 공개 업종이 미용실로 확인됨",
            "url": "https://place.udanax.org/p/937568/%EC%81%98%EB%9D%A0%EA%BE%B8%EC%95%84%20%EB%B6%80%EC%82%B0%EB%8C%80%EC%A0%90",
        },
        "더한섬하우스 부산점": {
            "status": "excluded_scope",
            "reason": "패션 매장 내부 고객 라운지로 독립 카페 수집 범위에서 제외",
            "url": "https://pf.kakao.com/_MKGTs/105876264",
        },
        "호텔오션뷰": {
            "status": "excluded_scope",
            "reason": "현재 공개 업종이 관광호텔이며 독립 카페 장소가 아님",
            "url": "https://www.visitbusan.net/index.do?lang_cd=ko&menuCd=DOM_000000201004001000&uc_seq=1163",
        },
        "국립부산과학관": {
            "status": "excluded_chain",
            "reason": "현재 과학관 내부 카페는 제외 대상 프랜차이즈 이디야로 확인됨",
            "url": "https://pf.kakao.com/_zhrLxd/112413202",
        },
    }
)

CONFIRMED_STATUSES = {"confirmed_external_poi", "confirmed_official", "confirmed_curated"}
EXCLUDED_STATUSES = {"excluded_false_positive", "excluded_scope", "excluded_chain"}


def normalize_name(value: str) -> str:
    value = unicodedata.normalize("NFKC", value or "").casefold()
    value = re.sub(r"\(주\)|주식회사|㈜", "", value)
    return re.sub(r"[^0-9a-z가-힣]", "", value)


def normalize_phone(value: str) -> str:
    digits = re.sub(r"\D", "", value or "")
    if digits.startswith("82"):
        digits = "0" + digits[2:]
    return digits[-10:] if len(digits) >= 10 else digits


def chain_name(value: str) -> str:
    normalized = normalize_name(value)
    for brand, patterns in CHAIN_PATTERNS.items():
        if any(normalize_name(pattern) in normalized for pattern in patterns):
            return brand
    return ""


def parse_float(value: str):
    try:
        return float((value or "").strip())
    except (TypeError, ValueError):
        return None


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    radius = 6_371_008.8
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


def category_values(properties: dict) -> set[str]:
    values: set[str] = set()
    categories = properties.get("categories") or {}
    taxonomy = properties.get("taxonomy") or {}
    for value in [categories.get("primary"), properties.get("basic_category"), taxonomy.get("primary")]:
        if value:
            values.add(str(value))
    for key in ("alternate",):
        for value in categories.get(key) or []:
            values.add(str(value))
    for value in taxonomy.get("hierarchy") or []:
        values.add(str(value))
    return values


def is_cafe_category(categories: set[str]) -> bool:
    return any(
        token in value
        for value in categories
        for token in ("coffee_shop", "cafe", "tea_house", "tea_room", "dessert_shop")
    )


def iter_names(properties: dict):
    names = properties.get("names") or {}
    primary = names.get("primary")
    if primary:
        yield str(primary)
    common = names.get("common")
    if isinstance(common, list):
        for value in common:
            if isinstance(value, dict):
                text = value.get("value")
                if text:
                    yield str(text)
            elif value:
                yield str(value)


def load_permit_points() -> dict[str, dict]:
    transformer = Transformer.from_crs("EPSG:5174", "EPSG:4326", always_xy=True)
    points: dict[str, dict] = {}
    for path in PERMIT_PATHS:
        if not path.exists():
            continue
        with path.open("r", encoding="cp949", errors="replace", newline="") as handle:
            for row in csv.DictReader(handle):
                management_no = (row.get("관리번호") or "").strip()
                x = parse_float(row.get("좌표정보(X)"))
                y = parse_float(row.get("좌표정보(Y)"))
                if not management_no or x is None or y is None:
                    continue
                try:
                    lon, lat = transformer.transform(x, y)
                except Exception:
                    continue
                if 124 <= lon <= 132 and 32 <= lat <= 40:
                    points[management_no] = {
                        "lon": lon,
                        "lat": lat,
                        "raw_name": (row.get("사업장명") or "").strip(),
                    }
    return points


def load_osm_places():
    with OSM_PATH.open("r", encoding="utf-8") as handle:
        document = json.load(handle)

    places = []
    name_index: dict[str, list[int]] = defaultdict(list)
    for element in document.get("elements", []):
        tags = element.get("tags") or {}
        name = tags.get("name") or tags.get("name:ko")
        center = element.get("center") or {}
        lon = element.get("lon", center.get("lon"))
        lat = element.get("lat", center.get("lat"))
        if not name or lon is None or lat is None:
            continue
        place = {
            "id": f"osm:{element.get('type', '')}:{element.get('id', '')}",
            "lon": float(lon),
            "lat": float(lat),
            "name": str(name),
            "names": [str(name)],
            "categories": {"cafe"},
            "category": "cafe",
            "cafe": True,
            "confidence": 1.0,
            "operating_status": "not_provided",
            "phones": [],
        }
        index = len(places)
        places.append(place)
        name_index[normalize_name(str(name))].append(index)
    return places, name_index

def load_overture_places():
    with OVERTURE_PATH.open("r", encoding="utf-8") as handle:
        document = json.load(handle)

    places = []
    name_index: dict[str, list[int]] = defaultdict(list)
    phone_index: dict[str, list[int]] = defaultdict(list)
    grid: dict[tuple[int, int], list[int]] = defaultdict(list)

    for feature in document.get("features", []):
        geometry = feature.get("geometry") or {}
        coordinates = geometry.get("coordinates") or []
        if len(coordinates) < 2:
            continue
        lon, lat = coordinates[:2]
        properties = feature.get("properties") or {}
        names = list(iter_names(properties))
        categories = category_values(properties)
        place = {
            "id": feature.get("id", ""),
            "lon": float(lon),
            "lat": float(lat),
            "name": names[0] if names else "",
            "names": names,
            "categories": categories,
            "category": (properties.get("categories") or {}).get("primary")
            or properties.get("basic_category")
            or "",
            "cafe": is_cafe_category(categories),
            "confidence": float(properties.get("confidence") or 0),
            "operating_status": properties.get("operating_status") or "not_provided",
            "phones": [normalize_phone(value) for value in properties.get("phones") or []],
        }
        index = len(places)
        places.append(place)
        for name in names:
            normalized = normalize_name(name)
            if normalized:
                name_index[normalized].append(index)
        for phone in place["phones"]:
            if phone:
                phone_index[phone].append(index)
        grid[(int(place["lon"] * 1000), int(place["lat"] * 1000))].append(index)

    return places, name_index, phone_index, grid


def nearby_indices(lon: float, lat: float, grid: dict, radius_cells: int = 4):
    gx, gy = int(lon * 1000), int(lat * 1000)
    for dx in range(-radius_cells, radius_cells + 1):
        for dy in range(-radius_cells, radius_cells + 1):
            yield from grid.get((gx + dx, gy + dy), [])


def best_candidate(indices, places, point, require_cafe=None):
    candidates = []
    seen = set()
    for index in indices:
        if index in seen:
            continue
        seen.add(index)
        place = places[index]
        if require_cafe is not None and place["cafe"] != require_cafe:
            continue
        distance = None
        if point:
            distance = haversine_m(point["lon"], point["lat"], place["lon"], place["lat"])
        candidates.append((distance if distance is not None else 999_999, -place["confidence"], place))
    if not candidates:
        return None, None
    candidates.sort(key=lambda value: (value[0], value[1]))
    distance, _, place = candidates[0]
    return place, None if distance == 999_999 else distance


def audit_row(row, permit_points, places, name_index, phone_index, grid, osm_places, osm_name_index):
    name = row.get("name", "")
    normalized = normalize_name(name)
    point = permit_points.get(row.get("management_no", ""))
    phone = normalize_phone(row.get("phone", ""))
    cafe_marker = bool(CAFE_MARKER_RE.search(name))
    risk_marker = bool(HIGH_RISK_RE.search(f"{name} {row.get('address', '')}"))

    exact_place, exact_distance = best_candidate(name_index.get(normalized, []), places, point)
    phone_place, phone_distance = best_candidate(phone_index.get(phone, []), places, point) if phone else (None, None)
    osm_place, osm_distance = best_candidate(osm_name_index.get(normalized, []), osm_places, point)
    nearby_place, nearby_distance = (None, None)
    if point:
        nearby_place, nearby_distance = best_candidate(
            nearby_indices(point["lon"], point["lat"], grid), places, point, require_cafe=True
        )
        if nearby_distance is not None and nearby_distance > 150:
            nearby_place, nearby_distance = None, None

    status = "permit_only_review"
    reason = "영업/정상 허가 외에 현재 카페임을 확인할 독립 외부 근거가 없음"
    evidence_url = ""
    display_name = name
    matched = None
    matched_distance = None
    match_type = ""

    manual = MANUAL_DECISIONS.get(name)
    if manual:
        status = manual["status"]
        reason = manual["reason"]
        evidence_url = manual.get("url", "")
        display_name = manual.get("display_name", name)
    else:
        brand = chain_name(name)
        if brand:
            status = "excluded_chain"
            reason = f"수집 기준에서 제외한 대형·저가·다점포 브랜드: {brand}"
        elif exact_place and exact_place["cafe"] and exact_distance is not None and exact_distance <= 75:
            if exact_place["operating_status"] == "permanently_closed":
                status = "closed_poi_review"
                reason = "동일 상호의 외부 POI가 영구 폐업으로 표시됨"
            else:
                status = "confirmed_external_poi"
                reason = "허가 좌표 75m 이내에서 동일 상호의 카페 POI가 확인됨"
            matched, matched_distance, match_type = exact_place, exact_distance, "exact_name+distance"
        elif phone_place and phone_place["cafe"] and phone_distance is not None and phone_distance <= 250:
            status = "confirmed_external_poi"
            reason = "동일 전화번호의 카페 POI가 허가 좌표 250m 이내에서 확인됨"
            matched, matched_distance, match_type = phone_place, phone_distance, "phone+distance"
        elif osm_place and osm_distance is not None and osm_distance <= 75:
            status = "confirmed_external_poi"
            reason = "영업/정상 허가와 75m 이내 OSM 동일 상호 카페 POI가 함께 확인됨"
            matched, matched_distance, match_type = osm_place, osm_distance, "permit+osm_exact_name+distance"
        elif exact_place and exact_place["cafe"] and exact_distance is not None and exact_distance <= 250:
            status = "name_distance_review"
            reason = "동일 상호 카페 POI가 75~250m 거리에 있어 주소·지점 재확인 필요"
            matched, matched_distance, match_type = exact_place, exact_distance, "exact_name+distance_review"
        elif exact_place and not exact_place["cafe"] and exact_distance is not None and exact_distance <= 75:
            status = "identity_conflict_review"
            reason = "동일 상호·인근 위치의 외부 POI 업종이 카페가 아님"
            matched, matched_distance, match_type = exact_place, exact_distance, "exact_name+non_cafe"
        elif row.get("existing_brewmap_seed") == "Y" and row.get("seed_confidence") == "B":
            status = "confirmed_curated"
            reason = "최근 BrewMap 관리자 검증 이력이 있음"
            evidence_url = row.get("seed_verification_source", "")
        elif nearby_place and nearby_distance is not None and nearby_distance <= 40:
            status = "possible_renamed_cafe_review"
            reason = "같은 위치에 다른 상호의 카페 POI가 있어 상호 변경 여부 확인 필요"
            matched, matched_distance, match_type = nearby_place, nearby_distance, "nearby_cafe_name_mismatch"
        elif row.get("existing_brewmap_seed") == "Y":
            status = "seed_report_review"
            reason = "BrewMap 제보·기존 시드이지만 현재 외부 POI 일치 확인 필요"
        elif row.get("candidate_tier") == "supplemental_keyword_review":
            status = "supplemental_review"
            reason = "커피숍 허가가 아닌 보완 키워드 후보로 현재 카페 여부 확인 필요"
        else:
            permit_year = 9999
            try:
                permit_year = int((row.get("permit_date") or "9999")[:4])
            except ValueError:
                pass
            old_permit = permit_year <= AUDIT_DATE.year - 10
            if risk_marker or (not cafe_marker and old_permit) or (not cafe_marker and not phone):
                status = "high_risk_review"
                signals = []
                if risk_marker:
                    signals.append("기관·비카페 문맥")
                if not cafe_marker:
                    signals.append("카페 상호 표지 없음")
                if old_permit:
                    signals.append("10년 이상 된 허가")
                if not phone:
                    signals.append("전화번호 없음")
                reason = "오탐 우선 검토: " + ", ".join(signals)

    if matched is None and exact_place is not None and exact_distance is not None and exact_distance <= 250:
        matched = exact_place
        matched_distance = exact_distance
        match_type = "exact_name_unqualified"

    result = dict(row)
    result.update(
        {
            "audit_status": status,
            "audit_display_name": display_name,
            "audit_reason": reason,
            "audit_evidence_url": evidence_url,
            "permit_longitude": f"{point['lon']:.7f}" if point else "",
            "permit_latitude": f"{point['lat']:.7f}" if point else "",
            "external_match_type": match_type,
            "external_poi_name": matched["name"] if matched else "",
            "external_poi_category": matched["category"] if matched else "",
            "external_poi_distance_m": f"{matched_distance:.1f}" if matched_distance is not None else "",
            "external_poi_confidence": f"{matched['confidence']:.3f}" if matched else "",
            "external_poi_status": matched["operating_status"] if matched else "",
            "external_poi_id": matched["id"] if matched else "",
            "audit_date": AUDIT_DATE.isoformat(),
        }
    )
    return result


def write_csv(path: Path, rows: list[dict], fieldnames: list[str]):
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames, extrasaction="ignore", quoting=csv.QUOTE_ALL)
        writer.writeheader()
        writer.writerows(rows)


def write_report(rows: list[dict], overture_count: int, osm_count: int, permit_point_count: int):
    status_counts = Counter(row["audit_status"] for row in rows)
    district_counts = defaultdict(Counter)
    for row in rows:
        district_counts[row["district"]][row["audit_status"]] += 1

    confirmed_count = sum(status_counts[value] for value in CONFIRMED_STATUSES)
    excluded_count = sum(status_counts[value] for value in EXCLUDED_STATUSES)
    review_count = len(rows) - confirmed_count - excluded_count

    lines = [
        f"# 부산 카페 인벤토리 재점검 ({AUDIT_DATE.isoformat()})",
        "",
        "## 결론",
        "",
        f"- 기존 후보: **{len(rows):,}곳**",
        f"- 현재 공개 근거로 확인: **{confirmed_count:,}곳**",
        f"- 명백한 오탐·수집범위 제외: **{excluded_count:,}곳**",
        f"- 추가 지도·공식 채널 확인 필요: **{review_count:,}곳**",
        "- 따라서 종전 4,180곳 전체를 실존 카페 목록으로 사용하지 않고, 확인 목록과 검토 목록을 분리한다.",
        "",
        "`영업/정상` 허가는 인허가 행정상태이며 현재 소비자가 방문 가능한 카페라는 보증이 아니다. "
        "외부 POI가 없다는 사실만으로 폐업 처리하지도 않았다.",
        "",
        "## 판정 상태",
        "",
        "| 상태 | 수 | 의미 |",
        "|---|---:|---|",
    ]
    descriptions = {
        "confirmed_external_poi": "허가 좌표와 동일 상호/전화의 카페 POI 또는 OSM 카페가 일치",
        "confirmed_official": "공식 운영 주체 페이지에서 카페 운영 확인",
        "confirmed_curated": "최근 BrewMap 관리자 검증 이력",
        "excluded_false_positive": "공개 업종 충돌 등으로 카페 오탐 확인",
        "excluded_scope": "카페가 아닌 복권·편의점 등 수집범위 밖",
        "excluded_chain": "요청 기준에서 제외한 대형·저가·다점포 브랜드",
        "identity_conflict_review": "동일 상호 외부 POI가 비카페 업종",
        "name_distance_review": "동일 상호 카페 POI가 75~250m 거리에 있어 지점 재확인 필요",
        "possible_renamed_cafe_review": "같은 위치에 다른 카페 상호가 있어 명칭 변경 가능성",
        "closed_poi_review": "외부 POI가 영구 폐업으로 표시",
        "high_risk_review": "카페 표지 없음·노후 허가·기관 문맥 등 오탐 위험",
        "permit_only_review": "영업 허가 외 외부 현존 근거 없음",
        "supplemental_review": "커피숍 외 업태의 키워드 보완 후보",
        "seed_report_review": "기존 시드/제보지만 현재 외부 POI 재확인 필요",
    }
    for status, count in sorted(status_counts.items(), key=lambda item: (-item[1], item[0])):
        lines.append(f"| `{status}` | {count:,} | {descriptions.get(status, '')} |")

    lines.extend(
        [
            "",
            "## 구·군별 결과",
            "",
            "| 구·군 | 확인 | 제외 | 검토 | 합계 |",
            "|---|---:|---:|---:|---:|",
        ]
    )
    for district in DISTRICT_ORDER:
        counts = district_counts[district]
        confirmed = sum(counts[value] for value in CONFIRMED_STATUSES)
        excluded = sum(counts[value] for value in EXCLUDED_STATUSES)
        total = sum(counts.values())
        review = total - confirmed - excluded
        lines.append(f"| {district} | {confirmed:,} | {excluded:,} | {review:,} | {total:,} |")

    lines.extend(
        [
            "",
            "## 확인된 대표 오탐",
            "",
            "| 구·군 | 기존 상호 | 판정 사유 |",
            "|---|---|---|",
        ]
    )
    for row in rows:
        if row["audit_status"] == "excluded_false_positive":
            lines.append(f"| {row['district']} | {row['name']} | {row['audit_reason']} |")

    lines.extend(
        [
            "",
            "## 사용 데이터와 한계",
            "",
            f"- 행정안전부 인허가 원본 좌표: {permit_point_count:,}개 관리번호를 EPSG:5174에서 WGS84로 변환",
            f"- Overture Maps `{OVERTURE_RELEASE}` 부산권 Places: {overture_count:,}개 POI",
            "- 확인 기준: 동일 상호 75m 이내 또는 동일 전화번호 250m 이내의 카페 POI",
            f"- OpenStreetMap 2026-07-02 부산권 이름·좌표 카페: {osm_count:,}개",
            "- Overture 미등재는 폐업 증거가 아니므로 미일치 행은 자동 삭제하지 않고 검토 상태로 유지",
            "- 현장 확인이나 국내 상용 지도 API 없이 4천여 곳의 당일 영업을 완전 보증할 수는 없음",
            "",
            "## 산출물",
            "",
            f"- 전체 판정: `{OUTPUT_ALL.name}`",
            f"- 확인 목록: `{OUTPUT_CONFIRMED.name}`",
            f"- 추가 검토: `{OUTPUT_REVIEW.name}`",
            f"- 제외 목록: `{OUTPUT_EXCLUDED.name}`",
        ]
    )
    OUTPUT_REPORT.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    missing = [path for path in [INVENTORY_PATH, OVERTURE_PATH, OSM_PATH, *PERMIT_PATHS] if not path.exists()]
    if missing:
        raise SystemExit("Missing inputs:\n" + "\n".join(str(path) for path in missing))

    with INVENTORY_PATH.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        original_fields = list(reader.fieldnames or [])
        inventory = list(reader)

    permit_points = load_permit_points()
    places, name_index, phone_index, grid = load_overture_places()
    osm_places, osm_name_index = load_osm_places()
    audited = [
        audit_row(row, permit_points, places, name_index, phone_index, grid, osm_places, osm_name_index)
        for row in inventory
    ]

    audit_fields = [
        "audit_status",
        "audit_display_name",
        "audit_reason",
        "audit_evidence_url",
        "permit_longitude",
        "permit_latitude",
        "external_match_type",
        "external_poi_name",
        "external_poi_category",
        "external_poi_distance_m",
        "external_poi_confidence",
        "external_poi_status",
        "external_poi_id",
        "audit_date",
    ]
    fieldnames = original_fields + audit_fields
    confirmed = [row for row in audited if row["audit_status"] in CONFIRMED_STATUSES]
    excluded = [row for row in audited if row["audit_status"] in EXCLUDED_STATUSES]
    review = [row for row in audited if row["audit_status"] not in CONFIRMED_STATUSES | EXCLUDED_STATUSES]

    write_csv(OUTPUT_ALL, audited, fieldnames)
    write_csv(OUTPUT_CONFIRMED, confirmed, fieldnames)
    write_csv(OUTPUT_REVIEW, review, fieldnames)
    write_csv(OUTPUT_EXCLUDED, excluded, fieldnames)
    write_report(audited, len(places), len(osm_places), len(permit_points))

    counts = Counter(row["audit_status"] for row in audited)
    print(json.dumps({"total": len(audited), "statuses": counts}, ensure_ascii=False, indent=2, default=dict))


if __name__ == "__main__":
    main()
