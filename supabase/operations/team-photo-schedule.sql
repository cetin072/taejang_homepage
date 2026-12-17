-- Only after private-bucket verification and synthetic read-back.
begin;
select team_desk.photo_io('init',null,null);
select cron.schedule('team-photo-storage','* * * * *','select team_desk.process_photo()');
commit;
