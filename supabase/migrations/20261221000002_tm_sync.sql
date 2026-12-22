-- ════════════════════════════════════════════════════════
--  段階1: 送信(tm_push)・受信(tm_pull)・台帳の見え方(tm_ledger)・農薬データの置き場
-- ════════════════════════════════════════════════════════

-- ── 送信 ──
-- p_kind: 'fields' / 'works' / 'chems'
-- p_items: アプリが送る1件の配列(最大300件。今のGASの PUSH_MAX と同じ)。
--   各件に次を添える
--     baseRev … その端末が最後に見たサーバーの rev。新規なら 0
--     touch   … 作業だけ。変えた欄 ["plan"] / ["report"] / 両方。省略時は両方
--     deleted … 削除(墓標)。行は消さずに印を立てる
-- 戻り値: { ok, applied:[{id,rev}], conflicts:[{id,rev,deleted,data,groups}], skipped }
--   conflicts は「他の端末が先に書いていたので採らなかった」もの。サーバー側の
--   今の中身を添えて返すので、端末はそれを取り込み、利用者に知らせる。
create or replace function public.tm_push(p_kind text, p_team text, p_items jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
set statement_timeout = '15s'
as $$
declare
  k_report constant text[] := array['status','sprayedL','reportAreaA','reportedAt','reportMemo','by'];
  v_uid uuid := auth.uid();
  v_tbl text;
  v_item jsonb; v_id text; v_base bigint; v_touch text[]; v_del boolean; v_body jsonb;
  v_found boolean; v_cur_rev bigint; v_cur_del boolean; v_cur_data jsonb;
  v_cur_plan bigint; v_cur_rep bigint;
  v_plan_t boolean; v_rep_t boolean; v_plan_c boolean; v_rep_c boolean;
  v_new jsonb; v_rev bigint;
  v_applied jsonb := '[]'::jsonb; v_conf jsonb := '[]'::jsonb; v_skipped int := 0;
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if p_kind not in ('fields', 'works', 'chems') then raise exception 'bad kind' using errcode = '22023'; end if;
  if not public.tm_is_member(p_team) then raise exception 'not a member' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'items must be an array' using errcode = '22023'; end if;
  if jsonb_array_length(p_items) > 300 then raise exception 'too many items' using errcode = '22023'; end if;
  v_tbl := 'tm_' || p_kind;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_id := nullif(v_item->>'id', '');
    if v_id is null or jsonb_typeof(v_item) <> 'object' then v_skipped := v_skipped + 1; continue; end if;
    v_base := case when (v_item->>'baseRev') ~ '^[0-9]{1,18}$' then (v_item->>'baseRev')::bigint else 0 end;
    v_touch := case when jsonb_typeof(v_item->'touch') = 'array'
                    then array(select jsonb_array_elements_text(v_item->'touch'))
                    else array['plan', 'report'] end;
    -- 印が無い件では比較が null になる。null のまま入れると not null 違反で送信ごと落ちる
    v_del := coalesce((v_item->'deleted') = 'true'::jsonb, false);
    v_body := v_item - 'baseRev' - 'touch' - 'deleted';

    -- 同じ行を2台が同時に新規で送ると、両方が「無い」と見て insert し、
    -- 後のほうが主キー違反で送信ごと失敗する。行ごとに順番待ちさせる
    perform pg_advisory_xact_lock(hashtextextended(p_kind || '|' || p_team || '|' || v_id, 0));

    if p_kind = 'works' then
      select rev, deleted, data, plan_rev, report_rev
        into v_cur_rev, v_cur_del, v_cur_data, v_cur_plan, v_cur_rep
        from public.tm_works where team = p_team and id = v_id for update;
    else
      execute format('select rev, deleted, data from public.%I where team = $1 and id = $2 for update', v_tbl)
        into v_cur_rev, v_cur_del, v_cur_data using p_team, v_id;
    end if;
    v_found := v_cur_rev is not null;

    -- 新規
    if not v_found then
      v_rev := nextval('public.tm_rev_seq');
      if p_kind = 'works' then
        insert into public.tm_works(team, id, data, deleted, rev, plan_rev, report_rev, client_at, updated_by)
        values (p_team, v_id, v_body, v_del, v_rev, v_rev,
                -- 実績が入っているときだけ実績の番号を付ける。予定だけの行に付けると、
                -- 別の端末が同じ作業(同じ日×同じ圃場は同じID)の実績を送ったときに衝突扱いになる
                case when v_body->>'status' = 'done' then v_rev
                     when (v_body->>'sprayedL') ~ '^[0-9]+(\.[0-9]+)?$' then
                       case when (v_body->>'sprayedL')::numeric > 0 then v_rev else 0 end
                     else 0 end,
                coalesce(v_body->>'updatedAt', ''), v_uid);
      else
        execute format('insert into public.%I(team, id, data, deleted, rev, client_at, updated_by) values ($1, $2, $3, $4, $5, $6, $7)', v_tbl)
          using p_team, v_id, v_body, v_del, v_rev, coalesce(v_body->>'updatedAt', ''), v_uid;
      end if;
      v_applied := v_applied || jsonb_build_object('id', v_id, 'rev', v_rev);
      v_cur_rev := null;
      continue;
    end if;

    -- 削除、または圃場・薬剤の更新: 行全体で判定する
    if v_del or p_kind <> 'works' then
      if v_cur_rev > v_base then
        v_conf := v_conf || jsonb_build_object('id', v_id, 'rev', v_cur_rev, 'deleted', v_cur_del, 'data', v_cur_data, 'groups', to_jsonb(v_touch));
      else
        v_rev := nextval('public.tm_rev_seq');
        execute format('update public.%I set data = $3, deleted = $4, rev = $5, client_at = $6, updated_at = now(), updated_by = $7 where team = $1 and id = $2', v_tbl)
          -- 削除のときは中身を残す(墓標)。誰が何を消したかを後から追えるように
          using p_team, v_id, case when v_del then v_cur_data else v_body end, v_del, v_rev,
                coalesce(v_body->>'updatedAt', ''), v_uid;
        if p_kind = 'works' then
          update public.tm_works set plan_rev = v_rev, report_rev = case when v_del then report_rev else v_rev end
           where team = p_team and id = v_id;
        end if;
        v_applied := v_applied || jsonb_build_object('id', v_id, 'rev', v_rev);
      end if;
      v_cur_rev := null;
      continue;
    end if;

    -- 作業の更新: 予定の欄と実績の欄を別々に判定する
    v_plan_t := 'plan' = any(v_touch);
    v_rep_t  := 'report' = any(v_touch);
    -- 他の端末が消した作業を、それを知らずに直した場合は衝突
    v_plan_c := v_plan_t and (v_cur_plan > v_base or (v_cur_del and v_cur_rev > v_base));
    v_rep_c  := v_rep_t  and (v_cur_rep  > v_base or (v_cur_del and v_cur_rev > v_base));
    v_new := v_cur_data;
    if v_plan_t and not v_plan_c then
      v_new := (v_body - k_report) || coalesce((select jsonb_object_agg(key, value) from jsonb_each(v_new) where key = any(k_report)), '{}'::jsonb);
    end if;
    if v_rep_t and not v_rep_c then
      v_new := (v_new - k_report) || coalesce((select jsonb_object_agg(key, value) from jsonb_each(v_body) where key = any(k_report)), '{}'::jsonb);
    end if;
    if (v_plan_t and not v_plan_c) or (v_rep_t and not v_rep_c) then
      v_rev := nextval('public.tm_rev_seq');
      update public.tm_works
         set data = v_new, deleted = false, rev = v_rev,
             plan_rev = case when v_plan_t and not v_plan_c then v_rev else plan_rev end,
             report_rev = case when v_rep_t and not v_rep_c then v_rev else report_rev end,
             client_at = coalesce(v_body->>'updatedAt', ''), updated_at = now(), updated_by = v_uid
       where team = p_team and id = v_id;
      v_applied := v_applied || jsonb_build_object('id', v_id, 'rev', v_rev);
      v_cur_rev := v_rev;
    end if;
    if v_plan_c or v_rep_c then
      v_conf := v_conf || jsonb_build_object('id', v_id, 'rev', v_cur_rev, 'deleted', false, 'data', v_new,
        'groups', to_jsonb(array_remove(array[case when v_plan_c then 'plan' end, case when v_rep_c then 'report' end], null)));
    end if;
    v_cur_rev := null;
  end loop;

  return jsonb_build_object('ok', true, 'applied', v_applied, 'conflicts', v_conf, 'skipped', v_skipped);
end;
$$;
revoke all on function public.tm_push(text, text, jsonb) from public, anon;
grant execute on function public.tm_push(text, text, jsonb) to authenticated;

-- ── 受信 ──
-- p_since より大きい rev の行を返す。cursor が次回の p_since。
--
-- 取りこぼし対策: 番号は書き込みの途中で振られ、確定(コミット)はその後になる。
-- 小さい番号の書き込みがまだ確定していないうちに、大きい番号を受け取って
-- cursor を進めると、小さいほうは永久に配られない(GASの PULL_LAG_MS と同じ問題)。
-- tm_push は15秒で打ち切られるので、60秒より前に書かれた行の番号までしか
-- cursor を進めない。それより新しい行は返すが、次回もう一度返る(取り込みは何度でも同じ結果)。
create or replace function public.tm_pull(p_team text, p_since bigint default 0)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  k_limit constant int := 2000;
  v_safe timestamptz := now() - interval '60 seconds';
  v_rows jsonb; v_cursor bigint; v_n int;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if not public.tm_is_member(p_team) then raise exception 'not a member' using errcode = '42501'; end if;
  with r as (
    select 'fields' k, id, rev, deleted, data, updated_at from public.tm_fields where team = p_team and rev > coalesce(p_since, 0)
    union all
    select 'works', id, rev, deleted, data, updated_at from public.tm_works where team = p_team and rev > coalesce(p_since, 0)
    union all
    select 'chems', id, rev, deleted, data, updated_at from public.tm_chems where team = p_team and rev > coalesce(p_since, 0)
    order by rev
    limit k_limit
  )
  select coalesce(jsonb_agg(jsonb_build_object('k', k, 'id', id, 'rev', rev, 'deleted', deleted, 'data', data) order by rev), '[]'::jsonb),
         greatest(coalesce(p_since, 0), coalesce(max(rev) filter (where updated_at <= v_safe), 0)),
         count(*)
    into v_rows, v_cursor, v_n
    from r;
  return jsonb_build_object(
    'ok', true,
    'fields', coalesce((select jsonb_agg(e - 'k') from jsonb_array_elements(v_rows) e where e->>'k' = 'fields'), '[]'::jsonb),
    'works',  coalesce((select jsonb_agg(e - 'k') from jsonb_array_elements(v_rows) e where e->>'k' = 'works'),  '[]'::jsonb),
    'chems',  coalesce((select jsonb_agg(e - 'k') from jsonb_array_elements(v_rows) e where e->>'k' = 'chems'),  '[]'::jsonb),
    'cursor', v_cursor,
    'more', v_n >= k_limit
  );
end;
$$;
revoke all on function public.tm_pull(text, bigint) from public, anon;
grant execute on function public.tm_pull(text, bigint) to authenticated;

-- ── 台帳の見え方(人が管理画面で読む用) ──
-- スプレッドシートの「防除記録」に当たる。散布済で消していない作業だけ。
create view public.tm_ledger with (security_invoker = true) as
select
  w.team                                        as チーム,
  w.work_date                                   as 散布日,
  w.data->>'fieldName'                          as 圃場,
  w.data->>'crop'                               as 作物,
  nullif(coalesce(w.data->>'reportAreaA', ''), '') as "実績面積a",
  w.data->>'chemText'                           as 薬剤内容,
  w.data->>'sprayedL'                           as "実散布量L",
  w.data->>'by'                                 as 記録者,
  w.data->>'reportedAt'                         as 報告日時,
  coalesce(nullif(w.data->>'reportMemo', ''), w.data->>'memo') as 備考
from public.tm_works w
where w.status = 'done' and not w.deleted;
grant select on public.tm_ledger to authenticated;

-- ── 農薬データ(chemdb.json)の置き場 ──
-- FAMIC の規約により公開しない。チームに参加している端末だけが読める。
-- ファイルは管理画面の Storage から手で上げる(アプリからは上げない)。
insert into storage.buckets (id, name, public) values ('chemdb', 'chemdb', false)
on conflict (id) do nothing;
create policy tm_chemdb_read on storage.objects for select to authenticated
using (bucket_id = 'chemdb' and exists (select 1 from public.tm_members m where m.user_id = (select auth.uid())));
