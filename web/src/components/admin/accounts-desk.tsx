"use client";
import * as React from "react";
import Link from "next/link";
import { adminRequest } from "@/lib/admin-api";
import { useAdminUser } from "./admin-shell";
import { DeskChoices, DeskSearch, deskMatches } from "./desk-controls";
import { btn, cx, Notice } from "./operations/ops-ui";

const labels={SALARY:"استحقاق راتب",BONUS:"عمولة أو حافز",ADVANCE:"صرف سلفة",OFFSET:"خصم من السلفة",WAGES:"صرف مستحقات"};
type Kind=keyof typeof labels;
type Employee={id:string;employeeNo:string;fullName:string;status:string};
type Row={code:string;name:string;debit:string;credit:string};
type Statement={currency:string;rows:Row[];assets:string;liabilities:string;equity:string;result:string;balanced:boolean;debit:string;credit:string};
type Data={today:string;employees:Employee[];notices:string[];statements:Statement[];
  lines:{day:string|null;memo:string;source:string;amount:string;currency:string;debit:string;credit:string}[];
  payroll:({staffId:string;currency:string;due:string;advance:string}&Record<Kind,string>)[];
  payrollHistory:{id:string;day:string;month:string|null;staffId:string;memo:string;kind:Kind;amount:string;currency:string}[]};
const primary=cx(btn.base,btn.primary,"min-h-11 px-4 text-sm");
const secondary=cx(btn.base,btn.secondary,"min-h-11 px-3 text-sm");
const panel="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm [overflow-wrap:anywhere]";
const field="mt-1 block h-11 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-sm font-normal";
function Figures({values,c}:{values:Record<string,string>;c:string}){
  return <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">{Object.entries(values).map(([key,n])=>
    <div key={key} className="min-w-0 rounded-xl bg-muted p-3"><dt className="text-sm">{key}</dt>
      <dd className="font-bold tabular-nums"><bdi dir="ltr">{n.replace(/\B(?=(\d{3})+\.)/g,",")} {c}</bdi></dd></div>)}</dl>;
}
export function AccountsDesk(){
  const user=useAdminUser();
  const manager=user?.role==="ADMIN"||user?.role==="SUPER_ADMIN";
  const [book,set]=React.useState<Data>();
  const [tab,choose]=React.useState("balance");
  const [error,fail]=React.useState("");
  const [query,search]=React.useState("");
  const [filter,select]=React.useState("");
  const [version,reload]=React.useReducer(n=>n+1,0);
  const [dialog,open]=React.useState(false);
  const [message,say]=React.useState("");
  function refresh(){set(undefined);fail("");reload();}
  React.useEffect(()=>{
    let live=true;
    adminRequest<{data:Data}>("/finance/general-ledger").then(r=>{if(live)set(r.data);}).catch(e=>{if(live)fail(e.message);});
    return ()=>{live=false;};
  },[version]);
  const name=(id:string)=>book?.employees.find(e=>e.id===id)?.fullName||"موظف سابق";
  const employee=book?.employees.find(e=>e.id===filter);
  const lines=book?.lines.filter(l=>deskMatches(query,[l.memo,l.source,l.day,l.currency,l.debit,l.credit]))||[];
  const rows=book?.payroll.filter(a=>!filter||a.staffId===filter)||[];
  const history=book?.payrollHistory.filter(e=>!filter||filter===e.staffId)||[];
  const [limit,more]=React.useState(50);
  return <div className="mx-auto max-w-[1480px] space-y-4 px-4 py-5 sm:px-6">
    <div className="nh-desk-panel flex flex-wrap items-center gap-2 bg-card">
      <DeskChoices label="الحسابات" value={tab} change={choose} options={[
        {key:"balance",label:"الميزانية"},{key:"lines",label:"القيود التلقائية"},{key:"staff",label:"الرواتب والسلف"}]}/>
      <Link className={secondary} href="/admin/finance-center">مركز الإدارة المالية</Link>
      <Link className={secondary} href="/admin/ledger">الدفتر المالي</Link>
      <Link className={secondary} href="/admin/treasury">مطابقة البنك</Link>
      <button className={secondary} onClick={refresh}>تحديث</button>
    </div>
    {error?<Notice tone="error">{error}</Notice>:!book && <p role="status">جارٍ تحميل الحسابات…</p>}
    {message && <p role="status">{message}</p>}
    {book && tab==="balance" && <>
      <p>ميزانية تشغيلية تراكمية لكل عملة حسب الأرصدة المدخلة. تظهر المبيعات عند التحصيل بعملة السداد. تشمل حقوق الملكية نتيجة الفترة ومقابل تحويل العملات.</p>
      <p className="text-sm">راجع الأرصدة الافتتاحية والحركات غير المصنفة والمعلّقة قبل الاعتماد. التوازن الحسابي وحده لا يثبت اكتمال البيانات.</p>
      {!!book.notices.length && <details className={panel}><summary className="cursor-pointer font-bold">تحتاج مراجعة ({book.notices.length})</summary>
        {book.notices.map((n,i)=><p key={i}>{n}</p>)}</details>}
      {!book.statements.length && <p className={panel}>لا توجد حركات مسجلة بعد.</p>}
      {book.statements.map(s=><section className={panel} key={s.currency}>
        <h2 className="font-bold">{s.currency} · {s.balanced?"متوازن":"راجع الفرق"}</h2>
        <Figures c={s.currency} values={{الأصول:s.assets,الالتزامات:s.liabilities,"حقوق الملكية":s.equity,"نتيجة النشاط":s.result}}/>
        <details><summary className="cursor-pointer py-3 font-bold">ميزان المراجعة · مدين {s.debit} · دائن {s.credit}</summary>
          {s.rows.map(a=><button className="flex min-h-11 w-full flex-wrap justify-between gap-2 border-t border-border py-3 text-start text-sm" key={a.code}
            onClick={()=>{search(a.code);choose("lines");more(50);}}>
            <span>{a.name} · {a.code}</span><span>مدين {a.debit} · دائن {a.credit}</span>
          </button>)}
        </details>
      </section>)}
    </>}
    {book && tab==="lines" && <>
      <DeskSearch label="بحث بالطلب أو الحساب أو العملة أو التاريخ" value={query} change={v=>{search(v);more(50);}}/>
      <p>القيود النشطة ({lines.length}) · القيود المعكوسة محفوظة في سجل المصدر.</p>
      {lines.slice(0,limit).map((l,i)=>{
        const find=(code:string)=>book.statements.find(s=>s.currency===l.currency)?.rows.find(a=>a.code===code)?.name;
        return <article key={i} className={panel}><h2 className="font-bold">{l.memo} · <bdi>{l.amount} {l.currency}</bdi></h2>
          <p>مدين · {find(l.debit)} ← دائن · {find(l.credit)}</p>
          <p className="text-sm text-muted-foreground">{l.day||"تاريخ غير متوفر"} · {l.source}</p></article>;
      })}
      {limit<lines.length && <button className={secondary} onClick={()=>more(limit+50)}>عرض المزيد</button>}
    </>}
    {book && tab==="staff" && <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1">الموظف<select className={field} value={filter} onChange={e=>select(e.target.value)}>
          <option value="">كل الموظفين</option>{book.employees.map(e=><option key={e.id} value={e.id}>{e.fullName} · {e.employeeNo}</option>)}
        </select></label>
        {manager && <button className={primary} onClick={()=>open(true)} disabled={!employee}>إضافة حركة موظف</button>}
      </div>
      <p className="text-sm">اختر الموظف لمراجعة مستحقاته. تُسجل العمولة بمبلغ معتمد. خصم السلفة يقلل المستحق والسلفة دون سحب نقدي جديد.</p>
      {!rows.length && <p className={panel}>لا توجد مستحقات مسجلة.</p>}
      {rows.map(r=><section key={r.staffId+r.currency} className={panel}>
        <h2 className="font-bold">{name(r.staffId)} · {r.currency}</h2>
        <Figures c={r.currency} values={{الرواتب:r.SALARY,العمولات:r.BONUS,المصروف:r.WAGES,المستحق:r.due,السلف:r.ADVANCE,المخصوم:r.OFFSET,"رصيد السلفة":r.advance}}/>
      </section>)}
      {history.map(e=><article key={e.id} className={panel}><b>{name(e.staffId)} · {labels[e.kind]} · {e.amount} {e.currency}</b>
        <p>{e.day} · {e.month} {e.memo} · {e.id}</p></article>)}
      {dialog && employee && <Pay employee={employee} day={book.today} close={()=>open(false)}
        done={id=>{open(false);say(id.startsWith("pending:")?"بانتظار موافقة مستقلة في الرقابة والتخطيط · "+id.slice(8):"تم تسجيل الحركة "+id);refresh();}}/>}
    </>}
  </div>;
}

function Pay({employee,day,close,done}:{employee:Employee;day:string;close:()=>void;done:(id:string)=>void}){
  const [kind,change]=React.useState<Kind>("SALARY");
  const [key]=React.useState(()=>crypto.randomUUID());
  const [busy,lock]=React.useState(false);
  const [error,fail]=React.useState("");
  const ref=React.useRef<HTMLDialogElement>(null);
  React.useEffect(()=>{const el=ref.current;el?.showModal();return ()=>el?.close();},[]);
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const form:Record<string,string>={};
    new FormData(e.currentTarget).forEach((v,k)=>{form[k]=String(v);});
    lock(true);fail("");
    try{
      const r=await adminRequest<{data:{id:string;pending?:boolean}}>("/finance/journal",{method:"POST",
        body:JSON.stringify({channel:"BOOK",...form,kind,component:employee.id,day,clientKey:key})});
      done(r.data.pending?"pending:"+ r.data.id:r.data.id);
    }catch(err){fail(err instanceof Error?err.message:"تعذر الحفظ");lock(false);}
  }
  return <dialog ref={ref} aria-labelledby="staff-title" className="m-auto max-h-[90dvh] w-[min(94vw,490px)] overflow-auto rounded-2xl bg-card p-5 text-foreground backdrop:bg-black/50" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <h2 className="font-bold" id="staff-title">{employee.fullName} · {day}</h2>
    <form onSubmit={submit}><fieldset className="mt-4 grid min-w-0 gap-3 text-sm font-bold" disabled={busy}>
      <label>نوع الحركة<select className={field} value={kind} onChange={e=>change(e.target.value as Kind)}>
        {Object.entries(labels).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
      {kind==="SALARY" && <label>شهر الراتب<input required className={field} type="month" name="category" defaultValue={day.slice(0,7)} max={day.slice(0,7)}/></label>}
      <label>العملة<select className={field} name="currency">{["SDG","SAR","USD","AED","OMR","EGP"].map(c=><option key={c}>{c}</option>)}</select></label>
      <label>المبلغ<input name="amount" required className={field} inputMode="decimal" pattern="[0-9]{1,14}([.][0-9]{1,2})?"/></label>
      {["WAGES","ADVANCE"].includes(kind) && <label>طريقة الصرف<select className={field} name="channel">
        <option value="BANK">بنك · يحتاج مطابقة</option><option value="CASH">من الصندوق</option></select></label>}
      <label>البيان<input name="memo" required className={field} minLength={2} maxLength={180}/></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className={primary}>اعتماد الحركة</button><button type="button" className={secondary} onClick={close}>إلغاء</button>
    </fieldset></form>
  </dialog>;
}
