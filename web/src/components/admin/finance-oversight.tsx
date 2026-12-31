"use client";
import * as React from "react";
import Link from "next/link";
import { adminRequest } from "@/lib/admin-api";
import { useAdminUser } from "./admin-shell";
import { DeskChoices } from "./desk-controls";
import { btn,cx,Notice } from "./operations/ops-ui";

type Fields=Record<string,string>;
type Match={reference:string;currency:string;amount:string;direction:string;day:string;status:string;entry?:string;pending?:string};
type Preview={bank:string;rows:Match[];revision:string;archived?:boolean;missing?:Match[];summary?:{start:string;end:string;currency:string;bookOpening:string;bookClosing:string;income:string;out:string;opening:string|null;closing:string|null;difference:string|null;arithmetic:string|null;balanced:boolean}};
type Request={id:string;body:Fields;amount:string;currency:string;creator:string;day:string;canCancel:boolean;canReview:boolean;superOnly:boolean;reviewer?:string;decision?:string;comment?:string};
type Data={today:string;queue:Request[];accounts:{code:string;name:string;currency:string|null}[];warnings:string[];
  policies:Fields[];limits:Fields[];partners:Fields[];assets:Fields[];flows:Fields[];budgets:Fields[];forecast:Fields[];
  valuation:Fields[];combined:Fields|null;log:{kind:string;day:string;actor:string;scope:string;details:Fields}[]};
const endpoint="/finance/oversight";
const main=cx(btn.base,btn.primary,"min-h-11 px-4 text-sm");
const alt=cx(btn.base,btn.secondary,"min-h-11 px-3 text-sm");
const panel="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm [overflow-wrap:anywhere]";
const grid="grid min-w-0 gap-3 text-sm font-bold sm:grid-cols-2 lg:grid-cols-3";
const field="mt-1 block h-11 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-sm font-normal";
const kinds:Fields={LIMIT:"حد الاعتماد",CLASS:"تصنيف تدفق",FX:"سعر التقييم",BUDGET:"موازنة",SUPPLIER:"حد المورد",ASSET:"تسجيل أصل",DEPRECIATE:"إهلاك",LEVY:"استحقاق",PARTNER:"شريك",ALLOCATE:"توزيع أرباح",YEAR:"إقفال سنوي",IMPORT:"كشف بنك",IN:"إيداع",OUT:"سحب",TRANSFER:"تحويل",ACCOUNT:"حساب",PAY:"سداد",COST:"تكلفة",EXPENSE:"مصروف",WAGES:"صرف مستحقات",SALARY:"راتب",ADVANCE:"سلفة",BONUS:"عمولة",REVERSE:"عكس قيد",ADJUST:"تسوية",OPEN:"افتتاح",CLOSE:"جرد",DEBT:"دين",COLLECT:"تحصيل",BILL:"مستحق",RECEIPT:"توريد",REFUND_OUT:"استرداد",OFFSET:"خصم سلفة"};
const statuses:Fields={MISSING:"غائبة من الكشف",MATCH:"مطابق للدفتر",DUPLICATE:"مكرر",CONFLICT:"اختلاف",UNKNOWN:"غير موجود",PROPOSED:"إيصال يحتاج اعتماداً"};
function input(name:string,label:string,type="text",initial?:string){
  return <label className="min-w-0">{label}<input className={field} required name={name} defaultValue={initial}
    type={type==="decimal"?"text":type} inputMode={type==="decimal"?"decimal":undefined} maxLength={140}/></label>;
}
function select(name:string,label:string,options:Fields){
  return <label className="min-w-0">{label}<select required name={name} className={field} defaultValue="">
    <option value="" disabled>اختر</option>{Object.entries(options).map(([k,v])=><option key={k} value={k}>{v}</option>)}
  </select></label>;
}
function cards(rows:Fields[],labels:Fields){
  return <div className="grid min-w-0 gap-3 xl:grid-cols-2">{rows.map((r,i)=><dl className={panel} key={i}>
    {Object.entries(labels).map(([k,v])=><div className="flex flex-wrap justify-between gap-2 border-b border-border pb-1 text-sm" key={k}>
      <dt>{v}</dt><dd className="font-bold tabular-nums"><bdi>{r[k]}</bdi></dd>
    </div>)}</dl>)}</div>;
}
const currency=select("currency","العملة",{SDG:"جنيه سوداني",SAR:"ريال سعودي",USD:"دولار",EGP:"جنيه مصري",AED:"درهم",OMR:"ريال عماني"});
const amount=input("amount","المبلغ","decimal");
function statementTable(rows:Match[]){
  return <div className="max-h-96 space-y-2 overflow-auto">{rows.map((r,i)=>
    <p key={i} className="border-b border-border py-2 text-sm"><b>{statuses[r.status]}</b> · {r.day} · {r.reference} · {r.direction==="IN"?"وارد":"صادر"} {r.amount} {r.currency} {r.entry||r.pending}</p>)}</div>;
}
function statementSummary(p:Preview){
  const s=p.summary;
  return <>
    {s&&<section className={panel}>
      <b>{p.bank} · {s.start} — {s.end} · {s.currency}</b>
      <p>{s.balanced?"تطابقت الأرصدة والحركات":s.opening===null?"لم تُفحص الأرصدة. أدخل رصيدي الكشف للتحقق.":"تحتاج التسوية إلى مراجعة"}</p>
      <p>وارد الكشف {s.income} · الصادر {s.out}</p>
      <p>أول الفترة · الدفتر {s.bookOpening} · الكشف {s.opening??"—"}</p>
      <p>آخر الفترة · الدفتر {s.bookClosing} · الكشف {s.closing??"—"}</p>
      {s.difference!==null&&<p>فرق الإقفال (الكشف ناقص الدفتر) {s.difference} · فرق جمع الكشف {s.arithmetic}</p>}
      {!!p.missing?.length&&<><strong>حركات بالدفتر غائبة من الكشف ({p.missing.length})</strong>{statementTable(p.missing)}</>}
    </section>}
    {statementTable(p.rows)}
  </>;
}
export function FinanceOversight(){
  const user=useAdminUser();
  const manager=user?.role==="SUPER_ADMIN"||user?.role==="ADMIN";
  const [data,setData]=React.useState<Data>();
  const [tab,choose]=React.useState("review");
  const [busy,lock]=React.useState(false);
  const [error,fail]=React.useState("");
  const [message,say]=React.useState("");
  const [version,reload]=React.useReducer(n=>n+1,0);
  const [preview,show]=React.useState<Preview>();
  const [upload,file]=React.useState<Fields>({});
  const [filename,setFilename]=React.useState("");
  const [bounds,setBounds]=React.useState<Fields>({});
  function resetStatement(){show(undefined);file({});setFilename("");setBounds({});}
  const [bank,bankCode]=React.useState("");
  const statement:Fields={kind:"IMPORT",bank,...upload,...Object.fromEntries(Object.entries(bounds).filter(([,v])=>v))};
  React.useEffect(()=>{
    let live=true;
    adminRequest<{data:Data}>(endpoint).then(r=>{if(live)setData(r.data);}).catch(e=>{if(live)fail(e.message);});
    return ()=>{live=false;};
  },[version]);
  async function post(payload:Fields){
    if(busy)return;
    lock(true);fail("");say("");
    try{
      const result=await adminRequest<{data:Preview&{pending?:boolean}}>(endpoint,{method:"POST",body:JSON.stringify(payload)});
      if(result.data.rows){show(result.data);return;}
      say(result.data.pending?"أُرسلت للمراجعة ولم تُرحّل بعد":"تم التسجيل");
      setData(undefined);resetStatement();bankCode("");reload();
    }catch(e){fail(e instanceof Error?e.message:"تعذر الحفظ");}
    finally{lock(false);window.scrollTo(0,0);}
  }
  function submit(e:React.FormEvent<HTMLFormElement>,kind:string,extra:Fields={}){
    e.preventDefault();
    const values:Fields={};
    new FormData(e.currentTarget).forEach((v,k)=>{values[k]=String(v);});
    void post({...values,...extra,kind});
  }
  function form(kind:string,body:React.ReactNode,action:string,hint:string,extra:Fields={}){
    if(!manager)return null;
    return <form className={panel} onSubmit={e=>submit(e,kind,extra)}>
      <h2 className="font-bold">{kinds[kind]}</h2><p className="text-sm">{hint}</p>
      <fieldset disabled={busy} className={grid}>{body}<button type="submit" className={main}>{action}</button></fieldset>
    </form>;
  }
  function accounts(prefix:string,other:Fields={}){
    return select("account","الحساب",Object.fromEntries([
      ...(data?.accounts||[]).filter(a=>!a.currency&&a.code.startsWith(prefix)&&!["1200","2100"].includes(a.code)).map(a=>[a.code,a.code+" · "+a.name]),
      ...Object.entries(other)
    ]));
  }
  const month=data?.today.slice(0,7);
  const year=input("year","السنة المنتهية مثل 2025","number");
  const queue=data?.queue.filter(r=>!r.decision)||[];
  const tabs=[["review","الموافقات"],["bank","كشوف البنوك"],["cash","السيولة والتقييم"],["plan","الموازنة والموردون"],["assets","الأصول"],["partners","الشركاء"],["levy","الضرائب والزكاة"],["year","الإقفال السنوي"],["history","السجل"]];
  return <div className="mx-auto max-w-[1480px] space-y-4 px-4 py-5 sm:px-6">
    <div className="nh-desk-panel space-y-3 bg-card">
      <DeskChoices label="الرقابة" value={tab} change={choose} options={tabs.map(([key,label])=>({key,label,count:key==="review"?queue.length:undefined}))}/>
      <div className="flex flex-wrap gap-2">
        <Link href="/admin/finance-center" className={alt}>مركز الإدارة المالية</Link>
        <Link href="/admin/treasury" className={alt}>البنوك والحسابات</Link>
        <button className={alt} disabled={busy} onClick={()=>{fail("");show(undefined);setData(undefined);reload();}}>تحديث</button>
      </div>
    </div>
    {error&&<Notice tone="error">{error}</Notice>}
    {message&&<p role="status">{message}</p>}
    {!data&&!error&&<p>جارٍ تحميل البيانات…</p>}
    {data&&<>
      {!!data.warnings.length&&<details className={panel}><summary>تنبيهات ({data.warnings.length})</summary>{data.warnings.map((s,i)=><p key={i}>{s}</p>)}</details>}
      {tab==="review"&&<>
        <p>المبالغ من حد المراجعة تحتاج مديراً آخر، وفوق السقف تحتاج المدير الأعلى. العملة بلا سياسة تستمر بصلاحياتها الحالية.</p>
        {!queue.length&&<p className={panel}>لا توجد طلبات معلقة متاحة لك.</p>}
        {queue.map(r=><article className={panel} key={r.id}>
          <h2 className="font-bold">{kinds[r.body.kind]||r.body.kind} · {r.amount} {r.currency} · {r.creator}</h2>
          <p>{r.day} · {r.body.memo} · {r.id}</p>
          <dl className={grid}>{Object.entries(r.body).filter(([k])=>!["clientKey","memo","kind"].includes(k)).map(([k,v])=>
            <div key={k}><dt className="text-muted-foreground">{({bank:"البنك",to:"إلى",reference:"المرجع",amount:"المبلغ",rate:"السعر",received:"المستلم",fee:"الرسم",party:"صاحب الحساب",account:"الحساب",channel:"القناة",currency:"العملة",category:"التصنيف",component:"المرجع المرتبط",transactionKey:"المعاملة"} as Fields)[k]||k}</dt><dd>{v}</dd></div>)}</dl>
          {r.canReview?<form onSubmit={e=>submit(e,"DECISION",{id:r.id})}><fieldset className={grid} disabled={busy}>
            {select("decision","القرار",{APPROVE:"اعتماد وترحيل",DECLINE:"رفض"})}{input("memo","سبب القرار")}<button className={main}>تسجيل القرار</button>
          </fieldset></form>:<p>{r.superOnly?"بانتظار مدير أعلى مستقل":"بانتظار مراجع مستقل"}</p>}
          {r.canCancel&&<form onSubmit={e=>submit(e,"DECISION",{id:r.id,decision:"CANCEL"})}>
            <fieldset disabled={busy} className={grid}>{input("memo","سبب سحب الطلب")}<button className={alt}>سحب الطلب المعلّق</button></fieldset>
          </form>}
        </article>)}
        {cards(data.policies,{currency:"العملة",threshold:"حد المراجعة",ceiling:"سقف المدير"})}
        {user?.role==="SUPER_ADMIN"&&form("LIMIT",<>{currency}{input("threshold","بدء المراجعة من","decimal")}{input("ceiling","سقف المدير","decimal")}</>,"تفعيل السياسة","مرة لكل عملة. صفر يفرض المراجعة من أول مبلغ. تأكد من وجود مراجع مستقل، ولا تعتمد طلبك بنفسك.")}
      </>}
      {tab==="bank"&&<section className={panel}>
        <h2 className="font-bold">مطابقة كشف بنكك أو فوري أو أي حساب بالدفتر</h2>
        <p>ارفع Excel بصيغة XLSX بورقة واحدة دون صيغ حتى 512 كيلوبايت أو CSV بترميز UTF-8 أو ملفاً مفصولاً بعلامة الجدولة. استخدم التاريخ YYYY-MM-DD والمرجع والمبلغ الموجب للوارد والسالب للصادر، أو عمودي مدين ودائن. حتى 400 حركة.</p>
        <a className={alt} download="statement.csv" href={"data:text/csv;charset=utf-8,"+encodeURIComponent("\uFEFFالتاريخ,المرجع,مدين,دائن,العملة\r\n")}>قالب الكشف</a>
        <label className="block">البنك<select className={field} value={bank} disabled={busy} onChange={e=>{bankCode(e.target.value);resetStatement();}}>
          <option value="">اختر الحساب</option>{data.accounts.filter(a=>a.currency).map(a=><option key={a.code} value={a.code}>{a.code} · {a.name} · {a.currency}</option>)}
        </select></label>
        <fieldset disabled={busy} className={grid}>
          <legend>اختياري · الفترة الافتراضية من أول حركة لآخر حركة في الكشف. أدخل الرصيدين معاً.</legend>
          {Object.entries({start:"من تاريخ",end:"إلى تاريخ",opening:"رصيد أول الفترة",closing:"رصيد آخر الفترة"}).map(([k,label])=>
            <label key={k}>{label}<input className={field} type={k==="start"||k==="end"?"date":"text"}
              value={bounds[k]??""} onChange={e=>{setBounds({...bounds,[k]:e.target.value});show(undefined);}}/></label>)}
        </fieldset>
        <input type="file" disabled={busy} aria-label="ملف الكشف" className="w-full" accept=".csv,.tsv,.txt,.xlsx" onChange={async e=>{
          const f=e.target.files?.[0];e.target.value="";file({});setFilename("");show(undefined);fail("");say("");
          if(!f)return;
          const excel=f.name.toLowerCase().endsWith(".xlsx");
          if(f.size>(excel?524288:65000))return fail("الحد الأقصى 512 كيلوبايت لملف Excel و65 كيلوبايت للنص");
          lock(true);
          try{
            if(excel){
              const bytes=new Uint8Array(await f.arrayBuffer());
              let binary="";
              for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
              file({xlsx:btoa(binary)});
            }else file({csv:await f.text()});
            setFilename(f.name);
          }catch{fail("تعذرت قراءة الكشف");}finally{lock(false);}
        }}/>
        {filename&&<p className="break-all">الكشف المختار · {filename}</p>}
        <button className={main} disabled={!bank||!filename||busy} onClick={()=>post(statement)}>معاينة المطابقات</button>
        {preview&&<>
          <p>الحفظ يوثّق المطابقات ولا ينشئ دفعات. راجع البنك والإيصال قبل اعتماد كل اقتراح على حدة، ثم أعد المعاينة.</p>
          {statementSummary(preview)}
          {preview.archived&&<p>هذه التسوية محفوظة مسبقاً</p>}
          {preview.rows.filter(r=>r.status==="PROPOSED").map(r=><form className={panel} key={r.reference} onSubmit={e=>submit(e,"IMPORT",{...statement,revision:preview.revision,proposed:r.reference})}>
            <p>اقتراح ربط {r.reference} · {r.amount} {r.currency} · {r.pending}</p>
            {r.currency!=="SDG"&&r.direction==="IN"&&input("rate","سعر التقييم بالجنيه","decimal")}
            <button type="submit" className={alt} disabled={busy}>تسجيل المطابقة في البنك المحدد</button>
          </form>)}
          <button className={main} disabled={busy||preview.archived||(!preview.summary?.balanced&&!preview.rows.some(r=>r.status==="MATCH"))} onClick={()=>post({...statement,revision:preview.revision})}>حفظ نتيجة الكشف</button>
        </>}
      </section>}
      {tab==="cash"&&<>
        <p>صافي حركة آخر ٣٠ يوماً. التوقع يضيف صافي التشغيل السابق إلى رصيد اليوم لتقدير الثلاثين يوماً المقبلة، ولا يشمل الحجوزات المستقبلية.</p>
        {cards(data.forecast,{currency:"العملة",current:"السيولة الحالية",projected:"التوقع"})}
        {cards(data.flows,{currency:"العملة",operating:"تشغيل",investing:"استثمار",financing:"تمويل",other:"أخرى وافتتاح"})}
        {form("CLASS",<>{accounts("")}{select("category","التدفق",{operating:"تشغيل",investing:"استثمار",financing:"تمويل"})}</>,"تثبيت التصنيف","خصّص تصنيف الحساب المقابل لحركة البنك، مرة واحدة.")}
        <h2 className="font-bold">التقييم الإداري بالجنيه السوداني</h2>
        {data.combined?cards([data.combined],{assets:"الأصول",liabilities:"الالتزامات",equity:"حقوق الملكية",result:"نتيجة النشاط",bankDifference:"فرق تقييم البنوك غير المحقق"}):<p>يلزم وجود أرصدة وسعر لكل عملة قبل الجمع.</p>}
        {cards(data.valuation,{currency:"العملة",rate:"سعر الوحدة",bankDifference:"فرق البنوك بالجنيه"})}
        {form("FX",<>{currency}{input("rate","قيمة الوحدة بالجنيه","decimal")}</>,"حفظ سعر اليوم","آخر تقييم مسجل لكل عملة. لا يغير سعر العميل ولا ينشئ ربحاً محققاً.")}
      </>}
      {tab==="plan"&&<>
        {cards(data.budgets,{month:"الشهر",currency:"العملة",account:"الحساب",amount:"المخصص",actual:"الفعلي",remaining:"المتبقي"})}
        {form("BUDGET",<>{currency}{input("month","الشهر","month",month)}{accounts("5",{"5.depr":"الإهلاك","5.wages":"الأجور","5.tax":"الضريبة","5.zakat":"الزكاة","5.cost":"تكلفة الخدمات"})}{amount}</>,"تحديد الموازنة","بند واحد لكل حساب وعملة وشهر. تجاوز المخصص يطلق تنبيهاً.")}
        {cards(data.limits,{account:"المورد",currency:"العملة",amount:"السقف",balance:"الرصيد",days:"أيام المهلة",overdue:"متجاوز المهلة"})}
        {form("SUPPLIER",<>{currency}<label>رمز المورد<input name="account" required className={field}/></label>{input("amount","سقف المديونية","decimal")}{input("days","المهلة بالأيام","number")}</>,"اعتماد الحد","ينطبق على المستحقات والتكاليف الجديدة المسجلة في الدفتر. تُسوّى الأقدم أولاً.")}
      </>}
      {tab==="assets"&&<>
        {form("ASSET",<>{input("reference","رمز الأصل")}{input("memo","اسم الأصل")}{accounts("1")}{currency}{input("amount","تكلفة الشراء","decimal")}{input("residual","القيمة المتبقية","decimal","0")}{input("start","بدء الاستخدام","month",month)}{input("months","العمر بالأشهر","number")}</>,"تسجيل الأصل","سجّل شراء الأصل أولاً كصرف مقابل حساب أصل مخصص. الإهلاك قسط ثابت من شهر البدء.")}
        {data.assets.map(a=><article className={panel} key={a.key}><h3 className="font-bold">{a.memo} · {a.currency}</h3>
          <p>التكلفة {a.amount} · المجمع {a.posted} · الدفترية {a.remaining} · المستحق {a.due}</p>
          {manager&&Number(a.due)>0&&<button className={main} disabled={busy} onClick={()=>post({kind:"DEPRECIATE",asset:a.key,expected:a.due})}>ترحيل الإهلاك المستحق</button>}
        </article>)}
      </>}
      {tab==="partners"&&<>
        {cards(data.partners,{memo:"الشريك",currency:"العملة",account:"الحساب",share:"نسبة الأرباح",capital:"صافي رأس المال بعد المسحوبات",distributed:"الأرباح المخصصة"})}
        {form("PARTNER",<>{input("memo","اسم الشريك")}{accounts("3")}{currency}{input("share","نسبة الأرباح %","decimal")}</>,"ربط الشريك","أنشئ حساب ملكية مستقلاً لكل شريك وعملة. استخدمه في إيداع رأس المال أو السحب البنكي.")}
        {form("ALLOCATE",<>{year}{currency}{select("account","الشريك",Object.fromEntries(data.partners.map(p=>[p.account,p.memo+" · "+p.currency])))}</>,"إثبات استحقاق الشريك","يخصص الربح حسب النسبة المثبتة مرة واحدة من سنة مقفلة، دون تحويل أموال.")}
      </>}
      {tab==="levy"&&form("LEVY",<>{select("type","نوع المخصص",{tax:"ضريبة",zakat:"زكاة"})}{currency}{input("period","الفترة","month",month)}{input("base","الوعاء المعتمد","decimal")}{input("rate","النسبة %","decimal")}{input("memo","مرجع اعتماد المحاسب")}</>,"إثبات المخصص","الوعاء والنسبة يحددهما المحاسب. يُسجل القيد اليوم، ولا يُقدّم إقرار أو يُنفذ دفع.")}
      {!manager&&["year","levy"].includes(tab)&&<p>الإجراء للمدير فقط. تظهر الحركات المعتمدة في السجل.</p>}
      {tab==="year"&&form("YEAR",<>{year}{input("memo","مرجع المراجعة")}<label><input type="checkbox" required/> راجعت الأرصدة والأشهر المقفلة</label></>,"إقفال السنة وترحيل النتيجة","أقفل أشهر النشاط أولاً من مركز الإدارة المالية. تظهر أرصدة الافتتاح بالسجل وتُرحّل النتيجة للأرباح المرحلة في أول السنة التالية.")}
      {tab==="history"&&<>
        {data.queue.filter(r=>r.decision).map(r=><article className={panel} key={r.id}>{r.creator} · {kinds[r.body.kind]} · {r.amount} {r.currency} · {r.reviewer} · {r.decision==="APPROVE"?"معتمد":r.decision==="CANCEL"?"سُحب":"مرفوض"} · {r.comment}</article>)}
        {data.log.map((r,i)=><details key={i} className={panel}><summary className="cursor-pointer">{r.day} · {kinds[r.kind]} · {r.actor}</summary>
          {r.kind==="IMPORT"?statementSummary(r.details as unknown as Preview):Array.isArray(r.details)?cards(r.details,{currency:"العملة",assets:"الأصول",liabilities:"الالتزامات",equity:"حقوق الملكية",retained:"المرحّل"}):
          <p>{Object.values(r.details).join(" · ")}</p>}
        </details>)}
      </>}
    </>}
  </div>;
}
