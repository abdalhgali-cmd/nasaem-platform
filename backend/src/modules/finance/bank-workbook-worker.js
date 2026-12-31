import {parentPort,workerData} from "node:worker_threads";
import {createRequire} from "node:module";
const XLSX=createRequire(import.meta.url)("xlsx");

function extract() {
  const wb=XLSX.read(Buffer.from(workerData),{type:"buffer",cellNF:true,cellFormula:true,cellHTML:false,sheetRows:402});
  if(wb.SheetNames.length!==1)return null;
  const sheet=wb.Sheets[wb.SheetNames[0]];
  const range=XLSX.utils.decode_range(sheet["!fullref"]||sheet["!ref"]);
  if(range.e.r>400||range.e.c>31||sheet["!merges"]?.length)return null;
  const rows=[];
  for(let r=range.s.r;r<=range.e.r;r++){
    const fields=[];
    for(let c=range.s.c;c<=range.e.c;c++){
      const cell=sheet[XLSX.utils.encode_cell({r,c})];
      if(cell?.f||cell?.F||cell?.t==="e")return null;
      let v=String(cell?.v??"");
      if(cell?.t==="n"){
        if(XLSX.SSF.is_date(cell.z||"")){
          const d=XLSX.SSF.parse_date_code(cell.v,{date1904:!!wb.Workbook?.WBProps?.date1904});
          v=[d.y,String(d.m).padStart(2,"0"),String(d.d).padStart(2,"0")].join("-");
        } else if(Math.abs(cell.v)>=1e15)return null;
        else if(/^0+$/.test(cell.z||""))v=cell.w||v;
      }
      if(/[\r\n]/.test(v))return null;
      fields.push('"'+v.replaceAll('"','""')+'"');
    }
    if(fields.some(f=>f!=='""'))rows.push(fields.join(","));
  }
  return rows.join("\n");
}
parentPort.postMessage(extract());
