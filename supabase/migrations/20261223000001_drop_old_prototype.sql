-- 以前の試作で作った表を消す(2026-12-23)。
-- fields / chemicals / spray_records / spray_fields はアプリから使っておらず、いずれも0件。
-- Supabase の警告(匿名ユーザーに開いた方針・外部キーの索引なし・RLSの評価)の一部はこれが出していた。
-- 互いにしか参照していないので、参照する側から順に消す。
drop table if exists public.spray_fields;
drop table if exists public.spray_records;
drop table if exists public.chemicals;
drop table if exists public.fields;
