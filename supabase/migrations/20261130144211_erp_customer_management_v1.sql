begin;

create table private.erp_customer_profiles (
  party_id uuid primary key references public.erp_sales_parties(id),
  tags text[] not null check (tags <@ array['parent_company','product_customer','service_customer','prospect','partner']::text[]),
  revision integer not null default 1
);

create table private.erp_customer_contacts (
  id uuid primary key,
  party_id uuid not null references public.erp_sales_parties(id),
  name text not null check (length(btrim(name)) between 1 and 100),
  department text not null check (length(department) <= 100),
  job_title text not null check (length(job_title) <= 100),
  phone text not null check (length(phone) <= 40),
  email text not null check (length(email) <= 254),
  active boolean not null default true,
  revision integer not null default 1,
  unique (party_id, id)
);
create index erp_customer_contacts_by_party on private.erp_customer_contacts(party_id, active, name);

create table private.erp_customer_activities (
  id uuid primary key,
  party_id uuid not null references public.erp_sales_parties(id),
  contact_id uuid,
  contact_name text,
  channel text not null check (channel in ('phone','visit','kakao','email')),
  occurred_at timestamptz not null,
  note text not null check (length(btrim(note)) between 1 and 2000),
  next_contact_on date,
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now(),
  foreign key (party_id, contact_id) references private.erp_customer_contacts(party_id, id),
  check (next_contact_on >= (occurred_at at time zone 'Asia/Seoul')::date)
);
create index erp_customer_activities_timeline on private.erp_customer_activities(party_id, occurred_at desc, recorded_at desc, id desc);

alter table private.erp_customer_profiles enable row level security;
alter table private.erp_customer_contacts enable row level security;
alter table private.erp_customer_activities enable row level security;
revoke all on private.erp_customer_profiles, private.erp_customer_contacts, private.erp_customer_activities from public, anon, authenticated;

-- All public RPCs check the existing ERP authorization on every call.
-- There is no role grant, new customer identity, or write to the sales ledger.
create function public.erp_sales_customer_list(
  p_search text default '', p_filter text default 'all', p_offset integer default 0
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_search text := lower(btrim(coalesce(p_search, '')));
  v_result jsonb;
begin
  perform private.erp_sales_guard('read');
  if length(v_search)>200 or p_offset is null or p_offset<0 or p_filter is null
     or p_filter not in ('all','parent_company','product_customer','service_customer','prospect','partner','follow_up') then
    raise exception 'CRM_INVALID_INPUT';
  end if;

  select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(rows)-'row_number' order by rows.row_number)
     filter(where rows.row_number<=p_offset::bigint+30),'[]'::jsonb),'has_more',count(*)>30)
  into v_result
  from (
    select p.id,p.name,p.kind,p.active,p.relationships,coalesce(c.tags,'{}') as tags,
      a.occurred_at as last_contact_at,a.next_contact_on,
      row_number() over(order by p.active desc,p.name,p.id) as row_number
    from public.erp_sales_parties p
    left join private.erp_customer_profiles c on c.party_id=p.id
    left join lateral (
      select occurred_at,next_contact_on from private.erp_customer_activities
      where party_id=p.id order by occurred_at desc,recorded_at desc,id desc limit 1
    ) a on true
    where p.organization_key='taejang'
      and (p_filter='all' or p_filter=any(c.tags)
        or (p_filter='follow_up' and p.active and a.next_contact_on is not null))
      and (v_search='' or strpos(lower(p.name),v_search)>0
        or strpos(lower(p.contact_name),v_search)>0
        or exists(select 1 from private.erp_customer_contacts contact
          where contact.party_id=p.id and contact.active and strpos(lower(contact.name),v_search)>0))
    order by p.active desc,p.name,p.id
    limit 31 offset p_offset
  ) rows;
  return v_result;
end $$;

create function public.erp_sales_customer_detail(p_party_id uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_party jsonb;
  v_contacts jsonb;
  v_activities jsonb;
  v_more boolean;
  v_can_write boolean;
begin
  perform private.erp_sales_guard('read');
  if p_offset is null or p_offset<0 then raise exception 'CRM_INVALID_INPUT'; end if;
  select jsonb_build_object('id',p.id,'name',p.name,'kind',p.kind,'active',p.active,
    'relationships',p.relationships,'business_number',p.business_number,'phone',p.phone,
    'contact_name',p.contact_name,'tags',coalesce(c.tags,'{}'),'revision',coalesce(c.revision,0),
    'last_contact_at',a.occurred_at,'next_contact_on',a.next_contact_on),
    p.active and public.erp_sales_can('write')
  into v_party,v_can_write
  from public.erp_sales_parties p
  left join private.erp_customer_profiles c on c.party_id=p.id
  left join lateral (
    select occurred_at,next_contact_on from private.erp_customer_activities
    where party_id=p.id order by occurred_at desc,recorded_at desc,id desc limit 1
  ) a on true
  where p.id=p_party_id and p.organization_key='taejang';
  if not found then raise exception 'CRM_PARTY_NOT_FOUND'; end if;

  select coalesce(jsonb_agg(to_jsonb(c)-'party_id' order by c.active desc,c.name,c.id),'[]'::jsonb)
    into v_contacts from private.erp_customer_contacts c where c.party_id=p_party_id;

  with activity_page as (
    select a.id,a.channel,a.note,a.occurred_at,a.next_contact_on,a.contact_name,
      coalesce(p.display_name,'') as recorded_by,
      row_number() over(order by a.occurred_at desc,a.recorded_at desc,a.id desc) as row_number
    from private.erp_customer_activities a
    join public.profiles p on p.id=a.recorded_by
    where a.party_id=p_party_id
    order by a.occurred_at desc,a.recorded_at desc,a.id desc
    limit 31 offset p_offset
  )
  select coalesce(jsonb_agg(to_jsonb(a)-'row_number' order by a.row_number)
      filter(where a.row_number<=p_offset::bigint+30),'[]'::jsonb),count(*)>30
  into v_activities,v_more from activity_page a;

  return jsonb_build_object('party',v_party,'contacts',v_contacts,'activities',v_activities,
    'has_more_activities',v_more,'can_write',v_can_write);
end $$;

create function public.erp_sales_customer_save_profile(p_party_id uuid,p_tags text[],p_revision integer)
returns void language plpgsql security definer set search_path='' as $$
declare
  v_tags text[];
begin
  perform private.erp_sales_guard('write');
  perform 1 from public.erp_sales_parties where id=p_party_id and organization_key='taejang' and active for share;
  if not found then raise exception 'CRM_PARTY_NOT_FOUND'; end if;
  if p_tags is null or cardinality(p_tags)>5 or array_position(p_tags,null) is not null
     or not (p_tags <@ array['parent_company','product_customer','service_customer','prospect','partner']::text[])
     or p_revision is null or p_revision<0 then
    raise exception 'CRM_INVALID_INPUT';
  end if;
  select coalesce(array_agg(distinct tag order by tag),'{}') into v_tags from unnest(p_tags) as tag;

  if p_revision=0 then
    insert into private.erp_customer_profiles(party_id,tags) values (p_party_id,v_tags)
    on conflict (party_id) do nothing;
  else
    update private.erp_customer_profiles set tags=v_tags,revision=revision+1
    where party_id=p_party_id and revision=p_revision;
  end if;
  if not found and not exists(select 1 from private.erp_customer_profiles where party_id=p_party_id and tags=v_tags) then
    raise exception using errcode='40001',message='CRM_REVISION_CONFLICT';
  end if;
end $$;

create function public.erp_sales_customer_save_contact(
  p_party_id uuid,p_id uuid,p_revision integer,p_name text,p_department text,p_job_title text,
  p_phone text,p_email text,p_active boolean
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_name text := btrim(coalesce(p_name,''));
  v_department text := btrim(coalesce(p_department,''));
  v_title text := btrim(coalesce(p_job_title,''));
  v_phone text := btrim(coalesce(p_phone,''));
  v_email text := btrim(coalesce(p_email,''));
begin
  perform private.erp_sales_guard('write');
  perform 1 from public.erp_sales_parties where id=p_party_id and organization_key='taejang' and active for share;
  if not found then raise exception 'CRM_PARTY_NOT_FOUND'; end if;
  if p_id is null or p_revision is null or p_revision<0 or p_active is null or length(v_name) not between 1 and 100
     or length(v_department)>100 or length(v_title)>100 or length(v_phone)>40 or length(v_email)>254
     or (v_email<>'' and v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') then
    raise exception 'CRM_INVALID_INPUT';
  end if;

  if p_revision=0 then
    insert into private.erp_customer_contacts(id,party_id,name,department,job_title,phone,email,active)
    values (p_id,p_party_id,v_name,v_department,v_title,v_phone,v_email,p_active)
    on conflict (id) do nothing;
  else
    update private.erp_customer_contacts set name=v_name,department=v_department,job_title=v_title,
      phone=v_phone,email=v_email,active=p_active,revision=revision+1
    where party_id=p_party_id and id=p_id and revision=p_revision;
  end if;
  if not found and not exists(select 1 from private.erp_customer_contacts where party_id=p_party_id and id=p_id
     and (name,department,job_title,phone,email,active)=(v_name,v_department,v_title,v_phone,v_email,p_active)) then
    raise exception using errcode='40001',message='CRM_REVISION_CONFLICT';
  end if;
  return p_id;
end $$;

create function public.erp_sales_customer_record_activity(
  p_party_id uuid,p_id uuid,p_contact_id uuid,p_channel text,p_occurred_at timestamptz,p_note text,p_next_contact_on date
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_contact_name text;
  v_note text := btrim(coalesce(p_note,''));
begin
  perform private.erp_sales_guard('write');
  perform 1 from public.erp_sales_parties where id=p_party_id and organization_key='taejang' and active for share;
  if not found then raise exception 'CRM_PARTY_NOT_FOUND'; end if;
  if p_id is null or p_channel is null or p_channel not in ('phone','visit','kakao','email')
     or p_occurred_at is null or not isfinite(p_occurred_at) or p_occurred_at>now()
     or length(v_note) not between 1 and 2000 or not coalesce(isfinite(p_next_contact_on),true)
     or p_next_contact_on<(p_occurred_at at time zone 'Asia/Seoul')::date then
    raise exception 'CRM_INVALID_INPUT';
  end if;
  if p_contact_id is not null then
    -- Existing contacts remain valid for a retry after deactivation.
    select name into v_contact_name from private.erp_customer_contacts
    where party_id=p_party_id and id=p_contact_id
      and (active or exists(select 1 from private.erp_customer_activities where id=p_id and contact_id=p_contact_id))
    for share;
    if not found then raise exception 'CRM_CONTACT_NOT_FOUND'; end if;
  end if;

  insert into private.erp_customer_activities(id,party_id,contact_id,contact_name,channel,occurred_at,note,next_contact_on,recorded_by)
  values(p_id,p_party_id,p_contact_id,v_contact_name,p_channel,p_occurred_at,v_note,p_next_contact_on,auth.uid())
  on conflict (id) do nothing;
  if not found and not exists(select 1 from private.erp_customer_activities where id=p_id and party_id=p_party_id
    and recorded_by=auth.uid() and channel=p_channel and occurred_at=p_occurred_at and note=v_note
    and contact_id is not distinct from p_contact_id and next_contact_on is not distinct from p_next_contact_on) then
    raise exception using errcode='40001',message='CRM_REQUEST_CONFLICT';
  end if;
  return p_id;
end $$;

revoke all on function
  public.erp_sales_customer_list(text,text,integer),public.erp_sales_customer_detail(uuid,integer),
  public.erp_sales_customer_save_profile(uuid,text[],integer),
  public.erp_sales_customer_save_contact(uuid,uuid,integer,text,text,text,text,text,boolean),
  public.erp_sales_customer_record_activity(uuid,uuid,uuid,text,timestamptz,text,date)
  from public,anon,authenticated;
grant execute on function
  public.erp_sales_customer_list(text,text,integer),public.erp_sales_customer_detail(uuid,integer),
  public.erp_sales_customer_save_profile(uuid,text[],integer),
  public.erp_sales_customer_save_contact(uuid,uuid,integer,text,text,text,text,text,boolean),
  public.erp_sales_customer_record_activity(uuid,uuid,uuid,text,timestamptz,text,date)
  to authenticated;

commit;
