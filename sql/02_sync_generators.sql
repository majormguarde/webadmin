/* ============================================================================
   02 — СИНХРОНИЗАЦИЯ ГЕНЕРАТОРОВ, которые использует приложение

   В базе генераторы отстают от max(ID) (данные когда-то вставляли с явными ID).
   Без этого первый же INSERT из интерфейса падает:
     GEN_CARDS_ID = 4637, max(CARDSID) = 4638 -> PK violation
   Поднимаем каждый генератор до max(ID), если он отстал.
   GEN_ID(x, 0) читает значение, не меняя его.

   Запускать один раз перед началом работы с админкой (и после импорта данных).
   ============================================================================ */

set term ^;
execute block as
  declare v integer;
begin
  select coalesce(max(PEOPLEID), 0) from PEOPLE into v;
  if (v > gen_id(PEOPLEIDGEN, 0)) then
    v = gen_id(PEOPLEIDGEN, v - gen_id(PEOPLEIDGEN, 0));

  select coalesce(max(CARDSID), 0) from CARDS into v;
  if (v > gen_id(GEN_CARDS_ID, 0)) then
    v = gen_id(GEN_CARDS_ID, v - gen_id(GEN_CARDS_ID, 0));

  select coalesce(max(LOGID), 0) from LOG_ACTIONS into v;
  if (v > gen_id(GEN_LOG_ACTIONS_ID, 0)) then
    v = gen_id(GEN_LOG_ACTIONS_ID, v - gen_id(GEN_LOG_ACTIONS_ID, 0));

  select coalesce(max(ID), 0) from PEOPLE_PHONES into v;
  if (v > gen_id(GEN_PEOPLE_PHONES_ID, 0)) then
    v = gen_id(GEN_PEOPLE_PHONES_ID, v - gen_id(GEN_PEOPLE_PHONES_ID, 0));

  /* отделы, профили, оборудование */
  select coalesce(max(DEPID), 0) from DEP into v;
  if (v > gen_id(GEN_DEP_ID, 0)) then
    v = gen_id(GEN_DEP_ID, v - gen_id(GEN_DEP_ID, 0));

  select coalesce(max(PROFILEID), 0) from PROFILE into v;
  if (v > gen_id(GEN_PROFILE_ID, 0)) then
    v = gen_id(GEN_PROFILE_ID, v - gen_id(GEN_PROFILE_ID, 0));

  select coalesce(max(CONVID), 0) from CONV into v;
  if (v > gen_id(GEN_CONV_ID, 0)) then
    v = gen_id(GEN_CONV_ID, v - gen_id(GEN_CONV_ID, 0));

  select coalesce(max(CONTRID), 0) from CONTR into v;
  if (v > gen_id(CONTRIDGEN, 0)) then
    v = gen_id(CONTRIDGEN, v - gen_id(CONTRIDGEN, 0));

  select coalesce(max(READERID), 0) from READER into v;
  if (v > gen_id(GEN_READER_ID, 0)) then
    v = gen_id(GEN_READER_ID, v - gen_id(GEN_READER_ID, 0));

  /* расписания: их создаёт процедура ADDREADERS при добавлении контроллера.
     Триггер SCHED_BI берёт GEN_SCHED_ID, а не GEN_SCHEDULES_ID. */
  select coalesce(max(SCHEDID), 0) from SCHED into v;
  if (v > gen_id(GEN_SCHED_ID, 0)) then
    v = gen_id(GEN_SCHED_ID, v - gen_id(GEN_SCHED_ID, 0));
  if (v > gen_id(GEN_SCHEDULES_ID, 0)) then
    v = gen_id(GEN_SCHEDULES_ID, v - gen_id(GEN_SCHEDULES_ID, 0));
end^
set term ;^
commit;

set list on;
select
  gen_id(PEOPLEIDGEN, 0)        as GEN_PEOPLE,
  (select max(PEOPLEID) from PEOPLE) as MAX_PEOPLE,
  gen_id(GEN_CARDS_ID, 0)       as GEN_CARDS,
  (select max(CARDSID) from CARDS)   as MAX_CARDS,
  gen_id(GEN_LOG_ACTIONS_ID, 0) as GEN_LOG,
  gen_id(GEN_PEOPLE_PHONES_ID, 0) as GEN_PHONES
from rdb$database;
