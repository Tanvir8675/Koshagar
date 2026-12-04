// Disposable real PostgreSQL, no network, production data or credentials.
const {spawn,spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const docker=path.join(process.env.LOCALAPPDATA,'Programs/DockerDesktop/resources/bin/docker.exe');
const name=`erp-concurrency-${Date.now()}`;
function command(args,input){const r=spawnSync(docker,args,{input,encoding:'utf8',timeout:180000,maxBuffer:8e6});if(r.status!==0)throw Error(r.stderr||r.error||r.stdout);return r.stdout.trim();}
function sql(q){return command(['exec','-i',name,'psql','-U','postgres','-d','postgres','-XAt','-v','ON_ERROR_STOP=1'],q);}
function worker(q){return new Promise(resolve=>{const p=spawn(docker,['exec','-i',name,'psql','-U','postgres','-d','postgres','-XAt','-v','ON_ERROR_STOP=1']);let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);p.on('close',code=>resolve({code,out,err}));p.stdin.end(q);});}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{try{
 command(['run','-d','--rm','--name',name,'--network','none','--user','postgres','--entrypoint','sh','public.ecr.aws/supabase/postgres:17.11.0.006','-c','initdb -D /tmp/erp-concurrency -A trust >/tmp/init.log && exec postgres -D /tmp/erp-concurrency -k /tmp']);
 // Explicit socket path avoids depending on the image's default socket setting.
 for(let i=0;i<40;i++){try{command(['exec',name,'pg_isready','-h','/tmp','-U','postgres']);break;}catch{await sleep(500);}}
 // libpq defaults for all subsequent docker exec calls.
 command(['exec',name,'sh','-c','mkdir -p /var/run/postgresql 2>/dev/null || true']);
 sql= q=>command(['exec','-i','-e','PGHOST=/tmp',name,'psql','-U','postgres','-d','postgres','-XAt','-v','ON_ERROR_STOP=1'],q);
 worker=q=>new Promise(resolve=>{const p=spawn(docker,['exec','-i','-e','PGHOST=/tmp',name,'psql','-U','postgres','-d','postgres','-XAt','-v','ON_ERROR_STOP=1']);let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);p.on('close',code=>resolve({code,out,err}));p.stdin.end(q);});
 const harness=fs.readFileSync(path.join(__dirname,'postgres.test.cjs'),'utf8');
 sql(harness.split('await db.exec(`')[1].split('`);')[0]);
 for(const f of fs.readdirSync(path.join(__dirname,'../db/postgres')).filter(f=>/^\d\d_/.test(f)&&Number(f.slice(0,2))<=77).sort())sql(fs.readFileSync(path.join(__dirname,'../db/postgres',f),'utf8'));
 sql("insert into auth.users(id,email,raw_user_meta_data) values('10000000-0000-0000-0000-000000000001','local-test@example.invalid','{\"username\":\"local_backup_test\"}');");
 const shopsBeforeBackup=sql('select count(*) from shops');
 sql(fs.readFileSync(path.join(__dirname,'../docs/staging-backup-roundtrip-test.sql'),'utf8'));
 assert.equal(sql('select count(*) from shops'),shopsBeforeBackup,'backup test must roll back both synthetic shops');
 console.log('PASS: authenticated backup roundtrip and failed-restore rollback on real PostgreSQL.');
 sql(`create table concurrency_fixture(shop uuid,party uuid,product uuid,unit_id uuid); do $$ declare s uuid;p uuid;u uuid;i uuid;begin
 insert into shops(name) values('Isolated concurrent test') returning id into s; perform seed_new_shop(s);
 select id into u from units where shop_id=s and name='PIECE';
 insert into products(shop_id,name,base_unit_id) values(s,'Test',u) returning id into i;
 insert into parties(shop_id,name,phone,kind) values(s,'Test','01700000001','both') returning id into p;
 insert into concurrency_fixture values(s,p,i,u);
 perform post_purchase(s,jsonb_build_object('business_date',current_date,'party_id',p,'cash_paid',0,'lines',jsonb_build_array(jsonb_build_object('product_id',i,'unit_id',u,'qty_entered',10,'unit_price',10))));
 perform post_sale(s,jsonb_build_object('business_date',current_date,'party_id',p,'cash_paid',0,'lines',jsonb_build_array(jsonb_build_object('product_id',i,'unit_id',u,'qty_entered',5,'unit_price',20))));end $$;`);
 async function race(query,expected){
   const gate=worker(`begin;select lock_shop_finances(shop) from concurrency_fixture;select pg_sleep(4);commit;`);
   for(let i=0;i<30;i++){if(Number(sql("select count(*) from pg_stat_activity where wait_event='PgSleep'"))>0)break;await sleep(100);}
   const a=worker(query),b=worker(query);
   let waiting=false;for(let i=0;i<20;i++){if(Number(sql("select count(*) from pg_stat_activity where wait_event='advisory'"))>=2){waiting=true;break;}await sleep(100);}
   const result=await Promise.all([a,b]);await gate;assert.ok(waiting,'both sessions observed waiting on the financial lock');
   assert.equal(result.filter(r=>r.code===0).length,expected);return result;
 }
 const payment=(amount,key='')=>`select record_payment(shop,jsonb_build_object('business_date',current_date,'party_id',party,'direction','in','party_side','customer','amount',${amount}${key?",'idempotency_key','"+key+"'":''})) from concurrency_fixture;`;
 const over=await race(payment(60),1);assert.match(over.find(r=>r.code!==0).err,/OVERPAYMENT/);
 const retry=await race(payment(40,'concurrent-retry'),2);assert.equal(retry[0].out,retry[1].out);assert.equal(sql('select count(*) from payments'), '2');
 const stock=await race(`select post_sale(shop,jsonb_build_object('business_date',current_date,'party_id',party,'cash_paid',0,'lines',jsonb_build_array(jsonb_build_object('product_id',product,'unit_id',unit_id,'qty_entered',5,'unit_price',20)))) from concurrency_fixture;`,1);
 assert.match(stock.find(r=>r.code!==0).err,/INSUFFICIENT_STOCK/);
 assert.equal(sql('select count(*) from v_stock_reconciliation'),'0');assert.equal(sql('select count(*) from v_bill_balances where balance<0'),'0');
 console.log('PASS: concurrent overpayment rejected, same-key retry posted once, last stock sold once; both contenders observed waiting in every test.');

 // Real committed database writes, with only the transport reply discarded.
 // The actual app API module is recreated to model a reload; no Supabase access.
 const vm=require('node:vm');const saved=new Map();
 const storage={getItem:k=>saved.get(k)||null,setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)};
 const fixture=JSON.parse(sql("select json_build_object('shop',shop,'party',party,'date',current_date) from concurrency_fixture"));
 const args={p_shop:fixture.shop,p_payload:{business_date:fixture.date,party_id:fixture.party,direction:'in',party_side:'customer',amount:10,idempotency_key:'real-commit-lost-reply'}};
 const bodies=[];let dropReply=true;let committed;
 const totals=()=>JSON.parse(sql("select json_build_object('payments',(select count(*) from payments),'cash',(select sum(case when direction='in' then amount else -amount end) from cash_ledger),'receivable',(select sum(balance) from v_bill_balances where direction='receivable'))"));
 const baseline=totals();
 const fetchBridge=async(url,options)=>{
   assert.ok(url.endsWith('/rpc/record_payment'));assert.equal(options.method,'POST');bodies.push(options.body);
   assert.deepEqual(JSON.parse(options.body),args);
   const payload=JSON.stringify(JSON.parse(options.body).p_payload).replaceAll("'","''");
   committed=JSON.parse(sql("select record_payment('"+fixture.shop+"'::uuid,'"+payload+"'::jsonb)"));
   assert.equal(totals().payments,baseline.payments+1,'commit visible in a separate SQL session before losing reply');
   if(dropReply)throw Error('Simulated response lost AFTER real PostgreSQL commit');
   return {ok:true,text:async()=>JSON.stringify(committed)};
 };
 const client=()=>{
   const c={console,fetch:fetchBridge,setTimeout,clearTimeout,AbortController,URLSearchParams,localStorage:storage,navigator:{locks:{request:async(_,fn)=>fn()}},__KOSHAGAR_SUPABASE_URL:'https://isolated-test.invalid'};
   c.window=c;vm.createContext(c);vm.runInContext(fs.readFileSync(path.join(__dirname,'../frontend/data/supabase-api.js'),'utf8'),c);return c.KoshApi;
 };
 const original=client();
 await assert.rejects(original.rpc('record_payment',args),e=>e.code==='WRITE_OUTCOME_UNKNOWN');
 assert.equal(bodies.length,2);assert.ok(original.pendingWrite(fixture.shop));
 const reloaded=client();dropReply=false;
 const recovered=await reloaded.recoverPending(fixture.shop);
 assert.equal(recovered.payment_id,committed.payment_id);assert.equal(bodies.length,3);
 assert.ok(bodies.every(body=>body===bodies[0]));assert.equal(reloaded.pendingWrite(fixture.shop),null);
 const after=totals();assert.equal(after.payments,baseline.payments+1);assert.equal(after.cash,baseline.cash+10);assert.equal(after.receivable,baseline.receivable-10);
 assert.equal(sql("select count(*) from idempotency_keys where key='real-commit-lost-reply'"),'1');
 console.log('PASS: actual PostgreSQL commit followed by two lost replies; recreated app API recovered original key; one payment, cash +10, due -10. Local transport bridge, not Supabase/browser E2E.');
 }finally{command(['rm','-f',name]);}})().catch(e=>{console.error(e.message);process.exitCode=1;});
