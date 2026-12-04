// Read-only targeted COPY-dump inspection. No SQL execution, no credentials output.
const fs=require('node:fs'),path=require('node:path');
const [dir,id]=process.argv.slice(2);
if(!dir||!/^[a-f0-9-]{36}$/.test(id||''))throw Error('Supply backup directory and payment UUID');
const text=fs.readFileSync(path.join(dir,'data.sql'),'utf8').replaceAll('\r','');
function rows(table){const m=[...text.matchAll(/^COPY "public"\."([^"]+)" \(([^\n]+)\) FROM stdin;\n([\s\S]*?)^\\\.\n/gm)].find(x=>x[1]===table);if(!m)return [];const keys=m[2].split(', ').map(x=>x.replaceAll('"',''));return m[3].trimEnd().split('\n').filter(Boolean).map(line=>Object.fromEntries(line.split('\t').map((v,i)=>[keys[i],v==='\\N'?null:v])));}
const payments=rows('payments'),payment=payments.find(p=>p.id===id);if(!payment)throw Error('Payment absent');
const pick=(row,fields)=>Object.fromEntries(fields.map(k=>[k,row[k]]));
const relatedPayments=payments.filter(p=>p.party_id===payment.party_id&&p.shop_id===payment.shop_id);
const bills=rows('party_bills').filter(b=>b.party_id===payment.party_id&&b.shop_id===payment.shop_id);
const billIds=new Set(bills.map(b=>b.id)),paymentIds=new Set(relatedPayments.map(p=>p.id));
console.log(JSON.stringify({payment:pick(payment,['id','payment_no','amount','status','business_date','created_at']),
 bills:bills.map(b=>pick(b,['id','amount','direction','status','source_table','source_id','business_date','created_at'])),
 payments:relatedPayments.map(p=>pick(p,['id','payment_no','amount','direction','status','business_date'])),
 allocations:rows('payment_allocations').filter(a=>paymentIds.has(a.payment_id)).map(a=>pick(a,['id','payment_id','bill_id','amount','created_at'])),
 offsets:rows('party_bill_offsets').filter(o=>billIds.has(o.source_bill_id)||billIds.has(o.target_bill_id)).map(o=>pick(o,['source_bill_id','target_bill_id','amount','created_at']))},null,2));
