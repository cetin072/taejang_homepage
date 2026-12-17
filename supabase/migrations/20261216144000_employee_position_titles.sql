begin;

-- HR titles only. Keep existing role grants and employee assignments intact.
insert into public.positions (code, name, sort_order) values
  ('chairperson', '회장', 5),
  ('outside_director', '사외이사', 17),
  ('promotion_lead', '홍보팀장', 40),
  ('field_support_lead', '현장지원팀장', 40)
on conflict (code) do nothing;

commit;
