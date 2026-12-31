-- Separate source rows from sales leads. No personal or source data in Git.
create table private.erp_parent_national (
  ref text primary key check (ref ~ '^[EP][0-9]+$'),
  name text not null check (btrim(name) <> ''),
  name_key text generated always as (private.erp_parent_name_key(name)) stored,
  insured integer, pension integer,
  region text not null, city text not null, industry text not null,
  review text not null, representative text not null, phone text not null,
  postal text not null, address text not null, source_address text not null,
  history text not null, caution text not null, participation text not null,
  employment text not null, verification text not null, old_no text not null,
  insurance_no text not null, national_no text not null,
  batch text not null check (batch in ('','신규','추가')),
  round_no text not null check (round_no in ('','1','2','3')),
  check ((left(ref,1)='E' and insured is not null and insured>=100 and ref='E'||insurance_no)
      or (left(ref,1)='P' and pension is not null and pension>=100 and ref='P'||national_no))
);
alter table private.erp_parent_national enable row level security;
revoke all on private.erp_parent_national from public,anon,authenticated;
create index erp_parent_national_names on private.erp_parent_national(name_key);
create unique index erp_parent_national_pension on private.erp_parent_national(national_no) where national_no<>'';
