"use client";
import * as React from "react";
import Link from "next/link";
import { adminRequest } from "@/lib/admin-api";
import { API_URL } from "@/lib/api-url";
import { useAdminUser } from "./admin-shell";
import { ExternalIntake } from "./external-intake";
import { DeskChoices } from "./desk-controls";
import { btn, cx, Notice } from "./operations/ops-ui";

type Debt={type:string;account:string;party:string;currency:string;balance:string;advance:string;recent:string;middle:string;old:string;unknown:string};
type Result={currency:string;income:string;expenses:string;net:string;incoming:string;outgoing:string;change:string};
type State={currency:string;assets:string;liabilities:string;equity:string;debit:string;credit:string;rows:{code:string;name:string;debit:string;credit:string}[]};
type Line={day:string;source:string;memo:string;currency:string;amount:string;debit:string;credit:string};
type Rule={staff:string;service:string;percent:string;day:string};
type Offer=Rule&{approved:boolean;changed:boolean;label:string;key:string;net:string;currency:string;amount:string};
type Data={today:string;report:{debts:Debt[];period:string;revision:string;end:string;totals:Result[];statements:State[];lines:Line[]};
  blocked:string[];alerts:string[];changed:boolean;services:string[];staff:{id:string;fullName:string;employeeNo:string}[];
  offers:Offer[];rules:Rule[];accounts:{code:string;name:string}[];
  checks:{code:string;balance:string;currency:string;name:string;difference:string|null;stale:boolean;day?:string;reference?:string}[];
  archived:{period:string;actor:string;memo:string;day:string}[]};
const main=cx(btn.base,btn.primary,"min-h-11 px-4 text-sm");
const alt=cx(btn.base,btn.secondary,"min-h-11 px-3 text-sm");
const panel="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm [overflow-wrap:anywhere]";
const field="mt-1 block h-11 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-sm font-normal";
const grid="grid min-w-0 gap-3 text-sm font-bold sm:grid-cols-2";
function figures(values:Record<string,string>){
  return <dl className="grid grid-cols-2 gap-2 md:grid-cols-3">{Object.entries(values).map(([k,v])=>
    <div className="min-w-0 rounded-xl bg-muted p-3" key={k}><dt className="text-sm">{k}</dt>
      <dd className="text-lg font-bold tabular-nums"><bdi dir="ltr">{v.replace(/\B(?=(\d{3})+\.)/g,",")}</bdi></dd></div>)}</dl>;
}
function input(label:string,name:string,numeric=false){
  return <label>{label}<input className={field} required name={name} minLength={numeric?1:2} maxLength={180}
    inputMode={numeric?"decimal":"text"} pattern={numeric?"[0-9]{1,14}([.][0-9]{1,2})?":undefined}/></label>;
}
function printReport(){
  const node=document.getElementById("financial-print");
  if(!node)return;
  const w=window.open("","_blank");
  if(!w)return window.print();
  w.document.title=document.title;
  w.document.documentElement.dir="rtl";
  w.document.documentElement.lang="ar";
  const style=w.document.createElement("style");
  style.textContent="body{font:14px Arial;padding:16px}article{border-bottom:1px solid #bbb;break-inside:avoid}dl{display:grid;grid-template-columns:repeat(3,1fr)}dd{font-weight:bold;margin:4px 0}table{border-collapse:collapse;width:100%;font-size:11px}td,th{border:1px solid #aaa;padding:5px;overflow-wrap:anywhere}tr{break-inside:avoid}";
  w.document.head.appendChild(style);
  w.document.body.appendChild(node.cloneNode(true));
  w.focus();w.print();
}
export function FinanceCenter(){
  const actor=useAdminUser();
  const manager=actor?.role==="ADMIN"||actor?.role==="SUPER_ADMIN";
  const [tab,choose]=React.useState("result");
  const [period,pick]=React.useState("");
  const [data,set]=React.useState<Data>();
  const [version,bump]=React.useReducer(n=>n+1,0);
  const [busy,lock]=React.useState(false);
  const [error,fail]=React.useState("");
  const [notice,say]=React.useState("");
  const [keys]=React.useState(()=>new Map<string,string>());
  function refresh(next=period){set(undefined);fail("");pick(next);bump();}
  React.useEffect(()=>{
    let live=true;
    adminRequest<{data:Data}>("/finance/center"+(period?"?period="+period:""))
      .then(r=>{if(live)set(r.data);}).catch(e=>{if(live)fail(e.message);});
    return ()=>{live=false;};
  },[period,version]);
  async function send(payload:Record<string,string>,path="/finance/center"){
    if(busy)return;
    lock(true);fail("");say("");
    try{
      const result=await adminRequest<{data:{pending?:boolean}}>(path,{method:"POST",body:JSON.stringify(payload)});
      say(result.data.pending?"بانتظار موافقة مستقلة في الرقابة والتخطيط":"تم الحفظ وتحديث الحسابات");refresh();
    }catch(e){fail(e instanceof Error?e.message:"تعذر التسجيل");}
    finally{lock(false);window.scrollTo(0,0);}
  }
  function submit(e:React.FormEvent<HTMLFormElement>,kind:string,extra:Record<string,string>={}){
    e.preventDefault();
    const f:Record<string,string>={};
    new FormData(e.currentTarget).forEach((v,k)=>{f[k]=String(v);});
    void send({...f,kind,...extra});
  }
  const report=data?.report;
  const frozen=data?.archived.find(a=>a.period===report?.period);
  const person=(id:string)=>data?.staff.find(s=>s.id===id)?.fullName||"موظف غير نشط";
  const month=report?.period.length===7;
  return <div className="mx-auto max-w-[1480px] space-y-4 px-4 py-5 sm:px-6">
    <div className="nh-desk-panel flex flex-wrap items-center gap-2 bg-card">
      <DeskChoices label="مركز الإدارة المالية" value={tab} change={choose} options={[
        {key:"result",label:"النتائج"},{key:"external",label:"التحصيل الخارجي"},{key:"alerts",label:"تنبيهات حالية",count:data?.alerts.length},
        {key:"banks",label:"مقارنة الكشف"},{key:"commissions",label:"العمولات"},{key:"manual",label:"قيود التسوية"},{key:"close",label:"الإقفال والأرشيف"}]}/>
      <button className={alt} disabled={busy} onClick={()=>refresh()}>تحديث</button>
      <Link className={alt} href="/admin/oversight">الرقابة والتخطيط</Link>
      <Link className={alt} href="/admin/accounts">الأستاذ العام</Link>
    </div>
    {tab==="external" && <ExternalIntake key={version}/>}
    {error && <Notice tone="error">{error}</Notice>}
    {notice && <p role="status">{notice}</p>}
    {!data&&!error && <p>جارٍ إعداد التقارير…</p>}
    {data && report && <>
      {["result","close"].includes(tab)&&<div className="flex flex-wrap items-end gap-2">
        <label>الفترة<select className={field} disabled={busy} value={month?"month":"date"} onChange={e=>refresh(e.target.value==="date"?data.today:data.today.slice(0,7))}>
          <option value="month">شهر</option><option value="date">يوم</option></select></label>
        <label>تاريخ التقرير<input className={field} disabled={busy} type={month?"month":"date"} value={report.period} max={month?data.today.slice(0,7):data.today}
          onChange={e=>{if(e.target.value)refresh(e.target.value);}}/></label>
        <a className={alt} href={API_URL+"/finance/center?format=xlsx&period="+report.period+"&revision="+report.revision}>تنزيل Excel</a>
        <button className={alt} onClick={printReport}>طباعة / حفظ PDF</button>
      </div>}
      {["result","close"].includes(tab)&&<section id="financial-print" className="space-y-3">
        <h2 className="font-bold">نسائم الحرمين · {report.period} · {frozen?"مقفل":"تقرير متغير"}</h2>
        {frozen&&<p>{frozen.actor} · {frozen.day} · {frozen.memo}</p>}
        {data.changed&&<p role="alert" className="font-bold">تغيّرت بيانات المصدر بعد الإقفال. المعروض هو التقرير المحفوظ عند الإقفال.</p>}
        <p className="text-sm">النتيجة بعملة القيد. حركة السيولة تشمل الافتتاح والجرد والتحويل بين العملات. الأرصدة تراكمية حتى {report.end}.</p>
        {!report.totals.length&&<p>لا بيانات حتى نهاية الفترة.</p>}
        {report.totals.map(t=><article key={t.currency} className={panel}>
          <h3 className="font-bold">{t.currency} · حركة الفترة</h3>
          {figures({"صافي الإيرادات":t.income,"المصروفات والتكلفة":t.expenses,"نتيجة النشاط":t.net,"سيولة داخلة":t.incoming,"سيولة خارجة":t.outgoing,"صافي التغير":t.change})}
        </article>)}
        {report.statements.map(s=><article className={panel} key={s.currency}>
          <h3 className="font-bold">{s.currency} · أرصدة نهاية الفترة</h3>
          {figures({الأصول:s.assets,الالتزامات:s.liabilities,"حقوق الملكية":s.equity})}
          <p>مدين {s.debit} · دائن {s.credit}</p>
        </article>)}
        {report.debts.length>0 && <h3 className="font-bold">أعمار الديون · حسب تاريخ القيد مع تسوية الأقدم أولاً</h3>}
        {report.debts.map(a=><article className={panel} key={JSON.stringify([a.type,a.account,a.currency])}>
          <h3 className="font-bold">{a.type==="supplier"?"مورد":"عميل"} · {a.party} · {a.account} · {a.currency}</h3>
          {figures({"حتى ٣٠ يوماً":a.recent,"٣١ إلى ٦٠ يوماً":a.middle,"أكثر من ٦٠ يوماً":a.old,"بلا تاريخ":a.unknown,"الرصيد المستحق":a.balance,"رصيد مقدم":a.advance})}
        </article>)}
        <div className="hidden print:block"><table><thead><tr>{["اليوم","البيان","العملة","المبلغ","مدين","دائن"].map(v=><th key={v}>{v}</th>)}</tr></thead>
          <tbody>{report.lines.map((l,i)=><tr key={i}><td>{l.day}</td><td>{l.memo} · {l.source}</td><td>{l.currency}</td><td>{l.amount}</td><td>{l.debit}</td><td>{l.credit}</td></tr>)}</tbody></table></div>
      </section>}
      {tab==="alerts" && <div className={panel}>
        <h2 className="font-bold">متابعة الأرصدة والتكاليف والمطابقات</h2>
        <p>المصروف غير المعتاد يتجاوز ضعف متوسط آخر عشرة مصروفات سابقة من الفئة والعملة، بحد أدنى ثلاث حركات.</p>
        {!data.alerts.length && <p>لا توجد تنبيهات مسجلة.</p>}
        {data.alerts.map((a,i)=><p key={i} className="border-t border-border pt-3">{a}</p>)}
        <Link href="/admin/ledger" className={alt}>مراجعة الدفتر المالي</Link>
      </div>}
      {tab==="banks" && <>
        <p>قارن الرصيد الحالي بكشف البنك. حفظ الفرق لا يغيّر الرصيد.</p>
        <Link href="/admin/treasury" className={alt}>مطابقة الحركات البنكية</Link>
        {data.checks.map(a=><form className={panel} key={a.code} onSubmit={e=>submit(e,"CHECK",{bank:a.code,expected:a.balance})}>
          <h2 className="font-bold">{a.code} · {a.name} · {a.balance} {a.currency}</h2>
          <p>{a.stale?"يحتاج مقارنة جديدة":"تمت المقارنة"} {a.day&&" · "+a.day+" · "+a.reference+" · فرق الكشف "+a.difference}</p>
          <fieldset className={grid} disabled={busy}>{input("رصيد الكشف","amount",true)}{input("مرجع الكشف","reference")}
            <button className={main}>حفظ المقارنة</button></fieldset>
        </form>)}
      </>}
      {tab==="commissions" && <>
        <p>نسبة من صافي المعاملة الموجب قبل العمولة. تسري القاعدة من يوم تسجيلها حسب تاريخ التحصيل. صفر لإيقافها من اليوم. تُراجع الاستحقاقات قبل اعتمادها.</p>
        {manager && data.services.length>0 && <form className={panel} onSubmit={e=>submit(e,"RULE")}>
          <fieldset className={grid} disabled={busy}>
            <label>الموظف<select required name="staff" className={field}>{data.staff.map(s=><option key={s.id} value={s.id}>{s.fullName} · {s.employeeNo}</option>)}</select></label>
            <label>الخدمة<select required name="service" className={field}>{data.services.map(s=><option key={s}>{s}</option>)}</select></label>
            <label>النسبة المئوية<input name="percent" required type="number" min="0" max="100" step="0.0001" className={field}/></label>
            <button className={main}>حفظ قاعدة اليوم</button>
          </fieldset>
        </form>}
        {!data.services.length && <p>تظهر الخدمات عند وجود معاملات مسعّرة.</p>}
        {data.rules.map((r,i)=><p key={i}>{r.day} · {person(r.staff)} · {r.service} · {r.percent}%</p>)}
        {data.offers.map(o=><article className={panel} key={o.key}>
          <h3 className="font-bold">{person(o.staff)} · {o.label} · {o.service}</h3>
          <p>صافي المعاملة {o.net??"غير مكتمل"} · النسبة {o.percent}% · العمولة {o.amount} {o.currency}</p>
          {o.approved?<p>{o.changed?"معتمدة · تغيّر المصدر، راجع الاستحقاق":"معتمدة"}</p>:manager&&<button disabled={busy} className={main} onClick={()=>{
            const clientKey=keys.get(o.key)||crypto.randomUUID();keys.set(o.key,clientKey);
            void send({clientKey,kind:"BONUS",day:data.today,channel:"BOOK",memo:"عمولة "+o.label,component:o.staff,rate:o.percent,
              transactionKey:o.key,amount:o.amount,currency:o.currency},"/finance/journal");
          }}>اعتماد العمولة</button>}
        </article>)}
      </>}
      {tab==="manual" && <section className={panel}>
        <p>قيود غير نقدية للأصول ورأس المال والتسويات. تصحيح الخطأ بقيد مقابل بمرجع جديد. أنشئ الحساب المطلوب من شجرة الحسابات.</p>
        <Link href="/admin/treasury" className={alt}>شجرة الحسابات</Link>
        {manager&&<form onSubmit={e=>submit(e,"ADJUST")}><fieldset className={grid} disabled={busy}>
          {["debit","credit"].map(k=><label key={k}>{k==="debit"?"مدين":"دائن"}<select required className={field} name={k} defaultValue="">
            <option value="" disabled>اختر الحساب</option>{data.accounts.map(a=><option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
          </select></label>)}
          <label>العملة<select name="currency" className={field}>{["SDG","SAR","USD","AED","EGP","OMR"].map(c=><option key={c}>{c}</option>)}</select></label>
          {input("المبلغ","amount",true)}{input("المرجع","reference")}{input("البيان","memo")}
          <button className={main}>اعتماد قيد التسوية</button>
        </fieldset></form>}
      </section>}
      {tab==="close" && <>
        {!frozen&&<section className={panel}>
          {data.blocked.map((b,i)=><p key={i}>{b}</p>)}
          {manager&&!data.blocked.length&&<form onSubmit={e=>submit(e,"CLOSE",{period:report.period,revision:report.revision})}>
            <fieldset disabled={busy} className="space-y-3">
              {input("مذكرة الإقفال","memo")}
              <label className="block"><input type="checkbox" required/> راجعت التنبيهات ({data.alerts.length}) وأوافق على تثبيت التقرير ومنع قيود الدفتر والبنوك لهذه الفترة. لا يمكن إعادة فتحها من اللوحة.</label>
              <button className={main}>إقفال {report.period}</button>
            </fieldset>
          </form>}
        </section>}
        <h2 className="font-bold">أرشيف التقارير المقفلة</h2>
        {data.archived.map(a=><button className={alt} key={a.period} disabled={busy} onClick={()=>refresh(a.period)}>{a.period} · {a.actor}</button>)}
      </>}
    </>}
  </div>;
}
