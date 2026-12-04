-- STAGING / isolated test DB only, after 83. Run the entire file; keep ROLLBACK.
-- User rules, 2026-12-04:
--  * Old loans without a party stay as they are; NEW loans must name a party.
--  * Never again an unallocated paisa like PAY-2026-000049's 0.01: a payment
--    can never be more than what is owed, not even by one paisa.
begin;
create temporary table loan_context(shop uuid, lender uuid, cust uuid, product uuid, unit uuid, old_loan uuid);
do $$ declare s uuid; l uuid; c uuid; i uuid; u uuid; o uuid; old jsonb; begin
 select id into o from auth.users order by id limit 1;
 if o is null then raise exception 'TEST_PREREQUISITE: auth user required'; end if;
 insert into shops(name) values('Rollback loan party') returning id into s; perform seed_new_shop(s);
 insert into shop_members(shop_id,user_id,role) values(s,o,'owner');
 select id into u from units where shop_id=s and name='PIECE';
 insert into products(shop_id,name,base_unit_id) values(s,'Loan product',u) returning id into i;
 insert into parties(shop_id,name,phone,kind) values(s,'Loan lender','01700000830','lender') returning id into l;
 insert into parties(shop_id,name,phone,kind) values(s,'Loan customer','01700000831','customer') returning id into c;
 -- History as the old app recorded it: a loan with no party, replayed by the
 -- backend (importer / SQL editor). It must still be accepted from there.
 old := post_loan(s,jsonb_build_object('business_date',current_date,'lender_name','Old lender','principal',40));
 insert into loan_context values(s,l,c,i,u,(old->>'loan_id')::uuid);
 perform set_config('request.jwt.claim.sub',o::text,true); perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
end $$;
grant select on loan_context to authenticated;
set local role authenticated;
do $$
declare c record; acct uuid; d jsonb; cash0 numeric; denied boolean; sid uuid;
begin
 select * into c from loan_context;
 select id into acct from cash_accounts where shop_id=c.shop and is_default;
 perform set_opening_cash(c.shop,jsonb_build_object('business_date',current_date,'amount',1000));

 -- 1. A new loan without a party is refused, and nothing is written.
 cash0:=cash_balance_as_of(c.shop,acct,current_date);
 denied:=false; begin
  perform post_loan(c.shop,jsonb_build_object('business_date',current_date,'lender_name','Nameless','principal',100));
 exception when others then if sqlerrm like 'LENDER_PARTY_REQUIRED%' then denied:=true; else raise; end if; end;
 if not denied then raise exception 'TEST_FAIL: party-less loan accepted'; end if;
 if cash_balance_as_of(c.shop,acct,current_date)<>cash0 or (select count(*) from loans where shop_id=c.shop)<>1 then
  raise exception 'TEST_FAIL: refused loan left a trace'; end if;

 -- 2. With a party it posts: cash +100, the lender is owed 100.
 d:=post_loan(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.lender,'lender_name','Loan lender','principal',100));
 if cash_balance_as_of(c.shop,acct,current_date)<>cash0+100
   or (select outstanding from v_loan_balances where loan_id=(d->>'loan_id')::uuid)<>100 then
  raise exception 'TEST_FAIL: loan with party'; end if;

 -- 3. The old party-less loan is untouched.
 if (select party_id from loans where id=c.old_loan) is not null
   or (select principal from loans where id=c.old_loan)<>40 then raise exception 'TEST_FAIL: old loan changed'; end if;

 -- 4. No paisa can be left over: 3 x 3.335 = 10.01 owed; paying 10.02 is refused,
 --    paying 10.01 settles it exactly with nothing unallocated.
 perform post_purchase(c.shop,jsonb_build_object('business_date',current_date,'cash_paid',50,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',5,'unit_price',10))));
 d:=post_sale(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'cash_paid',0,
   'lines',jsonb_build_array(jsonb_build_object('product_id',c.product,'unit_id',c.unit,'qty_entered',3,'unit_price',3.335))));
 sid:=(d->>'sale_id')::uuid;
 denied:=false; begin
  perform record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'party_side','customer','direction','in','amount',10.02));
 exception when others then if sqlerrm like 'OVERPAYMENT%' then denied:=true; else raise; end if; end;
 if not denied then raise exception 'TEST_FAIL: one paisa overpayment accepted'; end if;
 d:=record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.cust,'party_side','customer','direction','in','amount',10.01));
 if (select coalesce(sum(balance),0) from v_bill_balances v join party_bills b on b.id=v.bill_id where b.source_id=sid)<>0
   or (select p.amount-coalesce(sum(a.amount),0) from payments p left join payment_allocations a on a.payment_id=p.id
       where p.id=(d->>'payment_id')::uuid group by p.amount)<>0 then
  raise exception 'TEST_FAIL: exact payment left a remainder'; end if;
end $$;
reset role;
select 'LOAN PARTY TEST PASSED - fixtures roll back' as result;
rollback;
