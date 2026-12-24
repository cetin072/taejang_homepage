(() => {
'use strict';
const items=[
{id:'forest',result:'이끼 정원 한 병 만들기',cat:'클래스',pic:'styling-05-a',detail:'product-05-moss',cap:'강사 작품',meta:'토·일 오후 2~4시',name:'테라리움 원데이',line:'작은 돌과 이끼로 꾸민 유리병을 집으로 가져가요.',price:73000,unit:'1인',text:'백승도 강사와 함께 빈 유리병에 마사와 흙을 쌓고, 이끼와 작은 잎식물로 숲을 만듭니다. 완성작을 포장하고 집에서 빛과 수분을 살피는 법까지 배워요.',info:[['대상','성인 초보자 · 한 회 4~6명, 1인 문의 가능'],['장소','창원 태장 작업실 · 주말 오후 2~4시'],['포함','수업료, 재료, 도구 대여, 포장과 관리 안내'],['일정','희망일을 보내시면 개설 인원과 강사 일정을 확인해 회신합니다.']]},
{id:'kit',cat:'DIY',pic:'catalog/kit',cap:'',meta:'DIY 키트 · 45~60분',name:'이끼 정원 DIY 키트',line:'집에서 직접 한 병을 만들 수 있도록 재료와 도구를 담았어요.',price:43000,unit:'1세트',text:'병 바닥에 마사와 배수재, 적옥토를 순서대로 깔아 주세요. 작은 돌을 놓고 그 주변을 비단이끼로 덮어 완성합니다.',info:[['구성','뚜껑이 있는 유리병, 바닥재, 흙, 이끼, 돌, 만들기 안내서'],['동봉 도구','둥근 끝 핀셋, 작은 스푼, 미니 분무기 각 1개'],['수령','창원 방문 수령 또는 배송 상담 · 배송비 별도']]},
{id:'art',result:'기초부터 민화 한 폭까지',cat:'클래스',pic:'workplace/minhwa-fish-scale-painting',cap:'',meta:'수·금 · 오전반 또는 오후반',name:'민화 정규반',line:'붓 잡는 법부터 차근차근 배워 한 폭을 완성해요.',text:'미담 서정희 작가의 지도를 받으며 붓을 다루는 법과 채색 순서를 배워요. 원하는 요일과 시간대를 골라 문의해 주세요.',info:[['시간','수·금 오전 9~12시 또는 오후 1~4시'],['대상','처음 민화를 배우는 성인'],['수강료','희망 반의 빈자리, 수업 장소와 함께 개별 안내']]},
{id:'series',result:'돌과 유목으로 풍경 만들기',cat:'클래스',pic:'styling-08-a',detail:'terrarium/source-08-a',cap:'강사 작품',meta:'총 4회 · 회당 100분',name:'테라리움 정규반',line:'이끼를 돌보며 돌과 유목을 배치하는 법을 익혀요.',price:270000,unit:'1인 4회',text:'첫 숲을 만드는 날부터 돌과 유목의 배치를 익히고, 마지막 시간에는 내 작품에 맞춘 돌봄 기록을 완성합니다.',info:[['구성','첫 숲 → 이끼 숲 → 돌과 유목 → 나의 숲과 돌봄'],['대상','성인 4~6명 · 창원 태장 작업실'],['포함','4회 수강료, 재료와 포장 · 시작일 상담']]},
{id:'group',cat:'단체',pic:'catalog/peony',cap:'',meta:'민화 · 단체 출강',name:'찾아가는 민화 교실',line:'행사 시간과 연령에 어울리는 도안을 고릅니다.',text:'한 장의 밑그림에 각자 고른 색을 입힙니다. 학교, 기업, 기관의 행사 장소에 맞춰 도안과 재료를 제안해 드립니다.',info:[['대상','창원 지역 학교·기업·기관'],['준비','책상과 물 사용 가능 여부 확인'],['견적','참가 인원, 소요 시간, 재료와 출장 지역 기준']]},
{id:'team',cat:'단체',pic:'styling-08-a',detail:'terrarium/source-08-a',cap:'강사 작품',meta:'테라리움 · 단체 체험',name:'함께 만드는 작은 정원',line:'강사 출강과 자체 진행용 키트 중에서 선택하세요.',text:'같은 재료로 서로 다른 풍경을 만드는 시간입니다. 행사 인원과 공간에 맞춰 강사 시연이나 키트 납품을 선택할 수 있습니다.',info:[['결과물','참여자별 작은 이끼 정원 한 점'],['방식','강사 출강 또는 자체 진행용 키트'],['견적','인원, 대상 연령, 장소, 수령 희망일 기준']]},
{id:'salt',cat:'단체',pic:'/images/salt/solar-salt-10kg.jpg',cap:'© Dominion Salt',meta:'식자재 · 대량 구매',name:'뉴질랜드 천일염',line:'5kg · 10kg · 25kg 포대 단위 납품 상담.',text:'뉴질랜드 남섬 레이크 그래스미어 염전의 고운 식용 천일염입니다. 급식소와 제과 작업장에 필요한 규격을 선택해 주세요.',info:[['제품','Dominion Salt · Grade 27'],['규격','5kg, 10kg, 25kg'],['견적','수량과 납품지 확인 후 운임 별도 안내']]}
];
const works=[
['gift','유목의 숲',193000,'styling-console','terrarium/product-08-hero','굽은 유목 아래로 붉은 잎과 초록 이끼가 이어집니다.'],
['rock','바위 정원',103000,'styling-reading-desk','product-01-wood','목재 프레임 속 돌과 작은 식물이 책상 위에 어울립니다.'],
['hex','육각 정원',118000,'styling-03-a','product-03-glass','유리의 각도에 따라 돌의 능선이 달라 보여요.'],
['water','푸른 물길',178000,'styling-15-a','product-15-landscape','돌 사이로 파란 물길이 흐르는 풍경입니다.'],
['steps','돌계단',163000,'styling-09-a','source-09-stone-steps','작은 돌계단을 따라 나무 사이를 거닐어 보세요.'],
['hill','낮은 언덕',133000,'source-06-framed-glass','source-06-framed-glass','검은 프레임 안에 모래층과 언덕을 담았습니다.'],
['bowl','돌 수반',88000,'styling-11-a','source-11-rock-bowl','낮은 그릇 위로 검은 돌이 솟은 개방형 정원입니다.'],
['panda','대숲 수반',88000,'styling-12-a','source-12-panda','풍성한 잎사귀 아래 작은 판다가 숨어 있어요.'],
['nest','이끼 둥지',73000,'source-07-round-moss','source-07-round-moss','둥근 유리 안에 작은 잎이 모여 자랍니다.']];
for(const [id,name,price,pic,detail,line] of works)items.push({id,name,price,pic,detail,line,unit:'1점',cat:'완성품',meta:'테라리움 · 주문 제작',cap:'강사 작품',text:line+' 강사가 살아 있는 식물과 자연 소재로 한 점씩 만듭니다.',info:[['제작','주문 전 크기와 식물 구성, 제작 가능일 확인'],['수령','창원 방문 수령 · 별도 운송은 지역별 상담'],['선물','포장과 메시지 동봉은 문의 시 요청해 주세요.']]});
const get=id=>items.find(x=>x.id===id);
items.push({id:'flower',cat:'클래스',pic:'catalog/peony',name:'민화 원데이',result:'모란 한 송이 채색하기',meta:'희망일·시간 상담',line:'꽃잎에 색을 겹쳐 칠하고 모란 그림 한 장을 가져가요.',text:'서정희 작가와 모란 도안에 색을 입혀 보세요. 연한 밑색을 깔고 꽃잎 끝에 진한 색을 더하는 바림을 배웁니다.',info:[['대상','붓을 처음 잡는 분도 참여 가능'],['완성작','작은 모란 그림 한 장'],['장소·비용','희망일과 인원을 보내 주시면 창원 수업 장소와 소요 시간, 재료와 수강료를 안내합니다.']]});
items.push({id:'craft',cat:'선물',pic:'catalog/goods',meta:'부채 · 보석함',name:'민화 소품 맞춤 제작',line:'꽃그림을 담은 부채와 보석함을 선물하세요.',text:'받는 분에게 어울리는 꽃과 색을 골라 보세요. 소품의 크기와 그림, 수량에 맞춰 제작 방법을 제안합니다.',info:[['선택','민화 부채 또는 보석함'],['절차','도안과 크기 확인 후 견적 안내'],['수령','포장 방식과 수령일 별도 협의']],option:['소품',['부채','보석함','부채와 보석함']]});
const themes=[['peony','모란도','풍성한 모란꽃과 잎의 색을 담은 그림'],['tiger','송호도','소나무 아래 호랑이와 모란을 그린 그림'],['chaekgeori','책거리','책과 문방구를 그린 그림'],['cranes','송학도','소나무 아래 두 마리 학이 서 있는 그림']];
for(const [id,name,line] of themes)items.push({id,cat:'민화',pic:'minhwa/minhwa-concept-'+id+'-full',name,line,meta:'민화 · 원화 구매와 맞춤 제작',text:'그림의 주제를 고르는 예시입니다. 구매 가능한 원화는 사진, 크기, 가격을 먼저 받아 보고 결정하세요.',info:[['구매','희망 크기와 설치 공간에 어울리는 원화를 안내합니다.'],['맞춤 제작','주제와 크기, 액자, 납기 협의 후 견적 안내'],['대여','전시 장소와 대여 기간을 남겨 주세요.']],option:['요청 방식',['원화 구매','맞춤 제작','전시 대여']]});
const jobs=[
 ['presents','기업 선물 제작','catalog/goods','기념품과 명절 선물에 맞춰 품목과 포장을 제안합니다.',['민화 부채·보석함','테라리움 DIY 키트','테라리움 완성 작품','민화 작품','구성 제안 요청']],
 ['care','환경정비 용역',null,'사업장 위치와 작업 범위, 방문 횟수를 알려 주시면 현장 확인과 견적 절차를 안내합니다.',['정기 환경정비','일회 환경정비','지역 봉사활동 연계']],
 ['papers','공공기관 구매·증빙',null,'희망 품목과 필요한 자료를 적어 주세요. 해당 품목의 확인 자료와 발급 가능한 서류를 안내합니다.',['클래스·출강','기념품·선물','완성 작품','천일염','환경정비 용역']]];
for(const [id,name,pic,text,values] of jobs)items.push({id,name,pic,meta:'기업·기관 상담',cat:'단체',text,line:text,info:[['회신','품목과 조건 확인 후 개별 견적 안내'],['요청 사항',id==='care'?'현장 위치와 면적, 주기':'예산과 일정, 납품 장소']],option:['요청 분야',values]});
// Class detail pages are generated from these confirmed facts. Anything not settled belongs in `ask`.
const terrariumPlace={name:'창원 태장 작업실',text:'경남 창원시 의창구 평산로 33 신화 더 플렉스시티 422·423호',link:['/location','오시는 길 보기']};
const minhwaPlace={name:'신청 후 개별 안내',text:'희망일과 인원을 보내 주시면 창원 수업 장소를 함께 알려 드립니다.'};
const baek={name:'백승도 강사',text:'테라리움 원데이와 정규반을 지도합니다. 아래 사진은 모두 강사가 만든 작품입니다.',link:['/terrarium#th-gallery','강사 작품 더 보기'],works:[['styling-02','둥근 유리 속 이끼 정원'],['styling-09','바위 사이의 돌계단'],['styling-04','유리 돔 속 정원']],credit:'강사 작품'};
const midam={name:'미담 서정희 작가',text:'태장 직원의 민화 활동을 지도하고 있습니다. 붓을 쓰고 색을 채우는 기초부터 한 점을 완성하는 과정까지 함께합니다.',link:['/minhwa-gallery','작가 작품 갤러리 보기'],works:[['minhwa/minhwa-work-06','모란과 원앙'],['minhwa/minhwa-work-01','까치와 호랑이'],['minhwa/minhwa-work-08','푸른 호랑이']],credit:'미담 서정희 작'};
const guides={
 forest:{
  take:'이끼 정원 유리병 한 개',time:'토·일 오후 2~4시',
  photos:[['styling-05-a','강사 작품','위에서 내려다본 원통형 유리병 속 초록 이끼와 작은 잎식물'],['product-05-moss','강사 작품','유리병 옆면으로 흙과 이끼 층이 보이는 테라리움'],['styling-window','강사 작품','창가 테이블에 놓인 이끼 정원 유리병']],
  facts:[['시간','토·일 오후 2~4시'],['인원','성인 4~6명 · 혼자 신청 가능'],['장소','창원 태장 작업실'],['완성작','이끼 정원 유리병 한 개']],
  finish:['내 손으로 심은 이끼 정원을 그날 가져가요','유리 옆면으로 흙과 이끼의 층이 들여다보이는 작은 정원입니다. 사진은 강사 작품이며, 수업에서는 작은 유리병 한 개를 꾸밉니다.'],
  steps:[['바닥과 흙 쌓기','빈 유리병에 마사와 흙을 차례로 쌓아요.'],['돌 자리 잡기','작은 돌을 놓아 정원의 모양을 잡아요.'],['이끼와 잎식물 심기','촉촉한 이끼와 작은 잎식물로 숲을 채워요.'],['돌보는 법 배우고 포장하기','집에서 빛과 수분을 살피는 법을 배우고, 완성한 정원을 포장해 가져가요.']],
  included:['수업료','유리병·흙·이끼 등 재료','도구 대여','완성작 포장','집에서 돌보는 방법 안내'],
  ask:['희망일의 개설 여부','함께하는 인원에 맞춘 일정'],
  teacher:baek,place:terrariumPlace,
  faq:[['혼자 신청해도 되나요?','네, 한 분도 신청할 수 있습니다. 한 회에 성인 4~6명이 함께하며, 개설 인원과 강사 일정을 확인해 회신해 드립니다.'],['식물을 키워 본 적이 없어도 괜찮나요?','성인 초보자를 위한 수업입니다. 흙을 쌓는 단계부터 강사와 함께 만들어요.'],['집에서는 어떻게 돌보나요?','강한 직사광선보다 밝은 간접광에 두고, 물은 흙과 식물의 상태를 보고 주세요. 수업에서 돌보는 법을 함께 알려 드립니다.'],['단체로 참여하고 싶어요.','학교, 기업, 기관의 단체 체험은 인원과 장소에 맞춰 따로 상담합니다.',['/products/team','테라리움 단체 체험 보기']]]},
 flower:{
  take:'모란 그림 한 장',time:'희망일·시간 상담',
  photos:[['catalog/peony','채색 장면 예시','한지 위 모란 도안의 꽃과 잎을 붓으로 채색하는 장면'],['minhwa/minhwa-concept-peony-full','모란도 예시','분홍과 붉은 모란이 핀 모란도'],['minhwa/minhwa-work-06','미담 서정희 작','흰 모란과 분홍 모란 아래 물가에 모인 원앙']],
  facts:[['시간','희망일·시간 상담'],['대상','붓을 처음 잡는 분도 가능'],['장소','창원 · 신청 후 개별 안내'],['완성작','작은 모란 그림 한 장']],
  finish:['색을 겹쳐 칠한 모란 한 송이를 가져가요','꽃잎에 옅은 색을 깔고 가장자리에 짙은 색을 더하면 모란이 피어나듯 색이 깊어집니다. 완성한 작은 그림 한 장은 집으로 가져갑니다.'],
  steps:[['도안 살펴보기','모란 도안에서 꽃잎과 잎의 자리를 살펴봐요.'],['연한 밑색 깔기','꽃잎에 옅은 색을 먼저 칠해요.'],['바림으로 색 더하기','꽃잎 끝에 진한 색을 더해 자연스럽게 번지게 하는 바림을 배워요.'],['완성해서 가져가기','색을 마무리한 모란 그림 한 장을 집으로 가져가요.']],
  included:['모란 도안 채색','바림 기법 지도','완성한 그림 한 장'],includedTitle:'수업에서 함께하는 것',
  ask:['수강료와 재료 준비 방법','수업 날짜와 소요 시간','창원 수업 장소'],
  teacher:midam,place:minhwaPlace,
  faq:[['그림을 배운 적이 없어도 되나요?','네, 붓을 처음 잡는 분도 참여할 수 있습니다. 모란 도안 위에 색을 입히는 수업입니다.'],['수강료는 얼마인가요?','희망일과 인원을 보내 주시면 수업 장소, 소요 시간과 함께 재료와 수강료를 안내해 드립니다. 안내를 받은 뒤 참여 여부를 정하시면 됩니다.'],['바림이 무엇인가요?','옅은 밑색 위에 진한 색을 더해 색이 자연스럽게 이어지도록 칠하는 방법입니다. 꽃잎 끝을 칠하며 배워요.'],['계속 배우고 싶으면 어떻게 하나요?','수요일과 금요일에 열리는 민화 정규반에서 붓 다루기부터 한 폭 완성까지 배울 수 있습니다.',['/products/art','민화 정규반 보기']]]},
 series:{
  take:'돌과 유목으로 꾸민 나의 숲',time:'총 4회 · 회당 100분',
  photos:[['styling-08-a','강사 작품','비스듬히 본 가로형 유리 용기의 유목과 이끼'],['styling-08-b','강사 작품','유목 곁의 붉은 잎과 작은 이끼'],['styling-08-d','강사 작품','가까이 본 거친 유목과 작은 은빛 잎']],
  facts:[['구성','총 4회 · 회당 100분'],['인원','성인 4~6명'],['장소','창원 태장 작업실'],['시작일','상담 후 결정']],
  finish:['돌과 유목으로 나만의 풍경을 만들어요','이끼를 심고 끝나는 것이 아니라, 다음 수업에서 다시 살펴보며 가꿉니다. 마지막 시간에는 내 작품에 맞춘 돌봄 기록까지 완성합니다. 사진은 강사 작품입니다.'],
  stepsTitle:'4회 수업 순서',stepUnit:'회',
  steps:[['첫 숲','유리 용기 안에 첫 숲을 만들고 이끼를 심어요.'],['이끼 숲','첫 시간에 심은 이끼를 다시 살펴보며 돌보는 법을 익혀요.'],['돌과 유목','돌의 높이와 유목의 방향을 바꾸며 풍경을 만들어요.'],['나의 숲과 돌봄','내 작품에 맞춘 돌봄 기록을 완성해요.']],
  included:['4회 수업','수업 재료','작품 포장'],
  ask:['수업 시작일과 요일','회차별 일정','개인 준비물 여부'],
  teacher:baek,place:terrariumPlace,
  faq:[['원데이 클래스와 무엇이 다른가요?','원데이는 작은 유리병 하나를 하루에 완성합니다. 정규반은 네 번에 걸쳐 이끼를 다시 살피고, 돌과 유목을 배치하는 법까지 익힙니다.',['/products/forest','테라리움 원데이 보기']],['처음인데 정규반부터 시작해도 되나요?','첫 시간에 첫 숲을 만드는 것부터 시작합니다. 어떤 수업이 맞을지 고민되시면 신청할 때 경험을 적어 주세요.'],['수업 날짜는 어떻게 정하나요?','희망일을 보내 주시면 개설 인원과 강사 일정을 확인해 시작일을 상담합니다.'],['270,000원은 한 번 비용인가요?','네 번 수업 전체의 1인 수강료입니다. 재료와 포장이 포함됩니다.']]},
 art:{
  take:'내가 완성한 민화 한 폭',time:'수·금 오전반 또는 오후반',
  photos:[['workplace/minhwa-fish-scale-painting','태장 직원의 민화 작업','붓으로 잉어 비늘을 한 칸씩 채색하는 모습'],['/images/homepage/photo-02.webp','태장 직원의 민화 작업','물감 팔레트와 붓으로 민화 도안을 채색하는 모습'],['minhwa/minhwa-work-05','미담 서정희 작','금빛 물결을 향해 뛰어오르는 붉은 비늘의 잉어']],
  facts:[['오전반','수·금 오전 9~12시'],['오후반','수·금 오후 1~4시'],['대상','민화를 처음 배우는 성인'],['장소','창원 · 신청 후 개별 안내']],
  finish:['기초를 익히며 민화 한 폭을 완성해요','붓에 물감을 머금는 법부터 시작해 선과 바림을 차근차근 연습합니다. 도안에 밑색을 얹고 세부를 다듬으면 나의 첫 민화 한 폭이 됩니다.'],
  steps:[['붓과 물감 다루기','붓을 잡고 물감을 머금는 법부터 배워요.'],['선과 바림 연습하기','선을 긋고 색을 자연스럽게 잇는 바림을 연습해요.'],['도안에 밑색 얹기','채색 순서를 배우며 도안에 밑색을 칠해요.'],['세부를 다듬어 완성하기','색과 세부를 살펴 민화 한 폭을 마무리해요.']],
  included:['회당 3시간 수업','붓·채색 기초 지도','한 폭 완성까지의 과정'],includedTitle:'수업에서 함께하는 것',
  ask:['수강료와 재료 준비 방법','희망 반의 빈자리','창원 수업 장소'],
  teacher:midam,place:minhwaPlace,
  faq:[['그림을 처음 배워도 되나요?','네, 민화를 처음 배우는 성인을 위한 수업입니다. 붓을 다루는 법부터 시작합니다.'],['수업 시간은 고를 수 있나요?','수요일과 금요일의 오전반(9~12시), 오후반(1~4시) 중 희망하는 반을 골라 주세요. 빈자리를 확인해 회신해 드립니다.'],['수강료는 얼마인가요?','희망 반의 빈자리, 수업 장소와 함께 개별 안내해 드립니다. 안내를 받은 뒤 참여 여부를 정하시면 됩니다.'],['먼저 하루만 체험해 볼 수 있나요?','모란 한 송이를 채색하는 민화 원데이 클래스가 있습니다.',['/products/flower','민화 원데이 보기']]]}
};
for(const [id,guide] of Object.entries(guides))get(id).guide=guide;
const classes=['forest','flower','series','art'], gifts=['kit','craft'];
const pages={
 classes:['클래스','테라리움과 민화 클래스','창원에서 이끼 정원 한 병을 꾸미거나 모란 한 송이를 그려 보세요.'],
 gifts:['선물·소품','이끼 정원 키트와 민화 소품','직접 만드는 즐거움을 선물하거나, 꽃그림을 담은 소품을 주문하세요.'],
 gallery:['작품 구매','테라리움과 민화 작품 구매','테라리움은 주문 제작으로, 민화는 원화 구매 또는 맞춤 제작으로 상담합니다.'],
 teams:['기업·기관 상담','기업 출강·선물·납품 상담','준비 중인 행사나 구매 목적을 선택하세요. 태장이 일정과 견적을 회신합니다.']
};

const price=x=>x.price;
const cost=x=>price(x)?money(price(x))+' <small>/ '+x.unit+'</small>':x.cat==='클래스'?'수강료 문의':x.cat==='민화'?'작품가 문의':'견적 문의';
const src=x=>x.startsWith('/')?x:'assets/images/'+(x.includes('/')?'':'terrarium/')+x+'.webp';
const productPath=x=>'/products/'+x.id;
const products=[...classes,...gifts,'team','group',...works.map(w=>w[0])].map(get);
if(typeof module!=='undefined' && module.exports){
 module.exports={products,productPath,src,classes:classes.map(get)};
 return;
}
const modal=document.querySelector('.catalog dialog');
if(!modal)return;
const root=modal.closest('.catalog'),browser=root.querySelector('#catalog-browser');
const $=q=>root.querySelector(q),money=v=>v.toLocaleString('ko-KR')+'원';
const email='taejang2025@naver.com';
async function copy(btn,str){try{await navigator.clipboard.writeText(str);btn.textContent='복사 완료'}catch{prompt('복사할 내용',str)}}

const localDate=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
function dates(){let d=new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Seoul'})),html='<option>일정 상담</option>';for(let i=0;i<42;i++){d.setDate(d.getDate()+1);if([0,6].includes(d.getDay()))html+='<option>'+localDate(d)+' ('+(d.getDay()?'토':'일')+')</option>'}return html}
function show(x,agency) {
  const forest=x.id==='forest',art=x.id==='art',course=x.cat==='클래스'||['team','group'].includes(x.id);
  const caption=x.id==='salt'?'10kg 포장':(x.cap||'');
  const label=agency?'견적·자료 문의':course?'수강 신청 문의':'주문 문의';
  // Products with their own page only need the form here; the page carries the full story.
  const page=products.includes(x);
  const select=(name,values)=>'<label>'+name+'<select>'+values.map(a=>'<option>'+a+'</option>').join('')+'</select></label>';
  const options=forest?'<label>희망 주말<select>'+dates()+'</select></label>':art?select('희망 반',['수요일 오전','수요일 오후','금요일 오전','금요일 오후']):'<label>희망일<input type="date"></label>';
  const extra=x.option?select(...x.option):x.id==='team'?select('진행 방식',['강사 출강','키트 일괄 납품','상담 후 결정']):x.id==='salt'?select('규격',['5kg','10kg','25kg','복수 규격']):'';
  const qtyLabel=course?'인원':x.id==='care'?'방문 횟수':x.id==='papers'?'예상 수량':'수량';
  const docs=agency?select('필요 서류',['선택 안 함','견적서','견적서와 품목별 증빙','납품 내역·실적 자료','표준사업장 인증서 사본','직접생산 관련 자료','세금계산서 관련 문의']):'';
  $('#detail').innerHTML=`
    ${x.pic&&!page?`<figure><img src="${src(x.detail||x.pic)}" alt="${x.name}"><figcaption>${caption}</figcaption></figure>`:''}
    <article>
      <div class="meta">${x.meta}</div>
      <h2 id="catalog-title" tabindex="-1">${x.name}${x.result?'<span>'+x.result+'</span>':''}</h2>
      <strong class="money">${cost(x)}</strong>
      ${page?'':`<p>${x.text}</p>
      <dl>${x.info.map(([k,v])=>'<dt>'+k+'</dt><dd>'+v+'</dd>').join('')}</dl>`}
      ${x.id==='salt'?'<a href="new-zealand-salt.html">천일염 산지·제조 과정과 포장 규격 보기 →</a>':''}
      ${agency?'<p>제출 가능한 서류와 우선구매 실적 인정 여부는 품목별로 확인합니다.</p>':''}
      ${page&&browser?`<a href="${productPath(x)}">${classes.includes(x.id)?'수업 내용 보기':'자세히 보기'} →</a>`:''}
      <h3>${label}</h3>
      <form>
        ${agency?'<label>기업·기관명<input maxlength="80" required></label>':''}
        ${extra}
        <div class="pair">${options}<label>${qtyLabel}<input id="qty" type="number" required min="1" max="${course&&!agency&&!art?6:9999}" value="1"></label></div>
        ${docs}
        <label>추가 요청<textarea maxlength="400" placeholder="${agency?'행사 장소, 예산, 납품 지역 등':'궁금한 내용을 적어 주세요'}"></textarea></label>
        <div class="total" aria-live="polite"></div>
        <small>메일 앱에서 전송하면 태장이 가능 여부를 회신합니다. ${course?'예약은 일정 협의 후 확정됩니다.':'주문은 별도 협의 후 확정됩니다.'}</small>
        <div class="actions"><button class="solid" type="submit">메일로 문의하기 ↗</button><button class="ghost" id="draft" type="button">문의 내용 복사</button></div>
        <div id="msg" role="status"></div>
      </form>
      <div class="actions"><span>${email}</span><button class="ghost" id="share" type="button">링크 복사</button></div>
    </article>`;
  const form=$('#detail form'),qty=$('#qty');
  const date=form.querySelector('[type=date]');
  if(date)date.min=localDate(new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Seoul'})));
  function total(){
    $('.total').textContent=x.price&&qty.validity.valid?'예상 합계 '+money(price(x)*Number(qty.value))+(course?'':' · 운송비 별도'):'';
  }
  total();
  form.oninput=total;
  const subject='[태장] '+x.name+' '+label;
  const message=()=>['안녕하세요. '+x.name+' 관련 문의드립니다.',...Array.from(form.querySelectorAll('label')).map(l=>l.firstChild.textContent+'　'+(l.querySelector('input,select,textarea').value||'별도 협의')),$('.total').textContent,'가능 여부와 절차를 알려주세요.'].join('\n');
  form.onsubmit=e=>{
    e.preventDefault();
    $('#msg').textContent='메일이 열리지 않으면 문의 내용을 복사해 아래 주소로 보내주세요.';
    location.href='mailto:'+email+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(message());
  };
  $('#draft').onclick=e=>{if(form.reportValidity())copy(e.currentTarget,subject+'\n'+message())};
  $('#share').onclick=e=>copy(e.currentTarget,page?location.origin+productPath(x):location.href);
  if(!modal.open)modal.showModal();
  $('#catalog-title').focus({preventScroll:true});
  modal.scrollTop=0;
}
$('.close').onclick=()=>modal.close();
modal.onclick=e=>{if(e.target===modal)modal.close()};
if(!browser){
 // A product page: its buttons open the same form in place. Without JS they lead to the catalog.
 document.addEventListener('click',e=>{
  const link=e.target.closest('a[data-inquiry]');
  if(!link||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
  const x=get(link.dataset.inquiry);
  if(x){e.preventDefault();show(x,x.cat==='단체')}
 });
 return;
}
const grid=$('.grid'),intro=$('#intro'),nav=$('.tabs');
function card(id){
 const x=get(id),course=classes.includes(id),regular=['art','series'].includes(id);
 const tag=course?(regular?'정규 클래스':'원데이 클래스'):x.cat==='민화'?'민화':x.cat==='완성품'?'테라리움':id==='kit'?'DIY 키트':'맞춤 제작';
 const page=products.includes(x),ask=course?'바로 신청':x.cat==='민화'?'원화 구매 문의':'주문 문의';
 const specs=course?`<dl><dt>완성작</dt><dd>${x.guide.take}</dd><dt>시간</dt><dd>${x.guide.time}</dd></dl>`:`<div class="meta">${x.meta}</div>`;
 // The title link covers the card; only the inquiry button sits above it.
 return `<div class="course-card"><figure><img src="${src(x.pic)}" alt="" ${course?'':'loading="lazy"'}><span class="tag ${regular?'rust':''}">${tag}</span><figcaption>${x.cap||''}</figcaption></figure>
 <div class="inside"><h3><a class="card-link" href="${page?productPath(x):'#'+id}">${x.name}</a></h3><p>${x.line}</p>${specs}<strong class="money">${cost(x)}</strong>
 <div class="card-actions">${page?`<span class="go" aria-hidden="true">${course?'수업 내용 보기':'자세히 보기'} <span>→</span></span><a class="ghost" href="#${id}" aria-label="${x.name} ${ask}">${ask}</a>`:`<span class="go" aria-hidden="true">${ask} <span>→</span></span>`}</div></div></div>`;
}
function business(){
 const jobs=[['단체 체험·출강','학교나 회사에서 함께 만들어요. 인원과 장소에 따라 강사와 준비물을 정합니다.',['team','group']],['기념품·선물 제작','예산과 수량에 맞춰 키트, 소품, 작품을 고르고 포장과 배송을 조율합니다.',['presents']],['뉴질랜드 천일염 납품','급식소와 제과·제빵용 가는 소금입니다. 5kg·10kg·25kg 중 필요한 규격과 수량을 알려주세요.',['salt']],['사업장 환경정비','작업 장소와 면적, 주기에 맞춰 정비 범위와 방문 일정을 협의합니다.',['care']],['공공기관 구매·증빙','견적서와 인증서, 납품 실적 자료를 요청하세요. 우선구매 인정 여부는 품목별 확인이 필요합니다.',['papers']]];
 return jobs.map(([name,line,ids],i)=>`<section class="job"><span>0${i+1}</span><div><h3>${name}</h3><p>${line}</p></div><div>${ids.map(id=>`<a class="ghost" href="${products.includes(get(id))?productPath(get(id)):'#teams/'+id}">${({team:'테라리움',group:'민화',care:'용역 견적',presents:'선물 견적',papers:'서류 요청',salt:'규격·견적 문의'})[id]} ↗</a>`).join('')}</div></section>`).join('');
}
function render(key,filter){
 const [,heading,line]=pages[key];
 nav.innerHTML=Object.keys(pages).map(k=>`<a href="#${k}" ${k===key?'aria-current="page"':''}>${pages[k][0]}</a>`).join('');

 intro.innerHTML=`<h2>${heading}</h2><p>${line}</p>`;
 grid.className='grid '+key;
 $('#filters').innerHTML='';
 let ids=classes;
 if(key==='gallery'){
  $('#filters').innerHTML=['추천 작품','테라리움 9종','민화 4종'].map((v,i)=>`<a class="ghost" href="#${['gallery','terrarium','minhwa'][i]}" ${filter===i?'aria-current="page"':''}>${v}</a>`).join('');
  ids=[['gift','peony','rock','tiger'],works.map(w=>w[0]),themes.map(w=>w[0])][filter];
 }else if(key==='gifts'){ids=gifts}
 grid.innerHTML=key==='teams'?business():ids.map(card).join('');
 $('#more').innerHTML=key==='classes'?'<strong>처음 오시나요?</strong> 주말 이끼 정원 수업은 혼자 문의하셔도 좋아요. 성인 4~6명이 모이면 태장이 일정을 알려드립니다. <a href="/products/forest">테라리움 원데이 살펴보기 →</a>':key==='gallery'?'식물과 자연석의 모양은 작품마다 다릅니다. 민화 사진은 주제 예시이며, 판매 가능한 원화의 사진과 가격을 별도로 보내 드립니다.':key==='teams'?'견적이 필요하신가요? 희망 일정과 수량을 알려주세요. <a href="#teams/papers">견적·증빙 요청 →</a>':'여러 분께 보낼 선물이라면 예산과 희망 수량을 알려주세요. <a href="#teams/presents">기업 선물 견적 →</a>';

}
// Preserve the existing site's anchors, including app links and skip navigation.
let current='';
function sync(){
  const route=location.hash.slice(1);
  const item=get(route.replace(/^teams\//,''));
  const view=item?item.cat==='단체'?'teams':gifts.includes(item.id)?'gifts':classes.includes(item.id)?'classes':item.cat==='민화'?'minhwa':'terrarium':route;
  const filter=view==='minhwa'?2:view==='terrarium'?1:0;
  const key=filter?'gallery':view;
  if(!item&&modal.open)modal.close();
  if(!Object.hasOwn(pages,key)&&current&&route)return;
  if(!item||!current||!grid.querySelector('a[href="#'+(item.cat==='단체'?'teams/':'')+item.id+'"]')){
    current=Object.hasOwn(pages,key)?view:'classes';
    render(Object.hasOwn(pages,key)?key:'classes',filter);
  }
  if(item)show(item,key==='teams');
  else if(route&&Object.hasOwn(pages,key)&&!$('#catalog-browser').hidden)root.scrollIntoView({block:'start'});
}
modal.onclose=()=>{
  if(get(location.hash.slice(1).replace(/^teams\//,'')))history.replaceState(null,'','#'+current);
};
window.addEventListener('hashchange',sync);
sync();
$('#catalog-browser').hidden=false;
const anchor=document.getElementById(location.hash.slice(1));
if(anchor && !modal.open && root.parentElement.contains(anchor))anchor.scrollIntoView({block:'start'});

})();
