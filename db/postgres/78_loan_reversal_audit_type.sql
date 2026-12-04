-- Existing reverse_loan (32) writes original_type='loan', but migration 24's
-- audit constraint omitted that type. Its exception rolled the whole reversal
-- back. Restore the intended operation; no historical row or cash is changed.
begin;
alter table public.document_reversals
 drop constraint if exists document_reversals_original_type_check;
alter table public.document_reversals
 add constraint document_reversals_original_type_check
 check (original_type in ('sale','purchase','return','adjustment','payment',
                         'expense','cash_withdrawal','capital_movement','loan'));
commit;
