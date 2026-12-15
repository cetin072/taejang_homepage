// The caller supplies the ERP day in Korea. UTC arithmetic avoids the device time zone.
function instructionDay(token,today){
 if(!/^\d{4}-\d\d-\d\d$/.test(today))return '';
 const base=new Date(today+'T00:00:00Z');
 if(!Number.isFinite(+base)||base.toISOString().slice(0,10)!==today)return '';
 const day=token.replace(/\s/g,'');
 const relative={오늘:0,금일:0,내일:1,명일:1,모레:2,내일모레:2};
 if(Object.hasOwn(relative,day))base.setUTCDate(base.getUTCDate()+relative[day]);
 else if(day.endsWith('요일')){
  const delta='월화수목금토일'.indexOf(day.at(-3))-(base.getUTCDay()+6)%7;
  const weeks=day.startsWith('다다음')?2:day.startsWith('다음')?1:day.startsWith('이번')?0:Number(delta<0);
  base.setUTCDate(base.getUTCDate()+delta+7*weeks);
 }else{
  const digits=day.match(/\d+/g);
  const year=digits.length===3?digits.shift():today.slice(0,4);
  const date=[year,...digits.map(n=>n.padStart(2,'0'))].join('-');
  return date>=today&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date?date:'';
 }
 const date=base.toISOString().slice(0,10);
 return date>=today?date:'';
}

// Extract an editable suggestion. Neither a person's name nor a work keyword assigns a team.
export function parseInstruction(text,today){
 let line=String(text??'').normalize('NFC').replace(/\s+/g,' ').trim();
 const warnings=[];
 let seat='',due='';
 const roles=/(^|[\s,·:/])(?:담당(?:자)?\s*[:：]\s*)?((?:운영(?:[·ㆍ/]홍보)?|홍보|물류|현장(?:\s*지원)?)\s*팀(?:\s*장)?|현장\s*지원|전무(?:이사)?)(?:님)?(?:에게도?|한테도?|께도?|에서|에|은|는|이|가|도|과|와|이?랑|하고|이나)?(?=$|[\s,:.·/])/g;
 const roleKey=s=>s.startsWith('물류')?'shipping':s.startsWith('현장')?'field':s.startsWith('전무')?'director':'office';
 // Asking the assignee to report is distinct from requiring a second approval.
 const noReview=/(?:^|[\s.,])(?:전무(?:님)?\s*)?(?:별도\s*)?(?:재)?(?:검토|확인|승인|결재)\s*(?:불필요|필요\s*없(?:음|어|습니다)?|없이(?:\s*(?:종결|완료))?)[.! ]*$/;
 const review=/(?:^|[\s.,])(?:완료\s*후\s*)?(?:내가|제가|전무(?:님)?(?:가|의)?)\s*(?:직접\s*)?(?:최종\s*)?(?:검토|확인|승인|결재)\s*(?:할게요?|할께요?|하겠습니다|한다|필요|후\s*(?:종결|완료))?[.! ]*$/;
 const approval=/(?:^|[\s.,])(?:최종\s*)?(?:검토|승인|결재)\s*(?:필요|받아|후\s*(?:종결|완료))[.! ]*$/;
 const mode=[noReview,review,approval].find(pattern=>pattern.test(line));
 const requires_review=!!mode&&mode!==noReview;
 if(mode)line=line.replace(mode,'').trim();
 const assignees=[...line.matchAll(roles)];
 if(assignees.length&&new Set(assignees.map(m=>roleKey(m[2]))).size===1){
  const [match]=assignees;
  const rest=line.slice(match.index+match[0].length).trim();
  const recipient=/(?:에게|한테|께|에)도?$/.test(match[0])&&/^(?:보고|공유|전달|문의|보내)/.test(rest);
  if(!recipient&&!/^(?:말고|제외|아니|빼고|대신)/.test(rest)){
   seat=roleKey(match[2]);
   line=line.replace(roles,' ');
  }
 }
 if(!seat)warnings.push(assignees.length?'담당이 불분명합니다. 한 팀을 선택해 주세요.':'담당을 선택해 주세요.');

 const dates=/(^|[\s,:])(?:기한\s*[:：]?\s*)?(오늘|금일|내일\s*모레|내일|명일|모레|(?:(?:이번|다음|다다음)\s*주\s*)?[월화수목금토일]요일|(?:\d{4}\s*년\s*)?\d{1,2}\s*월\s*\d{1,2}\s*일|(?:\d{4}[-./])?\d{1,2}[-./]\d{1,2})(?:\s*까지)?(?=$|[\s,.:!])/g;
 const deadlines=[...line.matchAll(dates)];
 if(deadlines.length===1&&!/(?:매주|지난\s*주|다음\s*달|이번\s*달)\s*[월화수목금토일]요일/.test(line)){
  const [match]=deadlines;
  const rest=line.slice(match.index+match[0].length).trim();
  if(!/^(?:말고|제외|아니|빼고|대신|부터)/.test(rest))due=instructionDay(match[2],today);
  if(due)line=line.replace(dates,' ');
 }
 if(!due)warnings.push(deadlines.length?'날짜를 확정할 수 없습니다. 기한을 확인해 주세요.':'기한을 지정해 주세요.');

 const clean=s=>s.replace(/\s+/g,' ').replace(/^[,.:\s]+|[,!.\s]+$/g,'');
 line=clean(line).replace(/^(?:업무명?|지시)\s*[:：]\s*/,'');
 // Keep the original work instructions in the goal if there is no separate result clause.
 const parts=line.match(/^(.+?)(?:(?:하고(?:\s+나서)?|해서|한 뒤|한 후|하고서|\s후|\s뒤)\s+|[.,]\s+|\s+(?:결과물|완료 기준|결과)\s*[:：]\s*)(.+)$/);
 const title=clean(parts?.[1]??line).replace(/(?:해\s*(?:줘요?|주세요)|해라|하세요)$/,'').trim();
 const goal=clean(parts?.[2]??(/보고|공유|제출|첨부|전달|발송|등록|정리|작성|사진|수량|목록|파일/.test(line)?line:''));
 if(!title)warnings.push('업무명을 입력해 주세요.');
 if(!goal)warnings.push('완료 기준과 제출할 결과를 입력해 주세요.');
 if(title.length>160||goal.length>1200)warnings.push('긴 문장을 줄였습니다. 빠진 내용이 없는지 확인해 주세요.');
 const limit=(s,max)=>s.slice(0,max).replace(/[\uD800-\uDBFF]$/,'');
 return {seat,title:limit(title,160),goal:limit(goal,1200),due,requires_review,warnings};
}
