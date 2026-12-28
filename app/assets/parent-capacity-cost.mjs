// 태장 직원 1인 비용·장려금·월 손익과 모회사 의무고용 인원. 화면과 무관한 순수 계산만 둔다.
const sum = xs => xs.reduce((a,b)=>a+b,0);
export function worker(x) {
  const weekly=x.hours*x.days;
  const holiday=weekly>=15?weekly/5:0;
  const factor=weekly>=15?6:5;
  const paid=weekly===40?209:weekly*factor*365/420;
  const wage=weekly===40?209*x.wage:Math.ceil(weekly*factor*365*x.wage/420);
  const health=Math.round(wage*x.health/100);
  const premiums=[Math.round(Math.floor(wage/1000)*10*x.pension),health,
    Math.round(health*x.care/100),Math.round(wage*x.employment/100),Math.round(wage*x.accident/100)];
  const retirement=weekly>=15?Math.round(wage/12):0;
  const cost=wage+sum(premiums)+retirement+x.welfare+x.material+x.reserve;
  const grants=types.map((_,i)=>Math.min(x['rate'+i],Math.floor(wage*.6)));
  return {weekly,holiday,paid,wage,premiums,retirement,cost,grants};
}
const types=['중증 남성','중증 여성','경증 남성','경증 여성'];
function grantBudget(groups,others,rate){
  const staff=others+sum(groups.map(g=>g.count));
  const threshold=Math.ceil(staff*Math.round(rate*1000)/100000);
  let remaining=threshold,amount=0,paid=0,excluded=0;
  const parts=groups.map(g=>{
    const available=Math.max(0,g.count-g.skip);
    const offset=Math.min(available,remaining);
    remaining-=offset;
    const people=available-offset;
    const value=people*g.unit.grants[g.type];
    paid+=people;amount+=value;excluded+=Math.min(g.count,g.skip);
    return {people,value};
  });
  return {staff,threshold,amount,paid,excluded,parts};
}
export function cohort(type,n,days,hours,skip,x){
  const unit=worker({...x,hours,days});
  const count=type>=2&&hours*days*365/84<60?0:n;
  return {type,n,count,skip,unit};
}
export function operating(x,groups){
  const total=f=>sum(groups.map(g=>g.n*f(g.unit)));
  const pay=total(u=>u.wage),insurance=total(u=>sum(u.premiums)),retire=total(u=>u.retirement);
  const ops=total(()=>x.welfare+x.material+x.reserve);
  const cost=pay+insurance+retire+ops+x.baseFixed+x.extraLabor;
  const budget=grantBudget(groups,x.others,x.duty);
  return {pay,insurance,retire,ops,cost,budget,profit:x.baseline+budget.amount-cost};
}
export function obligation(staff,added,direct,duty){
  const required=n=>n<50?0:Math.floor(n*duty/100+1e-9);
  const before=required(staff),after=required(staff+added);
  return {before,after,need:Math.max(0,after-direct)};
}

// The monthly form stores one severe total. Use the reviewed split only for its matching month and counts.
export function initialStaffGroups({year,month,severe,mildM,mildF}){
  if(+year===2026 && +month===12 && severe===20 && mildM===2 && mildF===0){
    const femaleSevere=5;
    return {asOf:'2026. 12. 17.',rows:[[2,mildM],[0,severe-femaleSevere],[1,femaleSevere],[3,mildF]]};
  }
  const rows=[[2,mildM],[0,severe]];
  if(mildF)rows.push([3,mildF]);
  return {asOf:null,rows};
}
