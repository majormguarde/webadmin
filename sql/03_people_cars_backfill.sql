/* ============================================================================
   03 — СВЯЗКА ЛЮДЕЙ И МАШИН (PEOPLE_CARS)

   Таблица CARS была заполнена раньше (523 машины), но связи с людьми не было.
   Берём снимок MIG_CARS_STAGE (человек → нормализованный госномер) и связываем
   с CARS по STATENUM.

   Связь многие-ко-многим: UNQ1_PEOPLE_CARS (PEOPLEID, CARID) разрешает
   несколько машин у человека и несколько владельцев у машины.

   Запускать один раз (после миграции машин). Повторный запуск дублей не даёт.
   ============================================================================ */

set list on;

select 'BEFORE' as MOMENT, (select count(*) from PEOPLE_CARS) as LINKS from rdb$database;

insert into PEOPLE_CARS (PEOPLEID, CARID)
select s.PEOPLEID, c.CARID
from MIG_CARS_STAGE s
join CARS c on c.STATENUM = s.PLATE_KEY
where s.PLATE_KEY is not null
  and not exists (
        select 1 from PEOPLE_CARS pc
        where pc.PEOPLEID = s.PEOPLEID and pc.CARID = c.CARID
      );
commit;

select 'AFTER' as MOMENT,
       (select count(*) from PEOPLE_CARS) as LINKS,
       (select count(distinct PEOPLEID) from PEOPLE_CARS) as PEOPLE_WITH_CARS,
       (select count(distinct CARID) from PEOPLE_CARS) as CARS_WITH_OWNERS
from rdb$database;
