-- Push notifications and member-level concert preparation tracking

begin;

create extension if not exists pgcrypto;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  app_user_email text not null references public.app_users(email) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  expiration_time timestamp with time zone,
  user_agent text,
  last_success_at timestamp with time zone,
  last_failure_at timestamp with time zone,
  last_failure_reason text,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint push_subscriptions_user_endpoint_key unique (app_user_email, endpoint)
);

create index if not exists idx_push_subscriptions_user_email on public.push_subscriptions(app_user_email);

create table if not exists public.concert_preparation_member_statuses (
  id uuid primary key default gen_random_uuid(),
  concert_id uuid not null references public.concerts(id) on delete cascade,
  member_email text not null references public.app_users(email) on delete cascade,
  completed_at timestamp with time zone,
  reminder_sent_14_days_at timestamp with time zone,
  reminder_sent_7_days_at timestamp with time zone,
  reminder_sent_1_day_at timestamp with time zone,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint concert_preparation_member_statuses_concert_member_key unique (concert_id, member_email)
);

create index if not exists idx_preparation_member_statuses_concert on public.concert_preparation_member_statuses(concert_id);
create index if not exists idx_preparation_member_statuses_member on public.concert_preparation_member_statuses(member_email);

do $$
begin
  if exists (select 1 from pg_proc where proname = 'update_updated_at_column') then
    execute 'drop trigger if exists update_push_subscriptions_updated_at on public.push_subscriptions';
    execute 'create trigger update_push_subscriptions_updated_at before update on public.push_subscriptions for each row execute function public.update_updated_at_column()';

    execute 'drop trigger if exists update_concert_preparation_member_statuses_updated_at on public.concert_preparation_member_statuses';
    execute 'create trigger update_concert_preparation_member_statuses_updated_at before update on public.concert_preparation_member_statuses for each row execute function public.update_updated_at_column()';
  end if;
end $$;

alter table public.push_subscriptions enable row level security;
alter table public.concert_preparation_member_statuses enable row level security;

drop policy if exists "Users can read own push_subscriptions" on public.push_subscriptions;
drop policy if exists "Users can manage own push_subscriptions" on public.push_subscriptions;
drop policy if exists "Active users can read preparation member statuses" on public.concert_preparation_member_statuses;
drop policy if exists "Users can manage own preparation member status" on public.concert_preparation_member_statuses;

create policy "Users can read own push_subscriptions"
  on public.push_subscriptions
  for select
  to authenticated
  using (
    public.is_active_user()
    and (
      public.is_admin_user()
      or app_user_email = public.get_user_email()
    )
  );

create policy "Users can manage own push_subscriptions"
  on public.push_subscriptions
  for all
  to authenticated
  using (
    public.is_active_user()
    and (
      public.is_admin_user()
      or app_user_email = public.get_user_email()
    )
  )
  with check (
    public.is_active_user()
    and (
      public.is_admin_user()
      or app_user_email = public.get_user_email()
    )
  );

create policy "Active users can read preparation member statuses"
  on public.concert_preparation_member_statuses
  for select
  to authenticated
  using (public.is_active_user());

create policy "Users can manage own preparation member status"
  on public.concert_preparation_member_statuses
  for all
  to authenticated
  using (
    public.is_active_user()
    and (
      public.is_admin_user()
      or member_email = public.get_user_email()
    )
  )
  with check (
    public.is_active_user()
    and (
      public.is_admin_user()
      or member_email = public.get_user_email()
    )
  );

commit;