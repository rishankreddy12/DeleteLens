create table employees(id integer primary key,name text not null,manager_id integer references employees on delete cascade);
insert into employees values(1,'CEO',null),(2,'Operations',1),(3,'Engineering',1),(4,'Sales',2),(5,'Finance',2),(6,'Product',3);
