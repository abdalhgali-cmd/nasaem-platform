"use client";
import * as React from "react";
import { adminRequest } from "@/lib/admin-api";

const endpoint = "/finance/external";
const input = "mt-1 block w-full min-w-0 rounded-xl border bg-background p-2 text-sm";
const button = "rounded-xl bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50";
const secondary = "rounded-xl border bg-card px-3 py-2 text-sm font-bold disabled:opacity-50";
const box = "min-w-0 space-y-3 rounded-2xl border bg-card p-4 [overflow-wrap:anywhere]";
const dest = { AGENCY:"حساب الوكالة", CASH:"نقد في الصندوق", PERSONAL:"عهدة شخصية" };
type Line = {id:string;receiptNo:string;customer:string;amount:string;currency:string;order?:string;reference?:string};
type Preview = { revision:string; lines:Line[] };
type Entry = { id:string; day:string; channel:string; reference:string; amount:string; currency:string; payer:string; receiver:string;
  destination:keyof typeof dest; holder?:string; enteredBy:string; note:string; canReview:boolean; createdAt:string;
  decision:null|{action:"MATCH"|"REJECT";reason:string;by:string;at:string;lines?:Line[]} };
const message = (e:unknown) => e instanceof Error ? e.message : "تعذر تنفيذ العملية";
const time = (s:string) => new Date(s).toLocaleString("ar-SD",{timeZone:"Africa/Khartoum"});
function post<T>(path:string,body:unknown) {
  return adminRequest<{data:T}>(path,{method:"POST",body:body instanceof FormData ? body : JSON.stringify(body)});
}

export function IntakeForm({ imagePath, saved }: { imagePath?:string; saved:(id:string)=>void }) {
  const [destination,pick]=React.useState("AGENCY");
  const [busy,lock]=React.useState(false);
  const [error,fail]=React.useState("");
  async function submit(e:React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(busy)return;
    const form=e.currentTarget;
    const data=new FormData(form);
    fail("");lock(true);
    try {
      const result=await post<{id:string}>(imagePath ? imagePath+"/collection" : endpoint,
        imagePath ? Object.fromEntries(data.entries()) : data);
      form.reset();pick("AGENCY");saved(result.data.id);
    } catch(e){fail(message(e));} finally {lock(false);}
  }
  return <form onSubmit={submit} className={box}>
    <h3 className="font-bold">{imagePath?"تقديم الصورة كإثبات تحصيل":"تسجيل تحصيل خارجي"}</h3>
    <p className="text-sm text-muted-foreground">يُحفظ الإثبات للمطابقة فقط. لا يغيّر حالة الطلب ولا يُضيف إيراداً. استخدم مرجعاً واحداً للتحويل ولو شمل عدة طلبات.</p>
    <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
      <label>الدافع<input className={input} name="payer" maxLength={120} required placeholder="اسم صاحب التحويل أو غير معروف"/></label>
      <label>تاريخ الاستلام<input className={input} type="date" name="day" required/></label>
      <label>المبلغ المستلم<input className={input} inputMode="decimal" name="amount" placeholder="0.00" required/></label>
      <label>عملة التحصيل<select className={input} name="currency" defaultValue="" required>
        <option value="" disabled>اختر العملة</option>
        {["SDG","SAR","USD","EGP","AED","OMR","EUR","GBP","QAR"].map(c=><option key={c}>{c}</option>)}
      </select></label>
      <label>جهة الاستلام<select name="destination" className={input} value={destination} onChange={e=>pick(e.target.value)}>
        {Object.entries(dest).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>{destination==="PERSONAL"?"الرقم الوظيفي لصاحب العهدة":destination==="CASH"?"اسم الصندوق":"اسم البنك ورمز الحساب"}
        <input key={destination} className={input} name="receiver" maxLength={120} required/></label>
      <label>{destination==="CASH"?"رقم سند النقد":"مرجع التحويل البنكي"}<input className={input} name="reference" required minLength={4} maxLength={120}/></label>
      {!imagePath && <label>صورة الإثبات حتى ٥ ميغابايت<input type="file" name="image" className={input} accept="image/jpeg,image/png" required/></label>}
      <label className="sm:col-span-2">ملاحظات وأرقام الطلبات إن وجدت<input className={input} name="note" maxLength={500}/></label>
    </fieldset>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <button type="submit" disabled={busy} className={button}>{busy?"جارٍ الحفظ…":"إرسال للمراجعة"}</button>
  </form>;
}

function Lines({lines}:{lines:Line[]}) {
  return <ul className="divide-y rounded-xl border px-3">{lines.map(l=><li key={l.id} className="py-2">
    <bdi>{l.receiptNo}</bdi> · {l.customer} · {l.order} · <bdi>{l.amount} {l.currency}</bdi>
    {l.reference && <span> · مرجع الدفعة <bdi>{l.reference}</bdi></span>}
  </li>)}</ul>;
}
function Review({entry,refresh}:{entry:Entry;refresh:(text:string)=>void}) {
  const [proof,show]=React.useState("");
  const [numbers,setNumbers]=React.useState("");
  const [reason,setReason]=React.useState("");
  const [preview,setPreview]=React.useState<Preview>();
  const [verified,verify]=React.useState(false);
  const [busy,lock]=React.useState(false);
  const [error,fail]=React.useState("");
  const path=endpoint+"/"+encodeURIComponent(entry.id);
  async function run(action:"VIEW"|"PREVIEW"|"MATCH"|"REJECT") {
    if(busy)return;
    if(action==="REJECT" && !window.confirm("رفض هذا الإثبات وحفظ السبب في السجل؟"))return;
    lock(true);fail("");
    try {
      if(action==="VIEW"){
        const {data}=await adminRequest<{data:{image:string;mime:string}}>(path+"/proof");
        show("data:"+data.mime+";base64,"+data.image);
        return;
      }
      const list=numbers.trim().split(/[\s,،]+/).filter(Boolean);
      if(action==="PREVIEW"){
        verify(false);
        setPreview((await post<Preview>(path+"/review",{action,numbers:list})).data);
        return;
      }
      await post(path+"/review",action==="MATCH" ? {action,numbers:list,reason,verified,revision:preview?.revision} : {action,reason});
      refresh(action==="MATCH"?"تم ربط السندات دون قيد مالي جديد":"حُفظ الرفض وسببه");
    }catch(e){fail(message(e));setPreview(undefined);verify(false);}finally{lock(false);}
  }
  const d=entry.decision;
  return <div className="space-y-3 border-t pt-3 text-sm">
    <p>المرجع <bdi>{entry.reference}</bdi> · {dest[entry.destination]} · {entry.holder} {entry.receiver}</p>
    <p>{entry.channel==="WHATSAPP"?"واتساب":"إدخال يدوي"} · سجّله {entry.enteredBy} · {time(entry.createdAt)}</p>
    {entry.note && <p>{entry.note}</p>}
    {entry.holder && <p className="font-bold">المطابقة مع السندات لا تُسقط العهدة الشخصية.</p>}
    <button type="button" className={secondary} disabled={busy} onClick={()=>{if(proof){show("");verify(false);}else void run("VIEW");}}>{proof?"إخفاء الإثبات":"عرض الإثبات"}</button>
    {proof && <div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="max-h-[65vh] w-full object-contain" src={proof} alt="إثبات التحصيل"/>
    </div>}
    {d ? <><p>{d.by} · {time(d.at)} · {d.reason}</p>{d.lines && <Lines lines={d.lines}/>}</> :
      !entry.canReview ? <p>تحتاج هذه العملية لمراجع آخر غير المدخل وصاحب العهدة.</p> :
      <fieldset disabled={busy} className="space-y-3">
        <label className="block">أرقام سندات القبض المؤكدة، افصل بينها بمسافة أو فاصلة
          <textarea className={input} dir="ltr" value={numbers} onChange={e=>{setNumbers(e.target.value);setPreview(undefined);verify(false);}}/></label>
        <button type="button" className={secondary} disabled={!numbers.trim()} onClick={()=>void run("PREVIEW")}>مراجعة مجموع السندات</button>
        {preview && <><Lines lines={preview.lines}/>
          <label className="block"><input type="checkbox" checked={verified} disabled={!proof} onChange={e=>verify(e.target.checked)}/> عرضت الإثبات وطابقت المرجع والمبلغ والمستلم والسندات مع كشف الحساب أو سجل الصندوق</label></>}
        <label className="block">بيان المطابقة أو سبب الرفض<input className={input} value={reason} maxLength={500} onChange={e=>setReason(e.target.value)}/></label>
        <div className="flex flex-wrap gap-3">
          <button className={button} type="button" disabled={!proof||!verified||!preview||reason.trim().length<4} onClick={()=>void run("MATCH")}>تأكيد المطابقة</button>
          <button className={secondary} type="button" disabled={reason.trim().length<4} onClick={()=>void run("REJECT")}>رفض الإثبات</button>
        </div>
      </fieldset>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </div>;
}

export function ExternalIntake() {
  const [rows,setRows]=React.useState<Entry[]>();
  const [error,fail]=React.useState("");
  const [notice,say]=React.useState("");
  const [version,bump]=React.useReducer(n=>n+1,0);
  const [history,toggle]=React.useState(false);
  const [active,select]=React.useState("");
  const [query,search]=React.useState("");
  function refresh(msg:string){say(msg);fail("");setRows(undefined);select("");bump();}
  React.useEffect(()=>{
    let live=true;
    adminRequest<{data:Entry[]}>(endpoint).then(r=>{if(live)setRows(r.data);}).catch(e=>{if(live)fail(message(e));});
    return ()=>{live=false;};
  },[version]);
  const visible=rows?.filter(r=>Boolean(r.decision)===history && [r.id,r.reference,r.payer,r.receiver,r.holder,r.enteredBy,r.note].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
    <IntakeForm saved={id=>{toggle(false);search("");refresh("حُفظ للمراجعة · "+id);}}/>
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={history?secondary:button} onClick={()=>toggle(false)}>بانتظار المراجعة ({rows?.filter(r=>!r.decision).length??0})</button>
        <button type="button" className={history?button:secondary} onClick={()=>toggle(true)}>سجل القرارات</button>
        <button type="button" className={secondary} onClick={()=>refresh("")}>تحديث السجل</button>
      </div>
      <input className={input} type="search" aria-label="بحث في التحصيل" placeholder="ابحث بالمرجع أو الدافع أو المستلم" value={query} onChange={e=>search(e.target.value)}/>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {!rows&&!error && <p>جارٍ تحميل التحصيل…</p>}
      {visible?.length===0 && <p>لا توجد عمليات مطابقة هنا</p>}
      {visible?.map(r=><article className={box} key={r.id}>
        <button type="button" className="w-full text-start" aria-expanded={active===r.id} onClick={()=>select(active===r.id?"":r.id)}>
          <span className="flex flex-wrap justify-between gap-2 font-bold"><span>{r.payer}</span><bdi>{r.amount} {r.currency}</bdi></span>
          <span className="text-sm">{r.day} · {dest[r.destination]} · <bdi>{r.reference}</bdi> · {r.decision?(r.decision.action==="MATCH"?"مطابق":"مرفوض"):"للمراجعة"}</span>
        </button>
        {active===r.id && <Review entry={r} refresh={refresh}/>}
      </article>)}
    </div>
  </section>;
}
