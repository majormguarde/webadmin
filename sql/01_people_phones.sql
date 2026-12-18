/* ============================================================================
   PEOPLE_PHONES — телефоны человека (первый шаг web-проекта admin)

   Таблица вынесена из PEOPLE (PHONE / MOBILE / SMSPHONE) в отдельную сущность:
   у человека может быть несколько номеров, у номера есть тип и признак основного.

   PHONE       — только цифры (форматирование делает интерфейс)
   PHONE_TYPE  — 0 мобильный, 1 рабочий, 2 домашний, 3 прочее
   IS_PRIMARY  — 1 основной номер

   Запускать один раз. Повторный запуск: create-ы упадут, миграция дублей не даст.
   ============================================================================ */

set term ^;

create generator gen_people_phones_id^

create table PEOPLE_PHONES (
  ID         integer not null,
  PEOPLEID   integer not null,
  PHONE      varchar(50),
  PHONE_TYPE smallint default 0,
  IS_PRIMARY smallint default 0,
  NOTES      varchar(100),
  constraint PK_PEOPLE_PHONES primary key (ID),
  constraint FK_PEOPLE_PHONES_1 foreign key (PEOPLEID)
    references PEOPLE (PEOPLEID) on update cascade on delete cascade
)^

create trigger PEOPLE_PHONES_BI for PEOPLE_PHONES
active before insert position 0
as
begin
  if ((new.id is null) or (new.id = 0)) then
    new.id = gen_id(gen_people_phones_id, 1);
end^

set term ;^
commit;

create index IDX_PEOPLE_PHONES_PEOPLE on PEOPLE_PHONES (PEOPLEID);
create index IDX_PEOPLE_PHONES_PHONE on PEOPLE_PHONES (PHONE);
commit;

/* --- Перенос существующих телефонов -----------------------------------------
   Цифры, без пробелов/скобок/дефисов/плюса. Короче 5 и длиннее 15 цифр —
   не телефон (мусор), такие пропускаем. Дубли (MOBILE = SMSPHONE) не создаём.
   --------------------------------------------------------------------------- */

/* MOBILE — основной мобильный */
insert into PEOPLE_PHONES (PEOPLEID, PHONE, PHONE_TYPE, IS_PRIMARY)
select p.PEOPLEID,
       replace(replace(replace(replace(replace(trim(p.MOBILE), ' ', ''), '-', ''), '(', ''), ')', ''), '+', ''),
       0, 1
from PEOPLE p
where p.MOBILE is not null
  and replace(replace(replace(replace(replace(trim(p.MOBILE), ' ', ''), '-', ''), '(', ''), ')', ''), '+', '') similar to '[0-9]{5,15}'
  and not exists (
        select 1 from PEOPLE_PHONES x
        where x.PEOPLEID = p.PEOPLEID
          and x.PHONE = replace(replace(replace(replace(replace(trim(p.MOBILE), ' ', ''), '-', ''), '(', ''), ')', ''), '+', '')
      );
commit;

/* PHONE — рабочий */
insert into PEOPLE_PHONES (PEOPLEID, PHONE, PHONE_TYPE, IS_PRIMARY)
select p.PEOPLEID,
       replace(replace(replace(replace(replace(trim(p.PHONE), ' ', ''), '-', ''), '(', ''), ')', ''), '+', ''),
       1, 0
from PEOPLE p
where p.PHONE is not null
  and replace(replace(replace(replace(replace(trim(p.PHONE), ' ', ''), '-', ''), '(', ''), ')', ''), '+', '') similar to '[0-9]{5,15}'
  and not exists (
        select 1 from PEOPLE_PHONES x
        where x.PEOPLEID = p.PEOPLEID
          and x.PHONE = replace(replace(replace(replace(replace(trim(p.PHONE), ' ', ''), '-', ''), '(', ''), ')', ''), '+', '')
      );
commit;

/* SMSPHONE — тоже мобильный, но не основной */
insert into PEOPLE_PHONES (PEOPLEID, PHONE, PHONE_TYPE, IS_PRIMARY)
select p.PEOPLEID,
       replace(replace(replace(replace(replace(trim(p.SMSPHONE), ' ', ''), '-', ''), '(', ''), ')', ''), '+', ''),
       0, 0
from PEOPLE p
where p.SMSPHONE is not null
  and replace(replace(replace(replace(replace(trim(p.SMSPHONE), ' ', ''), '-', ''), '(', ''), ')', ''), '+', '') similar to '[0-9]{5,15}'
  and not exists (
        select 1 from PEOPLE_PHONES x
        where x.PEOPLEID = p.PEOPLEID
          and x.PHONE = replace(replace(replace(replace(replace(trim(p.SMSPHONE), ' ', ''), '-', ''), '(', ''), ')', ''), '+', '')
      );
commit;

set list on;
select count(*) as PHONES_TOTAL,
       count(distinct PEOPLEID) as PEOPLE_WITH_PHONE,
       sum(case when PHONE_TYPE = 0 then 1 else 0 end) as MOBILE_CNT,
       sum(case when PHONE_TYPE = 1 then 1 else 0 end) as WORK_CNT,
       sum(case when PHONE_TYPE = 2 then 1 else 0 end) as HOME_CNT
from PEOPLE_PHONES;
