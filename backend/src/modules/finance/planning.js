import {money,businessDay} from "./journal-model.js";
import {requireFinance as check} from "./period.js";
export const classes={
  "1.fixed":"الأصول الثابتة","1.depr":"مجمع الإهلاك","5.depr":"الإهلاك",
  "2.tax":"ضريبة مستحقة","5.tax":"مصروف الضريبة","2.zakat":"زكاة مستحقة","5.zakat":"مصروف الزكاة",
  "3.retained":"أرباح مرحلة","3.distributed":"أرباح مخصصة","2.dividend":"أرباح مستحقة للشركاء"
};
export const planningKinds=["ASSET","DEPRECIATE","LEVY","ALLOCATE","YEAR"];
export const monthNo=date=>Number(date.slice(0,4))*12+Number(date.slice(5,7));
export const diffDay=(a,b)=>Math.round((Date.parse(a)-Date.parse(b))/86400000);
const sum=(rows,fn)=>rows.reduce((n,x)=>n.plus(fn(x)),money(0));
const fixed=v=>money(v).toFixed(2);
export function assetSchedule(rows,today){
  return rows.filter(c=>c.kind==="ASSET").map(c=>{
    const p=c.payload;
    const elapsed=Math.min(p.months,Math.max(0,monthNo(today)-monthNo(p.start)+1));
    const accrued=money(p.amount).minus(p.residual).mul(elapsed).div(p.months).toDecimalPlaces(2);
    const posted=sum(rows.filter(e=>e.kind==="DEPRECIATE"&&e.payload.asset===c.scope),e=>e.payload.amount);
    return {...p,key:c.scope,posted:fixed(posted),due:fixed(accrued.minus(posted)),remaining:fixed(money(p.amount).minus(posted))};
  });
}
export function planLines(rows) {
  const adjustments=[];
  for(const c of rows){
    const p=c.payload;
    if(c.kind==="ADJUST")adjustments.push(c);
    if(c.kind==="DEPRECIATE")adjustments.push({...c,payload:{...p,debit:"5.depr",credit:"1.depr"}});
    if(c.kind==="LEVY")adjustments.push({...c,payload:{...p,debit:"5."+p.type,credit:"2."+p.type}});
    if(c.kind==="ALLOCATE")adjustments.push({...c,payload:{...p,debit:"3.distributed",credit:"2.dividend"}});
  }
  return adjustments;
}
export function carryForward(lines,rows,labels) {
  // Closing journals are dated the first day of the next year. Exclude
  // these reclassifications from the operating result and cash flows.
  for(const close of rows.filter(c=>c.kind==="YEAR")){
    for(const s of close.payload.closing){
      for(const a of s.rows.filter(a=>/^[45]/.test(a.code))){
        const balance=money(a.debit).minus(a.credit);
        if(balance.isZero())continue;
        labels.set(a.code,a.name);
        lines.push({source:close.id,day:(Number(close.scope)+1)+"-01-01",memo:"ترحيل "+close.scope,
          currency:s.currency,amount:fixed(balance.abs()),debit:balance.gt(0)?"3.retained":a.code,
          credit:balance.gt(0)?a.code:"3.retained",carry:true});
      }
    }
  }
}
export function analysis(ledger,bank,controls,sources,today=businessDay()){
  const lines=ledger.lines.filter(l=>!l.carry);
  const budgets=controls.filter(c=>c.kind==="BUDGET").map(({payload:p})=>{
    const actual=sum(lines.filter(l=>l.day?.startsWith(p.month)&&l.currency===p.currency),
      l=>money(l.debit===p.account?l.amount:0).minus(l.credit===p.account?l.amount:0));
    return {...p,actual:fixed(actual),remaining:fixed(money(p.amount).minus(actual))};
  });
  const partners=controls.filter(c=>c.kind==="PARTNER").map(({payload:p})=>{
    const capital=sum(lines.filter(l=>l.currency===p.currency),l=>money(l.credit===p.account?l.amount:0).minus(l.debit===p.account?l.amount:0));
    const distributions=sum(controls.filter(c=>c.kind==="ALLOCATE"&&c.payload.account===p.account),c=>c.payload.amount);
    return {...p,capital:fixed(capital),distributed:fixed(distributions)};
  });
  const forecast=[],flows=[],valuation=[],warnings=[];
  const liquid=c=>c==="1.cash"||c.startsWith("11");
  const fx=controls.filter(c=>c.kind==="FX").map(c=>({...c.payload,day:c.day}));
  let ready=true;
  for(const s of ledger.statements){
    const currency=s.currency;
    const current=sum(s.rows.filter(a=>liquid(a.code)),a=>money(a.debit).minus(a.credit));
    const cash={operating:money(0),investing:money(0),financing:money(0),other:money(0)};
    for(const l of lines.filter(l=>l.currency===currency&&l.day&&diffDay(today,l.day)>=0&&diffDay(today,l.day)<30)){
      if(liquid(l.debit)===liquid(l.credit))continue;
      const incoming=liquid(l.debit),counter=incoming?l.credit:l.debit;
      const policy=controls.find(c=>c.kind==="CLASS"&&c.scope===counter);
      const asset=controls.some(c=>c.kind==="ASSET"&&c.payload.account===counter);
      const cat=policy?.payload.category || (["3100","3.fx","3.other","4.over","5.short"].includes(counter)?"other":
        counter.startsWith("3")||counter==="2.dividend"?"financing":asset||counter==="1.fixed"?"investing":"operating");
      cash[cat]=cash[cat].plus(incoming?l.amount:money(l.amount).negated());
    }
    flows.push({currency,...Object.fromEntries(Object.entries(cash).map(([k,v])=>[k,fixed(v)]))});
    const projected=current.plus(cash.operating);
    forecast.push({currency,current:fixed(current),projected:fixed(projected)});
    if(projected.lt(0))warnings.push("عجز سيولة متوقع · "+fixed(projected)+" "+currency);
    const rate=currency==="SDG"?"1":fx.find(x=>x.currency===currency)?.rate;
    if(!rate){ready=false;warnings.push("لا يوجد سعر تقييم · "+currency);continue;}
    const converted=v=>money(v).mul(rate).toDecimalPlaces(2);
    const banks=bank.chart.filter(a=>a.currency===currency);
    valuation.push({currency,rate,assets:fixed(converted(s.assets)),liabilities:fixed(converted(s.liabilities)),
      equity:fixed(converted(s.equity)),result:fixed(converted(s.result)),
      bankDifference:fixed(sum(banks,a=>converted(a.balance).minus(a.value)))});
  }
  const combined=ready&&valuation.length?Object.fromEntries(["assets","liabilities","equity","result","bankDifference"].map(k=>[k,fixed(sum(valuation,a=>a[k]))])):null;
  const limits=controls.filter(c=>c.kind==="SUPPLIER").map(c=>{
    const p=c.payload;
    const a=sources.accounts.find(a=>a.type==="supplier"&&a.account===p.account&&a.currency===p.currency);
    const due=money(a?.balance);
    let paid=money(a?.paid),overdue=money(0);
    for(const m of (a?.movements||[]).filter(m=>!m.paid).sort((a,b)=>(a.day||"").localeCompare(b.day||""))){
      const left=money(m.amount).minus(paid);
      paid=left.lt(0)?left.negated():money(0);
      if(left.gt(0)&&m.day&&diffDay(today,m.day)>p.days)overdue=overdue.plus(left);
    }
    if(overdue.gt(0))warnings.push("تجاوز مهلة المورد "+p.account+" · "+fixed(overdue)+" "+p.currency);
    if(due.gte(p.amount))warnings.push("بلغ حد المورد "+p.account+" · "+p.currency);
    return {...p,balance:fixed(due),overdue:fixed(overdue)};
  });
  for(const b of budgets)if(money(b.remaining).lt(0))warnings.push("تجاوز الموازنة · "+b.account+" "+b.month+" "+b.currency);
  return {budgets,partners,forecast,flows,valuation,combined,warnings,limits,assets:assetSchedule(controls,today)};
}

export function yearEnd(ledger,year,controls){
  check(Number(year)<Number(businessDay().slice(0,4)),"انتهِ من السنة أولاً");
  check(!controls.some(c=>c.kind==="YEAR"&&c.scope>=year),"السنة أو سنة تالية مقفلة");
  const months=new Set(ledger.lines.filter(l=>l.day?.startsWith(year)&&!l.carry).map(l=>l.day.slice(0,7)));
  check(months.size>0,"لا توجد حركات سنوية");
  for(const month of months) check(controls.some(c=>c.kind==="CLOSE"&&c.scope===month),"أقفل الشهر "+month+" أولاً");
}
