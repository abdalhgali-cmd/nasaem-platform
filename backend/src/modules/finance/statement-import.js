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
export function reconcile(bank,code,csv,previous){
  const account=bank.chart.find(a=>a.code===code&&a.currency);
  check(account,"اختر بنكاً تابعاً للوكالة",400);
  const [header,...data]=csv.trim().split(/\r?\n/).filter(s=>s.trim());
  check(data.length>0 && data.length<=400,"الكشف يتطلب من 1 إلى 400 حركة",400);
  const delim=header.includes("\t")?"\t":header.includes(";")?";":",";
  const columns=split(header,delim).map(h=>h.toLowerCase().replace(/[\s_]/g,""));
  const col=(...aliases)=>columns.findIndex(h=>aliases.includes(h));
  const day=col("date","transactiondate","التاريخ","تاريخالعملية"),ref=col("reference","ref","transactionid","المرجع","رقمالعملية","رقمالمرجع");
  const amount=col("amount","المبلغ"),credit=col("credit","دائن","وارد"),debit=col("debit","مدين","صادر");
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
  return {bank:code,rows,revision:digest(rows)};
}
