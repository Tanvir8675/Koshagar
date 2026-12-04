// Isolated business-schema restore rehearsal. Not a Supabase Auth/Storage restore.
// Backup remains read-only; private rows flow through stdin, never console/files.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const backup=process.argv[2];if(!backup)throw Error('Provide backup directory');
const docker=path.join(process.env.LOCALAPPDATA,'Programs/DockerDesktop/resources/bin/docker.exe');
const name='erp-backup-check-'+Date.now();let started=false;
function run(args,input){const r=spawnSync(docker,args,{input,encoding:'utf8',timeout:180000,maxBuffer:16e6});if(r.status!==0){const message=(r.stderr||String(r.error||'')).split('\n').find(x=>/ERROR:|FATAL:/.test(x));throw Error(message||'Docker command failed (private output suppressed)');}return r.stdout.trim();}
function sql(q){return run(['exec','-i','-e','PGHOST=/tmp',name,'psql','-U','postgres','-d','postgres','-XAt','-v','ON_ERROR_STOP=1'],q);}
(async()=>{try{
 const manifest=JSON.parse(fs.readFileSync(path.join(backup,'manifest.json'),'utf8'));
 for(const file of ['roles.sql','schema.sql','data.sql']){const bytes=fs.readFileSync(path.join(backup,file));const entry=manifest.find(x=>x.file===file);assert.equal(bytes.length,entry.bytes);assert.equal(crypto.createHash('sha256').update(bytes).digest('hex').toLowerCase(),entry.sha256.toLowerCase());}
 const data=fs.readFileSync(path.join(backup,'data.sql'),'utf8').replaceAll('\r','');
 const blocks=[...data.matchAll(/^COPY "([^"]+)"\."([^"]+)" \(([^\n]+)\) FROM stdin;\n([\s\S]*?)^\\\.\n/gm)];
 const publicBlocks=blocks.filter(m=>m[1]==='public');assert.ok(publicBlocks.length>30);
 const users=blocks.find(m=>m[1]==='auth'&&m[2]==='users');assert.ok(users);
 const idIndex=users[3].split(', ').findIndex(x=>x.replaceAll('"','')==='id');assert.ok(idIndex>=0);
 const userIds=users[4].trimEnd().split('\n').map(x=>x.split('\t')[idIndex]);
 for(const id of userIds)assert.match(id,/^[a-f0-9-]{36}$/);
 run(['run','-d','--rm','--name',name,'--network','none','--user','postgres','--entrypoint','sh','public.ecr.aws/supabase/postgres:17.11.0.006','-c','initdb -D /tmp/check -A trust >/tmp/init.log && exec postgres -D /tmp/check -k /tmp']);started=true;
 for(let i=0;i<40;i++){try{run(['exec',name,'pg_isready','-h','/tmp','-U','postgres']);break;}catch{await new Promise(r=>setTimeout(r,500));}}
 sql(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema extensions;create schema vault;create schema auth;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.role() returns text language sql stable as $$select nullif(current_setting('request.jwt.claim.role',true),'')$$;
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}')$$;
 create publication supabase_realtime;`);
 sql(fs.readFileSync(path.join(backup,'schema.sql'),'utf8'));
 sql('begin;set local session_replication_role=replica;\n'+`insert into auth.users(id) values ${userIds.map(id=>"('"+id+"')").join(',')};\n`+publicBlocks.map(m=>m[0]).join('\n')+'\ncommit;');
 for(const m of publicBlocks){const expected=m[4]?m[4].trimEnd().split('\n').length:0;assert.equal(Number(sql(`select count(*) from public."${m[2]}"`)),expected);}
 // Revalidate restored FK relationships even though COPY used replica mode.
 sql(`do $$declare c record;begin for c in select conrelid::regclass as tab,conname,pg_get_constraintdef(oid) as def from pg_constraint where contype='f' and connamespace='public'::regnamespace loop execute format('alter table %s drop constraint %I',c.tab,c.conname);execute format('alter table %s add constraint %I %s',c.tab,c.conname,c.def);end loop;end$$;`);
 const baseline=sql(fs.readFileSync('docs/supabase-financial-reconciliation.sql','utf8'));
 const audit=()=>JSON.parse(sql(fs.readFileSync('docs/all-party-settlement-audit-readonly.sql','utf8')).split('\n').find(line=>line.startsWith('{')));
 const auditBefore=audit();
 assert.equal(auditBefore.findings.filter(f=>f.check_name==='negative_bill_balance').length,3);
 assert.match(sql(fs.readFileSync('docs/live-ajad-repair-2026-10-30-preview.sql','utf8')),/AJAD PREVIEW PASSED/);
 assert.equal(sql(fs.readFileSync('docs/supabase-financial-reconciliation.sql','utf8')),baseline);
 assert.match(sql(fs.readFileSync('docs/live-ajad-repair-2026-10-30-apply.sql','utf8')),/AJAD LIVE REPAIR CHECKS PASSED/);
 const after=JSON.parse(sql(fs.readFileSync('docs/supabase-financial-reconciliation.sql','utf8')));
 assert.equal(after.negative_bill_balances.length,0);
 const audited=audit();
 assert.equal(audited.findings.filter(f=>f.check_name==='negative_bill_balance').length,0);
 const counts=rows=>rows.reduce((out,r)=>(out[r.check_name]=(out[r.check_name]||0)+1,out),{});
 console.log('Post-repair all-party audit counts (local backup): '+JSON.stringify({coverage:audited.coverage,findings:counts(audited.findings),review_items:counts(audited.review_items)}));
 for(const r of audited.review_items)if(r.check_name==='posted_unallocated_payment')console.log('Review payment: '+JSON.stringify(r.detail));
 console.log(`PASS: ${publicBlocks.length} business tables restored; row counts and foreign keys verified; actual backup preview rolled back; repair applied locally; negative balances zero.`);
 console.log('LIMIT: Auth identities represented by IDs only; Auth/Storage/platform roles and file objects were not restored or tested. No remote database contacted.');
 if(process.argv.includes('--release-rehearsal')){
   const repaired=sql(fs.readFileSync('docs/supabase-financial-reconciliation.sql','utf8'));
   const files=fs.readdirSync('db/postgres').filter(f=>/^\d\d_.*\.sql$/.test(f)&&Number(f.slice(0,2))>=64&&Number(f.slice(0,2))<=79).sort();
   assert.equal(files.length,16);
   for(const file of files){sql(fs.readFileSync(path.join('db/postgres',file),'utf8'));console.log('Applied locally: '+file);}
   assert.deepEqual(JSON.parse(sql(fs.readFileSync('docs/supabase-financial-reconciliation.sql','utf8'))),JSON.parse(repaired));
   sql('grant usage on schema auth to authenticated,anon,service_role;');
   for(const file of ['staging-transaction-smoke-test.sql','staging-backup-roundtrip-test.sql','staging-zero-price-freight-test.sql','staging-funding-lifecycle-test.sql','staging-bill-lifecycle-test.sql']){
     assert.match(sql(fs.readFileSync(path.join('docs',file),'utf8')),/PASSED/);
     assert.deepEqual(JSON.parse(sql(fs.readFileSync('docs/supabase-financial-reconciliation.sql','utf8'))),JSON.parse(repaired));
     console.log('PASS locally: '+file);
   }
   console.log('PASS: release 64-79 on actual business backup; reconciliation preserved; all rollback tests passed. Not a live deployment or browser test.');
 }
 }finally{if(started)run(['rm','-f',name]);}})().catch(e=>{console.error(e.message);process.exitCode=1;});
