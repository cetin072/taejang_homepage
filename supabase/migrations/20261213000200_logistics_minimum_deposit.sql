-- Apply only to new top-ups. Existing entries and reversal transactions remain valid.
alter table logistics_private.entries
 add constraint logistics_minimum_deposit check (source <> 'deposit' or amount >= 100000) not valid;
