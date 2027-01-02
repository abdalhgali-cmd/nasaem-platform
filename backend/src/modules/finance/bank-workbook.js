import {Worker} from "node:worker_threads";
import {requireFinance as check} from "./period.js";

// Parse outside the agency write lock. Only a small, static, single sheet
// of values is supported. Never evaluate formulas or use external links.
export async function readBankWorkbook(base64) {
  const bytes=Buffer.from(base64,"base64");
  check(bytes.length<=524288 && bytes.subarray(0,4).toString("hex")==="504b0304","ملف Excel غير صالح أو كبير",400);
  const end=bytes.lastIndexOf(Buffer.from([0x50,0x4b,5,6]));
  check(end>=0 && end+22<=bytes.length,"كشف Excel غير مكتمل",400);
  let cursor=bytes.readUInt32LE(end+16),size=0;
  const count=bytes.readUInt16LE(end+10);
  check(count>0&&count<=100,"عدد مكونات الملف غير مدعوم",400);
  for(let i=0;i<count;i++){
    check(cursor+46<=end && bytes.readUInt32LE(cursor)===0x02014b50,"ملف Excel غير صالح",400);
    size+=bytes.readUInt32LE(cursor+24);
    check(size<=4194304 && !(bytes.readUInt16LE(cursor+8)&1),"الملف مضغوط بحجم كبير أو محمي",400);
    cursor+=46+bytes.readUInt16LE(cursor+28)+bytes.readUInt16LE(cursor+30)+bytes.readUInt16LE(cursor+32);
  }
  const result=await new Promise(resolve=>{
    const worker=new Worker(new URL("./bank-workbook-worker.js",import.meta.url),{
      workerData:bytes,resourceLimits:{maxOldGenerationSizeMb:96,maxYoungGenerationSizeMb:16}
    });
    const timer=setTimeout(()=>finish(null),5000);
    function finish(value){clearTimeout(timer);resolve(value);void worker.terminate();}
    worker.once("message",finish);
    worker.once("error",()=>finish(null));
    worker.once("exit",()=>{clearTimeout(timer);resolve(null);});
  });
  check(result && result.length<=160000,"استخدم ورقة واحدة بقيم ثابتة دون صيغ وبحد أقصى 400 حركة",400);
  return result;
}
