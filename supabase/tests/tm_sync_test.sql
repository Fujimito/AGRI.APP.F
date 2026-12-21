-- 段階1の動作確認。SQL エディタ(または Supabase MCP の execute_sql)でそのまま流す。
-- 最後にわざと例外を投げるので、作ったテスト用のユーザー・チーム・行はすべて取り消される。
-- 結果は例外のメッセージ「TEST_RESULT: ...」に出る。途中で食い違えばその内容で止まる。
do $t$
declare
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); uc uuid := gen_random_uuid();
  r jsonb; p jsonb; log text := '';
  base bigint;
begin
  insert into auth.users(id, aud, role, instance_id, is_anonymous) values
    (ua,'authenticated','authenticated','00000000-0000-0000-0000-000000000000', true),
    (ub,'authenticated','authenticated','00000000-0000-0000-0000-000000000000', true),
    (uc,'authenticated','authenticated','00000000-0000-0000-0000-000000000000', true);
  perform set_config('role','authenticated',true);

  -- A と B は同じチーム、C は別チーム
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  perform public.tm_join('TEST-T1','藤本','devA');
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  perform public.tm_join('TEST-T1','山田','devB');
  perform set_config('request.jwt.claims', json_build_object('sub',uc,'role','authenticated')::text, true);
  perform public.tm_join('TEST-T2','他人','devC');

  -- A: 予定を新規で送る
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  r := public.tm_push('works','TEST-T1', '[{"id":"w1","workDate":"2026-12-21","fieldId":1,"status":"planned","plannedL":12,"memo":"初版","baseRev":0}]');
  base := (r->'applied'->0->>'rev')::bigint;
  log := log || ' new=' || (jsonb_array_length(r->'applied'))::text;

  -- B: 同じ作業の実績だけを送る
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  r := public.tm_push('works','TEST-T1', jsonb_build_array(jsonb_build_object('id','w1','workDate','2026-12-21','fieldId',1,'status','done','sprayedL',11.5,'by','山田','memo','古いメモ','baseRev',base,'touch',jsonb_build_array('report'))));
  log := log || ' Breport_applied=' || jsonb_array_length(r->'applied') || ' conf=' || jsonb_array_length(r->'conflicts');

  -- A: 同じ base のまま予定を直す。実績はBが書いたが予定の欄は誰も触っていないので通り、
  --    Bの実績も消えない(予定と実績で別々に判定している)
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  r := public.tm_push('works','TEST-T1', jsonb_build_array(jsonb_build_object('id','w1','workDate','2026-12-21','fieldId',1,'status','planned','plannedL',14,'memo','直した','baseRev',base,'touch',jsonb_build_array('plan'))));
  log := log || ' Aplan_applied=' || jsonb_array_length(r->'applied') || ' conf=' || jsonb_array_length(r->'conflicts');
  select data into p from public.tm_works where team='TEST-T1' and id='w1';
  if p->>'status' <> 'done' or (p->>'sprayedL')::numeric <> 11.5 or (p->>'plannedL')::numeric <> 14 or p->>'memo' <> '直した' then
    raise exception 'merge wrong: %', p; end if;
  log := log || ' merged_ok';

  -- A: 古い base のまま実績も触る → 衝突として、サーバーの今の中身つきで返る
  r := public.tm_push('works','TEST-T1', jsonb_build_array(jsonb_build_object('id','w1','status','done','sprayedL',99,'baseRev',base,'touch',jsonb_build_array('report'))));
  if jsonb_array_length(r->'conflicts') <> 1 or (r->'conflicts'->0->'data'->>'sprayedL')::numeric <> 11.5 then raise exception 'conflict wrong: %', r; end if;
  log := log || ' conflict_ok';

  -- 圃場: 古い base は衝突
  r := public.tm_push('fields','TEST-T1','[{"id":"1","name":"東1号","baseRev":0}]');
  r := public.tm_push('fields','TEST-T1','[{"id":"1","name":"東1号(改)","baseRev":0}]');
  if jsonb_array_length(r->'conflicts') <> 1 then raise exception 'field conflict wrong: %', r; end if;
  log := log || ' field_conflict_ok';

  -- 削除(墓標)
  r := public.tm_push('chems','TEST-T1','[{"id":"薬A","name":"薬A","baseRev":0}]');
  r := public.tm_push('chems','TEST-T1', jsonb_build_array(jsonb_build_object('id','薬A','deleted',true,'baseRev',(r->'applied'->0->>'rev')::bigint)));
  if (select deleted from public.tm_chems where team='TEST-T1' and id='薬A') is not true then raise exception 'delete wrong %', r; end if;
  log := log || ' delete_ok';

  -- 受信: 直近60秒の行は返るが cursor は進まない(取りこぼし対策)
  p := public.tm_pull('TEST-T1', 0);
  log := log || ' pull works=' || jsonb_array_length(p->'works') || ' fields=' || jsonb_array_length(p->'fields') || ' chems=' || jsonb_array_length(p->'chems') || ' cursor=' || (p->>'cursor');
  if (select count(*) from public.tm_ledger) <> 1 then raise exception 'ledger wrong'; end if;
  log := log || ' ledger_ok';

  -- 別チームからは見えない・書けない・表に直接は書けない
  perform set_config('request.jwt.claims', json_build_object('sub',uc,'role','authenticated')::text, true);
  if (select count(*) from public.tm_works) <> 0 then raise exception 'RLS leak'; end if;
  if (select count(*) from public.tm_ledger) <> 0 then raise exception 'ledger leak'; end if;
  begin
    perform public.tm_pull('TEST-T1', 0);
    raise exception 'pull should fail';
  exception when insufficient_privilege then log := log || ' rls_ok'; end;
  begin
    perform public.tm_push('works','TEST-T1','[{"id":"x"}]');
    raise exception 'push should fail';
  exception when insufficient_privilege then log := log || ' push_denied_ok'; end;
  begin
    insert into public.tm_works(team,id,data,rev) values ('TEST-T2','z','{}',1);
    raise exception 'direct insert should fail';
  exception when insufficient_privilege then log := log || ' direct_write_denied_ok'; end;

  raise exception 'TEST_RESULT:%', log;
end
$t$;
