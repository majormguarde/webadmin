/* ============================================================================
   07 — СКЛЕЙКА ПО ФИО БЕЗ СЛУЖЕБНОГО НОМЕРА В LNAME

   Остались «тройные» записи одного человека: «104 Демидов», «105 Демидов»,
   «106 Демидов», «521 Демидов», «882 Демидов», «883 Демидов» — у всех один и
   тот же адрес (кв. 134/135) и один и тот же гараж. Число в начале LNAME —
   служебный номер старой системы, к человеку отношения не имеет.

   Поэтому ключ склейки — фамилия БЕЗ ведущего числа + FNAME + SNAME
   (регистр, пробелы по краям, двойные пробелы, Ё/Е — нормализуются).

   Дополнительно: у выжившего адрес заменяется на самый полный вариант из
   группы («Мичуринский проспект, д.39, кв. 196А» вместо «кв 196а»), чтобы
   не потерять информацию.

   Запускать после 06. Повторный запуск безопасен. Перед запуском — бэкап.
   ============================================================================ */

set list on;

select 'BEFORE' as MOMENT,
       (select count(*) from PEOPLE)        as PEOPLE,
       (select count(*) from CARDS)         as CARDS,
       (select count(*) from PEOPLE_PHONES) as PHONES,
       (select count(*) from PEOPLE_CARS)   as LINKS
from rdb$database;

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

/* --- 1. Соответствие «дубль -> выживший» ------------------------------------- */
insert into MIG_PEOPLE_MERGE (DUP_ID, KEEP_ID)
select p.PEOPLEID, g.KEEP_ID
from PEOPLE p
join (
  select replace(upper(trim(replace(
           case when position(' ', coalesce(LNAME, '')) > 1
                     and substring(LNAME from 1 for position(' ', LNAME) - 1) similar to '[0-9]+'
                then substring(LNAME from position(' ', LNAME) + 1)
                else coalesce(LNAME, '') end, '  ', ' '))), 'Ё', 'Е') as SRN,
         replace(upper(trim(replace(coalesce(FNAME, ''), '  ', ' '))), 'Ё', 'Е') as NM,
         replace(upper(trim(replace(coalesce(SNAME, ''), '  ', ' '))), 'Ё', 'Е') as PT,
         min(PEOPLEID) as KEEP_ID,
         count(*)      as CNT
  from PEOPLE
  group by 1, 2, 3
  having count(*) > 1
) g
  on  g.SRN = replace(upper(trim(replace(
           case when position(' ', coalesce(p.LNAME, '')) > 1
                     and substring(p.LNAME from 1 for position(' ', p.LNAME) - 1) similar to '[0-9]+'
                then substring(p.LNAME from position(' ', p.LNAME) + 1)
                else coalesce(p.LNAME, '') end, '  ', ' '))), 'Ё', 'Е')
  and g.NM = replace(upper(trim(replace(coalesce(p.FNAME, ''), '  ', ' '))), 'Ё', 'Е')
  and g.PT = replace(upper(trim(replace(coalesce(p.SNAME, ''), '  ', ' '))), 'Ё', 'Е')
where p.PEOPLEID <> g.KEEP_ID;
commit;

select count(*) as DUPLICATES_TO_DELETE, count(distinct KEEP_ID) as PEOPLE_TO_KEEP
from MIG_PEOPLE_MERGE;

/* --- 2. Перенос связанных записей -------------------------------------------- */
update CARDS c
set c.PEOPLEID = (select m.KEEP_ID from MIG_PEOPLE_MERGE m where m.DUP_ID = c.PEOPLEID)
where exists (select 1 from MIG_PEOPLE_MERGE m where m.DUP_ID = c.PEOPLEID);
commit;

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

/* --- 3. Чистка задвоений связей ---------------------------------------------- */
delete from PEOPLE_PHONES
where ID not in (select min(ID) from PEOPLE_PHONES group by PEOPLEID, PHONE);
commit;

delete from PEOPLE_CARS
where ID not in (select min(ID) from PEOPLE_CARS group by PEOPLEID, CARID);
commit;

delete from PEOPLE_GARAGE
where ID not in (select min(ID) from PEOPLE_GARAGE group by PEOPLEID, GARAGEID);
commit;

/* --- 4. Самый полный адрес из группы ----------------------------------------- */
update PEOPLE p
set ADDRESS = (select first 1 d.ADDRESS from PEOPLE d
               join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
               where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.ADDRESS), '') <> ''
               order by char_length(d.ADDRESS) desc)
where exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.ADDRESS), '') <> ''
                and char_length(coalesce(d.ADDRESS, '')) > char_length(coalesce(p.ADDRESS, '')));
commit;

/* --- 5. Заполнение остальных пустых полей ------------------------------------ */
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
set GARAGE = (select first 1 d.GARAGE from PEOPLE d
              join MIG_PEOPLE_MERGE m on m.DUP_ID = d.PEOPLEID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.GARAGE), '') <> ''
              order by char_length(d.GARAGE) desc)
where coalesce(trim(p.GARAGE), '') = ''
  and exists (select 1 from MIG_PEOPLE_MERGE m join PEOPLE d on d.PEOPLEID = m.DUP_ID
              where m.KEEP_ID = p.PEOPLEID and coalesce(trim(d.GARAGE), '') <> '');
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
  select replace(upper(trim(replace(
           case when position(' ', coalesce(LNAME, '')) > 1
                     and substring(LNAME from 1 for position(' ', LNAME) - 1) similar to '[0-9]+'
                then substring(LNAME from position(' ', LNAME) + 1)
                else coalesce(LNAME, '') end, '  ', ' '))), 'Ё', 'Е') as SRN,
         replace(upper(trim(replace(coalesce(FNAME, ''), '  ', ' '))), 'Ё', 'Е') as NM,
         replace(upper(trim(replace(coalesce(SNAME, ''), '  ', ' '))), 'Ё', 'Е') as PT
  from PEOPLE group by 1, 2, 3 having count(*) > 1
) x;
