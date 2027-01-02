// Text cells stay literal, including user-provided references beginning with '='.
export async function workbook(report) {
  const XLSX=await import("xlsx");
  const wb=XLSX.utils.book_new();
  function sheet(name,rows){
    const ws=XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"]=rows[0].map(()=>({wch:23}));
    XLSX.utils.book_append_sheet(wb,ws,name);
  }
  function num(v){return v.replace(/\D/g,"").length>15?v:Number(v);}
  sheet("النتيجة",[
    ["الفترة","العملة","الإيراد بعد الاسترداد","المصروف","النتيجة","داخل","خارج","تغير السيولة"],
    ...report.totals.map(t=>[report.period,t.currency,...[t.income,t.expenses,t.net,t.incoming,t.outgoing,t.change].map(num)])
  ]);
  sheet("الميزانية",[
    ["حتى","العملة","الأصول","الالتزامات","حقوق الملكية","النتيجة التراكمية"],
    ...report.statements.map(s=>[report.end,s.currency,...[s.assets,s.liabilities,s.equity,s.result].map(num)])
  ]);
  sheet("ميزان المراجعة",[
    ["حتى","العملة","الحساب","الاسم","مدين","دائن"],
    ...report.statements.flatMap(s=>s.rows.map(r=>[report.end,s.currency,r.code,r.name,num(r.debit),num(r.credit)]))
  ]);
  sheet("أعمار الديون",[
    ["النوع","الحساب","الاسم","العملة","حتى 30 يوماً","31–60","أكثر من 60","بلا تاريخ","الإجمالي","مقدم"],
    ...report.debts.map(a=>[a.type==="supplier"?"مورد":"عميل",a.account,a.party,a.currency,...[a.recent,a.middle,a.old,a.unknown,a.balance,a.advance].map(num)])
  ]);
  sheet("القيود",[
    ["اليوم","المصدر","البيان","العملة","المبلغ","مدين","دائن"],
    ...report.lines.map(l=>[l.day,l.source,l.memo,l.currency,num(l.amount),l.debit,l.credit])
  ]);
  return XLSX.write(wb,{bookType:"xlsx",type:"buffer",compression:true});
}
