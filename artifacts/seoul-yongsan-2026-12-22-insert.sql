-- 서울 용산·삼각지·효창·이촌 카페 101곳 신규 등록 (2026-12-22)
-- 새 카페만 추가한다. 같은 ID나 같은 상호·주소가 이미 있으면 아무것도 바꾸지 않고 중단한다.
begin;
create temp table yongsan_input on commit drop as
select * from jsonb_to_recordset($brew$[{"id":"samgakji-daily-routine-namyeong","name":"데일리루틴 남영","area":"삼각지","address":"서울 용산구 한강대로84길 5-8 데일리루틴","lat":37.543917,"lng":126.972901,"caps":["espresso_machine","filter_coffee","single_origin","house_blend","roastery","bean_sales","dripbag_sales","specialty_coffee"]},
{"id":"samgakji-ryans-coffee-roasters","name":"라이언스커피로스터스","area":"삼각지","address":"서울 용산구 한강대로 309 1층","lat":37.545818,"lng":126.971645,"caps":["espresso_machine","filter_coffee","cold_brew","roastery","bean_sales","specialty_coffee"]},
{"id":"samgakji-cafe-de-vivace","name":"카페 드 비바체","area":"삼각지","address":"서울 용산구 두텁바위로1길 24-1 1층 2호","lat":37.545667,"lng":126.973722,"caps":["espresso_machine","filter_coffee","flat_white","single_origin","house_blend","roastery","specialty_coffee"]},
{"id":"samgakji-onoff-coffee-namyeong","name":"온오프커피 남영","area":"삼각지","address":"서울 용산구 두텁바위로 12 1층","lat":37.545165,"lng":126.973358,"caps":["espresso_machine","filter_coffee","roastery","bean_sales","decaf"]},
{"id":"samgakji-gold-button-coffee","name":"골드버튼커피","area":"삼각지","address":"서울 용산구 한강대로80길 5 유명숙산부인과 1층","lat":37.542683,"lng":126.973242,"caps":["espresso_machine","filter_coffee","house_blend","roastery","bean_sales","specialty_coffee"]},
{"id":"samgakji-chapter-namyeong","name":"챕터 남영","area":"삼각지","address":"서울 용산구 한강대로76길 11-27 1, 2층","lat":37.542144,"lng":126.973601,"caps":["espresso_machine","filter_coffee","flat_white","dripbag_sales"]},
{"id":"samgakji-coffee-nine-seoulstation-asterium","name":"커피나인 서울역 아스테리움","area":"삼각지","address":"서울 용산구 한강대로 372 B동 1층 103호","lat":37.551118,"lng":126.973332,"caps":["espresso_machine","cold_brew","single_origin","house_blend","roastery","bean_sales","dripbag_sales","decaf","specialty_coffee"]},
{"id":"samgakji-passport-cafebar","name":"패스포트","area":"삼각지","address":"서울 용산구 한강대로 206-21 1층, 패스포트","lat":37.536614,"lng":126.9748,"caps":["espresso_machine","filter_coffee","single_origin","house_blend","roastery","specialty_coffee"]},
{"id":"samgakji-couch-coffee","name":"COUCH","area":"삼각지","address":"서울 용산구 한강대로104길 6 2층 couch coffee","lat":37.550202,"lng":126.972419,"caps":["espresso_machine","filter_coffee","flat_white","house_blend"]},
{"id":"samgakji-lokal-coffee","name":"로칼커피","area":"삼각지","address":"서울 용산구 한강대로 304 부경빌딩 102호","lat":37.54543,"lng":126.972344,"caps":["espresso_machine","specialty_coffee"]},
{"id":"samgakji-triple-a-coffee-namyeong","name":"트리플에이커피 남영역점","area":"삼각지","address":"서울 용산구 한강대로77길 20 1층","lat":37.542021,"lng":126.971571,"caps":["espresso_machine","decaf","specialty_coffee"]},
{"id":"samgakji-pirultz-coffeehouse-sookdae","name":"피롤츠커피하우스 숙대입구역점","area":"삼각지","address":"서울 용산구 한강대로 277 2층","lat":37.542975,"lng":126.972244,"caps":["espresso_machine","filter_coffee"]},
{"id":"yongsan-moscent-yongsan","name":"모센트 용산점","area":"용산","address":"서울 용산구 한강대로52길 25-14 1층 모센트","lat":37.532242,"lng":126.973124,"caps":["espresso_machine","filter_coffee","cold_brew","flat_white","single_origin","roastery","specialty_coffee"]},
{"id":"yongsan-coffee-dignity","name":"커피품격","area":"용산","address":"서울 용산구 한강대로48길 17 1층 커피품격","lat":37.53147,"lng":126.971501,"caps":["espresso_machine","filter_coffee","cold_brew","single_origin","roastery","decaf","specialty_coffee"]},
{"id":"yongsan-engineering-club","name":"엔지니어링클럽","area":"용산","address":"서울 용산구 한강대로62다길 11 1층 101호","lat":37.533212,"lng":126.974215,"caps":["espresso_machine","filter_coffee","flat_white","single_origin"]},
{"id":"yongsan-khakimoon","name":"카키문","area":"용산","address":"서울 용산구 백범로99길 40 102동 106, 107호 카키문","lat":37.535197,"lng":126.971332,"caps":["espresso_machine","single_origin","house_blend","roastery","decaf","specialty_coffee"]},
{"id":"yongsan-cafe-miwoo","name":"카페미우","area":"용산","address":"서울 용산구 새창로14길 7 1층","lat":37.539156,"lng":126.958481,"caps":["espresso_machine","filter_coffee","roastery"]},
{"id":"yongsan-snug-yongsan","name":"스너그용산","area":"용산","address":"서울 용산구 새창로 92 청원빌딩 1층 101호","lat":37.538964,"lng":126.959235,"caps":["espresso_machine","filter_coffee","cold_brew","flat_white","single_origin","house_blend","roastery","bean_sales","decaf","decaf_bean","specialty_coffee"]},
{"id":"yongsan-lazymoon","name":"레이지문","area":"용산","address":"서울 용산구 효창원로55길 6 1층 102호 레이지문","lat":37.538759,"lng":126.960732,"caps":["espresso_machine","filter_coffee","cold_brew","single_origin"]},
{"id":"yongsan-epp-room","name":"이피피룸","area":"용산","address":"서울 용산구 한강대로 183 EPP ROOM","lat":37.535172,"lng":126.973139,"caps":["filter_coffee","roastery"]},
{"id":"yongsan-always-august-roastery","name":"올웨이즈어거스트로스터리","area":"용산","address":"서울 용산구 한강대로 179 1층","lat":37.534916,"lng":126.972851,"caps":["espresso_machine","single_origin","house_blend","roastery"]},
{"id":"yongsan-travertine-yongsan","name":"트래버틴 용산","area":"용산","address":"서울 용산구 한강대로7길 18-7","lat":37.524874,"lng":126.962081,"caps":["espresso_machine","filter_coffee","roastery","bean_sales"]},
{"id":"yongsan-epihaus-yongsan","name":"에피하우스 용산점","area":"용산","address":"서울 용산구 한강대로62길 35 1, 2층","lat":37.533323,"lng":126.973692,"caps":["espresso_machine","filter_coffee","flat_white","single_origin","decaf"]},
{"id":"yongsan-dohwa-apartment-yongsan","name":"도화아파트먼트 용산","area":"용산","address":"서울 용산구 한강대로38가길 31 도화아파트먼트 용산 1-3F","lat":37.530083,"lng":126.971152,"caps":["espresso_machine","filter_coffee","cold_brew","flat_white","single_origin","house_blend"]},
{"id":"yongsan-pont-coffee-yongsan","name":"폰트 용산점","area":"용산","address":"서울 용산구 한강대로15길 19-16 1층","lat":37.525791,"lng":126.962857,"caps":["espresso_machine","filter_coffee","flat_white","single_origin","roastery","specialty_coffee"]},
{"id":"yongsan-invited","name":"인바이티드","area":"용산","address":"서울 용산구 한강대로52길 41 인바이티드","lat":37.53147,"lng":126.973236,"caps":["espresso_machine","filter_coffee","single_origin"]},
{"id":"yongsan-capet-yongsan","name":"카펫 용산점","area":"용산","address":"서울 용산구 한강대로10길 13 2층","lat":37.523964,"lng":126.964244,"caps":["espresso_machine","flat_white","single_origin"]},
{"id":"yongsan-alldse","name":"올딧세","area":"용산","address":"서울 용산구 한강대로21길 29-16 1층","lat":37.526989,"lng":126.963005,"caps":["espresso_machine","filter_coffee"]},
{"id":"yongsan-conflict-store-amorepacific","name":"컨플릭트스토어 아모레퍼시픽점","area":"용산","address":"서울 용산구 한강대로 100 지하1층 B101-4호","lat":37.528791,"lng":126.968673,"caps":["espresso_machine","specialty_coffee"]},
{"id":"yongsan-son-cafe","name":"son","area":"용산","address":"서울 용산구 한강대로40길 33 5층 501호","lat":37.530281,"lng":126.97118,"caps":["filter_coffee","roastery"]},
{"id":"yongsan-saan-1","name":"SAAN 1","area":"용산","address":"서울 용산구 서빙고로 52-14 SAAN 1호점 (포디)","lat":37.522927,"lng":126.96963,"caps":["roastery"]},
{"id":"yongsan-talkmemory","name":"talkmemory","area":"용산","address":"서울 용산구 효창원로55길 17 1층","lat":37.538573,"lng":126.959986,"caps":["roastery","decaf"]},
{"id":"yongsan-cuddle-with-coffee","name":"커들위드커피","area":"용산","address":"서울 용산구 새창로14길 16 1층, 2층","lat":37.538693,"lng":126.958569,"caps":["espresso_machine","filter_coffee","decaf"]},
{"id":"yongsan-concede-seoul-yongsan","name":"콘시드서울 용산","area":"용산","address":"서울 용산구 서빙고로 17 1층 100호","lat":37.525498,"lng":126.967391,"caps":["espresso_machine","flat_white","specialty_coffee"]},
{"id":"yongsan-3f-lobby","name":"3F LOBBY","area":"용산","address":"서울 용산구 한강대로15길 19-19 3층","lat":37.525344,"lng":126.962828,"caps":["filter_coffee","house_blend","specialty_coffee"]},
{"id":"yongsan-dohwa-apartment-hangangno","name":"도화아파트먼트 한강로","area":"용산","address":"서울 용산구 한강대로21길 17-17","lat":37.526232,"lng":126.963653,"caps":["espresso_machine","filter_coffee","cold_brew","flat_white","single_origin"]},
{"id":"yongsan-pied-piper","name":"파이드파이퍼","area":"용산","address":"서울 용산구 한강대로14길 8 파크빌라트 1층","lat":37.524994,"lng":126.964719,"caps":["espresso_machine","cold_brew","single_origin","decaf"]},
{"id":"yongsan-korz","name":"코르츠","area":"용산","address":"서울 용산구 백범로99길 40 102동 108호, 109호","lat":37.535182,"lng":126.9713,"caps":["espresso_machine","filter_coffee","single_origin","house_blend","decaf"]},
{"id":"yongsan-atu","name":"아투","area":"용산","address":"서울 용산구 한강대로15길 31-14 1층","lat":37.526159,"lng":126.962418,"caps":["espresso_machine","filter_coffee","flat_white","specialty_coffee"]},
{"id":"yongsan-milkhoney-seoul","name":"밀크허니 서울","area":"용산","address":"서울 용산구 한강대로38길 35 태승빌딩 108호","lat":37.528677,"lng":126.970186,"caps":["espresso_machine","decaf"]},
{"id":"yongsan-kaperse-bop-yongsan","name":"카페르세 & 비오피 용산점","area":"용산","address":"서울 용산구 한강대로62나길 7 2층","lat":37.534378,"lng":126.974106,"caps":["espresso_machine","decaf","specialty_coffee"]},
{"id":"yongsan-morningside-cafe","name":"모닝사이드카페","area":"용산","address":"서울 용산구 한강대로40길 39-11 1층","lat":37.530709,"lng":126.971861,"caps":["espresso_machine","cold_brew","house_blend","decaf","specialty_coffee"]},
{"id":"yongsan-pirultz-coffeehouse-yongsan","name":"피롤츠 커피하우스 용산점","area":"용산","address":"서울 용산구 한강대로 56-1 2층","lat":37.525746,"lng":126.96495,"caps":["espresso_machine","filter_coffee","decaf"]},
{"id":"hyochang-onoff-coffee-hyochang","name":"온오프커피 효창","area":"효창","address":"서울 용산구 효창원로70길 6 1층","lat":37.541409,"lng":126.962568,"caps":["espresso_machine","filter_coffee","roastery","decaf","specialty_coffee"]},
{"id":"hyochang-mtl-hyochang","name":"mtl 효창","area":"효창","address":"서울 용산구 효창원로69길 25 1층 mtl","lat":37.541987,"lng":126.960944,"caps":["espresso_machine","filter_coffee","cold_brew","flat_white","specialty_coffee"]},
{"id":"hyochang-kihara","name":"키하라","area":"효창","address":"서울 용산구 임정로11길 4 1층","lat":37.543039,"lng":126.958538,"caps":["filter_coffee","single_origin","roastery","bean_sales"]},
{"id":"hyochang-tony","name":"토니","area":"효창","address":"서울 용산구 백범로79길 26 1층 102호","lat":37.539983,"lng":126.964267,"caps":["espresso_machine","filter_coffee","roastery"]},
{"id":"hyochang-withal-coffee-shop","name":"윗올커피샵","area":"효창","address":"서울 용산구 효창원로62길 19","lat":37.539818,"lng":126.962371,"caps":["espresso_machine","filter_coffee"]},
{"id":"hyochang-oto-coffee","name":"오티오커피","area":"효창","address":"서울 용산구 임정로 59-1 1층","lat":37.545084,"lng":126.957971,"caps":["espresso_machine","filter_coffee","flat_white","house_blend","decaf"]},
{"id":"ichon-coffee-at-works-dongbuichon","name":"커피앳웍스 동부이촌동점","area":"이촌","address":"서울 용산구 이촌로 224 한강쇼핑센터 1층","lat":37.520365,"lng":126.972019,"caps":["espresso_machine","cold_brew","specialty_coffee"]},
{"id":"ichon-at-roast-works","name":"앳로스트웍스","area":"이촌","address":"서울 용산구 이촌로 224","lat":37.520035,"lng":126.971786,"caps":["single_origin","house_blend","roastery","bean_sales","dripbag_sales","specialty_coffee"]},
{"id":"ichon-hell-cafe-spiritus","name":"헬카페 스피리터스","area":"이촌","address":"서울 용산구 이촌로 248 2층","lat":37.519316,"lng":126.975377,"caps":["espresso_machine","filter_coffee","flat_white"]},
{"id":"ichon-bae-jaeran-coffee-class","name":"배재란의커피클래스","area":"이촌","address":"서울 용산구 이촌로65가길 78","lat":37.520764,"lng":126.975197,"caps":["espresso_machine","filter_coffee","single_origin","roastery"]},
{"id":"ichon-marine-coffee-ichon","name":"마린커피 이촌점","area":"이촌","address":"서울 용산구 이촌로 290 점보상가 1층 7호","lat":37.518252,"lng":126.978763,"caps":["espresso_machine","cold_brew","house_blend"]},
{"id":"samgakji-orthodox","name":"오서독스","area":"삼각지","address":"서울 용산구 한강대로102길 11-22","lat":37.550036,"lng":126.973037,"caps":["espresso_machine","cold_brew","flat_white"]},
{"id":"samgakji-jesus-coffee","name":"Jesus Coffee","area":"삼각지","address":"서울 용산구 두텁바위로 23","lat":37.545525,"lng":126.974619,"caps":["espresso_machine","cold_brew","decaf"]},
{"id":"samgakji-carve-coffee","name":"카브커피","area":"삼각지","address":"서울 용산구 한강대로104길 30 1층","lat":37.550257,"lng":126.973744,"caps":["espresso_machine","cold_brew","decaf"]},
{"id":"samgakji-sanchez-coffee-seoulstation","name":"산체스커피 서울역점","area":"삼각지","address":"서울 용산구 한강대로 379-2 1층","lat":37.552252,"lng":126.972131,"caps":["espresso_machine","specialty_coffee"]},
{"id":"samgakji-velda-coffee","name":"벨다커피","area":"삼각지","address":"서울 용산구 한강대로 359-1 2층","lat":37.550476,"lng":126.971715,"caps":["espresso_machine"]},
{"id":"samgakji-gramedo-sookdae","name":"그라메도 숙대","area":"삼각지","address":"서울 용산구 두텁바위로1길 22 1층","lat":37.545603,"lng":126.973638,"caps":["espresso_machine","flat_white"]},
{"id":"samgakji-mujabee","name":"MUJABEE","area":"삼각지","address":"서울 용산구 한강대로84길 11-18 1층 mujabee","lat":37.544477,"lng":126.973203,"caps":["espresso_machine","flat_white"]},
{"id":"samgakji-gorani-coffee-club","name":"고라니커피클럽","area":"삼각지","address":"서울 용산구 한강대로 262 1층 고라니커피클럽","lat":37.541671,"lng":126.973197,"caps":["espresso_machine","flat_white"]},
{"id":"samgakji-dayone-coffee-bar","name":"데이원커피바","area":"삼각지","address":"서울 용산구 한강대로76길 11-18 1층 데이원커피바","lat":37.542291,"lng":126.973753,"caps":["espresso_machine"]},
{"id":"samgakji-umoae","name":"umoae","area":"삼각지","address":"서울 용산구 한강대로84길 21-17 1층","lat":37.544459,"lng":126.973485,"caps":["espresso_machine"]},
{"id":"samgakji-namyeong-publishing","name":"남영출판사","area":"삼각지","address":"서울 용산구 한강대로76길 11-27 2층 일부","lat":37.542139,"lng":126.973575,"caps":["espresso_machine"]},
{"id":"samgakji-strength-coffee-seoulstation","name":"스트렝스커피 서울역점","area":"삼각지","address":"서울 용산구 후암로57길 9 1층 스트렝스커피 서울역점","lat":37.553049,"lng":126.974147,"caps":["espresso_machine"]},
{"id":"samgakji-stun-hous","name":"STUN HOUS","area":"삼각지","address":"서울 용산구 두텁바위로1길 5 1층","lat":37.545445,"lng":126.972651,"caps":["espresso_machine"]},
{"id":"yongsan-krimz","name":"크림즈","area":"용산","address":"서울 용산구 백범로 402 1층 1호","lat":37.535647,"lng":126.973202,"caps":["espresso_machine","bean_sales"]},
{"id":"yongsan-errd-samgakji","name":"에르디 삼각지점","area":"용산","address":"서울 용산구 한강대로54길 10 1층","lat":37.532657,"lng":126.972115,"caps":["espresso_machine"]},
{"id":"samgakji-the-baum-seoulstation","name":"더바움 서울역점","area":"삼각지","address":"서울 용산구 후암로57길 3 1층","lat":37.553311,"lng":126.974216,"caps":["espresso_machine","cold_brew","specialty_coffee"]},
{"id":"samgakji-morningside-whitehouse","name":"모닝사이드카페 화이트하우스","area":"삼각지","address":"서울 용산구 한강대로80길 11-16","lat":37.543327,"lng":126.973598,"caps":["espresso_machine","cold_brew","house_blend","specialty_coffee"]},
{"id":"samgakji-newbl-coffee","name":"뉴블커피","area":"삼각지","address":"서울 용산구 한강대로76길 11-12 101호","lat":37.54206,"lng":126.973838,"caps":["espresso_machine"]},
{"id":"yongsan-pomellowbean-hq","name":"포멜로빈 Headquarters","area":"용산","address":"서울 용산구 이촌로 103 1층","lat":37.52406,"lng":126.959642,"caps":["filter_coffee","roastery","bean_sales","specialty_coffee"]},
{"id":"yongsan-trit","name":"trit","area":"용산","address":"서울 용산구 서빙고로 17 용산센트럴파크 해링턴스퀘어 mall c 1층 122호","lat":37.525838,"lng":126.968319,"caps":["espresso_machine","decaf","single_origin","specialty_coffee"]},
{"id":"yongsan-tart","name":"TART 티에이알티","area":"용산","address":"서울 용산구 한강대로52길 29-8 1층","lat":37.531685,"lng":126.973019,"caps":["filter_coffee","specialty_coffee"]},
{"id":"yongsan-quiet-swing","name":"콰이어트 스윙","area":"용산","address":"서울 용산구 한강대로7길 22-17 1층","lat":37.525413,"lng":126.962179,"caps":["espresso_machine","specialty_coffee"]},
{"id":"yongsan-brancusi","name":"브랑쿠시","area":"용산","address":"서울 용산구 새창로 104","lat":37.538093,"lng":126.959819,"caps":["espresso_machine","single_origin"]},
{"id":"yongsan-parc15","name":"파크15","area":"용산","address":"서울 용산구 한강대로38길 35","lat":37.528795,"lng":126.970159,"caps":["espresso_machine","specialty_coffee"]},
{"id":"yongsan-rega-coffee","name":"REGA Coffee","area":"용산","address":"서울 용산구 한강대로40길 43 1층 REGA Coffee","lat":37.530165,"lng":126.971721,"caps":["espresso_machine","cold_brew"]},
{"id":"yongsan-mr-americano","name":"미스터아메리카노","area":"용산","address":"서울 용산구 백범로99길 46 1층 미스터아메리카노","lat":37.536114,"lng":126.972061,"caps":["espresso_machine","cold_brew","decaf"]},
{"id":"yongsan-pap","name":"PAP","area":"용산","address":"서울 용산구 한강대로 145 1층","lat":37.532459,"lng":126.97069,"caps":["espresso_machine","flat_white","decaf"]},
{"id":"yongsan-bylab-coffee","name":"바이랩커피","area":"용산","address":"서울 용산구 한강대로 69 용산푸르지오써밋 지하1층 B110-3호","lat":37.527324,"lng":126.965174,"caps":["espresso_machine","cold_brew","specialty_coffee"]},
{"id":"yongsan-inn-coffee","name":"인커피","area":"용산","address":"서울 용산구 한강대로48길 3 1층","lat":37.531855,"lng":126.970903,"caps":["espresso_machine","decaf"]},
{"id":"yongsan-easter-seoul","name":"이스터서울","area":"용산","address":"서울 용산구 한강대로 126-4 2층","lat":37.53074,"lng":126.969729,"caps":["espresso_machine","specialty_coffee"]},
{"id":"yongsan-danke-coffee","name":"당케커피","area":"용산","address":"서울 용산구 한강대로48길 16","lat":37.531464,"lng":126.971301,"caps":["espresso_machine","filter_coffee"]},
{"id":"yongsan-vaso","name":"바소","area":"용산","address":"서울 용산구 한강대로15길 19-8 1층","lat":37.525908,"lng":126.963008,"caps":["espresso_machine","decaf"]},
{"id":"yongsan-samgakji-coffee","name":"삼각지","area":"용산","address":"서울 용산구 한강대로40가길 31 1층","lat":37.531377,"lng":126.972038,"caps":["espresso_machine","bean_sales","decaf"]},
{"id":"yongsan-dolsam-cafe","name":"돌삼카페, 레스토랑 삼각지점","area":"용산","address":"서울 용산구 한강대로62길 26 1층","lat":37.533663,"lng":126.973568,"caps":["espresso_machine","filter_coffee"]},
{"id":"yongsan-cafe-theooah","name":"카페더우아","area":"용산","address":"서울 용산구 한강대로 66 3층 307호","lat":37.526372,"lng":126.965918,"caps":["espresso_machine","flat_white","decaf"]},
{"id":"yongsan-marine-coffee-harrington","name":"마린커피","area":"용산","address":"서울 용산구 서빙고로 17 용산센트럴파크 해링턴스퀘어 상가동 1층 74호 마린커피","lat":37.5256,"lng":126.967276,"caps":["espresso_machine","house_blend","roastery"]},
{"id":"yongsan-chacha-yongridan","name":"차차 용리단길점","area":"용산","address":"서울 용산구 한강대로44길 22 2층","lat":37.530588,"lng":126.970971,"caps":["espresso_machine","decaf"]},
{"id":"yongsan-atpanini","name":"엣파니니","area":"용산","address":"서울 용산구 한강대로 205 용산파크자이 D동 103호 엣파니니 카페","lat":37.537141,"lng":126.972183,"caps":["espresso_machine","roastery"]},
{"id":"yongsan-boucle","name":"부클레","area":"용산","address":"서울 용산구 한강대로7길 30-4 1층","lat":37.524969,"lng":126.96157,"caps":["espresso_machine","house_blend"]},
{"id":"yongsan-hive-playground","name":"하이브 플레이그라운드","area":"용산","address":"서울 용산구 한강대로15길 9-17 2층 카페 3층 라운지 테라스 4층 루프탑","lat":37.525219,"lng":126.96326,"caps":["espresso_machine","decaf"]},
{"id":"hyochang-dagasangsa","name":"다과상사","area":"효창","address":"서울 용산구 백범로 291 1층 다과상사","lat":37.539371,"lng":126.961628,"caps":["espresso_machine","decaf"]},
{"id":"hyochang-woomul-coffee-bar","name":"우물커피앤바","area":"효창","address":"서울 용산구 임정로 93-4 1층","lat":37.547076,"lng":126.960855,"caps":["espresso_machine","decaf"]},
{"id":"hyochang-comfy-temp","name":"괜찮은온도","area":"효창","address":"서울 용산구 효창원로 132 1층","lat":37.539852,"lng":126.961749,"caps":["espresso_machine"]},
{"id":"hyochang-patpat","name":"팟팟","area":"효창","address":"서울 용산구 효창원로69길 8-7 1층","lat":37.54199,"lng":126.961548,"caps":["filter_coffee"]},
{"id":"hyochang-cocoon","name":"코쿤","area":"효창","address":"서울 용산구 임정로 65-1 1층 카페 코쿤","lat":37.545537,"lng":126.958438,"caps":["filter_coffee"]},
{"id":"hyochang-gohyodong","name":"고효동","area":"효창","address":"서울 용산구 임정로 63 1F","lat":37.545296,"lng":126.958142,"caps":["espresso_machine"]},
{"id":"hyochang-ours-blanc","name":"우스블랑","area":"효창","address":"서울 용산구 효창원로70길 4 1,2층","lat":37.54144,"lng":126.962391,"caps":["espresso_machine","house_blend","decaf"]}]$brew$::jsonb)
  as x(id text, name text, area text, address text, lat numeric, lng numeric, caps jsonb);

do $$
begin
  if (select count(distinct id) from yongsan_input) <> 101
    or (select sum(jsonb_array_length(caps)) from yongsan_input) <> 328 then
    raise exception '입력 자료가 잘렸습니다. 파일 전체를 붙여넣으세요.';
  end if;
  if exists (select 1 from public.cafes c join yongsan_input i
    on c.id = i.id or (c.city = 'seoul' and c.name = i.name and c.address = i.address)) then
    raise exception '이미 등록된 카페가 있어 중단했습니다.';
  end if;
end $$;

insert into public.cafes (id, name, city, area, address, latitude, longitude, status)
select id, name, 'seoul', area, address, lat, lng, 'active' from yongsan_input;

insert into public.cafe_capabilities (cafe_id, capability_id, confidence, verification_source, verified_at)
select i.id, t.tag, 'B', 'admin_verified', date '2026-12-22'
from yongsan_input i cross join lateral jsonb_array_elements_text(i.caps) t(tag);

insert into public.evidences (cafe_id, evidence_type, content, created_by)
select id, 'admin_verified', '2026-12-22 브루맵 피클 용산 교차검증 완료 · ' || id, null from yongsan_input;
commit;

select area, count(*)::int as cafes from public.cafes
where city = 'seoul' and status = 'active' group by area order by area;
