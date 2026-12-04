-- STAGING / isolated local DB ONLY. Execute entire file, retain ROLLBACK.
-- Authenticated owner: investment, loan, partial repayment, overpayment,
-- reversal dependencies and next-day opening carry-forward. No browser coverage.
begin;
create temporary table funding_context(shop uuid,party uuid,owner_id uuid);
do $$ declare s uuid;p uuid;u uuid;begin
 select id into u from auth.users order by id limit 1;
 if u is null then raise exception 'TEST_PREREQUISITE: auth user required';end if;
 insert into shops(name) values('Rollback funding lifecycle') returning id into s;
 perform seed_new_shop(s);
 insert into shop_members(shop_id,user_id,role) values(s,u,'owner');
 insert into parties(shop_id,name,phone,kind) values(s,'Synthetic lender','01700000001','both') returning id into p;
 insert into funding_context values(s,p,u);
 perform set_config('request.jwt.claim.sub',u::text,true);
 perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
end $$;
grant select on funding_context to authenticated;
set local role authenticated;
do $$ declare c record;investment jsonb;debt jsonb;pay jsonb;payload jsonb;denied boolean;account_id uuid;before_cash numeric;begin
 select * into c from funding_context;
 perform set_opening_cash(c.shop,jsonb_build_object('business_date',current_date,'amount',100));
 select id into account_id from cash_accounts where shop_id=c.shop and is_default;
 payload:=jsonb_build_object('business_date',current_date,'kind','in','amount',50.01,'idempotency_key','funding-invest-once');
 investment:=post_capital_movement(c.shop,payload);
 if post_capital_movement(c.shop,payload) is distinct from investment
 or (select count(*) from capital_movements where shop_id=c.shop)<>1 then raise exception 'TEST_FAIL: duplicate investment';end if;
 if opening_cash_on(c.shop,current_date) is distinct from 100::numeric
 or cash_balance_as_of(c.shop,account_id,current_date) is distinct from 150.01::numeric
 or opening_cash_on(c.shop,current_date+1) is distinct from 150.01::numeric then raise exception 'TEST_FAIL: investment/opening carry';end if;
 payload:=jsonb_build_object('business_date',current_date,'party_id',c.party,'lender_name','Synthetic lender','principal',200.02,'idempotency_key','funding-loan-once');
 debt:=post_loan(c.shop,payload);
 if post_loan(c.shop,payload) is distinct from debt
 or (select count(*) from loans where shop_id=c.shop)<>1
 or (select outstanding from v_loan_balances where loan_id=(debt->>'loan_id')::uuid) is distinct from 200.02::numeric
 or cash_balance_as_of(c.shop,account_id,current_date) is distinct from 350.03::numeric then raise exception 'TEST_FAIL: loan cash/debt/retry';end if;
 pay:=record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'party_side','loan','direction','out','amount',30.01));
 if (select outstanding from v_loan_balances where loan_id=(debt->>'loan_id')::uuid) is distinct from 170.01::numeric
 or cash_balance_as_of(c.shop,account_id,current_date) is distinct from 320.02::numeric then raise exception 'TEST_FAIL: loan repayment';end if;
 denied:=false;
 begin perform reverse_document(c.shop,'loan',(debt->>'loan_id')::uuid,'Test dependency');
 exception when others then if sqlerrm like 'HAS_PAYMENTS:%' then denied:=true;else raise;end if;end;
 if not denied then raise exception 'TEST_FAIL: repaid loan reversed';end if;
 before_cash:=cash_balance_as_of(c.shop,account_id,current_date);
 denied:=false;
 begin perform record_payment(c.shop,jsonb_build_object('business_date',current_date,'party_id',c.party,'party_side','loan','direction','out','amount',170.02));
 exception when others then if sqlerrm like 'OVERPAYMENT:%' then denied:=true;else raise;end if;end;
 if not denied or cash_balance_as_of(c.shop,account_id,current_date) is distinct from before_cash
 or (select count(*) from payments where shop_id=c.shop)<>1 then raise exception 'TEST_FAIL: loan overpayment rollback';end if;
 perform reverse_document(c.shop,'payment',(pay->>'payment_id')::uuid,'Test repayment reversal');
 if (select outstanding from v_loan_balances where loan_id=(debt->>'loan_id')::uuid) is distinct from 200.02::numeric then raise exception 'TEST_FAIL: repayment reversal debt';end if;
 perform reverse_document(c.shop,'loan',(debt->>'loan_id')::uuid,'Test loan reversal');
 if cash_balance_as_of(c.shop,account_id,current_date) is distinct from 150.01::numeric
 or exists(select 1 from v_bill_balances where shop_id=c.shop and balance<>0) then raise exception 'TEST_FAIL: loan reversal cash/debt';end if;
 perform reverse_document(c.shop,'capital_movement',(investment->>'capital_id')::uuid,'Test investment reversal');
 if cash_balance_as_of(c.shop,account_id,current_date) is distinct from 100::numeric
 or opening_cash_on(c.shop,current_date+1) is distinct from 100::numeric
 or (select count(*) from opening_cash where shop_id=c.shop)<>1 then raise exception 'TEST_FAIL: funding reversal/opening';end if;
end $$;
reset role;
select 'FUNDING LIFECYCLE PASSED - fixtures roll back' as result;
rollback;
