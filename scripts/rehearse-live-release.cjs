// Live release rehearsal on THIS LAPTOP ONLY. Restores a live backup made by
// scripts/backup-supabase.ps1 into a throw-away Docker PostgreSQL with no
// network, then does exactly what the live release will do, in order:
//   1. restore schema + data                  (login/storage tables are skipped)
//   2. the Ajad allocation repair             (already on live since 2026-10-30)
//   3. write down every shop's books
//   4. migrations 64-86 (75 is already on live)
//   5. the books must be identical to step 3
//   6. docs/staging-real-shop-test.sql on every real shop (rolled back)
// Nothing is sent anywhere. The container is removed at the end unless --keep.
// Usage: node scripts/rehearse-live-release.cjs [backup folder] [--keep]
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
const docker=path.join(process.env.LOCALAPPDATA,'Programs/DockerDesktop/resources/bin/docker.exe');
const keep=process.argv.includes('--keep');
const store=path.join(process.env.LOCALAPPDATA,'KoshAgarBackups');
const backup=process.argv.slice(2).find(a=>!a.startsWith('--'))||
  fs.readdirSync(store).filter(d=>fs.existsSync(path.join(store,d,'manifest.json'))).sort().map(d=>path.join(store,d)).pop();
if(!backup)throw Error('No complete backup (with manifest.json) in '+store);
const name='koshagar-live-rehearsal';
function run(args,input){const r=spawnSync(docker,args,{input,encoding:'utf8',maxBuffer:64e6,timeout:900000});return {code:r.status,out:(r.stdout||'')+(r.stderr||'')};}
function psql(input,{stop=true,quiet=true}={}){
  const r=run(['exec','-i',name,'psql','-U','postgres','-X',...(quiet?['-At']:['-P','pager=off']),'-v','ON_ERROR_STOP='+(stop?1:0)],input);
  if(stop&&r.code!==0)throw Error(r.out.split('\n').filter(l=>/ERROR|FATAL/.test(l)).slice(0,3).join('\n')||r.out.slice(-500));
  return r.out.trim();
}
const step=t=>console.log('\n== '+t);
const books=()=>psql(`select s.id::text||' | cash '||coalesce((select sum(case when direction='in' then amount else -amount end) from cash_ledger where shop_id=s.id),0)
 ||' | opening '||coalesce((select sum(amount) from opening_cash where shop_id=s.id),0)
 ||' | receivable '||coalesce((select sum(balance) from v_bill_balances where shop_id=s.id and direction='receivable'),0)
 ||' | payable '||coalesce((select sum(balance) from v_bill_balances where shop_id=s.id and direction='payable'),0)
 ||' | stock '||coalesce((select sum(qty_in_lots) from v_stock_value where shop_id=s.id),0)
 ||' worth '||coalesce((select sum(value) from v_stock_value where shop_id=s.id),0) from shops s order by 1;`);
try{
  console.log('Backup:',backup);
  run(['rm','-f',name]);
  step('1. Restore into a throw-away container (no network)');
  const started=run(['run','-d','--name',name,'--network','none','-e','POSTGRES_PASSWORD=local-only','-v',backup+':/backup:ro','public.ecr.aws/supabase/postgres:17.11.0.006']);
  if(started.code!==0)throw Error(started.out);
  for(let i=0;i<60&&run(['exec',name,'pg_isready','-U','postgres']).code!==0;i++)spawnSync(process.execPath,['-e','setTimeout(()=>{},1000)']);
  spawnSync(process.execPath,['-e','setTimeout(()=>{},8000)']); // let the image finish its own setup
  const schema=run(['exec',name,'psql','-U','postgres','-X','-q','-f','/backup/schema.sql']);
  const schemaErrors=schema.out.split('\n').filter(l=>/ERROR/.test(l));
  if(schemaErrors.length)throw Error('schema.sql: '+schemaErrors.slice(0,3).join('\n'));
  const data=run(['exec',name,'psql','-U','postgres','-X','-q','-f','/backup/data.sql']);
  // Login (auth) and file (storage) tables differ in this local image; the shop's books do not.
  const dataErrors=data.out.split('\n').filter(l=>/ERROR/.test(l)&&!/relation "(auth|storage)\.|of relation "(users|audit_log_entries|refresh_tokens)"/.test(l));
  if(dataErrors.length)throw Error('data.sql: '+dataErrors.slice(0,3).join('\n'));
  psql(`insert into auth.users(id,aud,role) select distinct user_id,'authenticated','authenticated' from shop_members on conflict do nothing;`);
  console.log(psql(`select count(*)||' shops, '||(select count(*) from sales)||' sales, '||(select count(*) from purchases)||' purchases, '||(select count(*) from payments)||' payments' from shops`));

  step('2. Ajad allocation repair (as applied to live on 2026-10-30)');
  const ajad=psql(fs.readFileSync(path.join(root,'docs/live-ajad-repair-2026-10-30-apply.sql'),'utf8'));
  if(!/AJAD LIVE REPAIR CHECKS PASSED/.test(ajad))throw Error('Ajad repair did not pass:\n'+ajad.slice(-400));
  console.log('AJAD LIVE REPAIR CHECKS PASSED');

  step('3. Books before the release');
  const before=books();console.log(before);

  step('4. Migrations 64-86 (75 is already on live)');
  for(const f of fs.readdirSync(path.join(root,'db/postgres')).filter(f=>/^(6[4-9]|7\d|8[0-6])_/.test(f)&&!f.startsWith('75_')).sort()){
    psql(fs.readFileSync(path.join(root,'db/postgres',f),'utf8'));console.log('applied',f);
  }

  step('5. Books after the release must be identical');
  const after=books();
  if(after!==before){console.log(after);throw Error('BOOKS CHANGED BY THE MIGRATIONS');}
  console.log('IDENTICAL: every shop\'s cash, dues and stock are unchanged by 64-86');

  step('6. Real-shop test on every real shop (rolled back)');
  const out=psql(fs.readFileSync(path.join(root,'docs/staging-real-shop-test.sql'),'utf8'),{quiet:false});
  const rows=out.split('\n').filter(l=>/\|\s*(PASS|FAIL|INFO)\s*\|/.test(l));
  for(const l of rows.filter(l=>/\|\s*(FAIL|INFO)\s*\|/.test(l)))console.log(l.replace(/\s+\|/g,' |').slice(0,260));
  const pass=rows.filter(l=>/\|\s*PASS\s*\|/.test(l)).length,fail=rows.filter(l=>/\|\s*FAIL\s*\|/.test(l)).length;
  console.log(`\nREAL SHOP TEST: ${pass} pass, ${fail} fail, ${rows.length-pass-fail} info`);
  console.log('Books after the test (must still be identical):',books()===before?'IDENTICAL':'CHANGED');
  process.exitCode=fail?1:0;
}catch(e){console.error('\nREHEARSAL STOPPED:',e.message);process.exitCode=1;}
finally{if(!keep)run(['rm','-f',name]);else console.log('Container kept:',name);}
