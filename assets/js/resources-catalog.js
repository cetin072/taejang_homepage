(() => {
'use strict';
const items=[
{id:'forest',result:'이끼 정원 한 병 만들기',cat:'클래스',pic:'styling-05-a',detail:'product-05-moss',cap:'강사 작품',meta:'토·일 오후 2~4시',name:'테라리움 원데이',line:'작은 돌과 이끼로 꾸민 유리병을 집으로 가져가요.',price:73000,unit:'1인',text:'백승도 강사와 함께 빈 유리병에 마사와 흙을 쌓고, 이끼와 작은 잎식물로 숲을 만듭니다. 완성작을 포장하고 집에서 빛과 수분을 살피는 법까지 배워요.',info:[['대상','처음 만드는 분 · 어린이도 참여 가능'],['인원','최대 6명 · 2~3명이어도 진행'],['장소','창원 태장 사무실 · 주말 오후 2~4시'],['포함','수업료, 재료, 도구 대여, 포장과 관리 안내'],['일정','희망일을 보내시면 강사 일정을 확인해 연락드립니다.']]},
{id:'kit',cat:'DIY',pic:'catalog/kit',cap:'',meta:'DIY 키트 · 45~60분',name:'이끼 정원 DIY 키트',line:'집에서 직접 한 병을 만들 수 있도록 재료와 도구를 담았어요.',price:43000,unit:'1세트',text:'병 바닥에 마사와 배수재, 적옥토를 순서대로 깔아 주세요. 작은 돌을 놓고 그 주변을 비단이끼로 덮어 완성합니다.',info:[['구성','뚜껑이 있는 유리병, 바닥재, 흙, 이끼, 돌, 만들기 안내서'],['동봉 도구','둥근 끝 핀셋, 작은 스푼, 미니 분무기 각 1개'],['수령','창원 방문 수령 또는 배송 상담 · 배송비는 상담할 때 안내']]},
{id:'art',result:'기초부터 민화 한 폭까지',cat:'클래스',pic:'workplace/minhwa-fish-scale-painting',cap:'',meta:'수·금 · 오전반 또는 오후반',name:'민화 정규반',line:'붓 잡는 법부터 차근차근 배워 한 폭을 완성해요.',text:'미담 서정희 작가의 지도를 받으며 붓을 다루는 법과 채색 순서를 배워요. 원하는 요일과 시간대를 골라 신청해 주세요.',info:[['시간','수·금 오전 9~12시 또는 오후 1~4시'],['대상','민화를 처음 배우는 분 · 어린이도 참여 가능'],['장소','창원 태장 사무실'],['수강료','희망 반의 빈자리와 함께 안내']]},
{id:'series',result:'돌과 유목으로 풍경 만들기',cat:'클래스',pic:'styling-08-a',detail:'terrarium/source-08-a',cap:'강사 작품',meta:'총 4회 · 회당 100분',name:'테라리움 정규반',line:'이끼를 돌보며 돌과 유목을 배치하는 법을 익혀요.',price:270000,unit:'1인 4회',text:'첫 숲을 만드는 날부터 돌과 유목의 배치를 익히고, 마지막 시간에는 내 작품에 맞춘 돌봄 기록을 완성합니다.',info:[['구성','첫 숲 → 이끼 숲 → 돌과 유목 → 나의 숲과 돌봄'],['인원','한 반 4~6명 · 어린이도 참여 가능'],['장소','창원 태장 사무실'],['포함','4회 수강료, 재료와 포장 · 시작일 상담']]},
{id:'group',cat:'단체',pic:'classes/minhwa-palette',detail:'workplace/minhwa-fish-scale-painting',cap:'태장 직원의 작업',meta:'민화 · 단체 출강',name:'찾아가는 민화 교실',line:'행사 시간과 연령에 어울리는 도안을 고릅니다.',text:'한 장의 밑그림에 각자 고른 색을 입힙니다. 학교, 기업, 기관의 행사 장소에 맞춰 도안과 재료를 제안해 드립니다.',info:[['대상','창원 지역 학교·기업·기관'],['준비','책상과 물 사용 가능 여부 확인'],['견적','참가 인원, 소요 시간, 재료와 출장 지역 기준']]},
{id:'team',cat:'단체',pic:'classes/terrarium-planting',detail:'product-05-moss',cap:'태장 직원의 작업',meta:'테라리움 · 단체 체험',name:'함께 만드는 작은 정원',line:'강사 출강과 자체 진행용 키트 중에서 선택하세요.',text:'같은 재료로 서로 다른 풍경을 만드는 시간입니다. 행사 인원과 공간에 맞춰 강사 시연이나 키트 납품을 선택할 수 있습니다.',info:[['결과물','참여자별 작은 이끼 정원 한 점'],['방식','강사 출강 또는 자체 진행용 키트'],['견적','인원, 대상 연령, 장소, 수령 희망일 기준']]},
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
for(const [id,name,price,pic,detail,line] of works)items.push({id,name,price,pic,detail,line,unit:'1점',cat:'완성품',meta:'테라리움 · 주문 제작',cap:'강사 작품',text:line+' 강사가 살아 있는 식물과 자연 소재로 한 점씩 만듭니다.',info:[['제작','주문 전 크기와 식물 구성, 제작 가능일 확인'],['수령','창원 방문 수령 · 별도 운송은 지역별 상담'],['선물','포장과 메시지 동봉은 신청할 때 적어 주세요.']]});
const get=id=>items.find(x=>x.id===id);
items.push({id:'flower',cat:'클래스',pic:'classes/minhwa-flowers',detail:'minhwa/minhwa-work-06',cap:'태장 직원의 작업',name:'민화 원데이',result:'모란 한 송이 채색하기',meta:'희망일·시간 상담',line:'꽃잎에 색을 겹쳐 칠하고 모란 그림 한 장을 가져가요.',text:'서정희 작가와 모란 도안에 색을 입혀 보세요. 연한 밑색을 깔고 꽃잎 끝에 진한 색을 더하는 바림을 배웁니다.',info:[['대상','붓을 처음 잡는 분도 참여 가능'],['완성작','작은 모란 그림 한 장'],['장소','창원 태장 사무실'],['비용','희망일과 인원을 보내 주시면 소요 시간, 재료와 수강료를 안내합니다.']]});
items.push({id:'craft',cat:'선물',pic:'catalog/goods',meta:'부채 · 보석함',name:'민화 소품 맞춤 제작',line:'꽃그림을 담은 부채와 보석함을 선물하세요.',text:'받는 분에게 어울리는 꽃과 색을 골라 보세요. 소품의 크기와 그림, 수량에 맞춰 제작 방법을 제안합니다.',info:[['선택','민화 부채 또는 보석함'],['절차','도안과 크기 확인 후 견적 안내'],['수령','포장 방식과 수령일 별도 협의']],option:['소품',['부채','보석함','부채와 보석함']]});
const themes=[['peony','모란도','풍성한 모란꽃과 잎의 색을 담은 그림'],['tiger','송호도','소나무 아래 호랑이와 모란을 그린 그림'],['chaekgeori','책거리','책과 문방구를 그린 그림'],['cranes','송학도','소나무 아래 두 마리 학이 서 있는 그림']];
for(const [id,name,line] of themes)items.push({id,cat:'민화',pic:'minhwa/minhwa-concept-'+id+'-full',name,line,meta:'민화 · 원화 구매와 맞춤 제작',text:'그림의 주제를 고르는 예시입니다. 구매 가능한 원화는 사진, 크기, 가격을 먼저 받아 보고 결정하세요.',info:[['구매','희망 크기와 설치 공간에 어울리는 원화를 안내합니다.'],['맞춤 제작','주제와 크기, 액자, 납기 협의 후 견적 안내'],['대여','전시 장소와 대여 기간을 남겨 주세요.']],option:['요청 방식',['원화 구매','맞춤 제작','전시 대여']]});
const jobs=[
 ['presents','기업 선물 제작','catalog/goods','기념품과 명절 선물에 맞춰 품목과 포장을 제안합니다.',['민화 부채·보석함','테라리움 DIY 키트','테라리움 완성 작품','민화 작품','구성 제안 요청']],
 ['care','환경정비 용역',null,'사업장 위치와 작업 범위, 방문 횟수를 알려 주시면 현장 확인과 견적 절차를 안내합니다.',['정기 환경정비','일회 환경정비','지역 봉사활동 연계']],
 ['papers','공공기관 구매·증빙',null,'희망 품목과 필요한 자료를 적어 주세요. 해당 품목의 확인 자료와 발급 가능한 서류를 안내합니다.',['클래스·출강','기념품·선물','완성 작품','천일염','환경정비 용역']]];
for(const [id,name,pic,text,values] of jobs)items.push({id,name,pic,meta:'기업·기관 상담',cat:'단체',text,line:text,info:[['견적','품목과 조건 확인 후 개별 안내'],['요청 사항',id==='care'?'현장 위치와 면적, 주기':'예산과 일정, 납품 장소']],option:['요청 분야',values]});
// Class detail pages are generated from these confirmed facts. Anything not settled belongs in `ask`.
const office={name:'태장 사무실',text:'경남 창원시 의창구 평산로 33 신화 더 플렉스시티 422·423호',link:['/location','오시는 길 보기']};
// Real class moments from the official blog, cropped to hands and work so no face is shown.
const scene={
 planting:['classes/terrarium-planting','유리 용기에 흙을 다지는 손과 그 앞에 놓인 작은 식물, 흙, 도구',644,483],
 moss:['classes/terrarium-moss','투명한 상자에 담긴 초록 이끼와 핀셋을 든 손',592,364],
 flowers:['classes/minhwa-flowers','꽃바구니 도안의 노란 꽃과 주황 꽃을 붓으로 칠하는 손',555,416],
 garden:['classes/minhwa-garden','초록 잎과 노란 꽃이 핀 그림에 붓을 든 손과 물감 팔레트',621,466],
 palette:['classes/minhwa-palette','새와 나뭇가지 도안을 가는 붓으로 칠하는 손과 물감 팔레트',700,525],
 color:['classes/minhwa-color','도안의 열매를 주황색과 초록색으로 칠하는 두 손',588,441]
};
const staff=key=>[scene[key][0],'태장 직원의 작업',scene[key][1]];
const baek={name:'백승도 강사',text:'테라리움 원데이와 정규반을 지도합니다. 아래 사진은 모두 강사가 만든 작품입니다.',link:['/terrarium#th-gallery','강사 작품 더 보기'],works:[['styling-02','둥근 유리 속 이끼 정원'],['styling-09','바위 사이의 돌계단'],['styling-04','유리 돔 속 정원']],credit:'강사 작품'};
const midam={name:'미담 서정희 작가',text:'태장 직원의 민화 활동을 지도하고 있습니다. 붓을 쓰고 색을 채우는 기초부터 한 점을 완성하는 과정까지 함께합니다.',link:['/minhwa-gallery','작가 작품 갤러리 보기'],works:[['minhwa/minhwa-work-06','모란과 원앙'],['minhwa/minhwa-work-01','까치와 호랑이'],['minhwa/minhwa-work-08','푸른 호랑이']],credit:'미담 서정희 작'};
const guides={
 forest:{
  take:'이끼 정원 유리병 한 개',time:'토·일 오후 2~4시',
  photos:[['styling-05-a','강사 작품','위에서 내려다본 원통형 유리병 속 초록 이끼와 작은 잎식물'],['product-05-moss','강사 작품','유리병 옆면으로 흙과 이끼 층이 보이는 테라리움'],['styling-window','강사 작품','창가 테이블에 놓인 이끼 정원 유리병']],
  facts:[['시간','토·일 오후 2~4시'],['인원','최대 6명 · 2~3명이어도 진행'],['대상','처음 만드는 분 · 어린이 가능'],['장소','태장 사무실 · 창원 팔용동']],
  finish:['내 손으로 심은 이끼 정원을 그날 가져가요','유리 옆면으로 흙과 이끼의 층이 들여다보이는 작은 정원입니다. 사진은 강사 작품이며, 수업에서는 작은 유리병 한 개를 꾸밉니다.'],
  steps:[['바닥과 흙 쌓기','빈 유리병에 마사와 흙을 차례로 쌓아요.'],['돌 자리 잡기','작은 돌을 놓아 정원의 모양을 잡아요.'],['이끼와 잎식물 심기','촉촉한 이끼와 작은 잎식물로 숲을 채워요.'],['돌보는 법 배우고 포장하기','집에서 빛과 수분을 살피는 법을 배우고, 완성한 정원을 포장해 가져가요.']],
  included:['수업료','유리병·흙·이끼 등 재료','도구 대여','완성작 포장','집에서 돌보는 방법 안내'],
  ask:['희망일의 강사 일정','함께하는 인원에 맞춘 일정'],
  scenes:[scene.planting,scene.moss],
  teacher:baek,place:office,
  faq:[['몇 명부터 수업을 하나요?','네 명이 모이지 않아도 됩니다. 2~3명이어도 수업을 진행하며, 한 회에 최대 6명이 함께합니다. 혼자 신청하시는 경우 일정을 상담해 드립니다.'],['어린이도 참여할 수 있나요?','어린이도 참여할 수 있습니다. 신청할 때 나이를 적어 주세요.'],['식물을 키워 본 적이 없어도 괜찮나요?','처음 만드는 분을 위한 수업입니다. 흙을 쌓는 단계부터 강사와 함께 만들어요.'],['집에서는 어떻게 돌보나요?','강한 직사광선보다 밝은 간접광에 두고, 물은 흙과 식물의 상태를 보고 주세요. 수업에서 돌보는 법을 함께 알려 드립니다.'],['단체로 참여하고 싶어요.','학교, 기업, 기관의 단체 체험은 인원과 장소에 맞춰 따로 상담합니다.',['/products/team','테라리움 단체 체험 보기']]]},
 flower:{
  take:'모란 그림 한 장',time:'희망일·시간 상담',
  photos:[['minhwa/minhwa-work-06','미담 서정희 작','흰 모란과 분홍 모란 아래 물가에 모인 원앙'],staff('flowers'),staff('garden')],
  facts:[['시간','희망일·시간 상담'],['대상','처음인 분 · 어린이 가능'],['장소','태장 사무실 · 창원 팔용동'],['완성작','작은 모란 그림 한 장']],
  finish:['색을 겹쳐 칠한 모란 한 송이를 가져가요','꽃잎에 옅은 색을 깔고 가장자리에 짙은 색을 더하면 모란이 피어나듯 색이 깊어집니다. 완성한 작은 그림 한 장은 집으로 가져갑니다.'],
  steps:[['도안 살펴보기','모란 도안에서 꽃잎과 잎의 자리를 살펴봐요.'],['연한 밑색 깔기','꽃잎에 옅은 색을 먼저 칠해요.'],['바림으로 색 더하기','꽃잎 끝에 진한 색을 더해 자연스럽게 번지게 하는 바림을 배워요.'],['완성해서 가져가기','색을 마무리한 모란 그림 한 장을 집으로 가져가요.']],
  included:['모란 도안 채색','바림 기법 지도','완성한 그림 한 장'],includedTitle:'수업에서 함께하는 것',
  ask:['수강료와 재료 준비 방법','수업 날짜와 소요 시간'],
  scenes:[scene.palette,scene.color],
  teacher:midam,place:office,
  faq:[['그림을 배운 적이 없어도 되나요?','네, 붓을 처음 잡는 분도 참여할 수 있습니다. 모란 도안 위에 색을 입히는 수업입니다.'],['어린이도 참여할 수 있나요?','어린이도 참여할 수 있습니다. 신청할 때 나이를 적어 주세요.'],['수강료는 얼마인가요?','희망일과 인원을 보내 주시면 소요 시간, 재료와 함께 수강료를 안내해 드립니다. 안내를 받은 뒤 참여 여부를 정하시면 됩니다.'],['바림이 무엇인가요?','옅은 밑색 위에 진한 색을 더해 색이 자연스럽게 이어지도록 칠하는 방법입니다. 꽃잎 끝을 칠하며 배워요.'],['계속 배우고 싶으면 어떻게 하나요?','수요일과 금요일에 열리는 민화 정규반에서 붓 다루기부터 한 폭 완성까지 배울 수 있습니다.',['/products/art','민화 정규반 보기']]]},
 series:{
  take:'돌과 유목으로 꾸민 나의 숲',time:'총 4회 · 회당 100분',
  photos:[['styling-08-a','강사 작품','비스듬히 본 가로형 유리 용기의 유목과 이끼'],['styling-08-b','강사 작품','유목 곁의 붉은 잎과 작은 이끼'],['styling-08-d','강사 작품','가까이 본 거친 유목과 작은 은빛 잎']],
  facts:[['구성','총 4회 · 회당 100분'],['인원','한 반 4~6명 · 어린이 가능'],['장소','태장 사무실 · 창원 팔용동'],['시작일','상담 후 결정']],
  finish:['돌과 유목으로 나만의 풍경을 만들어요','이끼를 심고 끝나는 것이 아니라, 다음 수업에서 다시 살펴보며 가꿉니다. 마지막 시간에는 내 작품에 맞춘 돌봄 기록까지 완성합니다. 사진은 강사 작품입니다.'],
  stepsTitle:'4회 수업 순서',stepUnit:'회',
  steps:[['첫 숲','유리 용기 안에 첫 숲을 만들고 이끼를 심어요.'],['이끼 숲','첫 시간에 심은 이끼를 다시 살펴보며 돌보는 법을 익혀요.'],['돌과 유목','돌의 높이와 유목의 방향을 바꾸며 풍경을 만들어요.'],['나의 숲과 돌봄','내 작품에 맞춘 돌봄 기록을 완성해요.']],
  included:['4회 수업','수업 재료','작품 포장'],
  ask:['수업 시작일과 요일','회차별 일정','개인 준비물 여부'],
  scenes:[scene.moss,scene.planting],
  teacher:baek,place:office,
  faq:[['원데이 클래스와 무엇이 다른가요?','원데이는 작은 유리병 하나를 하루에 완성합니다. 정규반은 네 번에 걸쳐 이끼를 다시 살피고, 돌과 유목을 배치하는 법까지 익힙니다.',['/products/forest','테라리움 원데이 보기']],['처음인데 정규반부터 시작해도 되나요?','첫 시간에 첫 숲을 만드는 것부터 시작합니다. 어떤 수업이 맞을지 고민되시면 신청할 때 경험을 적어 주세요.'],['어린이도 참여할 수 있나요?','어린이도 참여할 수 있습니다. 신청할 때 나이를 적어 주세요.'],['수업 날짜는 어떻게 정하나요?','희망일을 보내 주시면 인원과 강사 일정을 확인해 시작일을 상담합니다.'],['270,000원은 한 번 비용인가요?','네 번 수업 전체의 1인 수강료입니다. 재료와 포장이 포함됩니다.']]},
 art:{
  take:'내가 완성한 민화 한 폭',time:'수·금 오전반 또는 오후반',
  photos:[['workplace/minhwa-fish-scale-painting','태장 직원의 작업','붓으로 잉어 비늘을 한 칸씩 채색하는 모습'],['/images/homepage/photo-02.webp','태장 직원의 작업','물감 팔레트와 붓으로 민화 도안을 채색하는 모습'],['minhwa/minhwa-work-05','미담 서정희 작','금빛 물결을 향해 뛰어오르는 붉은 비늘의 잉어']],
  facts:[['오전반','수·금 오전 9~12시'],['오후반','수·금 오후 1~4시'],['대상','처음 배우는 분 · 어린이 가능'],['장소','태장 사무실 · 창원 팔용동']],
  finish:['기초를 익히며 민화 한 폭을 완성해요','붓에 물감을 머금는 법부터 시작해 선과 바림을 차근차근 연습합니다. 도안에 밑색을 얹고 세부를 다듬으면 나의 첫 민화 한 폭이 됩니다.'],
  steps:[['붓과 물감 다루기','붓을 잡고 물감을 머금는 법부터 배워요.'],['선과 바림 연습하기','선을 긋고 색을 자연스럽게 잇는 바림을 연습해요.'],['도안에 밑색 얹기','채색 순서를 배우며 도안에 밑색을 칠해요.'],['세부를 다듬어 완성하기','색과 세부를 살펴 민화 한 폭을 마무리해요.']],
  included:['회당 3시간 수업','붓·채색 기초 지도','한 폭 완성까지의 과정'],includedTitle:'수업에서 함께하는 것',
  ask:['수강료와 재료 준비 방법','희망 반의 빈자리'],
  scenes:[scene.garden,scene.flowers],
  teacher:midam,place:office,
  faq:[['그림을 처음 배워도 되나요?','네, 민화를 처음 배우는 분을 위한 수업입니다. 붓을 다루는 법부터 시작합니다.'],['어린이도 참여할 수 있나요?','어린이도 참여할 수 있습니다. 신청할 때 나이를 적어 주세요.'],['수업 시간은 고를 수 있나요?','수요일과 금요일의 오전반(9~12시), 오후반(1~4시) 중 희망하는 반을 골라 주세요. 빈자리를 확인해 알려 드립니다.'],['수강료는 얼마인가요?','희망 반의 빈자리와 함께 안내해 드립니다. 안내를 받은 뒤 참여 여부를 정하시면 됩니다.'],['먼저 하루만 체험해 볼 수 있나요?','모란 한 송이를 채색하는 민화 원데이 클래스가 있습니다.',['/products/flower','민화 원데이 보기']]]}
};
for(const [id,guide] of Object.entries(guides))get(id).guide=guide;
// The other product pages. Works describe only what their photos show; size, planting and delivery are settled on inquiry.
const lidded=['뚜껑이 있는 용기','뚜껑을 덮은 용기 안에서는 습도가 유지되고 수분이 순환합니다. 유리에 물방울이 지나치게 맺히면 뚜껑을 열어 환기해 주세요.'];
const open=['윗면이 열린 용기','공기가 통하는 개방형입니다. 흙이 마르는 정도와 식물의 상태를 자주 살펴봐 주세요.'];
const unsure=['용기 안의 습도','결로가 지나치거나 시든 잎이 보이면 환기와 정리가 필요합니다. 주문할 용기에 맞는 관리법은 상담할 때 함께 물어봐 주세요.'];
const stories={
 gift:{tail:'유목·이끼 유리 정원 주문 제작',take:'가로형 유리 속 유목과 이끼',
  summary:'굽은 유목 아래로 붉은 잎과 초록 이끼가 이어지는 가로형 유리 테라리움입니다. 1점 193,000원, 크기와 식물 구성은 창원 태장과 상담해 정하는 주문 제작 작품입니다.',
  photos:[['product-08-hero','직사각 유리 용기에 유목과 이끼, 붉은 잎 식물로 꾸민 테라리움'],['styling-08-a','비스듬히 내려다본 가로형 유리 용기의 유목과 이끼'],['styling-08-b','유목 곁의 붉은 잎과 작은 이끼를 가까이 본 모습'],['styling-08-d','거친 유목의 결과 은빛이 도는 작은 잎']],
  look:['굽은 유목이 풍경의 지붕이 됩니다','가로로 긴 유리 안에 유목이 아치처럼 걸쳐 있습니다. 유목 아래로는 돌과 이끼가 낮게 깔리고, 양옆에서 붉은 잎이 색을 더합니다.'],
  points:['유목 아치 사이로 들여다보이는 안쪽 풍경','이끼의 초록과 대비되는 붉은 잎','옆면에서 보이는 흙과 밝은 모래의 층'],
  care:lidded,space:'가로로 긴 작품이라 선반이나 콘솔의 가로 폭을 먼저 재어 주세요.',
  faq:[['유목 모양이 사진과 똑같나요?','유목은 자연 소재라 굽은 모양과 결이 하나씩 다릅니다. 원하는 분위기를 알려 주시면 제작 전에 구성을 상담합니다.']],related:['water','steps','hill','series']},
 rock:{tail:'목재 뚜껑 유리 속 돌과 이끼',take:'목재 프레임 속 바위와 작은 잎',
  summary:'목재 뚜껑과 받침을 갖춘 세로형 유리 안에 바위와 이끼, 작은 잎을 담은 테라리움입니다. 1점 103,000원이며 책상 위에 어울리는 주문 제작 작품입니다.',
  photos:[['product-01-wood','목재 뚜껑과 받침이 있는 사각 유리 용기 속 식물과 돌'],['styling-01-a','위쪽에서 내려다본 사각 유리 안의 바위와 초록 잎'],['styling-01-b','검은 돌 둘레로 자란 작은 잎의 근접 장면'],['styling-01-c','유리 벽 사이에서 위로 뻗은 줄기와 검은 돌']],
  look:['나무와 유리, 바위가 만나는 세로형 정원','밝은 목재 뚜껑과 받침 사이에 사각 유리가 서 있습니다. 안에는 짙은 바위가 솟고, 그 둘레를 이끼와 작은 잎이 감쌉니다.'],
  points:['밝은 목재와 짙은 바위의 색 대비','바위를 타고 위로 뻗는 가는 줄기','위에서 내려다볼 때 보이는 초록 잎의 무늬'],
  care:lidded,space:'위로 긴 작품이라 놓을 곳의 높이와 뚜껑을 여닫을 여유를 확인해 주세요.',
  faq:[['뚜껑 위의 작은 장식도 함께 오나요?','사진 속 장식은 강사 작품의 연출입니다. 원하는 장식이 있으면 신청할 때 적어 주세요. 가능한 구성을 확인해 알려 드립니다.']],related:['nest','hex','bowl','forest']},
 hex:{tail:'각진 유리 속 돌 능선과 이끼',take:'각진 유리에 담은 돌 능선',
  summary:'여러 면으로 각진 유리 안에 붉은 갈색 돌의 능선과 이끼, 흰 잎맥의 작은 잎을 담은 테라리움입니다. 1점 118,000원, 창원 태장에서 주문 제작합니다.',
  photos:[['product-03-glass','다각형 유리 용기에 높낮이가 다른 돌과 식물을 배치한 테라리움'],['styling-03-a','비스듬히 본 다각형 유리의 가장자리와 작은 정원'],['styling-03-b','돌 사이의 이끼와 흰 잎맥이 선명한 작은 잎'],['styling-03-d','이끼 언덕과 붉은 갈색 돌을 가까이 본 모습']],
  look:['보는 면마다 능선이 달라집니다','각진 유리를 따라 돌면 돌의 높낮이가 다르게 겹쳐 보입니다. 붉은 갈색 돌 사이사이에 초록 이끼와 흰 잎맥의 잎이 자리합니다.'],
  points:['높낮이가 다른 붉은 갈색 돌','흰 잎맥이 선명한 작은 잎','유리면의 각도에 따라 달라지는 풍경'],
  care:unsure,space:'여러 방향에서 볼 수 있는 작품이라 둘레가 트인 자리를 떠올려 보세요.',
  faq:[['어느 쪽이 앞면인가요?','각진 유리라 보는 면마다 돌의 배치가 다르게 보입니다. 놓을 자리에서 주로 보게 될 방향을 알려 주시면 구성 상담에 도움이 됩니다.']],related:['hill','rock','gift','series']},
 water:{tail:'푸른 모래층을 담은 유리 상자',take:'푸른 모래층과 회색 바위',
  summary:'푸른 모래층이 물길처럼 보이는 사각 유리 테라리움입니다. 회색 바위와 이끼, 초록 잎이 어우러집니다. 1점 178,000원, 창원 태장에서 주문 제작합니다.',
  photos:[['product-15-landscape','직사각 유리 용기에 푸른색 층과 돌, 작은 식물을 배치한 풍경'],['styling-15-a','검은 유리 프레임 사이의 푸른 모래층과 돌'],['styling-15-b','비스듬히 본 유리 상자의 푸른 층과 회색 바위'],['styling-15-c','푸른 모래층 위에 놓인 이끼와 바위, 초록 잎']],
  look:['바위 기슭으로 푸른 물길이 흐르는 듯합니다','바닥에 겹겹이 깔린 푸른 모래가 물결처럼 보입니다. 물가를 닮은 자리에 회색 바위와 이끼가 놓이고, 그 사이에서 초록 잎이 올라옵니다.'],
  points:['옆면에서 물결처럼 보이는 푸른 모래층','물가를 떠올리게 하는 밝은 조약돌','회색 바위 위로 올라온 초록 잎'],
  care:lidded,space:'옆면의 푸른 층이 잘 보이도록 눈높이에 가까운 자리를 권합니다.',
  faq:[['안에 실제로 물이 담겨 있나요?','아닙니다. 물길처럼 보이는 부분은 푸른색 모래층입니다.']],related:['gift','steps','hill','forest']},
 steps:{tail:'바위 사이 돌계단이 있는 유리 정원',take:'바위 사이로 놓인 돌계단',
  summary:'짙은 바위 사이로 작은 돌계단이 이어지는 유리 정원입니다. 초록과 붉은 잎이 계단 둘레를 채웁니다. 1점 163,000원, 창원 태장에서 주문 제작합니다.',
  photos:[['source-09-stone-steps','짙은 바위 사이로 이어지는 돌계단 테라리움'],['styling-09','검은 프레임 유리 안의 돌계단과 바위, 작은 식물'],['styling-09-a','초록과 붉은 잎 사이의 짙은 돌계단 근접 장면']],
  look:['작은 산길을 올려다보는 풍경','납작한 돌을 층층이 놓아 계단을 만들고, 양옆에 큰 바위를 세웠습니다. 시선이 계단을 따라 안쪽으로 이어집니다.'],
  points:['납작한 돌을 겹쳐 만든 계단','계단 곁에서 자라는 붉은빛 잎','나무처럼 위로 선 가는 줄기'],
  care:unsure,space:'계단이 정면으로 보이는 자리에 놓으면 안쪽으로 이어지는 깊이가 잘 보입니다.',
  faq:[['계단의 돌 모양을 고를 수 있나요?','돌은 자연 소재라 같은 모양을 약속드리기는 어렵습니다. 원하는 색과 분위기를 알려 주시면 가능한 구성을 상담합니다.']],related:['gift','bowl','water','series']},
 hill:{tail:'검은 프레임과 모래층의 유리 정원',take:'모래층 위 바위 언덕',
  summary:'검은 프레임의 유리 안에 희고 어두운 모래층을 쌓고 바위 언덕을 올린 테라리움입니다. 1점 133,000원, 크기와 식물 구성은 창원 태장과 상담해 정합니다.',
  photos:[['source-06-framed-glass','검은 프레임 유리 안의 모래층과 바위 언덕'],['styling-06','밝은 배경에서 본 검은 프레임 유리와 흰 모래층, 초록 잎']],
  look:['지층처럼 쌓인 모래 위의 낮은 언덕','옆면으로 희고 어두운 모래층이 띠처럼 보입니다. 그 위에 짙은 바위가 낮은 언덕을 이루고, 둘레에 초록 잎과 붉은빛 잎이 자랍니다.'],
  points:['희고 어두운 모래가 번갈아 쌓인 층','유리면을 나누는 검은 프레임의 선','바위 앞에 모여 있는 붉은빛 잎'],
  care:unsure,space:'옆면의 모래층이 보이도록 앞이 트인 선반이나 테이블을 떠올려 보세요.',
  faq:[['모래층의 색을 바꿀 수 있나요?','원하는 색을 신청할 때 적어 주세요. 준비할 수 있는 재료와 구성을 확인해 알려 드립니다.']],related:['hex','water','gift','series']},
 bowl:{tail:'검은 돌이 솟은 개방형 정원',take:'낮은 그릇 위 검은 돌',
  summary:'낮고 둥근 그릇에 검은 돌을 세우고 이끼와 작은 잎을 심은 개방형 정원입니다. 1점 88,000원, 유리 없이 가까이에서 볼 수 있는 창원 태장의 주문 제작 작품입니다.',
  photos:[['source-11-rock-bowl','낮은 그릇 안에 검은 돌이 솟은 개방형 정원'],['styling-11','위에서 본 돌 수반의 검은 돌과 자갈, 초록 잎'],['styling-11-a','검은 바위 뒤로 가느다랗게 올라오는 초록 잎']],
  look:['유리 없이 바로 마주하는 돌의 풍경','둥근 그릇 가운데에 결이 거친 검은 돌이 서 있습니다. 돌 아래로 밝은 자갈이 깔리고, 가장자리를 이끼와 잎이 채웁니다.'],
  points:['세워 놓은 검은 돌의 거친 결','돌 앞에 깔린 밝은 자갈','돌 뒤로 가늘게 올라오는 초록 잎'],
  care:open,space:'잎이 그릇 밖으로 뻗는 작품이라 위쪽과 둘레에 여유를 두어 주세요.',
  faq:[['유리 테라리움과 무엇이 다른가요?','덮개 없이 공기가 통하는 개방형입니다. 유리를 거치지 않고 돌과 잎을 바로 볼 수 있으며, 흙이 마르는 정도를 더 자주 살펴야 합니다.']],related:['panda','rock','steps','forest']},
 panda:{tail:'작은 판다가 있는 개방형 정원',take:'잎사귀 아래 작은 판다',
  summary:'풍성한 잎사귀 아래 작은 판다 장식이 놓인 개방형 정원입니다. 낮은 그릇에 돌과 자갈, 이끼를 담았습니다. 1점 88,000원, 창원 태장에서 주문 제작합니다.',
  photos:[['source-12-panda','초록 잎 아래 돌 위에 놓인 작은 판다 장식'],['styling-12','판다 장식과 돌, 밝은 자갈이 보이는 개방형 정원'],['styling-12-a','낮은 그릇에서 높게 자란 가는 초록 잎과 판다 장식']],
  look:['잎사귀 그늘에서 판다를 찾아보세요','가늘고 긴 잎이 지붕처럼 드리우고, 그 아래 짙은 돌 위에 작은 판다가 앉아 있습니다. 바닥에는 밝은 자갈과 이끼가 섞여 있습니다.'],
  points:['짙은 돌 위에 놓인 작은 판다 장식','위로 시원하게 뻗은 가는 잎','밝은 자갈과 이끼가 섞인 바닥'],
  care:open,space:'잎이 높고 넓게 퍼지는 작품이라 위쪽 공간을 넉넉히 확인해 주세요.',
  faq:[['판다 대신 다른 장식도 가능한가요?','원하는 장식을 신청할 때 적어 주세요. 준비할 수 있는지 확인해 구성과 함께 알려 드립니다.']],related:['bowl','nest','rock','kit']},
 nest:{tail:'둥근 유리 속 작은 잎 정원',take:'둥근 유리에 모인 작은 잎',
  summary:'입구가 넓은 둥근 유리 안에 작은 초록 잎과 이끼가 모여 자라는 테라리움입니다. 1점 73,000원, 식물 구성은 창원 태장과 상담해 정하는 주문 제작 작품입니다.',
  photos:[['source-07-round-moss','둥근 유리 용기 안에 모여 자란 작은 잎과 이끼'],['styling-07','나무 테이블 위 둥근 유리 용기의 작은 숲']],
  look:['둥지처럼 소복한 작은 잎','둥근 유리 안쪽에 작은 잎이 소복하게 모여 있습니다. 위에서는 잎의 무늬가, 옆에서는 돌과 이끼가 들여다보입니다.'],
  points:['서로 다른 모양의 작은 잎','넓은 입구로 내려다보는 초록','유리 아래쪽에 비치는 돌과 이끼'],
  care:open,space:'위에서 내려다보는 재미가 있어 낮은 테이블에도 잘 어울립니다.',
  faq:[['사진과 같은 잎으로 만들어 주나요?','살아 있는 식물이라 같은 잎이라도 모양이 다르고, 준비할 수 있는 식물이 달라질 수 있습니다. 식물 구성은 주문 전에 확인해 알려 드립니다.']],related:['rock','panda','bowl','forest']}
};
const orderSteps=[['놓을 공간 알려 주기','주문 신청 버튼을 눌러 공간의 크기와 희망일을 적어 주세요.'],['구성과 일정 안내받기','태장이 전화로 크기, 식물 구성, 제작 가능일을 확인해 알려 드립니다.'],['확정 후 제작·수령','협의를 마치면 강사가 한 점씩 만듭니다. 창원에서 받아 가실 수 있습니다.']];
for(const g of Object.values(stories))Object.assign(g,{
 photos:g.photos.map(([file,alt])=>[file,'강사 작품',alt]),
 facts:[['제작','강사가 한 점씩 주문 제작'],['크기','크기는 문의해 주세요'],['식물 구성','주문 전 상담'],['수령','창원 방문 · 운송은 지역별 상담']],
 sections:[
  {id:'look',title:'이 작품의 볼거리',lead:g.look[0],text:g.look[1],list:g.points},
  {id:'care',title:'돌보는 법',steps:[['빛','강한 직사광선보다 밝은 간접광이 드는 자리에 놓아 주세요.'],['물','정해진 횟수보다 흙과 식물의 상태를 먼저 살펴보고 주세요.'],g.care],link:['/terrarium#th-care','테라리움 관리 방법 더 보기']},
  {id:'apply',title:'주문 순서',flow:orderSteps},
  {id:'check',title:'주문 전에 확인해 주세요',text:g.space,boxes:[['신청할 때 알려 주세요',['놓을 공간의 가로·세로·높이','희망 수령일과 수령 방법','선물이라면 포장과 메시지']],['주문 전에 안내해 드려요',['작품의 크기와 식물 구성','제작 가능일','운송 가능 지역과 비용']]]}],
 faq:[...g.faq,['사진 속 작품을 그대로 받나요?','사진은 강사 작품입니다. 식물과 자연석은 하나씩 모양이 달라 완성작도 조금씩 다릅니다.'],['선물용으로 포장할 수 있나요?','포장과 메시지 동봉이 필요하면 신청할 때 함께 적어 주세요.'],['택배로 받을 수 있나요?','창원 방문 수령을 기본으로 하며, 별도 운송은 지역에 따라 상담합니다.']],
 note:'지금 결제하지 않습니다. 크기와 제작일을 협의한 뒤 주문이 확정됩니다.',
 action:'주문 신청하기',closing:['이 작품을 우리 공간에 놓고 싶다면','놓을 공간과 희망일을 알려 주시면 가능한 구성을 안내해 드립니다.']
});
Object.assign(stories,{
 kit:{tail:'유리병·이끼·도구 한 세트',take:'직접 만드는 이끼 정원 한 병',result:'집에서 직접 만드는 이끼 정원 한 병',
  summary:'유리병과 바닥재, 흙, 이끼, 돌에 핀셋·스푼·분무기까지 담은 테라리움 DIY 키트입니다. 45~60분이면 집에서 이끼 정원 한 병을 만들 수 있습니다. 1세트 43,000원.',
  photos:[['catalog/kit','구성 예시','유리병과 이끼, 소분한 바닥재, 돌, 핀셋, 스푼, 분무기를 펼쳐 놓은 키트 구성'],['styling-05-a','강사 작품','위에서 내려다본 유리병 속 초록 이끼와 작은 잎'],['styling-window','강사 작품','창가 테이블에 놓인 이끼 정원 유리병']],
  facts:[['만드는 시간','45~60분'],['구성','재료와 도구, 안내서'],['수령','창원 방문 또는 배송 상담'],['배송비','배송비는 상담할 때 안내합니다']],
  sections:[
   {id:'contents',title:'상자에 담긴 것',boxes:[['재료',['뚜껑이 있는 유리병','바닥재와 흙','이끼','돌','만들기 안내서']],['동봉 도구',['둥근 끝 핀셋 1개','작은 스푼 1개','미니 분무기 1개']]]},
   {id:'steps',title:'만드는 순서',steps:[['바닥 깔기','유리병 바닥에 마사와 배수재를 순서대로 깔아 주세요.'],['흙 올리기','그 위에 적옥토를 올려 이끼가 자리 잡을 층을 만들어요.'],['돌 놓기','작은 돌을 놓아 정원의 중심을 정해요.'],['이끼 덮기','돌 둘레를 비단이끼로 덮으면 이끼 정원 한 병이 완성됩니다.']]},
   {id:'care',title:'완성한 뒤 돌보는 법',steps:[['빛','강한 직사광선은 피하고 밝은 간접광이 드는 곳에 두세요.'],['물','흙과 이끼의 상태를 보고, 마른 듯하면 분무기로 촉촉하게 적셔 주세요.'],['환기','유리에 물방울이 지나치게 맺히면 뚜껑을 열어 주세요.']],link:['/terrarium#th-care','테라리움 관리 방법 더 보기']},
   {id:'apply',title:'주문 순서',flow:[['수량과 희망일 적기','주문 신청 버튼을 눌러 세트 수와 사용할 날짜를 알려 주세요.'],['안내 연락 받기','준비 가능일과 배송 방법, 배송비를 안내해 드립니다.'],['확정 후 수령','창원에서 받아 가시거나 협의한 방법으로 받습니다.']]}],
  faq:[['처음 만들어도 괜찮나요?','만들기 안내서와 필요한 도구가 함께 들어 있어 순서대로 따라 만들 수 있습니다.'],['따로 준비할 것이 있나요?','핀셋과 스푼, 분무기가 들어 있습니다. 분무기에 넣을 물과 흙이 떨어져도 괜찮은 자리를 마련해 주세요.'],['여러 세트를 단체로 쓸 수 있나요?','행사 인원에 맞춘 일괄 납품을 상담합니다.',['/products/team','단체 체험·키트 납품 보기']],['강사에게 직접 배우고 싶어요.','주말 오후에 여는 원데이 클래스에서 같은 이끼 정원을 강사와 함께 만들 수 있습니다.',['/products/forest','테라리움 원데이 보기']]],
  note:'지금 결제하지 않습니다. 수량과 수령 방법을 협의한 뒤 주문이 확정됩니다.',action:'주문 신청하기',closing:['이끼 정원 한 병, 집에서 만들어 보세요','필요한 세트 수와 날짜를 알려 주시면 준비 가능일을 안내해 드립니다.'],related:['forest','series','nest','team']},
 craft:{tail:'꽃그림 부채와 보석함 주문',take:'민화 부채와 보석함',result:'꽃그림을 담은 부채와 보석함',
  summary:'꽃그림을 담은 민화 부채와 보석함을 주문 제작합니다. 받는 분에게 어울리는 꽃과 색, 크기와 수량을 알려 주시면 창원 태장이 제작 방법과 견적을 안내합니다.',
  photos:[['catalog/goods','소품 예시','모란과 새를 그린 보석함과 부채'],['minhwa/minhwa-work-06','미담 서정희 작','흰 모란과 분홍 모란 아래 물가에 모인 원앙'],['minhwa/minhwa-work-02','미담 서정희 작','해와 달이 떠 있는 산 아래로 길게 뻗은 꽃나무']],
  facts:[['품목','민화 부채 · 보석함'],['도안','꽃과 색을 상담해 결정'],['가격','크기·그림·수량에 따라 견적'],['수령','포장과 수령일 별도 협의']],
  sections:[
   {id:'choice',title:'고를 수 있는 소품',boxes:[['민화 부채',['펼치면 그림이 이어지는 소품','꽃과 색을 골라 상담','한 점부터 수량까지 상담']],['민화 보석함',['상자 겉면에 그림을 담는 소품','크기와 그림을 함께 상담','부채와 한 묶음으로도 상담']]]},
   {id:'design',title:'그림은 이렇게 골라요',lead:'받는 분을 떠올리며 꽃과 색을 정합니다',text:'민화에서 모란은 부귀를 상징해 온 꽃입니다. 좋아하는 꽃이나 색, 선물하는 자리의 분위기를 알려 주시면 어울리는 도안을 제안해 드립니다.',link:['/minhwa-gallery','민화 작품 갤러리 보기']},
   {id:'apply',title:'주문 순서',flow:[['소품과 수량 알려 주기','부채와 보석함 중 원하는 품목, 수량과 필요한 날짜를 적어 주세요.'],['도안과 견적 확인','그림과 크기를 정하고 제작 방법과 견적을 안내받습니다.'],['확정 후 제작','포장 방식과 수령일을 협의한 뒤 제작합니다.']]},
   {id:'check',title:'견적에 필요한 내용',boxes:[['신청할 때 알려 주세요',['품목과 수량','원하는 꽃이나 색','필요한 날짜','선물 포장 여부']],['상담 후 안내해 드려요',['제작 가능한 크기와 도안','제작 기간','견적과 수령 방법']]]}],
  faq:[['한 점만 주문할 수 있나요?','수량을 적어 신청해 주세요. 품목과 그림에 맞춰 제작 가능 여부와 견적을 안내합니다.'],['가격은 얼마인가요?','소품의 크기와 그림, 수량에 따라 달라 개별 견적으로 안내합니다.'],['기업 선물로 여러 점을 맞출 수 있나요?','기념품과 명절 선물은 예산과 수량에 맞춰 품목과 포장을 제안합니다.',['/resources#teams/presents','기업 선물 견적 보기']],['직접 그려 보고 싶어요.','모란 한 송이를 채색하는 민화 원데이 클래스가 있습니다.',['/products/flower','민화 원데이 보기']]],
  note:'지금 결제하지 않습니다. 도안과 견적을 확인한 뒤 주문이 확정됩니다.',action:'주문 신청하기',closing:['꽃그림을 담은 선물을 준비해 보세요','품목과 수량, 필요한 날짜를 알려 주시면 견적을 안내해 드립니다.'],related:['flower','art','group','kit']},
 team:{tail:'강사 출강·키트 일괄 납품',take:'참여자별 이끼 정원 한 점',result:'참여자마다 이끼 정원 한 점을 완성해요',
  summary:'학교·기업·기관에서 함께 만드는 테라리움 단체 체험입니다. 강사 출강과 자체 진행용 키트 납품 중에서 고르고, 인원과 장소에 맞춘 견적을 창원 태장에 신청하세요.',
  photos:[staff('planting'),staff('moss'),['styling-05-a','강사 작품','위에서 내려다본 유리병 속 초록 이끼와 작은 잎'],['catalog/kit','키트 구성 예시','유리병과 이끼, 소분한 바닥재, 돌과 도구를 펼쳐 놓은 키트 구성']],evenPhotos:true,
  facts:[['대상','학교 · 기업 · 기관'],['방식','강사 출강 또는 키트 납품'],['결과물','참여자별 이끼 정원 한 점'],['견적','인원·연령·장소·희망일 기준']],
  sections:[
   {id:'ways',title:'두 가지 방식 중에서 고르세요',boxes:[['강사 출강',['강사가 행사 장소로 찾아갑니다','시연을 보며 함께 만듭니다','공간과 인원에 맞춰 상담합니다']],['자체 진행용 키트',['필요한 수량을 한 번에 납품합니다','만들기 안내서를 보며 진행합니다','원하는 날짜에 직접 운영합니다']]]},
   {id:'steps',title:'함께 만드는 순서',steps:[['고르고','재료를 살펴보고 원하는 분위기를 정해요.'],['쌓고','재료의 쓰임을 익히며 바닥과 지형을 만들어요.'],['심고','이끼와 돌을 배치해 풍경을 완성해요.'],['돌보고','빛과 수분을 살피는 방법을 알아봐요.']]},
   {id:'apply',title:'상담 순서',flow:[['행사 내용 보내기','참여 인원과 연령대, 장소와 희망일을 적어 주세요.'],['구성과 견적 받기','출강과 키트 중 알맞은 방식과 견적을 안내합니다.'],['일정 확정하기','협의를 마치면 재료와 강사 일정을 확정합니다.']]},
   {id:'check',title:'견적에 필요한 내용',boxes:[['신청할 때 알려 주세요',['참여 인원과 연령대','행사 장소와 사용할 공간','희망 날짜와 시간','출강 또는 키트 희망 여부']],['상담 후 안내해 드려요',['진행 가능 여부','소요 시간과 재료 구성','견적과 필요한 서류']]]}],
  faq:[['모두 같은 모양으로 만드나요?','같은 재료를 쓰지만 돌과 이끼를 놓는 방법에 따라 저마다 다른 풍경이 됩니다.'],['강사 없이 진행할 수 있나요?','네, 자체 진행용 키트를 일괄 납품하는 방식을 고를 수 있습니다.',['/products/kit','DIY 키트 구성 보기']],['비용은 어떻게 정해지나요?','인원, 대상 연령, 장소와 희망일을 기준으로 개별 견적을 안내합니다.'],['견적서 같은 서류도 받을 수 있나요?','신청할 때 필요한 서류를 골라 주세요. 제출 가능한 서류를 확인해 안내합니다.']],
  note:'지금 결제하지 않습니다. 일정과 견적을 협의한 뒤 확정됩니다.',action:'견적 신청하기',closing:['우리 행사에 맞는 방식을 찾아보세요','인원과 장소, 희망일을 알려 주시면 구성과 견적을 안내해 드립니다.'],related:['group','kit','forest','series']},
 group:{tail:'학교·기업·기관 맞춤 도안',take:'각자 채색한 민화 한 장',result:'한 장의 밑그림에 저마다의 색을 입혀요',
  summary:'창원 지역 학교·기업·기관으로 찾아가는 민화 수업입니다. 행사 시간과 연령에 맞는 도안을 고르고 각자의 색으로 채색합니다. 인원과 장소에 맞춘 견적을 신청하세요.',
  photos:[['workplace/minhwa-fish-scale-painting','태장 직원의 작업','붓으로 잉어 비늘을 한 칸씩 채색하는 모습'],staff('palette'),staff('flowers')],
  facts:[['대상','창원 지역 학교·기업·기관'],['활동','밑그림에 색을 입히는 채색'],['준비','책상 · 물 사용 가능 여부'],['견적','인원·시간·재료·출장 지역 기준']],
  sections:[
   {id:'activity',title:'어떤 수업인가요',lead:'도안은 하나, 색은 저마다 다르게',text:'한 장의 밑그림에 참여자가 고른 색을 입힙니다. 그림을 처음 그리는 분도 밑그림을 따라 칠하며 민화의 색을 만나 볼 수 있습니다. 도안은 행사 시간과 참여 연령에 맞춰 제안해 드립니다.'},
   {id:'steps',title:'수업은 이렇게 진행돼요',steps:[['도안 만나기','모란 같은 민화의 소재와 밑그림을 살펴봐요.'],['색 고르기','참여자마다 마음에 드는 색을 골라요.'],['붓으로 채색하기','밑그림을 따라 꽃과 잎에 색을 입혀요.'],['함께 보기','같은 도안이 서로 다르게 완성된 모습을 나눠 봐요.']]},
   {id:'apply',title:'상담 순서',flow:[['행사 내용 보내기','참여 인원과 연령대, 장소와 시간을 적어 주세요.'],['도안과 견적 받기','행사에 맞는 도안과 재료, 견적을 제안합니다.'],['일정 확정하기','장소와 준비 사항을 확인하고 일정을 확정합니다.']]},
   {id:'check',title:'행사 전에 확인해 주세요',boxes:[['장소에서 준비할 것',['참여자가 앉을 책상','물을 쓸 수 있는지 여부']],['신청할 때 알려 주세요',['참여 인원과 연령대','행사 장소와 소요 시간','희망 날짜','원하는 도안이나 주제']]]}],
  faq:[['그림을 못 그려도 참여할 수 있나요?','밑그림이 있는 도안에 색을 입히는 수업이라 처음인 분도 참여할 수 있습니다.'],['어떤 도안을 고를 수 있나요?','행사 시간과 참여 연령에 어울리는 도안을 제안합니다. 원하는 주제가 있으면 함께 알려 주세요.'],['창원이 아닌 곳도 가능한가요?','창원 지역을 중심으로 진행합니다. 다른 지역은 장소와 일정을 알려 주시면 가능 여부를 확인합니다.'],['개인으로 배우고 싶어요.','수요일과 금요일에 민화 정규반을 엽니다.',['/products/art','민화 정규반 보기']]],
  note:'지금 결제하지 않습니다. 일정과 견적을 협의한 뒤 확정됩니다.',action:'견적 신청하기',closing:['우리 행사에 어울리는 도안을 찾아보세요','인원과 장소, 희망일을 알려 주시면 도안과 견적을 제안해 드립니다.'],related:['team','flower','art','craft']}
});
for(const [id,story] of Object.entries(stories))get(id).story=story;
// Search summaries for the class pages.
const summaries={
 forest:'창원 태장 사무실에서 주말 오후 2~4시에 여는 테라리움 원데이 클래스입니다. 어린이도 참여할 수 있고 2~3명이어도 진행합니다. 이끼 정원 유리병 한 개를 만들어 가져갑니다. 1인 73,000원, 재료·포장 포함.',
 flower:'붓을 처음 잡는 분도, 어린이도 참여하는 창원 민화 원데이 클래스입니다. 서정희 작가와 모란 한 송이에 색을 겹쳐 칠하고 그림 한 장을 가져갑니다. 희망일과 인원을 보내 주시면 수강료를 안내합니다.',
 series:'이끼를 돌보며 돌과 유목을 배치하는 법을 익히는 창원 테라리움 정규반입니다. 회당 100분, 4회 과정으로 1인 270,000원이며 재료와 포장이 포함됩니다. 시작일은 상담 후 정합니다.',
 art:'민화를 처음 배우는 분을 위한 창원 민화 정규반입니다. 어린이도 참여할 수 있습니다. 수·금 오전 9~12시 또는 오후 1~4시에 붓 잡는 법부터 배워 한 폭을 완성합니다. 희망 반의 빈자리와 수강료를 안내해 드립니다.'};
for(const [id,text] of Object.entries(summaries))get(id).summary=text;
const classes=['forest','flower','series','art'], gifts=['kit','craft'];
const pages={
 classes:['클래스','테라리움과 민화 클래스','창원에서 이끼 정원 한 병을 꾸미거나 모란 한 송이를 그려 보세요.'],
 gifts:['선물·소품','이끼 정원 키트와 민화 소품','직접 만드는 즐거움을 선물하거나, 꽃그림을 담은 소품을 주문하세요.'],
 gallery:['작품 구매','테라리움과 민화 작품 구매','테라리움은 주문 제작으로, 민화는 원화 구매 또는 맞춤 제작으로 상담합니다.'],
 teams:['기업·기관 상담','기업 출강·선물·납품 상담','준비 중인 행사나 구매 목적을 선택하세요. 태장이 일정과 견적을 안내합니다.']
};

const money=v=>v.toLocaleString('ko-KR')+'원';
const cost=x=>x.price?money(x.price)+' <small>/ '+x.unit+'</small>':x.cat==='클래스'?'수강료 문의':x.cat==='민화'?'작품가 문의':'견적 문의';
const src=x=>x.startsWith('/')?x:'assets/images/'+(x.includes('/')?'':'terrarium/')+x+'.webp';
const productPath=x=>'/products/'+x.id;
const products=[...classes,...gifts,'team','group',...works.map(w=>w[0])].map(get);
const phones=['010-4015-3567','055-222-3777'],email='taejang2025@naver.com';
const phoneLinks=phones.map(n=>`<a class="ghost" href="tel:${n.replaceAll('-','')}">${n}</a>`).join('');
const applyLabel=x=>x.cat==='클래스'?'수강 신청':x.cat==='단체'?'견적 신청':'주문 신청';
// The one application form. Every variant carries every field name, so Netlify registers the full set.
function applyPanel(x,{hub=false,weekends=''}={}){
 const agency=x.cat==='단체',lesson=x.cat==='클래스',course=lesson||['team','group'].includes(x.id),page=products.includes(x),label=applyLabel(x);
 const must=' <b aria-hidden="true">*</b>',unused=name=>`<input type="hidden" name="${name}" value="">`;
 const select=(text,name,values)=>`<label>${text}<select name="${name}">${values.map(v=>'<option>'+v+'</option>').join('')}</select></label>`;
 const option=x.id==='art'?['희망 반',['수요일 오전','수요일 오후','금요일 오전','금요일 오후']]:x.option||(x.id==='team'?['진행 방식',['강사 출강','키트 일괄 납품','상담 후 결정']]:x.id==='salt'?['규격',['5kg','10kg','25kg','복수 규격']]:null);
 const date=weekends?`<label>희망 주말<select name="wish-date">${weekends}</select></label>`:'<label>희망일 (선택)<input type="date" name="wish-date"></label>';
 const qty=course?'인원':x.id==='care'?'방문 횟수':x.id==='papers'?'예상 수량':'수량';
 return `
    ${x.pic&&!page?`<figure><img src="${src(x.detail||x.pic)}" alt="${x.name}"><figcaption>${x.id==='salt'?'10kg 포장':x.cap||''}</figcaption></figure>`:''}
    <article>
      <div class="meta">${x.meta}</div>
      <h2 id="catalog-title" tabindex="-1">${x.name}${x.result?'<span>'+x.result+'</span>':''}</h2>
      <strong class="money">${cost(x)}</strong>
      ${page?'':`<p>${x.text}</p>
      <dl>${x.info.map(([k,v])=>'<dt>'+k+'</dt><dd>'+v+'</dd>').join('')}</dl>`}
      ${x.id==='salt'?'<a href="/new-zealand-salt">천일염 산지·제조 과정과 포장 규격 보기 →</a>':''}
      ${agency?'<p>제출 가능한 서류와 우선구매 실적 인정 여부는 품목별로 확인합니다.</p>':''}
      ${page&&hub?`<a href="${productPath(x)}">${lesson?'수업 내용 보기':'자세히 보기'} →</a>`:''}
      <h3>${label}</h3>
      <form name="taejang-product-apply" method="POST" action="/thanks" data-netlify="true" netlify-honeypot="bot-field" accept-charset="UTF-8">
        <input type="hidden" name="form-name" value="taejang-product-apply">
        <input type="hidden" name="subject" data-remove-prefix value="[태장] ${x.name} ${label} (%{submissionId})">
        <input type="hidden" name="product" value="${x.name}">
        <p class="apply-honeypot" aria-hidden="true"><label>이 항목은 비워 두세요 <input name="bot-field" type="text" tabindex="-1" autocomplete="off"></label></p>
        ${option?select(option[0],'option',option[1]):unused('option')}
        <div class="pair">${x.id==='art'?unused('wish-date'):date}<label>${qty}${must}<input id="qty" name="quantity" type="number" inputmode="numeric" required min="1" max="${lesson&&x.id!=='art'?6:9999}" value="1"></label></div>
        <div class="total" aria-live="polite"></div>
        ${agency?`<label>기업·기관명${must}<input name="organization" maxlength="80" autocomplete="organization" required></label>`:unused('organization')}
        <div class="pair pair--even"><label>신청하시는 분${must}<input name="name" maxlength="40" autocomplete="name" pattern=".*\\S.*" required></label>
        <label>연락처${must}<input name="contact" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" pattern="[0-9+\\-\\(\\) ]{9,20}" placeholder="연락받을 번호" required></label></div>
        <label>이메일 (선택)<input name="email" type="email" autocomplete="email" maxlength="120"></label>
        ${agency?select('필요 서류','documents',['선택 안 함','견적서','견적서와 품목별 증빙','납품 내역·실적 자료','표준사업장 인증서 사본','직접생산 관련 자료','세금계산서 관련 안내']):unused('documents')}
        <label>남기실 말씀 (선택)<textarea name="message" maxlength="1000" placeholder="${agency?'행사 장소, 예산, 납품 지역 등':lesson?'어린이가 함께하면 나이를 적어 주세요':'놓을 공간, 받는 방법, 궁금한 점 등'}"></textarea></label>
        <label class="apply-consent"><input type="checkbox" name="privacy-consent" value="동의함" required><span><a href="/privacy" target="_blank" rel="noopener noreferrer">개인정보처리방침</a>을 확인했으며, 신청 상담을 위한 개인정보 수집·이용에 동의합니다.${must}</span></label>
        <small class="apply-privacy">수집 항목: 이름·연락처${agency?'·기업명':''}·신청 내용, 선택 항목: 이메일·희망일·남기신 말씀 · 이용 목적: 신청 확인과 상담 · 보관: 처리 완료 후 6개월. 건강 상태 같은 민감한 정보는 적지 마세요.</small>
        <div id="msg" role="alert"></div>
        <button class="solid" type="submit">${label} 보내기</button>
        <p class="apply-next"><strong>지금 결제하지 않습니다.</strong> 태장 직원이 전화드려 ${lesson?'일정을':agency?'일정과 견적을':'제작일과 받는 방법을'} 확인한 뒤 ${lesson?'예약이':agency?'진행이':'주문이'} 확정됩니다.</p>
      </form>
      <div class="apply-phone"><strong>전화로 신청하기</strong><div class="actions">${phoneLinks}</div><small>이메일 <a href="mailto:${email}">${email}</a></small></div>
    </article>`;
}
if(typeof module!=='undefined' && module.exports){
 module.exports={products,productPath,src,classes:classes.map(get),applyPanel,applyLabel,phones,phoneLinks};
 return;
}
const modal=document.querySelector('.catalog dialog');
if(!modal)return;
const root=modal.closest('.catalog'),browser=root.querySelector('#catalog-browser');
const $=q=>root.querySelector(q);
const localDate=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
function dates(){let d=new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Seoul'})),html='<option>일정 상담</option>';for(let i=0;i<42;i++){d.setDate(d.getDate()+1);if([0,6].includes(d.getDay()))html+='<option>'+localDate(d)+' ('+(d.getDay()?'토':'일')+')</option>'}return html}
function show(x) {
  $('#detail').innerHTML=applyPanel(x,{hub:!!browser,weekends:x.id==='forest'?dates():''});
  const form=$('#detail form'),qty=$('#qty'),msg=$('#msg');
  const date=form.querySelector('[type=date]');
  if(date)date.min=localDate(new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Seoul'})));
  const course=x.cat==='클래스';
  const total=()=>{$('.total').textContent=x.price&&qty.validity.valid?'예상 합계 '+money(x.price*Number(qty.value))+(course?'':' · 운송비 별도'):''};
  total();
  form.noValidate=true;
  form.oninput=e=>{total();if(e.target.validity.valid)e.target.removeAttribute('aria-invalid')};
  form.onsubmit=e=>{
    const wrong=[...form.elements].filter(el=>el.willValidate&&!el.validity.valid);
    for(const el of form.elements)el.removeAttribute('aria-invalid');
    msg.textContent='';
    if(!wrong.length)return;
    e.preventDefault();
    for(const el of wrong){el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby','msg')}
    const names=wrong.map(el=>el.type==='checkbox'?'개인정보 동의':el.closest('label').firstChild.textContent.replace('(선택)','').trim());
    msg.textContent='다음 항목을 확인해 주세요: '+names.join(', ');
    wrong[0].focus();
  };
  if(!modal.open)modal.showModal();
  $('#catalog-title').focus({preventScroll:true});
  modal.scrollTop=0;
}
// Without JS the generated page shows the form in the document; with JS it opens as a popup.
modal.removeAttribute('open');
$('.close').onclick=()=>modal.close();
modal.onclick=e=>{if(e.target===modal)modal.close()};
if(!browser){
 // A product page: its buttons open the same form in place. Without JS they lead to the catalog.
 document.addEventListener('click',e=>{
  const link=e.target.closest('a[data-inquiry]');
  if(!link||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
  const x=get(link.dataset.inquiry);
  if(x){e.preventDefault();show(x)}
 });
 const own=location.hash==='#apply'&&document.querySelector('a[data-inquiry]');
 if(own)show(get(own.dataset.inquiry));
 return;
}
const grid=$('.grid'),intro=$('#intro'),nav=$('.tabs');
function card(id){
 const x=get(id),course=classes.includes(id),regular=['art','series'].includes(id);
 const tag=course?(regular?'정규 클래스':'원데이 클래스'):x.cat==='민화'?'민화':x.cat==='완성품'?'테라리움':id==='kit'?'DIY 키트':'맞춤 제작';
 const page=products.includes(x),ask=course?'바로 신청':'주문 신청';
 const specs=course?`<dl><dt>완성작</dt><dd>${x.guide.take}</dd><dt>시간</dt><dd>${x.guide.time}</dd></dl>`:`<div class="meta">${x.meta}</div>`;
 // The title link covers the card; only the inquiry button sits above it.
 return `<div class="course-card"><figure><img src="${src(x.pic)}" alt="" ${course?'':'loading="lazy"'}><span class="tag ${regular?'rust':''}">${tag}</span><figcaption>${x.cap||''}</figcaption></figure>
 <div class="inside"><h3><a class="card-link" href="${page?productPath(x):'#'+id}">${x.name}</a></h3><p>${x.line}</p>${specs}<strong class="money">${cost(x)}</strong>
 <div class="card-actions">${page?`<span class="go" aria-hidden="true">${course?'수업 내용 보기':'자세히 보기'} <span>→</span></span><a class="ghost" href="#${id}" aria-label="${x.name} ${ask}">${ask}</a>`:`<span class="go" aria-hidden="true">${ask} <span>→</span></span>`}</div></div></div>`;
}
function business(){
 const jobs=[['단체 체험·출강','학교나 회사에서 함께 만들어요. 인원과 장소에 따라 강사와 준비물을 정합니다.',['team','group']],['기념품·선물 제작','예산과 수량에 맞춰 키트, 소품, 작품을 고르고 포장과 배송을 조율합니다.',['presents']],['뉴질랜드 천일염 납품','급식소와 제과·제빵용 가는 소금입니다. 5kg·10kg·25kg 중 필요한 규격과 수량을 알려주세요.',['salt']],['사업장 환경정비','작업 장소와 면적, 주기에 맞춰 정비 범위와 방문 일정을 협의합니다.',['care']],['공공기관 구매·증빙','견적서와 인증서, 납품 실적 자료를 요청하세요. 우선구매 인정 여부는 품목별 확인이 필요합니다.',['papers']]];
 return jobs.map(([name,line,ids],i)=>`<section class="job"><span>0${i+1}</span><div><h3>${name}</h3><p>${line}</p></div><div>${ids.map(id=>`<a class="ghost" href="${products.includes(get(id))?productPath(get(id)):'#teams/'+id}">${({team:'테라리움',group:'민화',care:'용역 견적 신청',presents:'선물 견적 신청',papers:'서류 신청',salt:'규격·견적 신청'})[id]} ↗</a>`).join('')}</div></section>`).join('');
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
 $('#more').innerHTML=key==='classes'?'<strong>처음 오시나요?</strong> 주말 이끼 정원 수업은 2~3명이어도 진행합니다. 어린이도 참여할 수 있어요. <a href="/products/forest">테라리움 원데이 살펴보기 →</a>':key==='gallery'?'식물과 자연석의 모양은 작품마다 다릅니다. 민화 사진은 주제 예시이며, 판매 가능한 원화의 사진과 가격을 별도로 보내 드립니다.':key==='teams'?'견적이 필요하신가요? 희망 일정과 수량을 알려주세요. <a href="#teams/papers">견적·증빙 신청 →</a>':'여러 분께 보낼 선물이라면 예산과 희망 수량을 알려주세요. <a href="#teams/presents">기업 선물 견적 →</a>';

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
  if(item)show(item);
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
