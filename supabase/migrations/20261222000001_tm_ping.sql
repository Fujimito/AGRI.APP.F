-- ════════════════════════════════════════════════════════
--  段階5: 停止を防ぐための問い合わせ口(tm_ping)
-- ════════════════════════════════════════════════════════
-- 無料プランは、しばらく使われないとプロジェクトが一時停止する。
-- シーズンオフで誰もアプリを開かない時期に止まらないよう、GAS の時刻トリガーから
-- 毎日1回これを呼ぶ(Code.gs の keepSupabaseAlive)。
-- 公開の鍵(publishable key)だけで呼べるが、データには一切触れず時刻を返すだけ。
create or replace function public.tm_ping()
returns text
language sql stable security invoker set search_path = ''
as $$ select to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') $$;
revoke all on function public.tm_ping() from public;
grant execute on function public.tm_ping() to anon, authenticated;
