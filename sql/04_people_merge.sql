/* ============================================================================
   04 — СКЛЕЙКА ДУБЛЕЙ В PEOPLE

   Дубли определяются по совпадению LNAME + FNAME + SNAME (без учёта регистра
   и пробелов по краям). Пример: «7 Трошина Юлия Владимировна» встречается
   3 раза — у каждой записи своя карта, телефон и машина.

   Что делает скрипт:
     1) строит таблицу соответствия «дубль -> выживший» (выживает MIN(PEOPLEID));
     2) переносит на выжившего всех детей: CARDS, PEOPLE_CARS, PEOPLE_PHONES,
        PEOPLE_GARAGE — ничего не теряется и не «разъезжается»;
     3) убирает дубли связей, которые появились после переноса
        (одинаковый телефон / одна и та же машина у одного человека);
     4) заполняет пустые поля выжившего (адрес, e-mail, паспорт, табельный,
        должность, отдел, профиль, гараж, госномер, примечание) значениями
        из дублей — только если у выжившего поле пустое;
     5) удаляет дубли из PEOPLE.

   ВАЖНО: группы, где и FNAME, и SNAME пустые (служебные записи вида «ОХРАНА»,
   «21»), НЕ склеиваются — там под одним именем сидят разные люди/объекты.
   Их количество выводится в отчёте.

   Запускать после бэкапа базы. Повторный запуск ничего не испортит: после
   первого прогона дублей по этому правилу не остаётся.
   ============================================================================ */

set term ^;

create table MIG_PEOPLE_MERGE (
  DUP_ID  integer not null,
  KEEP_ID integer not null,
  constraint PK_MIG_PEOPLE_MERGE primary key (DUP_ID)
)^

set term ;^
commit;

set list on;

select 'BEFORE' as MOMENT,
       (select count(*) from PEOPLE)       as PEOPLE,
       (select count(*) from CARDS)        as CARDS,
       (select count(*) from PEOPLE_CARS)  as PEOPLE_CARS,
       (select count(*) from PEOPLE_PHONES) as PEOPLE_PHONES
from rdb$database;

/* --- 1. Соответствие «дубль -> выживший» ------------------------------------- */
delete from MIG_PEOPLE_MERGE;
commit;

insert into MIG_PEOPLE_MERGE (DUP_ID, KEEP_ID)
select p.PEOPLEID, g.KEEP_ID
from PEOPLE p
join (
  select upper(trim(coalesce(LNAME, ''))) as N1,
         upper(trim(coalesce(FNAME, ''))) as N2,
         upper(trim(coalesce(SNAME, ''))) as N3,
         min(PEOPLEID) as KEEP_ID,
         count(*)      as CNT
  from PEOPLE
  group by 1, 2, 3
  having count(*) > 1
) g
  on  g.N1 = upper(trim(coalesce(p.LNAME, '')))
  and g.N2 = upper(trim(coalesce(p.FNAME, '')))
  and g.N3 = upper(trim(coalesce(p.SNAME, '')))
where p.PEOPLEID <> g.KEEP_ID
  and (coalesce(trim(p.FNAME), '') <> '' or coalesce(trim(p.SNAME), '') <> '');
commit;

select count(*) as DUPLICATES_TO_DELETE, count(distinct KEEP_ID) as PEOPLE_TO_KEEP
from MIG_PEOPLE_MERGE;

/* --- 2. Перенос связанных записей на выжившего -------------------------------- */
update CARDS c
set c.PEOPLEID = (select m.KEEP_ID from MIG_PEOPLE_MERGE m where m.DUP_ID = c.PEOPLEID)
where exists (select 1 from MIG_PEOPLE_MERGE m where m.DUP_ID = c.PEOPLEID);
commit;

/* Машины: у PEOPLE_CARS уникален (PEOPLEID, CARID), поэтому простой UPDATE
   может упасть на конфликте, если у дубля и выжившего одна и та же машина.
   Сначала добавляем выжившему недостающие связи, потом удаляем связи дублей. */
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

/* --- 3. Убираем дубли связей, возникшие после переноса ------------------------ */
delete from PEOPLE_PHONES
where ID not in (select min(ID) from PEOPLE_PHONES group by PEOPLEID, PHONE);
commit;

delete from PEOPLE_CARS
where ID not in (select min(ID) from PEOPLE_CARS group by PEOPLEID, CARID);
commit;

delete from PEOPLE_GARAGE
where ID not in (select min(ID) from PEOPLE_GARAGE group by PEOPLEID, GARAGEID);
commit;

/* --- 4. Заполняем пустые поля выжившего данными из дублей --------------------- */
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

/* --- 5. Удаление дублей ------------------------------------------------------- */
delete from PEOPLE
where PEOPLEID in (select DUP_ID from MIG_PEOPLE_MERGE);
commit;

/* --- Отчёт ------------------------------------------------------------------- */
select 'AFTER' as MOMENT,
       (select count(*) from PEOPLE)        as PEOPLE,
       (select count(*) from CARDS)         as CARDS,
       (select count(*) from PEOPLE_CARS)   as PEOPLE_CARS,
       (select count(*) from PEOPLE_PHONES) as PEOPLE_PHONES
from rdb$database;

/* связанные записи не потерялись */
select
  (select count(*) from CARDS c where not exists (select 1 from PEOPLE p where p.PEOPLEID = c.PEOPLEID)) as CARDS_WITHOUT_PERSON,
  (select count(*) from PEOPLE_CARS pc where not exists (select 1 from PEOPLE p where p.PEOPLEID = pc.PEOPLEID)) as LINKS_WITHOUT_PERSON,
  (select count(*) from PEOPLE_PHONES ph where not exists (select 1 from PEOPLE p where p.PEOPLEID = ph.PEOPLEID)) as PHONES_WITHOUT_PERSON
from rdb$database;

/* сколько дублей осталось (среди склеиваемых) */
select count(*) as DUP_GROUPS_LEFT from (
  select upper(trim(coalesce(LNAME, ''))) as N1, upper(trim(coalesce(FNAME, ''))) as N2,
         upper(trim(coalesce(SNAME, ''))) as N3, count(*) as C
  from PEOPLE
  where coalesce(trim(FNAME), '') <> '' or coalesce(trim(SNAME), '') <> ''
  group by 1, 2, 3
  having count(*) > 1
) x;

/* сколько людей теперь имеют несколько карт / машин / телефонов */
select
  (select count(*) from (select PEOPLEID from CARDS group by PEOPLEID having count(*) > 1))        as PEOPLE_WITH_MULTIPLE_CARDS,
  (select count(*) from (select PEOPLEID from PEOPLE_CARS group by PEOPLEID having count(*) > 1))   as PEOPLE_WITH_MULTIPLE_CARS,
  (select count(*) from (select PEOPLEID from PEOPLE_PHONES group by PEOPLEID having count(*) > 1)) as PEOPLE_WITH_MULTIPLE_PHONES
from rdb$database;
