-- Run only in staging project pntsyrtjjpdfdswxbufb.
-- Refreshes the API schema cache; does not modify business records.
notify pgrst, 'reload schema';
select to_regprocedure('public.purchase_report_summary(uuid,date,date)')::text as installed_function;
