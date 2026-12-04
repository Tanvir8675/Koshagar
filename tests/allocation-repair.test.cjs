const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const {pgcrypto}=require('@electric-sql/pglite/contrib/pgcrypto');
test('targeted repair preview preserves money and rolls back all allocation changes',async()=>{
 const db=new PGlite({extensions:{pgcrypto}});
 try {
  const harness=fs.readFileSync(path.join(__dirname,'postgres.test.cjs'),'utf8');
  const start=harness.indexOf('await db.exec(`')+'await db.exec(`'.length;
  await db.exec(harness.slice(start,harness.indexOf('`);',start)));
  const dir=path.join(__dirname,'../db/postgres');
  for(const file of fs.readdirSync(dir).filter(f=>/^\d\d_/.test(f)&&Number(f.slice(0,2))<=74).sort())
   await db.exec(fs.readFileSync(path.join(dir,file),'utf8'));
  const shop='33609dce-fc4d-4030-9bf6-5d1e3defc6a8',party='06340873-6d5d-425a-8fa7-660945a483b1';
  await db.query('insert into shops(id,name) values($1,\'Synthetic repair fixture\')',[shop]);
  await db.query('select seed_new_shop($1)',[shop]);
  await db.query("insert into parties(id,shop_id,name,kind,phone) values($1,$2,'Synthetic supplier','supplier','01700000001')",[party,shop]);
  const bills=[['9abc361e-7691-4e65-9826-ab94ed313ce3',8200],['455a9853-849b-4a4d-a72b-539f46fef539',456],['002b66f0-78a5-4633-b30a-d084c39098be',2128],['afe51b0f-fd36-45e8-8c6a-6ae478893ffd',7405]];
  for(const [id,amount] of bills) await db.query("insert into party_bills(id,shop_id,party_id,direction,source_table,source_id,occurred_at,business_date,amount) values($1,$2,$3,'payable','purchases',gen_random_uuid(),now(),current_date,$4)",[id,shop,party,amount]);
  const pay=async(id,amount,no)=>db.query("insert into payments(id,shop_id,party_id,payment_no,direction,cash_account_id,occurred_at,business_date,amount) values($1,$2,$3,$4,'out',default_cash_account($2),now(),current_date,$5)",[id,shop,party,no,amount]);
  const p1='43922483-9379-40bd-ae2d-66afe37561f2',p2='be7ae72d-2787-4231-95ec-d4746d407203';
  await pay(p1,500,'PAY-2026-000222');await pay(p2,1000,'PAY-2026-000225');
  const alloc=async(id,p,b,amt)=>db.query('insert into payment_allocations(id,shop_id,payment_id,bill_id,amount) values($1,$2,$3,$4,$5)',[id,shop,p,b,amt]);
  for(const [id,p,b,amt] of [
   ['507cf2c2-7579-43fc-9f8a-ca050aa967c8',p1,bills[0][0],303.8],
   ['30a8ddf8-d759-48f6-a6e5-0a957cdde34c',p1,bills[1][0],196.2],
   ['7d07ea3b-3e2e-4def-b8eb-d1faa97d9f94',p2,bills[1][0],259.8],
   ['c95f9914-854e-412a-a853-dbb35a7e9429',p2,bills[2][0],740.2]
  ]) await alloc(id,p,b,amt);
  for(const [i,amt] of [[0,7896.2],[3,1517.2]]) {
   const id=(await db.query('select gen_random_uuid() as id')).rows[0].id;
   await pay(id,amt,'HISTORY-'+i);
   const aid=(await db.query('select gen_random_uuid() as id')).rows[0].id;
   await alloc(aid,id,bills[i][0],amt);
  }
  // Deliberately reproduce a historical over-settlement without bypassing guards.
  const credit=(await db.query("insert into party_bills(shop_id,party_id,direction,source_table,occurred_at,business_date,amount) values($1,$2,'receivable','opening',now(),current_date,2887.8) returning id",[shop,party])).rows[0].id;
  for(const [i,amt] of [[0,303.8],[1,456],[2,2128]]) await db.query('insert into party_bill_offsets(shop_id,source_bill_id,target_bill_id,amount) values($1,$2,$3,$4)',[shop,credit,bills[i][0],amt]);
  const snapshot=async()=>JSON.stringify((await db.query('select * from payment_allocations order by id')).rows);
  const before=await snapshot();
  const sql=fs.readFileSync(path.join(__dirname,'../docs/staging-allocation-repair-preview.sql'),'utf8');
  const results=await db.exec(sql);
  const report=results.flatMap(r=>r.rows).find(r=>r.result);
  assert.equal(report.preview_target_due,'4387.80');
  assert.equal(report.unchanged_supplier_net_payable,'4387.80');
  assert.equal(await snapshot(),before,'preview must roll back allocations');
  assert.equal((await db.query("select count(*)::int n from audit_log where action='payment_allocation_repair'")).rows[0].n,0);
  assert.equal((await db.query("select tgenabled from pg_trigger where tgrelid='payment_allocations'::regclass and tgname='payment_allocations_no_delete'")).rows[0].tgenabled,'O');
  await db.query("update party_bills set amount=amount+1 where id=$1",[bills[3][0]]);
  await assert.rejects(db.exec(sql),/REPAIR_STATE_CHANGED/);
  await db.exec('rollback');
  assert.equal(await snapshot(),before,'changed target must refuse without altering allocations');
  await db.query('update party_bills set amount=amount-1 where id=$1',[bills[3][0]]);
  const apply=fs.readFileSync(path.join(__dirname,'../docs/staging-allocation-repair-apply.sql'),'utf8');
  const applied=await db.exec(apply);
  assert.equal(applied.flatMap(r=>r.rows).find(r=>r.result).corrected_target_due,'4387.80');
  assert.equal((await db.query('select bill_balance($1) due',[bills[3][0]])).rows[0].due,'4387.80');
  assert.equal((await db.query("select count(*)::int n from audit_log where action='payment_allocation_repair'")).rows[0].n,1);
  const after=await snapshot();
  await assert.rejects(db.exec(apply),/REPAIR_STATE_CHANGED/);
  await db.exec('rollback');
  assert.equal(await snapshot(),after,'repeat application must refuse without changing the committed repair');
 } finally {await db.close();}
});
