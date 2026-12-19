create table public.cr_finance_v12_reclassifications (
 operation_id text not null references public.cr_finance_v12_operations(operation_id),
 previous_fingerprint text not null, next_fingerprint text not null,
 previous_record jsonb not null, next_payload jsonb not null,
 target_card_id text not null, target_url text not null,
 evidence jsonb not null, reason text not null check(length(reason)>=10),
 status text not null default 'REVIEW_REQUIRED' check(status in ('REVIEW_REQUIRED','COMMITTED')),
 created_at timestamptz not null default now(), finished_at timestamptz,
 primary key(operation_id,previous_fingerprint)
);
alter table public.cr_finance_v12_reclassifications enable row level security;
revoke all on public.cr_finance_v12_reclassifications from public,anon,authenticated;
grant select,insert,update on public.cr_finance_v12_reclassifications to service_role;
create function public.cr_v12_reclass_begin(p_id text,p_old text,p_new text,p_target text,p_url text,p_payload jsonb,p_evidence jsonb,p_reason text) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare v public.cr_finance_v12_operations%rowtype;
begin
 select * into v from public.cr_finance_v12_operations where operation_id=p_id for update;
 if not found or v.status<>'COMMITTED' or v.fingerprint<>p_old then return jsonb_build_object('ok',false,'error','RECLASS_STALE_OR_LOCKED'); end if;
 if v.payload->>'direction'<>'OUT' or p_id !~ '^CORA_[0-9a-f]{64}$' or p_new !~ '^[0-9a-f]{64}$' or p_target !~ '^[0-9a-f]{24}$' or p_payload->>'case' !~ '^\d{1,5}-26$' or coalesce(v.payload->>'reconciliation_kind','DIRECT_TRELLO')<>'DIRECT_TRELLO' or p_payload->>'reference' is distinct from v.payload->>'reference' or p_payload->>'amount_cents' is distinct from v.payload->>'amount_cents' or p_payload->>'date' is distinct from v.payload->>'date' or p_payload->>'direction' is distinct from v.payload->>'direction' or length(trim(p_reason))<10 then return jsonb_build_object('ok',false,'error','RECLASS_INVALID'); end if;
 insert into public.cr_finance_v12_reclassifications(operation_id,previous_fingerprint,next_fingerprint,previous_record,next_payload,target_card_id,target_url,evidence,reason) values(p_id,p_old,p_new,to_jsonb(v),p_payload,p_target,p_url,p_evidence,p_reason);
 update public.cr_finance_v12_operations set status='REVIEW_REQUIRED',error_code='RECLASSIFICATION_PENDING',updated_at=now() where operation_id=p_id;
 return jsonb_build_object('ok',true);
end $$;
create function public.cr_v12_reclass_finish(p_id text,p_old text) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare v public.cr_finance_v12_reclassifications%rowtype;
begin
 select * into v from public.cr_finance_v12_reclassifications where operation_id=p_id and previous_fingerprint=p_old for update;
 if not found then return jsonb_build_object('ok',false,'error','RECLASS_NOT_FOUND'); end if;
 if v.status='COMMITTED' then return jsonb_build_object('ok',true,'already_committed',true); end if;
 update public.cr_finance_v12_operations set fingerprint=v.next_fingerprint,card_id=v.target_card_id,payload=v.next_payload,trello_url=v.target_url,status='COMMITTED',error_code=null,updated_at=now() where operation_id=p_id and fingerprint=p_old and status='REVIEW_REQUIRED' and error_code='RECLASSIFICATION_PENDING';
 if not found then return jsonb_build_object('ok',false,'error','RECLASS_LEDGER_CONFLICT'); end if;
 update public.cr_finance_v12_reclassifications set status='COMMITTED',finished_at=now() where operation_id=p_id and previous_fingerprint=p_old;
 return jsonb_build_object('ok',true,'committed',true);
end $$;
revoke execute on function public.cr_v12_reclass_begin(text,text,text,text,text,jsonb,jsonb,text),public.cr_v12_reclass_finish(text,text) from public,anon,authenticated;
grant execute on function public.cr_v12_reclass_begin(text,text,text,text,text,jsonb,jsonb,text),public.cr_v12_reclass_finish(text,text) to service_role;