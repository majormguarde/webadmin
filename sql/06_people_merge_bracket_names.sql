/* ============================================================================
   06 — ЧИСТКА FNAME ОТ НОМЕРА КАРТЫ И ДОСКЛЕЙКА PEOPLE

   Причина, по которой остались «несклеенные»: старый импорт записал номер
   карты прямо в имя — FNAME = «[12038077] Н.». Из-за этого записи одного
   человека не совпадали по правилу LNAME + FNAME + SNAME:
       «575 Макиева | [12038077] Н. | Г.»  и  «575 Макиева | Н. | Г.»

   Шаг 1. Убираем ведущий «[номер карты]» из FNAME (376 записей вида «[12345]»
          становятся пустым именем, остальные — «[12345] Анна» -> «Анна»).
   Шаг 2. Склеиваем дубли по тому же правилу, что 04/05, но ключ
          нормализуется чуть шире: регистр, пробелы по краям, двойные пробелы
          внутри и Ё->Е.
   Шаг 3. Перенос связанных записей, чистка задвоений, заполнение пустых
          полей выжившего и удаление дублей — как в 04.

   Запускать после 05. Повторный запуск безопасен. Перед запуском — бэкап.
   ============================================================================ */

set list on;

select 'BEFORE' as MOMENT,
       (select count(*) from PEOPLE)                                as PEOPLE,
       (select count(*) from CARDS)                                 as CARDS,
       (select count(*) from PEOPLE_PHONES)                         as PHONES,
       (select count(*) from PEOPLE_CARS)                           as LINKS,
       (select count(*) from PEOPLE where FNAME starting with '[')  as FNAME_WITH_CARD
from rdb$database;

/* --- 1. Чистка FNAME --------------------------------------------------------- */
update PEOPLE
set FNAME = trim(substring(FNAME from position(']', FNAME) + 1))
where FNAME starting with '['
  and position(']', FNAME) > 0;
commit;

select count(*) as FNAME_STILL_WITH_CARD
from PEOPLE where FNAME starting with '[';

select 'AFTER CLEAN' as MOMENT,
       (select count(*) from PEOPLE where coalesce(trim(FNAME), '') = '') as PEOPLE_WITHOUT_FNAME
from rdb$database;

/* --- 2. Соответствие «дубль -> выживший» ------------------------------------- */
drop table MIG_PEOPLE_MERGE;
commit;

set term ^;
create table MIG_PEOPLE_MERGE (
  DUP_ID  integer not null,
  KEEP_ID integer not null,
  constraint PK_MIG_PEOPLE_MERGE primary key (DUP_ID)
)^
set term ;^
commit;

insert into MIG_PEOPLE_MERGE (DUP_ID, KEEP_ID)
select p.PEOPLEID, g.KEEP_ID
from PEOPLE p
join (
  select replace(upper(trim(replace(coalesce(LNAME, ''), '  ', ' '))), 'Ё', 'Е') as N1,
         replace(upper(trim(replace(coalesce(FNAME, ''), '  ', ' '))), 'Ё', 'Е') as N2,
         replace(upper(trim(replace(coalesce(SNAME, ''), '  ', ' '))), 'Ё', 'Е') as N3,
         min(PEOPLEID) as KEEP_ID,
         count(*)      as CNT
  from PEOPLE
  group by 1, 2, 3
  having count(*) > 1
) g
  on  g.N1 = replace(upper(trim(replace(coalesce(p.LNAME, ''), '  ', ' '))), 'Ё', 'Е')
  and g.N2 = replace(upper(trim(replace(coalesce(p.FNAME, ''), '  ', ' '))), 'Ё', 'Е')
  and g.N3 = replace(upper(trim(replace(coalesce(p.SNAME, ''), '  ', ' '))), 'Ё', 'Е')
where p.PEOPLEID <> g.KEEP_ID;
commit;

select count(*) as DUPLICATES_TO_DELETE, count(distinct KEEP_ID) as PEOPLE_TO_KEEP
from MIG_PEOPLE_MERGE;

/* --- 3. Перенос связанных записей -------------------------------------------- */
update CARDS c
set c.PEOPLEID = (select m.KEEP_ID from MIG_PEOPLE_MERGE m where m.DUP_ID = c.PEOPLEID)
where exists (select 1 from MIG_PEOPLE_MERGE m where m.DUP_ID = c.PEOPLEID);
commit;

/* машины: уникален (PEOPLEID, CARID) — сначала добавляем недостающие связи */
insert into PEOPLE_CARS (PEOPLEID, CARID)
select distinct m.KEEP_ID, pc.CARID
from PEOPLE_CARS pc
join MIG_PEOPLE_MERGE m on m.DUP_ID = pc.PEOPLEID
where not exists (
        select 1 from PEOPLE_CARS x
        where x.PEOPLEID = m.KEEP_ID and x.CARID = pc.CARID
      );
commit;

delete from PEOPLE_CARS
where PEOPLEID in (select DUP_ID from MIG_PEOPLE_MERGE);
commit;

update PEOPLE_PHONES ph
set ph.PEOPLEID = (select m.KEEP_ID from MIG_PEOPLE_MERGE m where m.DUP_ID = ph.PEOPLEID)
where exists (select 1 from MIG_PEOPLE_MERGE m where m.DUP_ID = ph.PEOPLEID);
commit;

update PEOPLE_GARAGE pg
set pg.PEOPLEID = (select m.KEEP_ID from MIG_PEOPLE_MERGE m where m.DUP_ID = pg.PEOPLEID)
where exists (select 1 from MIG_PEOPLE_MERGE m where m.DUP_ID = pg.PEOPLEID);
commit;

/* --- 4. Чистка задвоений связей ---------------------------------------------- */
delete from PEOPLE_PHONES
where ID not in (select min(ID) from PEOPLE_PHONES group by PEOPLEID, PHONE);
commit;

delete from PEOPLE_CARS
where ID not in (select min(ID) from PEOPLE_CARS group by PEOPLEID, CARID);
commit;

delete from PEOPLE_GARAGE
where ID not in (select min(ID) from PEOPLE_GARAGE group by PEOPLEID, GARAGEID);
commit;

/* --- 5. Заполнение пустых полей выжившего ------------------------------------ */
update PEOPLE p
set ADDRESS = (select first 1 d.ADDRESS from PEOPLE d
               join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
               where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.ADDRESS), '') <> '')
where coalesce(trim(p.ADDRESS), '') = ''
  and exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.ADDRESS), '') <> '');
commit;

update PEOPLE p
set EMAIL = (select first 1 d.EMAIL from PEOPLE d
             join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
             where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.EMAIL), '') <> '')
where coalesce(trim(p.EMAIL), '') = ''
  and exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.EMAIL), '') <> '');
commit;

update PEOPLE p
set PASSPORT = (select first 1 d.PASSPORT from PEOPLE d
                join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
                where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.PASSPORT), '') <> '')
where coalesce(trim(p.PASSPORT), '') = ''
  and exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.PASSPORT), '') <> '');
commit;

update PEOPLE p
set TABNUM = (select first 1 d.TABNUM from PEOPLE d
              join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.TABNUM), '') <> '')
where coalesce(trim(p.TABNUM), '') = ''
  and exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.TABNUM), '') <> '');
commit;

update PEOPLE p
set POST = (select first 1 d.POST from PEOPLE d
            join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
            where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.POST), '') <> '')
where coalesce(trim(p.POST), '') = ''
  and exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.POST), '') <> '');
commit;

update PEOPLE p
set DEPID = (select first 1 d.DEPID from PEOPLE d
             join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
             where m.KEEP_ID = p.PEOPLEID and d.DEPID is not null)
where p.DEPID is null
  and exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and d.DEPID is not null);
commit;

update PEOPLE p
set PROFILEID = (select first 1 d.PROFILEID from PEOPLE d
                 join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
                 where m.KEEP_ID = p.PEOPLEID and d.PROFILEID is not null)
where p.PROFILEID is null
  and exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and d.PROFILEID is not null);
commit;

update PEOPLE p
set GARAGE = (select first 1 d.GARAGE from PEOPLE d
              join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.GARAGE), '') <> '')
where coalesce(trim(p.GARAGE), '') = ''
  and exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.GARAGE), '') <> '');
commit;

update PEOPLE p
set STATENUM = (select first 1 d.STATENUM from PEOPLE d
                join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
                where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.STATENUM), '') <> '')
where coalesce(trim(p.STATENUM), '') = ''
  and exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.STATENUM), '') <> '');
commit;

update PEOPLE p
set RESUME = (select first 1 d.RESUME from PEOPLE d
              join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.RESUME), '') <> '')
where coalesce(trim(p.RESUME), '') = ''
  and exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.RESUME), '') <> '');
commit;

/* --- 6. Удаление дублей ------------------------------------------------------ */
delete from PEOPLE
where PEOPLEID in (select DUP_ID from MIG_PEOPLE_MERGE);
commit;

drop table MIG_PEOPLE_MERGE;
commit;

/* --- Отчёт ------------------------------------------------------------------- */
select 'AFTER' as MOMENT,
       (select count(*) from PEOPLE)        as PEOPLE,
       (select count(*) from CARDS)         as CARDS,
       (select count(*) from PEOPLE_PHONES) as PHONES,
       (select count(*) from PEOPLE_CARS)   as LINKS
from rdb$database;

select
  (select count(*) from CARDS where not exists (select 1 from PEOPLE p where p.PEOPLEID = CARDS.PEOPLEID)) as CARDS_WITHOUT_PERSON,
  (select count(*) from PEOPLE_PHONES where not exists (select 1 from PEOPLE p where p.PEOPLEID = PEOPLE_PHONES.PEOPLEID)) as PHONES_WITHOUT_PERSON,
  (select count(*) from PEOPLE_CARS where not exists (select 1 from PEOPLE p where p.PEOPLEID = PEOPLE_CARS.PEOPLEID)) as LINKS_WITHOUT_PERSON
from rdb$database;

select count(*) as DUP_GROUPS_LEFT from (
  select replace(upper(trim(replace(coalesce(LNAME, ''), '  ', ' '))), 'Ё', 'Е') as N1,
         replace(upper(trim(replace(coalesce(FNAME, ''), '  ', ' '))), 'Ё', 'Е') as N2,
         replace(upper(trim(replace(coalesce(SNAME, ''), '  ', ' '))), 'Ё', 'Е') as N3
  from PEOPLE group by 1, 2, 3 having count(*) > 1
) x;
