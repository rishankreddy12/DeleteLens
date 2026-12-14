create table students(id integer primary key, name text not null);
create table courses(id integer primary key, title text not null);
create table registrations(student_id integer references students on delete cascade, course_id integer references courses on delete restrict,primary key(student_id,course_id));
insert into students values (1,'Anjali'),(2,'Rahul');
insert into courses values(10,'Databases'),(20,'Algorithms');
insert into registrations values(1,10),(1,20),(2,10);
