import {money,businessDay} from "./journal-model.js";
import {normalize} from "./treasury.js";
import {requireFinance as check,digest} from "./period.js";

const digits=v=>v.normalize("NFKC").replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)%16)).replace(/٫/g,".");
function split(line,delim){
  let field="",quoted=false;
  const fields=[];
  for(let i=0;i<line.length;i++){
    if(line[i]==='"'){
      if(quoted&&line[i+1]==='"'){field+='"';i++;}
      else quoted=!quoted;
    }else if(line[i]===delim&&!quoted){fields.push(field.trim());field="";}
    else field+=line[i];
  }
  check(!quoted,"علامات اقتباس غير مكتملة في الكشف",400);
  return [...fields,field.trim()];
}
function dateOf(value){
  const date=digits(value).replace(/^(\d\d)\/(\d\d)\/(\d{4})$/,"$3-$2-$1");
  check(/^\d{4}-\d\d-\d\d$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().startsWith(date)&&date<=businessDay(),"تاريخ غير صالح أو مستقبلي في الكشف",400);
  return date;
}
function number(v){
  const s=digits(v||"0");
  check(/^[+-]?(?:\d{1,14}|\d{1,3}(?:[,٬]\d{3}){1,4})(?:\.\d{1,2})?$/.test(s),"راجع تنسيق مبالغ الكشف",400);
  return money(s.replace(/[,٬]/g,""));
}
export function reconcile(bank,code,csv,previous,options={}){
  const account=bank.chart.find(a=>a.code===code&&a.currency);
  check(account,"اختر بنكاً تابعاً للوكالة",400);
  const [header,...data]=csv.trim().split(/\r?\n/).filter(s=>s.trim());
  check(data.length>0 && data.length<=400,"الكشف يتطلب من 1 إلى 400 حركة",400);
  const delim=header.includes("\t")?"\t":header.includes(";")?";":",";
  const columns=split(header,delim).map(h=>h.toLowerCase().replace(/[\s_]/g,""));
  const col=(...aliases)=>{
    check(columns.filter(h=>aliases.includes(h)).length<=1,"يوجد عمود مكرر في الكشف",400);
    return columns.findIndex(h=>aliases.includes(h));
  };
  const day=col("date","transactiondate","التاريخ","تاريخالعملية"),ref=col("reference","ref","transactionid","referencenumber","transactionreference","refno","المرجع","رقمالعملية","رقمالمرجع");
  const amount=col("amount","المبلغ"),credit=col("credit","creditamount","دائن","وارد"),debit=col("debit","debitamount","مدين","صادر");
  const ccy=col("currency","العملة");
  check(day>=0&&ref>=0&&(amount>=0?credit<0&&debit<0:credit>=0&&debit>=0),"استخدم التاريخ والمرجع مع المبلغ الموقّع أو مدين ودائن",400);
  const rows=data.map(raw=>{
    const values=split(raw,delim);
    check(values.length===columns.length,"عدد الأعمدة غير متطابق",400);
    const reference=normalize(digits(values[ref]));
    check(reference.length>=2&&reference.length<=80,"مرجع مفقود أو غير صالح",400);
    const cr=number(values[credit]),dr=number(values[debit]);
    if(amount<0)check(cr.gte(0)&&dr.gte(0)&&cr.isZero()!==dr.isZero(),"راجع عمودي المدين والدائن",400);
    const signed=amount>=0?number(values[amount]):cr.minus(dr);
    check(!signed.isZero(),"الكشف يحتوي على مبلغ صفري",400);
    return {day:dateOf(values[day]),reference,currency:ccy<0?account.currency:values[ccy].toUpperCase(),
      amount:signed.abs().toFixed(2),direction:signed.gt(0)?"IN":"OUT"};
  });
  const used=new Set(previous.filter(e=>e.payload.bank===code).flatMap(e=>e.payload.rows.filter(r=>r.status==="MATCH").map(r=>r.reference)));
  for(const r of rows){
    const posted=bank.history.find(h=>h.reference===r.reference);
    const line=posted?.lines.find(l=>l.code===code);
    const options=bank.pending.filter(p=>p.bankRef&&normalize(p.bankRef)===r.reference);
    if(rows.filter(other=>other.reference===r.reference).length!==1)r.status="DUPLICATE";
    else if(r.currency!==account.currency)r.status="CONFLICT";
    else if(posted){
      const exact=line&&!posted.reversed&&(line.statementDate||posted.day)===r.day&&money(line.amount).eq(r.direction==="IN"?r.amount:"-"+r.amount);
      r.status=!exact?"CONFLICT":used.has(r.reference)?"DUPLICATE":"MATCH";
      if(exact)r.entry=posted.id;
    }else if(options.length===1){
      const p=options[0];
      if(p.day===r.day&&p.currency===r.currency&&p.direction===r.direction&&money(p.amount).eq(r.amount)){
        r.status="PROPOSED";r.pending=p.id;r.contra=p.contra;
      }else r.status="CONFLICT";
    }else r.status=options.length?"CONFLICT":"UNKNOWN";
  }
  const dates=rows.map(r=>r.day).sort();
  const start=options.start?dateOf(options.start):dates[0];
  const end=options.end?dateOf(options.end):dates.at(-1);
  check(start<=dates[0]&&end>=dates.at(-1),"بعض الحركات خارج الفترة المختارة",400);
  const missing=[];
  let before=money(0),ledger=money(0);
  for(const h of bank.history){
    if(h.reversed||h.reverses)continue;
    const line=h.lines.find(l=>l.code===code);
    if(!line)continue;
    const date=line.statementDate||h.day;
    if(date>end)continue;
    if(date<start||h.kind==="ACCOUNT"){before=before.plus(line.amount);continue;}
    ledger=ledger.plus(line.amount);
    if(!rows.some(r=>r.reference===h.reference)){
      missing.push({entry:h.id,day:date,reference:h.reference,amount:money(line.amount).abs().toFixed(2),
        direction:money(line.amount).gt(0)?"IN":"OUT",currency:account.currency,status:"MISSING"});
    }
  }
  const total=dir=>rows.filter(r=>r.direction===dir&&r.currency===account.currency)
    .reduce((n,r)=>n.plus(r.amount),money(0));
  const income=total("IN"),out=total("OUT");
  const opening=options.opening==null?null:number(options.opening);
  const closing=options.closing==null?null:number(options.closing);
  check(Boolean(opening)===Boolean(closing),"أدخل رصيدي أول وآخر الفترة معاً",400);
  const expected=before.plus(ledger);
  const arithmetic=opening?opening.plus(income).minus(out).minus(closing):null;
  const balanced=!!opening&&opening.eq(before)&&closing.eq(expected)&&arithmetic.isZero()&&!missing.length
    &&rows.every(r=>r.status==="MATCH"||r.status==="DUPLICATE"&&r.entry);
  const summary={start,end,currency:account.currency,bookOpening:before.toFixed(2),bookClosing:expected.toFixed(2),
    income:income.toFixed(2),out:out.toFixed(2),opening:opening?.toFixed(2)??null,closing:closing?.toFixed(2)??null,
    difference:closing?.minus(expected).toFixed(2)??null,arithmetic:arithmetic?.toFixed(2)??null,balanced};
  // The same reconciliation may be presented in a different row order after saving.
  const proof=balanced?digest([code,summary,rows.map(r=>r.entry).sort()]):null;
  const archived=!!proof&&previous.some(e=>e.payload.proof===proof);
  return {bank:code,rows,missing,summary,proof,archived,revision:digest([code,rows,missing,summary,archived])};
}
