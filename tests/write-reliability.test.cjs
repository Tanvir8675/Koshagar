const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
function ctx(extra){const s={console:{warn(){},error(){},info(){}},...extra};s.window=s;vm.createContext(s);return s;}
function memoryStorage(){const values=new Map();return {getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};}
function api(fetch,storage=memoryStorage()){const s=ctx({fetch,setTimeout,clearTimeout,AbortController,URLSearchParams,navigator:{locks:{request:async(_,fn)=>fn()}},__KOSHAGAR_SUPABASE_URL:'https://test.invalid',localStorage:storage});vm.runInContext(read('frontend/data/supabase-api.js'),s);return s.KoshApi;}

test('reversal recovery reads authoritative status without ever replaying the mutation',async()=>{
 const storage=memoryStorage();let posts=0;
 const first=api(async()=>{posts++;throw Error('lost');},storage);
 await assert.rejects(first.rpc('reverse_document',{p_shop:'s',p_type:'payment',p_id:'p'}),e=>e.code==='WRITE_OUTCOME_UNKNOWN');
 assert.equal(posts,1);
 for(const rows of [[],[{id:'p',status:'posted'}],[{id:'different',status:'reversed'}]]) {
   const next=api(async(url,o)=>{assert.equal(o.method,'GET');assert.match(url,/\/payments\?/);return {ok:true,text:async()=>JSON.stringify(rows)};},storage);
   await assert.rejects(next.recoverPending('s'),e=>e.code==='WRITE_OUTCOME_UNKNOWN');assert.ok(next.pendingWrite('s'));
 }
 const verified=api(async(url,o)=>{assert.equal(o.method,'GET');assert.match(url,/shop_id=eq.s/);return {ok:true,text:async()=>'[{"id":"p","status":"reversed"}]'};},storage);
 assert.equal((await verified.recoverPending('s')).status,'reversed');assert.equal(verified.pendingWrite('s'),null);
});
test('edit recovery reuses original document and idempotency key without automatic retry',async()=>{
 const storage=memoryStorage(),bodies=[];
 const first=api(async(_,o)=>{bodies.push(o.body);throw Error('lost');},storage);
 await assert.rejects(first.rpc('edit_document',{p_shop:'s',p_type:'payment',p_id:'old',p_payload:{idempotency_key:'edit-key',amount:3}}));
 assert.equal(bodies.length,1);
 const next=api(async(_,o)=>{bodies.push(o.body);return {ok:true,text:async()=>'{"ok":true,"payment_id":"replacement"}'};},storage);
 assert.equal((await next.recoverPending('s')).payment_id,'replacement');assert.equal(bodies[0],bodies[1]);assert.equal(next.pendingWrite('s'),null);
});

test('pending online posting survives reload and recovery preserves original body and key',async()=>{
 const storage=memoryStorage(),bodies=[];
 const original=api(async(_,o)=>{bodies.push(o.body);throw Error('lost reply');},storage);
 const args={p_shop:'shop',p_payload:{idempotency_key:'original-key',amount:12.34}};
 await assert.rejects(original.rpc('record_payment',args),e=>e.code==='WRITE_OUTCOME_UNKNOWN');
 assert.equal(original.pendingWrite('shop').args.p_payload.amount,12.34);
 let calls=0;
 const reloaded=api(async(_,o)=>{calls++;bodies.push(o.body);return {ok:true,text:async()=>'{"ok":true,"payment_id":"original"}'};},storage);
 await assert.rejects(reloaded.rpc('record_payment',{p_shop:'shop',p_payload:{idempotency_key:'new-key'}}),e=>e.code==='WRITE_OUTCOME_UNKNOWN');
 assert.equal(calls,0,'new entry is blocked before sending');
 assert.equal((await reloaded.recoverPending('shop')).payment_id,'original');
 assert.ok(bodies.every(b=>b===bodies[0]));assert.equal(calls,1);
 assert.equal(reloaded.pendingWrite('shop'),null);
});
test('storage failure sends nothing; definitive rejection clears only its own pending request',async()=>{
 let calls=0;const broken=memoryStorage();broken.setItem=()=>{throw Error('Storage full');};
 const a=api(async()=>{calls++;},broken);
 await assert.rejects(a.rpc('record_payment',{p_shop:'s',p_payload:{idempotency_key:'k'}}),/Storage full/);assert.equal(calls,0);
 const b=api(async()=>({ok:false,status:400,text:async()=>'{"message":"OVERPAYMENT: exceeds balance"}'}));
 await assert.rejects(b.rpc('record_payment',{p_shop:'s',p_payload:{idempotency_key:'k'}}));assert.equal(b.pendingWrite('s'),null);
});
test('failed recovery retains its marker and does not block a different shop',async()=>{
 const storage=memoryStorage();
 const first=api(async()=>{throw Error('lost');},storage);
 await assert.rejects(first.rpc('record_payment',{p_shop:'one',p_payload:{idempotency_key:'original'}}));
 const next=api(async()=>({ok:false,status:400,text:async()=>'{"message":"PERIOD_CLOSED: locked"}'}),storage);
 await assert.rejects(next.recoverPending('one'),e=>e.code==='WRITE_OUTCOME_UNKNOWN');
 assert.equal(next.pendingWrite('one').args.p_payload.idempotency_key,'original');
 assert.equal(next.pendingWrite('two'),null);
 await assert.rejects(next.rpc('record_payment',{p_shop:'two',p_payload:{idempotency_key:'another'}}),e=>e.code!=='WRITE_OUTCOME_UNKNOWN');
 assert.equal(next.pendingWrite('two'),null);
 assert.ok(next.pendingWrite('one'));
});
test('lost keyed reply retries identical request once; unknown outcomes are explicit',async()=>{
 const bodies=[];const a=api(async(_,o)=>{bodies.push(o.body);if(bodies.length===1)throw Error('lost reply');return {ok:true,text:async()=>' {"ok":true}'};});
 assert.equal((await a.rpc('record_payment',{p_shop:'shop',p_payload:{idempotency_key:'same',amount:10}})).ok,true);
 assert.equal(bodies.length,2);assert.equal(bodies[0],bodies[1]);
 let calls=0;const b=api(async()=>{calls++;throw Error('offline');});
 await assert.rejects(b.rpc('record_payment',{p_payload:{idempotency_key:'key'}}),e=>e.code==='WRITE_OUTCOME_UNKNOWN');assert.equal(calls,2);
 calls=0;await assert.rejects(b.rpc('reverse_document',{}),e=>e.code==='WRITE_OUTCOME_UNKNOWN');assert.equal(calls,1,'unkeyed reversal must not be replayed automatically');
 calls=0;await assert.rejects(b.rpc('edit_document',{p_payload:{idempotency_key:'edit'}}),e=>e.code==='WRITE_OUTCOME_UNKNOWN');assert.equal(calls,1,'edit is not a replay-safe posting RPC');
});
test('gateway and invalid replies never claim a financial write failed or succeeded',async()=>{
 for(const status of [408,502,503,504]) {
   let calls=0;const a=api(async()=>{calls++;return {ok:false,status,text:async()=>'Gateway unavailable'};});
   await assert.rejects(a.rpc('reverse_document',{}),e=>e.code==='WRITE_OUTCOME_UNKNOWN');
   assert.equal(calls,1);
 }
 for(const body of ['', '<html>Proxy</html>', 'null']) {
   const a=api(async()=>({ok:true,text:async()=>body}));
   await assert.rejects(a.rpc('record_payment',{p_payload:{idempotency_key:'key'}}),e=>e.code==='WRITE_OUTCOME_UNKNOWN');
 }
 let calls=0;const a=api(async()=>{if(++calls===1)throw Error('lost');return {ok:false,status:401,text:async()=>'{"message":"JWT expired"}'};});
 await assert.rejects(a.rpc('record_payment',{p_payload:{idempotency_key:'key'}}),e=>e.code==='WRITE_OUTCOME_UNKNOWN');
 const rejected=api(async()=>({ok:false,status:400,text:async()=>'{"message":"OVERPAYMENT: exceeds balance"}'}));
 await assert.rejects(rejected.rpc('record_payment',{p_payload:{idempotency_key:'key'}}),e=>e.code!=='WRITE_OUTCOME_UNKNOWN' && /overpay/i.test(e.message));
 const read=api(async()=>({ok:true,text:async()=>'42'}));
 assert.equal(await read.rpc('stock_value_on',{}),42,'read-only scalar RPCs stay supported');
});
function engine(extra={}){
 const modes=[],messages=[];const s=ctx({performance,requireWriteAccess:()=>true,isReadOnlyMode:()=>false,
 setReadOnlyMode:v=>modes.push(v),toast:m=>messages.push(m),showActionResult:(m,k)=>{messages.push(m);s.resultKind=k;},loadFromServer:async()=>true,
 normalizeDataState(){},invalidateCoreCalcState(){},reconcileDataConsistency(){},refreshRequestedPages(){},document:{querySelector:()=>null},...extra});
 const html=read('frontend/index.html');vm.runInContext(html.slice(html.indexOf('async function runEngineCommand('),html.indexOf('async function saveOpeningCashForDate(')),s);return {s,modes,messages};
}
test('confirmed posting plus failed read is saved, closes form, blocks stale writes',async()=>{
 const {s,modes,messages}=engine({loadFromServer:async()=>false});let closed=0,rolledBack=0;
 assert.equal(await s.runEngineCommand({server:async()=>({id:'saved'}),onSuccess:()=>closed++,onRollback:()=>rolledBack++}),true);
 assert.equal(closed,1);assert.equal(rolledBack,0);assert.deepEqual(modes,[true]);assert.match(messages[0],/Saved in the database/);assert.equal(s.__commandInFlight,false);
 assert.equal(s.resultKind,'warning');
});

test('result box waits for database confirmation and distinguishes unknown outcomes',async()=>{
 const {s,messages}=engine();let resolve;
 const pending=s.runEngineCommand({server:()=>new Promise(r=>resolve=r),successToast:'Sale posted successfully'});
 assert.equal(messages.length,0);
 resolve({ok:true});await pending;
 assert.equal(s.resultKind,'success');assert.equal(messages[0],'Sale posted successfully');
 await s.runEngineCommand({server:async()=>{throw Object.assign(Error('Check history before retrying'),{code:'WRITE_OUTCOME_UNKNOWN'});}});
 assert.equal(s.resultKind,'unknown');
 assert.equal(messages.at(-1),'Check history before retrying');
 await s.runEngineCommand({server:async()=>{throw Error('Insufficient stock');}});
 assert.equal(s.resultKind,'error');
 assert.equal(messages.at(-1),'Error while saving. Please try again.\n\nInsufficient stock');
});
test('dependency rejections explain the next step, send once, and never show save success',async()=>{
 for(const code of ['HAS_RETURNS','HAS_PAYMENTS','HAS_ACTIVE_RETURN','HAS_RETURN_SETTLEMENT','ADJUSTMENT_STOCK_CONSUMED','RETURN_STOCK_SOLD','PURCHASE_PARTLY_SOLD']){
   let sends=0;const client=api(async()=>{sends++;return {ok:false,status:400,text:async()=>JSON.stringify({message:code+': Undo the linked entry first.'})};});
   const {s,messages}=engine();let confirmed=false;
   const result=await s.runEngineCommand({server:()=>client.rpc('reverse_document',{p_shop:'s',p_type:'sale',p_id:'bill'}),onSuccess:()=>{confirmed=true;},successToast:'Cancelled successfully'});
   assert.equal(result,false);assert.equal(sends,1);assert.equal(confirmed,false);
   assert.equal(client.pendingWrite('s'),null);assert.equal(s.resultKind,'error');
   assert.match(messages.at(-1),/Action blocked/);assert.match(messages.at(-1),/undo/i);
   assert.doesNotMatch(messages.at(-1),/Error while saving\. Please try again/);
 }
});

test('overlapping UI commands cannot post twice and guards release on rejection',async()=>{
 const {s}=engine();let release,calls=0;const server=()=>{calls++;return new Promise(r=>release=r);};
 const first=s.runEngineCommand({server});assert.equal(await s.runEngineCommand({server}),false);release({ok:true});assert.equal(await first,true);assert.equal(calls,1);
 assert.equal(await s.runEngineCommand({server:async()=>{throw Error('rejected');}}),false);assert.equal(s.__commandInFlight,false);
});
