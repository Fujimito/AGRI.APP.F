-- tm_is_member は RLS と関数の中だけで使う。公開API(/rest/v1/rpc/...)から
-- 呼べる必要はないので、外に出ない schema へ移す(Supabase のセキュリティ診断の指摘)。
-- 移すと関数名の解決先が変わるので、呼んでいる tm_push / tm_pull の中身も書き換える。
-- (RLS の方針は関数を名前ではなく実体で覚えているので、そのまま効く)
create schema if not exists tm_private;
revoke all on schema tm_private from public, anon;
grant usage on schema tm_private to authenticated;
alter function public.tm_is_member(text) set schema tm_private;

do $m$
declare f text; d text; n text;
begin
  foreach f in array array['public.tm_push(text,text,jsonb)', 'public.tm_pull(text,bigint)'] loop
    d := pg_get_functiondef(f::regprocedure);
    n := replace(d, 'public.tm_is_member(', 'tm_private.tm_is_member(');
    if n = d then raise exception 'pattern not found in %', f; end if;
    execute n;
  end loop;
end
$m$;
