"use client";

import * as React from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { useAdminUser } from "./admin-shell";
import { DeskChoices, DeskSearch, deskMatches } from "./desk-controls";
import { btn, cx, Notice } from "./operations/ops-ui";

const labels = {
  REFUND_OUT:"تسجيل استرداد نقدي", SALARY:"استحقاق راتب", BONUS:"عمولة أو حافز", ADVANCE:"سلفة موظف", OFFSET:"تسوية سلفة", WAGES:"صرف مستحقات",
  OPEN:"افتتاح الصندوق", CLOSE:"جرد وإقفال", IN:"تغذية نقدية", OUT:"سحب نقدي", RECEIPT:"توريد دفعة معتمدة",
  BILL:"مستحق مورد مستقل", PAY:"سداد مورد", DEBT:"دين عميل مستقل", COLLECT:"تحصيل دين",
  COST:"تكلفة المعاملة", EXPENSE:"مصروف", REVERSE:"عكس قيد",
};
type Kind = keyof typeof labels;
type Account = {type:string; account:string; party:string; currency:string; balance:string; charges:string; paid:string;
  movements:{id:string; day:string|null; memo:string; paid:boolean; amount:string; transactionKey?:string}[]};
type Receipt = {id:string; label:string; amount:string; currency:string};
type Lot = {id:string;account:string;party:string;currency:string;rate:string;remaining:string;gain:string;memo:string};
type Group = {dimension:string;id:string|null;label:string;currency:string;count:number;excluded:number;received:string;refunded:string;cost:string;expenses:string;fx:string;overhead:string;result:string};
type Report = {month:string;undated:number;groups:Group[];balances:{currency:string;cash:string|null;cashDay:string|null;cashClosed:boolean;receivables:string;orderDue:string;advances:string;payables:string}[]};
type Sale = {openRefunds:Receipt[];foreignCosts:Lot[];fx:string;key:string; name:string; label:string; amount:string; currency:string; received:string; refunded:string;
  outstanding:string; issue:string; cost:string; expenses:string; complete:boolean; net:string|null;
  lines:{id:string;label:string;account?:string;party?:string;recorded:boolean}[]; receipts:Receipt[]};
type Box = {currency:string; opening:string; incoming:string; outgoing:string; expected:string; counted:string|null; difference:string|null};
type Entry = {id:string; actor:string; at:string; kind:Kind; party?:string; account?:string; memo:string; active:boolean; amount:string;
  currency:string; channel:string; reference?:string; rate?:string; targetCurrency?:string; reverses?:string};
type Data = {report:Report;today:string;day:string;accounts:Account[];transactions:Sale[];registers:Box[];pending:{day:string;currency:string}[];
  expenses:{direct:boolean;category:string;amount:string;currency:string}[];history:Entry[]};
type Draft = {lot?:Lot;kind:Kind; box?:Box; sale?:Sale; account?:Account; receipt?:Receipt; entry?:Entry; day:string};
const tabs = [
  {key:"cash",label:"الصندوق اليومي"},{key:"suppliers",label:"الموردون"},{key:"debts",label:"المديونيات"},
  {key:"expenses",label:"المصروفات"},{key:"profit",label:"ربح المعاملات"},{key:"history",label:"سجل اليوم"},
  {key:"reports",label:"الأرباح الشهرية"},{key:"position",label:"المركز المالي"},
];
const primary = cx(btn.base,btn.primary,"min-h-11 px-4 text-sm");
const secondary = cx(btn.base,btn.secondary,"min-h-11 px-3 text-sm");
const field = "mt-1 block h-11 w-full min-w-0 rounded-xl border border-border bg-background px-3 font-normal";
const surface = "min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm [overflow-wrap:anywhere]";
function Money({value,c}:{value:string|null;c:string}) {
  return <bdi dir="ltr" className="font-bold tabular-nums">{value===null?"—":value.replace(/\B(?=(\d{3})+\.)/g,",")+" "+c}</bdi>;
}
function Stats({data,c}:{data:Record<string,string|null>;c:string}) {
  return <dl className="grid grid-cols-2 gap-2 md:grid-cols-[repeat(auto-fit,minmax(135px,1fr))]">
    {Object.entries(data).map(([name,value])=><div key={name} className="min-w-0 rounded-xl bg-muted p-3">
      <dt className="mb-1 text-xs text-muted-foreground">{name}</dt><dd><Money value={value} c={c}/></dd>
    </div>)}
  </dl>;
}
function Empty() { return <p className="py-4 text-sm text-muted-foreground">لا توجد سجلات مطابقة.</p>; }

function Monthly({report}:{report:Report}) {
  const [mode,setMode]=React.useState("all");
  const groups=report.groups.filter(g=>g.dimension===mode);
  return <>
    <DeskChoices label="تقسيم النتائج" value={mode} change={setMode} options={[
      {key:"all",label:"الوكالة"},{key:"branch",label:"حسب الفرع"},{key:"staff",label:"حسب الموظف"}
    ]}/>
    <p className="text-sm">يعرض التقرير نتيجة المعاملات حسب شهر آخر تحصيل معتمد، مع أحدث التكاليف والاستردادات وفروق الصرف المرتبطة بها. قد تتغير نتيجة شهر سابق.</p>
    <p className="text-sm">{mode==="all"?"تُخصم المصروفات العامة في شهر تسجيلها لكل عملة على حدة.":"قبل المصروفات العامة. الإسناد حسب الموظف الحالي وفرع الطلب أو فرع الموظف لطلبات الخدمات."}</p>
    {report.undated>0 && <p>معاملات محصّلة بلا تاريخ مستبعدة من جميع الأشهر ({report.undated})</p>}
    {!groups.length && <Empty/>}
    {groups.map(g=><article className={surface} key={JSON.stringify([g.id,g.currency])}>
      <h2 className="font-bold">{mode==="all"?"الوكالة":g.label} · {g.currency} · المعاملات المحتسبة ({g.count})</h2>
      {g.excluded>0 && <p className="font-bold">نتيجة جزئية، استُبعدت {g.excluded} معاملة غير مكتملة أو تحتاج إلى مطابقة.</p>}
      <Stats c={g.currency} data={{المحصّل:g.received,الاسترداد:g.refunded,"تكاليف الموردين":g.cost,"مصروف مباشر":g.expenses,"فرق الصرف":g.fx,
        ...(mode==="all"?{"مصروف عام":g.overhead}:{}),[Number(g.result)<0?"خسارة":"ربح"]:g.result}}/>
    </article>)}
  </>;
}

export function FinanceDesk() {
  const actor=useAdminUser();
  const [section,choose]=React.useState("cash");
  const [query,search]=React.useState("");
  const [data,setData]=React.useState<Data|null>(null);
  const [day,setDay]=React.useState("");
  const [version,reload]=React.useReducer((n:number)=>n+1,0);
  const [error,setError]=React.useState("");
  const [success,setSuccess]=React.useState("");
  const [draft,edit]=React.useState<Draft|null>(null);
  const [loading,setLoading]=React.useState(true);
  React.useEffect(()=>{
    let live=true;
    adminRequest<{data:Data}>("/finance/journal"+(day?"?day="+encodeURIComponent(day):""))
      .then(r=>{if(live)setData(r.data);})
      .catch(e=>{if(live)setError(e.message);})
      .finally(()=>{if(live)setLoading(false);});
    return ()=>{live=false;};
  },[day,version]);
  function refresh(next=day) { setError(""); setLoading(true); setDay(next); reload(); }
  function add(kind:Kind, extra:Partial<Draft>={}) {
    if(data) {setSuccess("");edit({day:data.today,kind,...extra});}
  }
  const manager=actor?.role==="SUPER_ADMIN" || actor?.role==="ADMIN";
  const sales=data?.transactions.filter(s=>deskMatches(query,[s.name,s.key,s.label,...s.lines.map(l=>l.label)]))||[];
  const accounts=data?.accounts.filter(a=>a.type===(section==="suppliers"?"supplier":"customer") && deskMatches(query,[a.account,a.party]))||[];
  const history=data?.history.filter(e=>deskMatches(query,[e.memo,e.actor,e.account,e.party,e.reference,labels[e.kind]]))||[];
  const daily=["cash","expenses","history"].includes(section);
  const due=sales.filter(s=>Number(s.outstanding)>0);
  const cashReceipts=sales.flatMap(s=>s.receipts.map(r=>({s,r})));
  return <div className="mx-auto max-w-[1560px] space-y-4 px-4 py-5 sm:px-6">
    <div className="nh-desk-panel flex flex-wrap gap-2 bg-card">
      <DeskChoices label="دفاتر المالية" value={section} change={v=>{if(day && (section==="reports" || v==="reports"))refresh("");choose(v);search("");}} options={tabs}/>
      {(manager || actor?.role==="ACCOUNTANT") && <Link href="/admin/accounts" className={secondary}>الأستاذ العام والرواتب</Link>}
      <Link href="/admin/treasury" className={secondary}>البنوك وشجرة الحسابات</Link>
      <Link href="/admin/payment-review" className={secondary}>مراجعة الدفعات</Link>
      <Link href="/admin/invoices" className={secondary}>الفواتير والتسويات</Link>
    </div>
    <div className="flex flex-wrap items-end gap-3">
      {daily && <label className="min-w-0 text-sm font-bold">يوم العمل<input type="date" className={field} max={data?.today}
        value={day||data?.today||""} onChange={e=>refresh(e.target.value)}/></label>}
      {section==="reports" && <label className="text-sm font-bold">شهر التحصيل<input type="month" className={field}
        max={data?.today.slice(0,7)} value={(day||data?.today||"").slice(0,7)}
        onChange={e=>refresh(e.target.value?e.target.value+"-01":"")}/></label>}
      {daily && day && <button className={secondary} onClick={()=>refresh("")}>اليوم</button>}
      <button className={secondary} disabled={loading} onClick={()=>refresh()}><RefreshCw/>تحديث</button>
      <span className="text-sm text-muted-foreground">{daily?"الحركات اليومية":section==="reports"?"حسب عملة المعاملة":"الأرصدة الحالية لجميع التواريخ"}</span>
    </div>
    {error && <Notice tone="error">{error}</Notice>}
    {success && <Notice tone="success">{success}</Notice>}
    {loading && <p role="status">جارٍ تحميل الحسابات…</p>}
    {data && !error && !loading && <>
      {section==="reports" && <Monthly report={data.report}/>}
      {section==="position" && <>
        <h2 className="font-bold">المركز المالي الجزئي · الأرصدة الحالية</h2>
        <p>لا يشمل البنوك والأصول الثابتة ورأس المال. متبقي الطلبات منفصل عن الديون المسجلة وقد يتضمن عروضاً لم تُحصّل بعد.</p>
        {!data.report.balances.length && <Empty/>}
        {data.report.balances.map(a=><section key={a.currency} className={surface}>
          <h3 className="font-bold">{a.currency} · {a.cashDay?(a.cashClosed?"آخر جرد فعلي ":"رصيد متوقع ")+a.cashDay:"لا يوجد صندوق مسجل"}</h3>
          <Stats c={a.currency} data={{الصندوق:a.cash,"ديون العملاء":a.receivables,"متبقي الطلبات":a.orderDue,"مقدم للموردين":a.advances,"علينا للموردين":a.payables}}/>
        </section>)}
      </>}
      {!["expenses","reports","position"].includes(section) && <DeskSearch label={section==="cash"?"بحث في الدفعات المعتمدة":section==="history"?"بحث بالموظف أو البيان أو المرجع":"بحث بالاسم أو الرمز أو المرجع"} value={query} change={search}/>}
      {section==="cash" && <>
        <div className="flex flex-wrap gap-2">
          {data.day===data.today && <button className={primary} onClick={()=>add("OPEN")}>افتتاح صندوق عملة</button>}
          {data.pending.filter(p=>p.day!==data.day).map(p=><button key={p.currency} className={secondary} onClick={()=>refresh(p.day)}>مفتوح · {p.currency} · {p.day}</button>)}
        </div>
        {!data.registers.length && <p>لم يُفتح صندوق لهذا اليوم.</p>}
        {data.registers.map(box=><section className={surface} key={box.currency}>
          <h2 className="font-bold">صندوق {box.currency} · {box.counted===null?"مفتوح":"مقفل"}</h2>
          <Stats c={box.currency} data={{الافتتاح:box.opening,المقبوض:box.incoming,المنصرف:box.outgoing,المتوقع:box.expected,الجرد:box.counted,الفرق:box.difference}}/>
          {box.counted===null && <div className="flex flex-wrap gap-2">
            {data.day===data.today && (["IN","OUT","EXPENSE"] as const).map(k=><button key={k} className={secondary} onClick={()=>add(k,{box})}>{labels[k]}</button>)}
            <button className={primary} onClick={()=>add("CLOSE",{box,day:data.day})}>جرد وإقفال</button>
          </div>}
        </section>)}
        {data.day===data.today && <section className={surface}>
          <h2 className="font-bold">دفعات واستردادات بانتظار المطابقة · كل التواريخ</h2>
          <p className="text-sm">ورّد فقط المبالغ المستلمة فعلياً في اليد. التحويل البنكي يبقى خارج الصندوق.</p>
          {!cashReceipts.length && !sales.some(s=>s.openRefunds.length) && <Empty/>}
          {sales.flatMap(s=>s.openRefunds.map(r=><div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3" key={r.id}>
            <span>{s.name} · {r.label}</span><Money value={r.amount} c={r.currency}/>
            <button className={secondary} onClick={()=>add("REFUND_OUT",{sale:s,receipt:r})}>تسجيل استرداد نقدي</button>
          </div>))}
          {cashReceipts.map(({s,r})=><div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3" key={r.id}>
            <span>{s.name} · {r.label}</span><Money value={r.amount} c={r.currency}/>
            <button className={secondary} onClick={()=>add("RECEIPT",{sale:s,receipt:r})}>توريد نقدي</button>
          </div>)}
        </section>}
      </>}
      {(section==="suppliers" || section==="debts") && <>
        <div className="flex flex-wrap gap-2">
          {section==="suppliers"?<>
            <button className={primary} onClick={()=>add("BILL")}>مستحق مورد مستقل</button>
            <button className={secondary} onClick={()=>add("PAY")}>سداد أو دفعة مقدمة</button>
          </>:<button className={primary} onClick={()=>add("DEBT")}>تسجيل دين مستقل</button>}
        </div>
        <p className="text-sm">{section==="suppliers"?"سجّل تكاليف الحجوزات من ربح المعاملات. المستحق المستقل للرصيد السابق أو فاتورة غير مرتبطة بمعاملة.":"سجّل هنا الديون خارج الطلبات فقط. تحصيل الطلبات يتم من مسار الدفع الأصلي."}</p>
        {!accounts.length && <Empty/>}
        {accounts.map(a=><article key={JSON.stringify([a.account,a.currency])} className={surface}>
          <h2 className="font-bold">{a.party} · <bdi>{a.account}</bdi></h2>
          <Stats c={a.currency} data={{المستحق:a.charges,المسدد:a.paid,[Number(a.balance)<0?"رصيد مقدم":a.type==="supplier"?"علينا":"لنا"]:a.balance.replace(/^-/,"")}}/>
          <div className="flex flex-wrap gap-2">
            {a.type==="supplier"?<button className={secondary} onClick={()=>add("PAY",{account:a})}>سداد للمورد</button>:
              Number(a.balance)>0 && <button className={secondary} onClick={()=>add("COLLECT",{account:a})}>تحصيل دين</button>}
            <button className={secondary} onClick={()=>add(a.type==="supplier"?"BILL":"DEBT",{account:a})}>إضافة مستحق مستقل</button>
          </div>
          <details><summary className="cursor-pointer py-2 font-bold">كشف الحساب ({a.movements.length})</summary>
            {a.movements.map(m=><p key={m.id} className="border-t border-border py-3">{m.day||"من بند الطلب"} · {m.memo} · {m.paid?"سداد":"استحقاق"} <Money value={m.amount} c={a.currency}/> {m.transactionKey}</p>)}
          </details>
        </article>)}
        {section==="debts" && <section className={surface}><h2 className="font-bold">متبقي الطلبات والفواتير المعتمدة</h2>
          {!due.length && <Empty/>}
          {due.map(s=><p key={s.key}>{s.name} · {s.label} · <Money value={s.outstanding} c={s.currency}/></p>)}
        </section>}
      </>}
      {section==="expenses" && <section className={surface}>
        {data.day===data.today && <button className={primary} onClick={()=>add("EXPENSE")}>مصروف عام</button>}
        <p>لتحميل مصروف على معاملة بعينها افتح ربح المعاملات. المصروفات العامة لا توزّع تلقائياً.</p>
        {!data.expenses.length && <Empty/>}
        {data.expenses.map(e=><p key={JSON.stringify(e)}>{e.category} · {e.direct?"مباشر":"عام"} · <Money c={e.currency} value={e.amount}/></p>)}
        <button className={secondary} onClick={()=>{choose("history");search("مصروف");}}>تفاصيل المصروفات</button>
      </section>}
      {section==="profit" && <>
        <p className="text-sm">صافي المعاملة = المحصّل المعتمد − المبالغ المستردة − تكلفة الموردين − المصروفات المباشرة + فرق الصرف المحقق. لا يشمل مصاريف الوكالة العامة.</p>
        {!sales.length && <Empty/>}
        {sales.map(s=><article key={s.key} className={surface}>
          <h2 className="font-bold">{s.name} · <bdi>{s.label}</bdi></h2>
          <Stats c={s.currency} data={{السعر:s.amount,المحصّل:s.received,المسترد:s.refunded,"التكلفة المسجلة":s.cost,المصروفات:s.expenses,"فرق الصرف":s.fx,"صافي المعاملة":s.net}}/>
          {s.foreignCosts.map(lot=><div key={lot.id} className="space-y-2 rounded-xl bg-muted p-3">
            <p>{lot.party} · {lot.memo} · سعر التكلفة {lot.rate} · فرق الصرف <Money value={lot.gain} c={s.currency}/></p>
            {Number(lot.remaining)>0 && <button className={secondary} onClick={()=>add("PAY",{sale:s,lot})}>سداد مرتبط بالتكلفة · <Money value={lot.remaining} c={lot.currency}/></button>}
          </div>)}
          {s.issue && <p className="text-sm font-bold text-[var(--nh-warning-ink)]">{s.issue}</p>}
          <div className="flex flex-wrap gap-2">
            {!s.complete && (s.key.startsWith("request:") || s.lines.some(l=>!l.recorded)) &&
              <button className={primary} onClick={()=>add("COST",{sale:s})}>تسجيل تكلفة</button>}
            <button className={secondary} onClick={()=>add("EXPENSE",{sale:s})}>مصروف مباشر</button>
          </div>
        </article>)}
      </>}
      {section==="history" && <>
        {!history.length && <Empty/>}
        {history.map(e=><article key={e.id} className={surface}>
          <h2 className="flex flex-wrap justify-between gap-2 font-bold"><span>{labels[e.kind]} {e.party} {e.account} {e.active||e.reverses?"":"· معكوس"}</span><Money value={e.amount} c={e.currency}/></h2>
          <p>{e.memo} · {e.channel==="CASH"?"نقدي":e.channel==="BANK"?"بنكي":"دفتري"} {e.reference}</p>
          {e.rate && <p>سعر التحويل المثبّت {e.rate} {e.targetCurrency}</p>}
          <p className="text-xs text-muted-foreground">{e.actor} · {new Date(e.at).toLocaleTimeString("ar-SD",{timeZone:"Africa/Khartoum"})} · {e.id} {e.reverses && "← "+e.reverses}</p>
          {manager && data.day===data.today && e.active && !["OPEN","CLOSE"].includes(e.kind) &&
            (e.channel!=="CASH" || data.registers.some(b=>b.currency===e.currency && b.counted===null)) &&
            <button className={secondary} onClick={()=>add("REVERSE",{entry:e})}>عكس القيد</button>}
        </article>)}
      </>}
    </>}
    {draft && data && <PostForm draft={draft} data={data} cancel={()=>edit(null)} done={id=>{
      setSuccess(id.startsWith("pending:")?"بانتظار موافقة مستقلة في الرقابة والتخطيط · "+id.slice(8):"حُفظ القيد رقم "+id);edit(null);refresh();
    }}/>}
  </div>;
}

function PostForm({draft,data,cancel,done}:{draft:Draft;data:Data;cancel:()=>void;done:(id:string)=>void}) {
  const {kind,account,box,sale,receipt,entry,day,lot}=draft;
  const dialog=React.useRef<HTMLDialogElement>(null);
  React.useEffect(()=>{const node=dialog.current;node?.showModal();return ()=>node?.close();},[]);
  const [key]=React.useState(()=>crypto.randomUUID());
  const [busy,setBusy]=React.useState(false);
  const [error,setError]=React.useState("");
  const locked=lot?.currency||box?.currency||account?.currency||entry?.currency||receipt?.currency;
  const [currency,setCurrency]=React.useState(locked||sale?.currency||"SDG");
  const [amount,setAmount]=React.useState(entry?.amount||receipt?.amount||lot?.remaining||"");
  const cost=kind==="COST";
  const lines=cost?sale?.lines.filter(l=>!l.recorded)||[]:[];
  const [component,setComponent]=React.useState(lines[0]?.id||"");
  const supplierLine=lines.find(l=>l.id===component);
  const partyKind=["DEBT","COLLECT"].includes(kind)?"customer":"supplier";
  const [code,setCode]=React.useState("");
  const existing=account||data.accounts.find(a=>a.type===partyKind && a.account===code.trim());
  const partyRequired=["BILL","PAY","DEBT","COLLECT","COST"].includes(kind) && !(cost && amount!=="" && Number(amount)===0);
  const partyCode=lot?.account||account?.account||supplierLine?.account;
  const partyName=lot?.party||supplierLine?.party||existing?.party;
  const methods=["PAY","COLLECT","EXPENSE"].includes(kind);
  const [channel,setChannel]=React.useState(methods?(box?"CASH":"BANK"):["REFUND_OUT","RECEIPT","IN","OUT"].includes(kind)?"CASH":"BOOK");
  const ready=channel!=="CASH"||data.registers.some(b=>b.currency===currency && b.counted===null);
  async function submit(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy || !ready)return;
    const form: Record<string,string>={};
    new FormData(event.currentTarget).forEach((value,name)=>{form[name]=String(value);});
    setBusy(true);setError("");
    try {
      const payload={...form,amount,currency,day,kind,channel,clientKey:key,transactionKey:sale?.key,
        component:lot?.id || receipt?.id || component || (kind==="CLOSE"?box?.expected:undefined),reverses:entry?.id};
      const response=await adminRequest<{data:{id:string;pending?:boolean}}>("/finance/journal",{method:"POST",body:JSON.stringify(payload)});
      done(response.data.pending?"pending:"+ response.data.id:response.data.id);
    } catch(e) {setError(e instanceof Error?e.message:"تعذر الحفظ");setBusy(false);}
  }
  return <dialog ref={dialog} aria-labelledby="post-title" onCancel={e=>{e.preventDefault();if(!busy)cancel();}}
    className="m-auto max-h-[90dvh] w-[min(94vw,560px)] overflow-auto rounded-2xl border border-border bg-card p-5 text-foreground backdrop:bg-black/50">
    <form onSubmit={submit}>
      <h2 id="post-title" className="text-lg font-bold">{labels[kind]} · {day}</h2>
      <fieldset className="mt-4 grid min-w-0 gap-3 text-sm font-bold" disabled={busy}>
        {sale && <p className="break-words">{sale.name} · {sale.label}</p>}
        {lot && <p>أدخل سعر الصرف عند السداد. المتبقي هنا يخص هذه التكلفة فقط. راجع كشف المورد لتجنب تكرار دفعة مستقلة سابقة.</p>}
        {entry && <p>{entry.memo} · {entry.party} · {entry.id}</p>}
        {box && kind==="CLOSE" && <p>المتوقع <Money value={box.expected} c={currency}/> · الإقفال يمنع أي حركة نقدية إضافية لهذا اليوم.</p>}
        {lines.length>0 && <label>البند<select className={field} value={component} onChange={e=>setComponent(e.target.value)}>
          {lines.map((line,i)=><option key={line.id} value={line.id}>{i+1} · {line.label} · {line.account}</option>)}
        </select></label>}
        <div className="grid grid-cols-[minmax(0,1fr)_100px] gap-2">
          <label>{kind==="CLOSE"?"الجرد الفعلي":"المبلغ"}<input className={field} dir="ltr" inputMode="decimal" required pattern="[0-9]{1,14}([.][0-9]{1,2})?" value={amount} readOnly={!!(entry||receipt)} onChange={e=>setAmount(e.target.value)}/></label>
          <label>العملة<select className={field} value={currency} disabled={!!locked} onChange={e=>setCurrency(e.target.value)}>
            {[...new Set(["SDG","SAR","USD","EGP","AED","OMR",currency,...data.transactions.map(s=>s.currency)])].map(c=><option key={c}>{c}</option>)}
          </select></label>
        </div>
        {sale && !receipt && currency!==sale.currency && <label>قيمة وحدة {currency} بعملة {sale.currency}
          <input key={currency} name="rate" dir="ltr" className={field} required inputMode="decimal" pattern="[0-9]{1,12}([.][0-9]{1,8})?"/>
        </label>}
        {partyRequired && <>
          <label>رمز {partyKind==="customer"?"العميل":"المورد"}
            <input required name="account" maxLength={80} list="accounts" className={field} value={partyCode||code} readOnly={!!partyCode} onChange={e=>setCode(e.target.value)}/>
            <datalist id="accounts">{data.accounts.filter(a=>a.type===partyKind).map(a=><option key={JSON.stringify([a.account,a.currency])} value={a.account}>{a.party}</option>)}</datalist>
          </label>
          <label>اسم صاحب الحساب<input className={field} required maxLength={100} key={partyName||"new"} name="party" readOnly={!!partyName} defaultValue={partyName}/></label>
        </>}
        {cost && !lines.length && <label>حالة التكلفة<select name="category" className={field}>
          <option value="FINAL">اكتملت جميع التكاليف</option><option value="PART">هناك تكاليف أخرى لهذا الطلب</option>
        </select></label>}
        {kind==="EXPENSE" && <label>التصنيف<input className={field} name="category" required maxLength={70} placeholder="نقل، إيجار، اتصالات…"/></label>}
        {methods && <label>وسيلة الحركة<select className={field} value={channel} onChange={e=>setChannel(e.target.value)}>
          <option value="BANK">تحويل بنكي</option><option value="CASH">نقداً من الصندوق أو إليه</option>
        </select></label>}
        {!ready && <p role="alert">افتح صندوق هذه العملة أولاً.</p>}
        {kind==="PAY" && <p>أي سداد يتجاوز المستحق يُسجّل دفعة مقدمة.</p>}
        {kind==="RECEIPT" && <p>تأكد من استلام النقد فعلياً. لا تورّد تحويلًا بنكيًا.</p>}
        <label>{kind==="REVERSE"?"سبب العكس":"البيان والمرجع"}<input className={field} required minLength={2} maxLength={220} name="memo"/></label>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primary} disabled={!ready}>{busy?"جارٍ الحفظ…":"تأكيد "+labels[kind]}</button>
          <button type="button" className={secondary} onClick={cancel}>إلغاء</button>
        </div>
      </fieldset>
    </form>
  </dialog>;
}
