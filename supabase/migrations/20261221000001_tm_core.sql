-- ════════════════════════════════════════════════════════
--  薬液調合ノート — Supabase 移行 段階1(v10 系の土台)
--
--  方針
--   ・表の名前は tm_ で始める。同じプロジェクトに以前の試作の表
--     (fields / chemicals / spray_records / spray_fields、いずれも0件)が
--     残っているので、名前がぶつからないようにする。
--   ・1件の中身はアプリが送る形のまま data(jsonb) に置く。
--     絞り込みに使うものだけを列として取り出す(生成列)。
--     アプリに項目を足すたびに列を足す必要がなく、GAS の
--     「列は末尾に足す」のような気遣いも要らない。
--   ・どちらの編集を採るかは、端末の時計ではなくサーバーの番号 rev で決める。
--     端末は「最後に見た rev」(baseRev)を添えて送り、その後に他の端末が
--     書いていれば衝突として送り返す(黙って捨てない)。
--   ・作業は「予定の欄」と「実績の欄」で別々に番号を持つ。
--     事務所で予定を直すのと、現場で散布済にするのが重なっても消し合わない。
--   ・書き込みは関数(tm_push)経由だけ。表への直接の書き込みは許さない。
--     読むのは自分が参加しているチームの行だけ(RLS)。
-- ════════════════════════════════════════════════════════

-- ── チームと参加者 ──
create table public.tm_teams (
  code        text primary key check (length(code) between 1 and 64),
  created_at  timestamptz not null default now()
);

create table public.tm_members (
  team        text not null references public.tm_teams(code) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  recorder    text not null default '',
  device_id   text not null default '',
  joined_at   timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  primary key (team, user_id)
);
create index tm_members_user on public.tm_members(user_id);

-- 書き込むたびに必ず増える番号。表をまたいで1本にしておくと、
-- 受信の「どこまで受け取ったか」を1つの数で持てる
create sequence public.tm_rev_seq;

-- ── 圃場・作業・薬剤 ──
create table public.tm_fields (
  team        text not null references public.tm_teams(code) on delete cascade,
  id          text not null,
  data        jsonb not null,
  deleted     boolean not null default false,
  rev         bigint not null,
  client_at   text not null default '',      -- 端末が付けた編集時刻(参考。判定には使わない)
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  primary key (team, id)
);
create index tm_fields_rev on public.tm_fields(team, rev);

create table public.tm_works (
  team        text not null references public.tm_teams(code) on delete cascade,
  id          text not null,
  data        jsonb not null,
  deleted     boolean not null default false,
  rev         bigint not null,
  plan_rev    bigint not null default 0,     -- 予定の欄を最後に書いた番号
  report_rev  bigint not null default 0,     -- 実績の欄を最後に書いた番号
  client_at   text not null default '',
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  work_date   text generated always as (data->>'workDate') stored,
  field_id    text generated always as (data->>'fieldId') stored,
  status      text generated always as (coalesce(data->>'status', 'planned')) stored,
  primary key (team, id)
);
create index tm_works_rev on public.tm_works(team, rev);
create index tm_works_date on public.tm_works(team, work_date);

create table public.tm_chems (
  team        text not null references public.tm_teams(code) on delete cascade,
  id          text not null,
  data        jsonb not null,
  deleted     boolean not null default false,
  rev         bigint not null,
  client_at   text not null default '',
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  primary key (team, id)
);
create index tm_chems_rev on public.tm_chems(team, rev);

-- ── 読む権限: 自分が参加しているチームの行だけ ──
alter table public.tm_teams   enable row level security;
alter table public.tm_members enable row level security;
alter table public.tm_fields  enable row level security;
alter table public.tm_works   enable row level security;
alter table public.tm_chems   enable row level security;

create or replace function public.tm_is_member(p_team text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.tm_members m
    where m.team = p_team and m.user_id = (select auth.uid())
  );
$$;
revoke all on function public.tm_is_member(text) from public, anon;
grant execute on function public.tm_is_member(text) to authenticated;

create policy tm_teams_read   on public.tm_teams   for select to authenticated using (public.tm_is_member(code));
create policy tm_members_read on public.tm_members for select to authenticated using (user_id = (select auth.uid()));
create policy tm_fields_read  on public.tm_fields  for select to authenticated using (public.tm_is_member(team));
create policy tm_works_read   on public.tm_works   for select to authenticated using (public.tm_is_member(team));
create policy tm_chems_read   on public.tm_chems   for select to authenticated using (public.tm_is_member(team));
-- insert / update / delete の方針は作らない = 直接は書けない。書くのは下の関数だけ

-- ── チームに参加する ──
-- チームコードを知っていれば参加できる(今のGASと同じ扱い)。
-- 初めて使うコードならその場でチームを作る。
create or replace function public.tm_join(p_team text, p_recorder text default '', p_device text default '')
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_team text := btrim(coalesce(p_team, ''));
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if v_team = '' or length(v_team) > 64 then raise exception 'bad team code' using errcode = '22023'; end if;
  insert into public.tm_teams(code) values (v_team) on conflict do nothing;
  insert into public.tm_members(team, user_id, recorder, device_id)
    values (v_team, v_uid, coalesce(p_recorder, ''), coalesce(p_device, ''))
  on conflict (team, user_id) do update
    set recorder = excluded.recorder, device_id = excluded.device_id, last_seen = now();
  return jsonb_build_object('ok', true, 'team', v_team);
end;
$$;
revoke all on function public.tm_join(text, text, text) from public, anon;
grant execute on function public.tm_join(text, text, text) to authenticated;
