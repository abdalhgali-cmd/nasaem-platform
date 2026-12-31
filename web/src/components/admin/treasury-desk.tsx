"use client";
import * as React from "react";
import Link from "next/link";
import { Landmark, ArrowLeftRight } from "lucide-react";
import { adminRequest } from "@/lib/admin-api";
import { useAdminUser } from "./admin-shell";
import { DeskChoices, DeskSearch, deskMatches } from "./desk-controls";
import { btn, cx, Notice } from "./operations/ops-ui";

type Account={code:string;name:string;parent:string;automatic:boolean;currency:string|null;balance:string;value:string;debit:string;credit:string};
type Pending={id:string;direction:"IN"|"OUT";day:string;currency:string;memo:string;amount:string;contra:string};
const names={IN:"إيداع",OUT:"سحب",TRANSFER:"تحويل بين حسابين",ACCOUNT:"إضافة حساب",REVERSE:"عكس قيد"};
type Kind=keyof typeof names;
type Entry={id:string;day:string;actor:string;kind:Kind;reference:string|null;memo:string;reversed:boolean;reversible:boolean;rate:string|null;
  reverses:string|null;journalId:string|null;lines:{code:string;amount:string;value:string}[]};
type Book={chart:Account[];history:Entry[];pending:Pending[];roots:Record<string,string>;debit:string;credit:string};
type Draft={kind:Kind;bank?:string;pending?:Pending;old?:Entry};
const main=cx(btn.base,btn.primary,"min-h-11 px-4 text-sm");
const alt=cx(btn.base,btn.secondary,"min-h-11 px-3 text-sm");
const card="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm [overflow-wrap:anywhere]";
const field="mt-1 block h-11 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-sm font-normal";
function Money({v,c="SDG"}:{v:string;c?:string}) {
  return <bdi dir="ltr" className="font-bold tabular-nums">{v.replace(/\B(?=(\d{3})+\.)/g,",")} {c}</bdi>;
}
function amount(name:string,title:string,initial?:string,locked=false) {
  return <label className="min-w-0">{title}<input name={name} dir="ltr" className={field} required readOnly={locked} defaultValue={initial}
    pattern={name==="rate"?"[0-9]{1,12}([.][0-9]{1,8})?":"[0-9]{1,14}([.][0-9]{1,2})?"} inputMode="decimal"/></label>;
}

export function TreasuryDesk(){
  const user=useAdminUser();
  const manager=user?.role==="SUPER_ADMIN"||user?.role==="ADMIN";
  const [tab,choose]=React.useState("banks");
  const [query,search]=React.useState("");
  const [filter,setFilter]=React.useState("");
  const [book,setBook]=React.useState<Book>();
  const [draft,edit]=React.useState<Draft>();
  const [version,bump]=React.useReducer(n=>n+1,0);
  const [error,fail]=React.useState("");
  const [saved,say]=React.useState("");
  function refresh(){fail("");setBook(undefined);bump();}
  React.useEffect(()=>{
    let live=true;
    adminRequest<{data:Book}>("/finance/treasury").then(r=>{if(live)setBook(r.data);}).catch(e=>{if(live)fail(e.message);});
    return ()=>{live=false;};
  },[version]);
  const banks=book?.chart.filter(a=>a.currency)||[];
  function history(code:string){choose("history");search("");setFilter(code);}
  const lookup=(code:string)=>book?.chart.find(a=>a.code===code);
  return <div className="mx-auto max-w-[1480px] space-y-4 px-4 py-5 sm:px-6">
    <div className="nh-desk-panel flex flex-wrap items-center gap-2 bg-card">
      <DeskChoices label="دفتر البنوك" value={tab} change={t=>{choose(t);search("");setFilter("");}} options={[
        {key:"banks",label:"الحسابات البنكية"},{key:"pending",label:"بانتظار المطابقة",count:book?.pending.length},
        {key:"tree",label:"شجرة الحسابات"},{key:"history",label:"كشف القيود"}]}/>
      <button className={alt} onClick={refresh}>تحديث</button>
      {user?.role!=="EMPLOYEE" && <Link className={alt} href="/admin/oversight">رفع كشف البنك</Link>}
      <Link href="/admin/ledger" className={alt}>الدفتر المالي</Link>
    </div>
    {error?<Notice tone="error">{error}</Notice>:!book && <p role="status">جارٍ تحميل الأرصدة…</p>}
    {saved && <p role="status">{saved}</p>}
    {book && <>
      <div className="flex flex-wrap items-center gap-2">
        {manager && <button className={main} onClick={()=>edit({kind:"ACCOUNT"})}>إضافة حساب</button>}
        {banks.length>1 && <button className={alt} onClick={()=>edit({kind:"TRANSFER"})}><ArrowLeftRight size={17}/>تحويل بين حسابين</button>}
      </div>
      {tab==="banks" && <>
        <p className="text-sm">أرصدة دفترية حسب الحركات المسجلة. سجّل الحركة الموجودة بالدفتر المالي من «بانتظار المطابقة» مرة واحدة. لا تُرسل أوامر للبنك.</p>
        {!banks.length && <p className={card}>لم يُفتح حساب بنكي بعد. يضيف المدير حساباً مستقلاً لكل عملة.</p>}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{banks.map(a=><article className={card} key={a.code}>
          <h2 className="flex items-center gap-2 font-bold"><Landmark className="shrink-0 text-primary"/>{a.name} · {a.code}</h2>
          <p className="text-2xl text-primary"><Money v={a.balance} c={a.currency!}/></p>
          <p className="text-sm text-muted-foreground">القيمة الدفترية <Money v={a.value}/></p>
          <div className="flex flex-wrap gap-2">{(["IN","OUT"] as const).map(kind=><button key={kind} className={alt} onClick={()=>edit({kind,bank:a.code})}>{names[kind]}</button>)}
            <button className={alt} onClick={()=>history(a.code)}>كشف الحساب</button></div>
        </article>)}</div>
      </>}
      {tab==="pending" && <>
        <p>اختر البنك وأدخل مرجع الإشعار بعد مراجعة الكشف. تظهر هنا الحركات البنكية من الإيصالات والاستردادات والمصروفات والتحصيل وسداد الموردين والموظفين. طابق فقط ما ظهر في البنك.</p>
        {!book.pending.length && <p className={card}>لا توجد حركات معلقة.</p>}
        {book.pending.map(p=><article key={p.id} className={card}>
          <h2>{p.day} · {p.memo} · {names[p.direction]} <Money v={p.amount} c={p.currency}/></h2>
          <p className="text-sm">{lookup(p.contra)?.name} · {p.id}</p>
          {banks.some(b=>b.currency===p.currency)?<button className={main} onClick={()=>edit({kind:p.direction,pending:p})}>مطابقة الإشعار</button>:<p>افتح حساباً بعملة {p.currency} أولاً.</p>}
        </article>)}
      </>}
      {tab==="tree" && <>
        <div className={card}><h2 className="font-bold">ميزان حركات دفتر البنوك بالجنيه السوداني</h2>
          <p>مدين <Money v={book.debit}/> · دائن <Money v={book.credit}/> · {book.debit===book.credit?"متوازن":"راجع القيود"}</p></div>
        {Object.entries(book.roots).map(([root,label])=><section key={root} className={card}>
          <h2 className="font-bold text-primary">{root} · {label}</h2>
          {book.chart.filter(a=>a.parent===root).map(a=><button className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 border-t border-border py-2 text-start text-sm" key={a.code} onClick={()=>history(a.code)}>
            <span>{a.code} · {a.name}</span><span>مدين <Money v={a.debit}/> · دائن <Money v={a.credit}/> · الرصيد {a.value.startsWith("-")?"الدائن":"المدين"} <Money v={a.value.replace(/^-/,"")}/></span>
          </button>)}
        </section>)}
      </>}
      {tab==="history" && <>
        {filter && <button className={alt} onClick={()=>setFilter("")}>{lookup(filter)?.name} · عرض كل الحسابات</button>}
        <DeskSearch label="بحث بالمرجع أو رمز الحساب أو البيان" value={query} change={search}/>
        {book.history.filter(e=>(!filter||e.lines.some(l=>l.code===filter)) && deskMatches(query,[e.reference,e.id,e.actor,e.memo,e.day,...e.lines.map(l=>l.code)])).map(e=><article key={e.id} className={card}>
          <h2 className="font-bold">{names[e.kind]} · {e.reference} {e.reversed?"معكوس":""} · {e.memo}</h2>
          <p className="text-sm">{e.day} · {e.actor} · {e.id} {e.reverses && " · عكس "+e.reverses} {e.rate && " · سعر التقييم "+e.rate} {e.journalId && " · قيد الدفتر "+e.journalId}</p>
          {e.lines.map(l=><div key={l.code} className="flex flex-wrap justify-between gap-2 rounded-xl bg-muted p-3 text-sm">
            <span>{l.code} · {lookup(l.code)?.name} {lookup(l.code)?.currency && <Money v={l.amount} c={lookup(l.code)?.currency || ""}/>}</span>
            <span>{l.value.startsWith("-")?"دائن":"مدين"} <Money v={l.value.replace(/^-/,"")}/></span>
          </div>)}
          {manager && e.reversible && <button className={alt} onClick={()=>edit({kind:"REVERSE",old:e})}>عكس قيد</button>}
        </article>)}
      </>}
      {draft && <Voucher book={book} draft={draft} close={()=>edit(undefined)} done={id=>{edit(undefined);say(id.startsWith("pending:")?"بانتظار موافقة مستقلة في الرقابة والتخطيط · "+id.slice(8):"حُفظ القيد "+id);refresh();}}/>}
    </>}
  </div>;
}

function Voucher({book,draft,close,done}:{book:Book;draft:Draft;close:()=>void;done:(id:string)=>void}){
  const {kind,pending,old}=draft;
  const banks=book.chart.filter(a=>a.currency && (!pending || pending.currency===a.currency));
  const [bank,select]=React.useState(draft.bank||banks[0]?.code);
  const [dest,target]=React.useState(banks.find(a=>a.code!==bank)?.code);
  const [currency,setCurrency]=React.useState("SDG");
  const [busy,lock]=React.useState(false);
  const [error,fail]=React.useState("");
  const [clientKey]=React.useState(()=>crypto.randomUUID());
  const ref=React.useRef<HTMLDialogElement>(null);
  React.useEffect(()=>{const el=ref.current;el?.showModal();return ()=>el?.close();},[]);
  const source=banks.find(a=>a.code===bank);
  const to=banks.find(a=>a.code===dest);
  const same=source?.currency===to?.currency;
  const unit=kind==="ACCOUNT"?currency:kind==="IN"?source?.currency:kind==="TRANSFER"&&!same?to?.currency:null;
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const values:Record<string,string>={};
    new FormData(e.currentTarget).forEach((v,k)=>{values[k]=String(v);});
    if(kind==="TRANSFER"&&same)values.received=values.amount;
    if(kind==="ACCOUNT"&&!currency)values.amount="0";
    lock(true);fail("");
    try{
      const r=await adminRequest<{data:{id:string;pending?:boolean}}>("/finance/treasury",{method:"POST",body:JSON.stringify({...values,clientKey,kind,id:old?.id,journalId:pending?.id})});
      done(r.data.pending?"pending:"+ r.data.id:r.data.id);
    }catch(err){fail(err instanceof Error?err.message:"تعذر تسجيل القيد");lock(false);}
  }
  return <dialog ref={ref} aria-labelledby="bank-form" className="m-auto max-h-[90dvh] w-[min(94vw,510px)] overflow-auto rounded-2xl bg-card p-5 text-foreground backdrop:bg-black/50" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <h2 id="bank-form" className="text-lg font-bold">{names[kind]}</h2>
    <form onSubmit={submit}><fieldset disabled={busy} className="mt-4 grid min-w-0 gap-3 text-sm font-bold">
      {kind==="ACCOUNT"?<>
        <label>نوع الحساب<select className={field} value={currency} onChange={e=>setCurrency(e.target.value)}>
          {["SDG","SAR","USD","EGP","AED","OMR"].map(c=><option key={c} value={c}>بنك · {c}</option>)}<option value="">حساب مقابل غير بنكي</option>
        </select></label>
        <p className="font-normal">{currency?"استخدم رمزاً داخلياً يبدأ بـ 11 مثل 1101. لا تدخل رقم الحساب المصرفي.":"أول رقم يحدد المجموعة. 1 أصول، 2 التزامات، 3 ملكية، 4 إيرادات، 5 مصروفات. البادئة 11 للبنوك."}</p>
        <label>رمز الحساب<input className={field} required name="code" pattern="[1-5][0-9]{3,7}" inputMode="numeric"/></label>
        <label>اسم الحساب<input className={field} required name="name" minLength={2} maxLength={70}/></label>
        {currency && <><input type="hidden" name="currency" value={currency}/>{amount("amount","الرصيد الافتتاحي","0")}</>}
      </>:old?<p>{old.memo} · {old.reference} · سيُعكس كامل القيد مع الاحتفاظ بالأصل.</p>:<>
        <label>الحساب البنكي<select className={field} name="bank" value={bank} onChange={e=>{select(e.target.value);target(banks.find(a=>a.code!==e.target.value)?.code);}}>
          {banks.map(a=><option key={a.code} value={a.code}>{a.name} · {a.code} · {a.currency}</option>)}
        </select></label>
        {source && <p>المتاح <Money v={source.balance} c={source.currency!}/></p>}
        {pending && <p>راجع حركة {pending.day} بمبلغ <Money v={pending.amount} c={pending.currency}/> ثم أدخل مبلغ كشف البنك للمطابقة.</p>}
        {amount("amount",pending?"المبلغ في كشف البنك":"المبلغ بعملة الحساب")}
        {kind==="TRANSFER"?<>
          <label>إلى حساب<select className={field} name="to" value={dest} onChange={e=>target(e.target.value)}>
            {banks.filter(a=>a.code!==bank).map(a=><option key={a.code} value={a.code}>{a.name} · {a.code} · {a.currency}</option>)}
          </select></label>
          {!same && amount("received","المبلغ المستلم · "+to?.currency)}
          {amount("fee","رسوم إضافية بعملة المصدر","0")}
        </>:<label>الحساب المقابل<select className={field} name="contra" required defaultValue={pending?.contra||""}>
          <option value="" disabled>اختر الحساب</option>
          {book.chart.filter(a=>!a.currency&&(!!pending||!a.automatic)&&(!pending||a.code===pending.contra)).map(a=><option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
        </select></label>}
        <label>مرجع البنك<input className={field} name="reference" required minLength={2} maxLength={80}/></label>
      </>}
      {unit && unit!=="SDG" && <div key={unit}>{amount("rate","قيمة وحدة "+unit+" بالجنيه السوداني")}</div>}
      <label>{old?"سبب العكس":"البيان"}<input className={field} name="memo" defaultValue={pending?.memo.slice(0,180)} required minLength={2} maxLength={180}/></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className={main}>{busy?"جارٍ التسجيل…":"تسجيل القيد"}</button>
      <button type="button" className={alt} onClick={close}>إلغاء</button>
    </fieldset></form>
  </dialog>;
}
